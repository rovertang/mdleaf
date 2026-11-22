// mdLeaf LAN share server
// 只读局域网文件站：目录浏览 + 文件流（Range）+ 文件名搜索 + 可选 Basic Auth。
// Markdown 由浏览器端加载同一套 mdLeaf 前端核心进行渲染（服务端不做 md 解析）。

use std::collections::BTreeSet;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::UNIX_EPOCH;

use axum::body::Body;
use axum::extract::{Path as AxumPath, Query, Request, State};
use axum::http::{header, HeaderMap, HeaderValue, Method, StatusCode};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::Router;
use base64::Engine;
use percent_encoding::percent_decode_str;
use rust_embed::RustEmbed;
use serde::{Deserialize, Serialize};
use tokio::io::{AsyncReadExt, AsyncSeekExt};
use tokio_util::io::ReaderStream;
use tower_http::compression::CompressionLayer;

pub const VERSION: &str = env!("CARGO_PKG_VERSION");
const SKIP_DIRS: &[&str] = &[".git", "node_modules", "target", ".venv", "__pycache__"];

mod config;
pub use config::{
    config_dir, config_path, load_file_config, save_file_config, save_file_config_to, AuthConfig,
    FileConfig, DEFAULT_HOST, DEFAULT_PORT, DEFAULT_TITLE,
};

#[derive(RustEmbed)]
#[folder = "../app/dist"]
struct WebAssets;

/// 文件站配置。
#[derive(Clone, Debug)]
pub struct Config {
    pub root: PathBuf,
    pub host: String,
    pub port: u16,
    pub title: String,
    pub auth: Option<(String, String)>,
    pub deny: Vec<String>,
    /// 额外挂载的子路径前缀（如 `/mdleaf`）；根路径始终可用。
    pub base_path: String,
    pub quiet: bool,
}

#[derive(Clone)]
struct AppState {
    root: PathBuf,
    title: String,
    deny: BTreeSet<String>,
    auth: Option<(String, String)>,
    /// 规范化后的子路径前缀，空字符串表示仅根路径。
    base_path: String,
}

#[derive(Serialize)]
struct ListEntry {
    name: String,
    path: String,
    dir: bool,
    size: u64,
    mtime: u64,
    ext: String,
}

#[derive(Deserialize)]
struct ListQuery {
    #[serde(default)]
    path: String,
    #[serde(default)]
    sort: Option<String>,
    #[serde(default)]
    order: Option<String>,
}

#[derive(Deserialize)]
struct SearchQuery {
    #[serde(default)]
    q: String,
    #[serde(default)]
    limit: Option<usize>,
}

#[derive(Deserialize)]
struct RawQuery {
    #[serde(default)]
    dl: Option<String>,
}

/// 启动文件站服务；`shutdown` future 完成时优雅退出。
pub async fn serve<F>(config: Config, shutdown: F) -> Result<(), String>
where
    F: std::future::Future<Output = ()> + Send + 'static,
{
    let root = std::fs::canonicalize(&config.root)
        .map_err(|err| format!("无法访问根目录 {}: {err}", config.root.display()))?;
    let deny = config
        .deny
        .iter()
        .map(|d| d.trim_matches('/').replace('\\', "/"))
        .filter(|d| !d.is_empty())
        .collect::<BTreeSet<_>>();
    let base_path = normalize_base_path(&config.base_path)?;

    let state = Arc::new(AppState {
        root: root.clone(),
        title: config.title.clone(),
        deny,
        auth: config.auth.clone(),
        base_path: base_path.clone(),
    });

    let app = Router::new()
        .route("/api/health", get(health))
        .route("/api/config", get(config_handler))
        .route("/api/list", get(list_dir))
        .route("/api/search", get(search))
        .route("/raw/{*path}", get(raw_file))
        .route("/__assets/{*path}", get(asset))
        .fallback(get(fallback))
        .layer(middleware::from_fn(security_headers))
        .layer(middleware::from_fn_with_state(state.clone(), auth_and_method))
        .layer(CompressionLayer::new())
        .with_state(state.clone());

    let addr: SocketAddr = format!("{}:{}", config.host, config.port)
        .parse()
        .map_err(|_| "监听地址无效".to_string())?;

    if !config.quiet {
        println!("mdLeaf Server v{VERSION}");
        println!("  根目录 : {}", root.display());
        println!("  监听   : http://{addr}/");
        if state.auth.is_some() {
            println!("  认证   : Basic Auth 已开启");
        } else {
            println!("  认证   : 关闭（仅建议在可信局域网使用）");
        }
    }

    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .map_err(|err| format!("端口 {} 监听失败: {err}", config.port))?;
    axum::serve(listener, app)
        .with_graceful_shutdown(shutdown)
        .await
        .map_err(|err| format!("服务运行失败: {err}"))
}

