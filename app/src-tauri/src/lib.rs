use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Mutex;
use std::time::UNIX_EPOCH;

use serde::Serialize;
use tauri::{Emitter, Manager};

mod doc;
mod share;

#[derive(Default)]
pub struct AppState {
    /// 当前文档的项目根，用于限制本地资源访问范围（允许根内的 `../` 引用）。
    pub current_root: Mutex<Option<PathBuf>>,
    /// 冷启动时命令行带来的待打开文件（前端就绪后取走）。
    pub pending_path: Mutex<Option<String>>,
}

#[derive(Serialize)]
pub struct NoteEntry {
    name: String,
    path: String,
    mtime: u64,
    size: u64,
}

fn mtime_of(path: &Path) -> u64 {
    fs::metadata(path)
        .and_then(|meta| meta.modified())
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0)
}

fn current_root(state: &tauri::State<'_, AppState>) -> Result<PathBuf, String> {
    state
        .current_root
        .lock()
        .ok()
        .and_then(|guard| guard.clone())
        .ok_or_else(|| "尚未打开文档".to_string())
}

fn open_target(target: &str) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        Command::new("rundll32")
            .args(["url.dll,FileProtocolHandler", target])
            .spawn()
            .map(|_| ())
            .map_err(|err| format!("无法打开：{err}"))
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(target)
            .spawn()
            .map(|_| ())
            .map_err(|err| format!("无法打开：{err}"))
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        Command::new("xdg-open")
            .arg(target)
            .spawn()
            .map(|_| ())
            .map_err(|err| format!("无法打开：{err}"))
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos", unix)))]
    {
        let _ = target;
        Err("当前平台不支持打开外部程序".to_string())
    }
}

#[tauri::command]
fn open_document(
    path: String,
    state: tauri::State<'_, AppState>,
) -> Result<doc::OpenResult, String> {
    let payload = doc::read_document(&path)?;
    let dir = PathBuf::from(&payload.dir);
    let root = doc::project_root(&dir);
    if let Ok(mut current) = state.current_root.lock() {
        *current = Some(root);
    }
    Ok(payload)
}

/// 当前文档的修改时间（毫秒），用于外部修改自动刷新。
#[tauri::command]
fn document_mtime(path: String) -> Option<u64> {
    let time = mtime_of(Path::new(&path));
    if time == 0 {
        None
    } else {
        Some(time)
    }
}

