use std::fs;
use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri::http::{Request, Response, StatusCode};

use crate::is_markdown_path;

#[derive(Serialize)]
pub struct OpenResult {
    pub path: String,
    pub name: String,
    pub dir: String,
    pub text: String,
    pub encoding: String,
}

/// 从命令行参数里取出第一个 Markdown 文件路径（用于文件关联双击打开）。
pub fn first_markdown_arg(args: &[String]) -> Option<String> {
    args.iter()
        .skip(1)
        .find(|arg| !arg.starts_with('-') && is_markdown_path(Path::new(arg)))
        .cloned()
}

pub fn read_document(path: &str) -> Result<OpenResult, String> {
    let full = fs::canonicalize(path).map_err(|err| format!("无法打开文件：{err}"))?;
    let bytes = fs::read(&full).map_err(|err| format!("读取失败：{err}"))?;
    let (text, encoding) = decode(&bytes);
    let dir = full
        .parent()
        .map(|parent| parent.to_string_lossy().to_string())
        .unwrap_or_default();
    Ok(OpenResult {
        path: full.to_string_lossy().to_string(),
        name: full
            .file_name()
            .map(|name| name.to_string_lossy().to_string())
            .unwrap_or_default(),
        dir,
        text,
        encoding,
    })
}

/// 找到文档所在的项目根：优先 `.git` 等标记；否则若父目录是常见资源根
/// （assets / images / static…），退化为父目录，让 `docs/guide/a.md` 引用
/// `docs/assets/x.png` 的 `../` 写法可以正常加载。其余情况仍限制在文档目录内。
pub fn project_root(dir: &Path) -> PathBuf {
    const MARKERS: [&str; 6] = [
        ".git",
        "Cargo.toml",
        "package.json",
        "pyproject.toml",
        "go.mod",
        ".obsidian",
    ];
    let mut current = dir;
    loop {
        for marker in MARKERS {
            if current.join(marker).exists() {
                return current.to_path_buf();
            }
        }
        match current.parent() {
            Some(parent) if parent != current => current = parent,
            _ => break,
        }
    }
    if let Some(parent) = dir.parent() {
        const ASSET_DIRS: [&str; 6] =
            ["assets", "images", "img", "static", "public", "attachments"];
        if parent.parent().is_some() && ASSET_DIRS.iter().any(|name| parent.join(name).is_dir()) {
            return parent.to_path_buf();
        }
    }
    dir.to_path_buf()
}

/// 编码探测：BOM → UTF-8 → GBK 兜底。
fn decode(bytes: &[u8]) -> (String, String) {
    if let Some((encoding, bom_len)) = encoding_rs::Encoding::for_bom(bytes) {
        let (text, _, _) = encoding.decode(&bytes[bom_len..]);
        return (text.into_owned(), encoding.name().to_string());
    }
    match std::str::from_utf8(bytes) {
        Ok(text) => (text.to_string(), "utf-8".to_string()),
        Err(_) => {
            let (text, _, _) = encoding_rs::GBK.decode(bytes);
            (text.into_owned(), "gbk".to_string())
        }
    }
}

fn not_found() -> Response<Vec<u8>> {
    Response::builder()
        .status(StatusCode::NOT_FOUND)
        .body(Vec::new())
        .expect("valid response")
}

fn forbidden() -> Response<Vec<u8>> {
    Response::builder()
        .status(StatusCode::FORBIDDEN)
        .body(Vec::new())
        .expect("valid response")
}

fn mime_for(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| ext.to_ascii_lowercase())
        .as_deref()
    {
        Some("png") => "image/png",
        Some("jpg") | Some("jpeg") => "image/jpeg",
        Some("gif") => "image/gif",
        Some("svg") => "image/svg+xml",
        Some("webp") => "image/webp",
        Some("avif") => "image/avif",
        Some("bmp") => "image/bmp",
        Some("ico") => "image/x-icon",
        Some("css") => "text/css",
        Some("js") => "text/javascript",
        Some("html") | Some("htm") => "text/html",
        Some("json") => "application/json",
        Some("pdf") => "application/pdf",
        Some("woff2") => "font/woff2",
        Some("woff") => "font/woff",
        Some("ttf") => "font/ttf",
        _ => "application/octet-stream",
    }
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hex = &input[i + 1..i + 3];
            if let Ok(value) = u8::from_str_radix(hex, 16) {
                out.push(value);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

/// `mdleaf://localhost/?src=<相对路径>` → 只允许读取项目根目录树内的文件。
pub fn serve_asset(root: Option<&Path>, request: Request<Vec<u8>>) -> Response<Vec<u8>> {
    let Some(root) = root else {
        return not_found();
    };
    let query = request.uri().query().unwrap_or("");
    let from_query = query
        .split('&')
        .find_map(|pair| pair.strip_prefix("src=").map(|value| value.to_string()));
    let relative = match from_query {
        Some(value) => percent_decode(&value.replace('+', " ")),
        None => percent_decode(request.uri().path().trim_start_matches('/')),
    };
    let candidate = root.join(relative.trim_start_matches('/'));

    let Ok(canonical) = fs::canonicalize(&candidate) else {
        return not_found();
    };
    if !canonical.starts_with(root) {
        return forbidden();
    }
    let Ok(bytes) = fs::read(&canonical) else {
        return not_found();
    };

    Response::builder()
        .status(StatusCode::OK)
        .header("Content-Type", mime_for(&canonical))
        .header("Cache-Control", "no-cache")
        .body(bytes)
        .expect("valid response")
}

/// 读取项目根内的文件并转成 data URL（导出单文件 HTML 时内嵌图片）。
pub fn asset_data_url(root: &Path, relative: &str) -> Option<String> {
    let relative = percent_decode(relative);
    let candidate = root.join(relative.trim_start_matches('/'));
    let canonical = fs::canonicalize(&candidate).ok()?;
    if !canonical.starts_with(root) {
        return None;
    }
    let bytes = fs::read(&canonical).ok()?;
    let mime = mime_for(&canonical);
    Some(format!("data:{mime};base64,{}", base64_encode(&bytes)))
}

fn base64_encode(bytes: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = chunk.get(1).copied().unwrap_or(0) as u32;
        let b2 = chunk.get(2).copied().unwrap_or(0) as u32;
        let value = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((value >> 18) & 63) as usize] as char);
        out.push(TABLE[((value >> 12) & 63) as usize] as char);
        out.push(if chunk.len() > 1 {
            TABLE[((value >> 6) & 63) as usize] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            TABLE[(value & 63) as usize] as char
        } else {
            '='
        });
    }
    out
}