async fn auth_and_method(
    State(state): State<Arc<AppState>>,
    request: Request,
    next: Next,
) -> Response {
    if !matches!(*request.method(), Method::GET | Method::HEAD) {
        return (StatusCode::METHOD_NOT_ALLOWED, "只读服务，仅支持 GET/HEAD").into_response();
    }
    if let Some((user, pass)) = &state.auth {
        if !check_basic(request.headers(), user, pass) {
            let mut response = (StatusCode::UNAUTHORIZED, "").into_response();
            response.headers_mut().insert(
                header::WWW_AUTHENTICATE,
                HeaderValue::from_static("Basic realm=\"mdLeaf\""),
            );
            return response;
        }
    }
    next.run(request).await
}

async fn security_headers(request: Request, next: Next) -> Response {
    let mut response = next.run(request).await;
    let headers = response.headers_mut();
    headers.insert(
        header::CONTENT_SECURITY_POLICY,
        HeaderValue::from_static(
            "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; \
             script-src 'self' 'unsafe-inline'; font-src 'self' data:; connect-src 'self'; \
             object-src 'none'; base-uri 'none'; frame-ancestors 'self'",
        ),
    );
    headers.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    headers.insert(header::REFERRER_POLICY, HeaderValue::from_static("no-referrer"));
    response
}

fn check_basic(headers: &HeaderMap, user: &str, pass: &str) -> bool {
    let Some(value) = headers.get(header::AUTHORIZATION) else {
        return false;
    };
    let Ok(value) = value.to_str() else {
        return false;
    };
    let Some(encoded) = value.strip_prefix("Basic ") else {
        return false;
    };
    let Ok(decoded) = base64::engine::general_purpose::STANDARD.decode(encoded.trim()) else {
        return false;
    };
    let Ok(decoded) = String::from_utf8(decoded) else {
        return false;
    };
    decoded == format!("{user}:{pass}")
}

async fn health() -> impl IntoResponse {
    axum::Json(serde_json::json!({ "ok": true, "version": VERSION }))
}

async fn config_handler(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let name = state
        .root
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| state.root.display().to_string());
    axum::Json(serde_json::json!({
        "title": state.title,
        "rootName": name,
        "readonly": true,
        "auth": state.auth.is_some(),
        "version": VERSION,
    }))
}