/// 列出同目录下的 Markdown 文件（桌面端「文件」Tab）。
#[tauri::command]
fn list_markdown(dir: String, state: tauri::State<'_, AppState>) -> Result<Vec<NoteEntry>, String> {
    let root = current_root(&state)?;
    let full = fs::canonicalize(&dir).map_err(|err| format!("目录不可用：{err}"))?;
    if !full.starts_with(&root) {
        return Err("目录不在当前文档根内".to_string());
    }
    let reader = fs::read_dir(&full).map_err(|err| format!("读取目录失败：{err}"))?;
    let mut entries = Vec::new();
    for entry in reader.flatten() {
        let path = entry.path();
        if !path.is_file() || !crate::is_markdown_path(&path) {
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        let size = entry.metadata().map(|meta| meta.len()).unwrap_or(0);
        entries.push(NoteEntry {
            name,
            path: path.to_string_lossy().to_string(),
            mtime: mtime_of(&path),
            size,
        });
    }
    Ok(entries)
}

/// 读取项目根内的资源并转成 data URL（导出单文件 HTML）。
#[tauri::command]
fn read_asset_base64(path: String, state: tauri::State<'_, AppState>) -> Option<String> {
    let root = current_root(&state).ok()?;
    doc::asset_data_url(&root, &path)
}

/// 用系统默认程序打开 http(s)/mailto 链接。
#[tauri::command]
fn open_external(target: String) -> Result<(), String> {
    let lower = target.to_ascii_lowercase();
    if !(lower.starts_with("http://")
        || lower.starts_with("https://")
        || lower.starts_with("mailto:")
        || lower.starts_with("tel:"))
    {
        return Err("不支持的链接协议".to_string());
    }
    open_target(&target)
}

/// 调起系统打印对话框（可选择「另存为 PDF」）。
#[tauri::command]
fn print_window(window: tauri::WebviewWindow) -> Result<(), String> {
    window.print().map_err(|err| format!("打印失败：{err}"))
}

/// 用系统默认程序打开文档根内的本地文件（PDF、附件等）。
#[tauri::command]
fn open_local(path: String, state: tauri::State<'_, AppState>) -> Result<(), String> {
    let root = current_root(&state)?;
    let full = fs::canonicalize(&path).map_err(|err| format!("文件不存在：{err}"))?;
    if !full.starts_with(&root) {
        return Err("文件不在当前文档根内".to_string());
    }
    if !full.is_file() {
        return Err("目标不是文件".to_string());
    }
    let target = full.to_string_lossy().to_string();
    open_target(&target)
}

/// 导出单文件 HTML：弹出保存对话框并写入。
#[tauri::command]
async fn save_html(suggested_name: String, html: String) -> Option<String> {
    let name = if suggested_name.to_ascii_lowercase().ends_with(".html") {
        suggested_name
    } else {
        format!("{suggested_name}.html")
    };
    let file = rfd::AsyncFileDialog::new()
        .set_file_name(name.as_str())
        .add_filter("HTML", &["html"])
        .save_file()
        .await?;
    let path = file.path().to_path_buf();
    fs::write(&path, html).ok()?;
    Some(path.to_string_lossy().to_string())
}

/// 前端挂载完成后调用：取走冷启动时命令行传入的文件路径。
#[tauri::command]
fn take_pending_path(state: tauri::State<'_, AppState>) -> Option<String> {
    state
        .pending_path
        .lock()
        .ok()
        .and_then(|mut pending| pending.take())
}

/// 系统文件选择框；返回选中的 Markdown 路径。
#[tauri::command]
async fn pick_document() -> Option<String> {
    let file = rfd::AsyncFileDialog::new()
        .add_filter("Markdown", &["md", "markdown", "mdown", "mkd", "mdtext"])
        .pick_file()
        .await?;
    Some(file.path().to_string_lossy().to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            if let Some(path) = doc::first_markdown_arg(&argv) {
                let _ = app.emit("mdleaf://open", path);
            }
        }))
        .manage(AppState::default())
        .manage(share::ShareState::default())
        .register_uri_scheme_protocol("mdleaf", |ctx, request| {
            let root = ctx
                .app_handle()
                .state::<AppState>()
                .current_root
                .lock()
                .ok()
                .and_then(|guard| guard.clone());
            doc::serve_asset(root.as_deref(), request)
        })
        .invoke_handler(tauri::generate_handler![
            open_document,
            document_mtime,
            list_markdown,
            read_asset_base64,
            open_external,
            print_window,
            open_local,
            save_html,
            pick_document,
            take_pending_path,
            share::start_share,
            share::stop_share,
            share::share_status,
            share::share_qr,
            share::default_share_root,
            share::share_config_read,
            share::share_config_write,
            share::pick_directory,
            share::autostart_set,
            share::autostart_get
        ])
        .setup(|app| {
            let args: Vec<String> = std::env::args().collect();
            if let Some(path) = doc::first_markdown_arg(&args) {
                // 冷启动时前端还没就绪，先暂存，由前端主动取走
                if let Ok(mut pending) = app.state::<AppState>().pending_path.lock() {
                    *pending = Some(path);
                }
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running mdLeaf");
}

pub fn is_markdown_path(path: &Path) -> bool {
    match path.extension().and_then(|ext| ext.to_str()) {
        Some(ext) => {
            let ext = ext.to_ascii_lowercase();
            matches!(ext.as_str(), "md" | "markdown" | "mdown" | "mkd" | "mdtext")
        }
        None => false,
    }
}