async fn list_dir(
    State(state): State<Arc<AppState>>,
    Query(query): Query<ListQuery>,
) -> Result<impl IntoResponse, StatusCode> {
    let dir = resolve_path(&state, &query.path)?;
    let meta = tokio::fs::metadata(&dir).await.map_err(|_| StatusCode::NOT_FOUND)?;
    if !meta.is_dir() {
        return Err(StatusCode::BAD_REQUEST);
    }
    let mut entries = Vec::new();
    let mut reader = tokio::fs::read_dir(&dir).await.map_err(|_| StatusCode::FORBIDDEN)?;
    while let Some(entry) = reader.next_entry().await.map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)? {
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with('.') || SKIP_DIRS.contains(&name.as_str()) {
            continue;
        }
        let rel = join_rel(&query.path, &name);
        if is_denied(&state, &rel) {
            continue;
        }
        let meta = match entry.metadata().await {
            Ok(meta) => meta,
            Err(_) => continue,
        };
        let is_dir = meta.is_dir();
        if !is_dir && !entry.file_type().await.map(|t| t.is_file()).unwrap_or(false) {
            continue;
        }
        entries.push(ListEntry {
            name: name.clone(),
            path: rel,
            dir: is_dir,
            size: if is_dir { 0 } else { meta.len() },
            mtime: meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_secs())
                .unwrap_or(0),
            ext: if is_dir {
                String::new()
            } else {
                name.rsplit_once('.').map(|(_, ext)| ext.to_lowercase()).unwrap_or_default()
            },
        });
    }

    let sort = query.sort.as_deref().unwrap_or("mtime");
    let desc = query.order.as_deref() != Some("asc");
    entries.sort_by(|a, b| {
        if a.dir != b.dir {
            return if a.dir { std::cmp::Ordering::Less } else { std::cmp::Ordering::Greater };
        }
        let ord = match sort {
            "name" => a.name.to_lowercase().cmp(&b.name.to_lowercase()),
            "size" => a.size.cmp(&b.size),
            _ => a.mtime.cmp(&b.mtime),
        };
        if desc { ord.reverse() } else { ord }
    });

    Ok(axum::Json(serde_json::json!({
        "path": normalize_rel(&query.path),
        "entries": entries,
    })))
}

async fn search(
    State(state): State<Arc<AppState>>,
    Query(query): Query<SearchQuery>,
) -> Result<impl IntoResponse, StatusCode> {
    let needle = query.q.trim().to_lowercase();
    if needle.is_empty() {
        return Ok(axum::Json(serde_json::json!({ "q": "", "entries": [] })));
    }
    let limit = query.limit.unwrap_or(300).min(1000);
    let mut results = Vec::new();
    let root = state.root.clone();
    let deny = state.deny.clone();
    let mut stack = vec![root.clone()];
    while let Some(dir) = stack.pop() {
        if results.len() >= limit {
            break;
        }
        let mut reader = match tokio::fs::read_dir(&dir).await {
            Ok(reader) => reader,
            Err(_) => continue,
        };
        while let Some(entry) = reader.next_entry().await.ok().flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if name.starts_with('.') || SKIP_DIRS.contains(&name.as_str()) {
                continue;
            }
            let path = entry.path();
            let rel = path
                .strip_prefix(&root)
                .map(|p| p.to_string_lossy().replace('\\', "/"))
                .unwrap_or_default();
            if deny.iter().any(|d| rel == *d || rel.starts_with(&format!("{d}/"))) {
                continue;
            }
            let Ok(meta) = entry.metadata().await else { continue };
            if meta.is_dir() {
                stack.push(path);
                continue;
            }
            if name.to_lowercase().contains(&needle) {
                results.push(ListEntry {
                    name: name.clone(),
                    path: rel,
                    dir: false,
                    size: meta.len(),
                    mtime: meta
                        .modified()
                        .ok()
                        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                        .map(|d| d.as_secs())
                        .unwrap_or(0),
                    ext: name.rsplit_once('.').map(|(_, ext)| ext.to_lowercase()).unwrap_or_default(),
                });
                if results.len() >= limit {
                    break;
                }
            }
        }
    }
    Ok(axum::Json(serde_json::json!({ "q": needle, "entries": results })))
}

async fn raw_file(
    State(state): State<Arc<AppState>>,
    AxumPath(path): AxumPath<String>,
    Query(query): Query<RawQuery>,
    headers: HeaderMap,
) -> Result<Response, StatusCode> {
    let file_path = resolve_path(&state, &path)?;
    let meta = tokio::fs::metadata(&file_path).await.map_err(|_| StatusCode::NOT_FOUND)?;
    if meta.is_dir() {
        return Err(StatusCode::BAD_REQUEST);
    }
    let mime = mime_guess::from_path(&file_path).first_or_octet_stream();
    let name = file_path
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "download".to_string());
    let attachment = query.dl.as_deref() == Some("1");

    let mut file = tokio::fs::File::open(&file_path)
        .await
        .map_err(|_| StatusCode::FORBIDDEN)?;
    let total = meta.len();

    let range = headers
        .get(header::RANGE)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| parse_range(v, total));

    let disposition = content_disposition(&name, attachment);
    let etag = meta
        .modified()
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map(|duration| format!("\"{}\"", duration.as_millis()));
    let mut builder = Response::builder()
        .header(header::CONTENT_TYPE, mime.to_string())
        .header(header::CONTENT_DISPOSITION, disposition)
        .header(header::CACHE_CONTROL, "no-cache")
        .header(header::ACCEPT_RANGES, "bytes");
    if let Some(etag) = etag {
        builder = builder.header(header::ETAG, etag);
    }

    if let Some((start, end)) = range {
        let length = end - start + 1;
        file.seek(std::io::SeekFrom::Start(start))
            .await
            .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
        let stream = ReaderStream::new(file.take(length));
        builder = builder
            .status(StatusCode::PARTIAL_CONTENT)
            .header(header::CONTENT_RANGE, format!("bytes {start}-{end}/{total}"))
            .header(header::CONTENT_LENGTH, length);
        return Ok(builder.body(Body::from_stream(stream)).unwrap());
    }

    builder = builder
        .status(StatusCode::OK)
        .header(header::CONTENT_LENGTH, total);
    let stream = ReaderStream::new(file);
    Ok(builder.body(Body::from_stream(stream)).unwrap())
}

async fn asset(AxumPath(path): AxumPath<String>) -> Result<Response, StatusCode> {
    let path = path.trim_start_matches('/').to_string();
    let Some(content) = WebAssets::get(&path) else {
        return Err(StatusCode::NOT_FOUND);
    };
    let mime = mime_guess::from_path(&path).first_or_octet_stream();
    // 静态资源不缓存：部署升级后浏览器立即拿到与 HTML 一致的 CSS/JS。
    let cache = "no-cache";
    Ok(Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, mime.to_string())
        .header(header::CACHE_CONTROL, cache)
        .body(Body::from(content.data.into_owned()))
        .unwrap())
}

async fn fallback(State(state): State<Arc<AppState>>, request: Request) -> Response {
    // 反向代理（Caddy/Nginx）剥掉 /mdleaf 前缀后，用 X-Forwarded-Prefix 告诉前端真实前缀。
    let base = request_base(&state, request.headers());
    let path = request.uri().path().trim_start_matches('/').to_string();

    // 先尝试按内嵌静态资源处理（/app/*、/theme/*、/sample.md 等）
    if !path.is_empty() && path != "index.html" {
        if let Some(content) = WebAssets::get(&path) {
            let mime = mime_guess::from_path(&path).first_or_octet_stream();
            // 静态资源不缓存：部署升级后浏览器立即拿到与 HTML 一致的 CSS/JS。
            let cache = "no-cache";
            return Response::builder()
                .status(StatusCode::OK)
                .header(header::CONTENT_TYPE, mime.to_string())
                .header(header::CACHE_CONTROL, cache)
                .body(Body::from(content.data.into_owned()))
                .unwrap();
        }
    }

    // /b/* 与 /v/* 都交给同一个 SPA；不存在的静态路径返回 404
    if path.starts_with("b/") || path.starts_with("v/") || path.is_empty() {
        return index_shell(&state, &base);
    }
    (StatusCode::NOT_FOUND, "资源不存在").into_response()
}

fn index_shell(state: &AppState, base: &str) -> Response {
    let Some(index) = WebAssets::get("index.html") else {
        return (StatusCode::INTERNAL_SERVER_ERROR, "前端资源未内置").into_response();
    };
    let html = String::from_utf8_lossy(&index.data).to_string();
    let config_script = format!(
        "<script>window.__MDLEAF_SERVER__ = {};</script>",
        serde_json::json!({
            "title": state.title,
            "auth": state.auth.is_some(),
            "version": VERSION,
            "base": base,
        })
    );
    let mut html = html.replace("</head>", &format!("{config_script}</head>"));
    if !base.is_empty() {
        // index.html 里的静态资源是绝对路径，挂到子路径时补上前缀。
        html = html
            .replace("href=\"/theme/", &format!("href=\"{base}/theme/"))
            .replace("href=\"/favicon.svg\"", &format!("href=\"{base}/favicon.svg\""))
            .replace("src=\"/app/", &format!("src=\"{base}/app/"));
    }
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, "text/html; charset=utf-8")
        .header(header::CACHE_CONTROL, "no-cache")
        .body(Body::from(html))
        .unwrap()
}

fn resolve_path(state: &AppState, raw: &str) -> Result<PathBuf, StatusCode> {
    let decoded = percent_decode_str(raw).decode_utf8_lossy();
    let mut candidate = state.root.clone();
    for segment in decoded.split('/') {
        let segment = segment.trim();
        if segment.is_empty() || segment == "." {
            continue;
        }
        if segment == ".." {
            return Err(StatusCode::FORBIDDEN);
        }
        candidate.push(segment);
    }
    let canonical = std::fs::canonicalize(&candidate).map_err(|_| StatusCode::NOT_FOUND)?;
    if !canonical.starts_with(&state.root) {
        return Err(StatusCode::FORBIDDEN);
    }
    let rel = canonical
        .strip_prefix(&state.root)
        .map(|p| p.to_string_lossy().replace('\\', "/"))
        .unwrap_or_default();
    if is_denied(state, &rel) {
        return Err(StatusCode::NOT_FOUND);
    }
    Ok(canonical)
}

fn is_denied(state: &AppState, rel: &str) -> bool {
    state
        .deny
        .iter()
        .any(|d| rel == *d || rel.starts_with(&format!("{d}/")))
}

fn normalize_rel(raw: &str) -> String {
    raw.trim_matches('/').replace('\\', "/")
}

/// 规范化 `base_path`：去掉首尾斜杠，拒绝 `.`/`..`，空串表示没有反代前缀。
fn normalize_base_path(raw: &str) -> Result<String, String> {
    let segments = raw
        .split('/')
        .filter(|segment| !segment.is_empty())
        .collect::<Vec<_>>();
    if segments
        .iter()
        .any(|segment| *segment == "." || *segment == "..")
    {
        return Err("base_path 不能包含 . 或 ..".to_string());
    }
    if segments.is_empty() {
        Ok(String::new())
    } else {
        Ok(format!("/{}", segments.join("/")))
    }
}

/// 仅当反代传入的 `X-Forwarded-Prefix` 与配置值一致时启用前缀。
fn request_base(state: &AppState, headers: &HeaderMap) -> String {
    let expected = &state.base_path;
    if expected.is_empty() {
        return String::new();
    }
    let Some(value) = headers.get("x-forwarded-prefix") else {
        return String::new();
    };
    let Ok(value) = value.to_str() else {
        return String::new();
    };
    if value.trim() == expected {
        expected.clone()
    } else {
        String::new()
    }
}

fn join_rel(base: &str, name: &str) -> String {
    let base = normalize_rel(base);
    if base.is_empty() {
        name.to_string()
    } else {
        format!("{base}/{name}")
    }
}

fn parse_range(value: &str, total: u64) -> Option<(u64, u64)> {
    let spec = value.trim().strip_prefix("bytes=")?;
    let (start_text, end_text) = spec.split_once('-')?;
    let last = total.saturating_sub(1);
    let (start, end) = if start_text.is_empty() {
        let suffix: u64 = end_text.parse().ok()?;
        (total.saturating_sub(suffix), last)
    } else {
        let start: u64 = start_text.parse().ok()?;
        let end: u64 = if end_text.is_empty() {
            last
        } else {
            end_text.parse::<u64>().ok()?.min(last)
        };
        (start, end)
    };
    if start >= total || start > end {
        return None;
    }
    Some((start, end))
}

fn content_disposition(name: &str, attachment: bool) -> String {
    let fallback: String = name
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || " ._-()[]".contains(c) { c } else { '_' })
        .collect();
    let encoded = percent_encoding::utf8_percent_encode(name, percent_encoding::NON_ALPHANUMERIC)
        .to_string();
    let kind = if attachment { "attachment" } else { "inline" };
    format!("{kind}; filename=\"{fallback}\"; filename*=UTF-8''{encoded}")
}
