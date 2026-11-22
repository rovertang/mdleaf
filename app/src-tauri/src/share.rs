// 桌面端「局域网共享」：进程内启动 mdleaf-server，管理状态、二维码、配置与开机自启。

use std::net::UdpSocket;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tokio::sync::oneshot;

#[derive(Default)]
pub struct ShareState {
    inner: Mutex<Option<RunningShare>>,
}

struct RunningShare {
    info: ShareInfo,
    stop: Option<oneshot::Sender<()>>,
}

#[derive(Clone, Debug, Serialize)]
pub struct ShareInfo {
    pub url: String,
    pub lan_url: String,
    pub port: u16,
    pub root: String,
    pub auth: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ShareConfig {
    #[serde(default)]
    pub root: String,
    #[serde(default = "default_port")]
    pub port: u16,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub auth_enabled: bool,
    #[serde(default)]
    pub auth_user: String,
    #[serde(default)]
    pub auth_password: String,
    #[serde(default)]
    pub autostart: bool,
}

fn default_port() -> u16 {
    8081
}

impl Default for ShareConfig {
    fn default() -> Self {
        Self {
            root: String::new(),
            port: 8081,
            title: "mdLeaf 文件站".to_string(),
            auth_enabled: false,
            auth_user: String::new(),
            auth_password: String::new(),
            autostart: false,
        }
    }
}

fn lan_ipv4() -> Option<String> {
    let socket = UdpSocket::bind("0.0.0.0:0").ok()?;
    socket.connect("8.8.8.8:80").ok()?;
    Some(socket.local_addr().ok()?.ip().to_string())
}

#[tauri::command]
pub fn share_config_read() -> Result<ShareConfig, String> {
    let config = mdleaf_server::load_file_config(None);
    let auth = config.auth.clone().unwrap_or_default();
    Ok(ShareConfig {
        root: config.root.unwrap_or_default(),
        port: config.port.unwrap_or(mdleaf_server::DEFAULT_PORT),
        title: config
            .title
            .unwrap_or_else(|| mdleaf_server::DEFAULT_TITLE.to_string()),
        auth_enabled: auth.enabled,
        auth_user: auth.username,
        auth_password: auth.password,
        autostart: config.autostart.unwrap_or(false),
    })
}

#[tauri::command]
pub fn share_config_write(config: ShareConfig) -> Result<(), String> {
    let mut file = mdleaf_server::load_file_config(None);
    file.root = Some(config.root);
    file.port = Some(config.port);
    file.title = Some(config.title);
    file.auth = Some(mdleaf_server::AuthConfig {
        enabled: config.auth_enabled && !config.auth_user.is_empty(),
        username: config.auth_user,
        password: config.auth_password,
    });
    file.autostart = Some(config.autostart);
    mdleaf_server::save_file_config(&file)
}

#[tauri::command]
pub async fn start_share(
    state: tauri::State<'_, ShareState>,
    root: String,
    port: u16,
    title: String,
    auth_user: Option<String>,
    auth_password: Option<String>,
) -> Result<ShareInfo, String> {
    if let Ok(guard) = state.inner.lock() {
        if let Some(current) = guard.as_ref() {
            return Ok(current.info.clone());
        }
    }

    let root_path = PathBuf::from(&root);
    if !root_path.is_dir() {
        return Err(format!("目录不存在：{root}"));
    }

    let auth = match (auth_user.filter(|user| !user.is_empty()), auth_password) {
        (Some(user), Some(password)) => Some((user, password)),
        _ => None,
    };
    let config = mdleaf_server::Config {
        root: root_path.clone(),
        host: "0.0.0.0".to_string(),
        port,
        title,
        auth: auth.clone(),
        deny: Vec::new(),
        base_path: String::new(),
        quiet: true,
    };

    let (stop_tx, stop_rx) = oneshot::channel::<()>();
    std::thread::spawn(move || {
        let runtime = match tokio::runtime::Builder::new_multi_thread().enable_all().build() {
            Ok(runtime) => runtime,
            Err(_) => return,
        };
        let _ = runtime.block_on(mdleaf_server::serve(config, async move {
            let _ = stop_rx.await;
        }));
    });

    let mut ready = false;
    for _ in 0..60 {
        if std::net::TcpStream::connect(("127.0.0.1", port)).is_ok() {
            ready = true;
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    if !ready {
        return Err(format!("端口 {port} 启动失败（可能被占用）"));
    }

    let lan = lan_ipv4();
    let info = ShareInfo {
        url: format!("http://127.0.0.1:{port}/"),
        lan_url: lan
            .map(|ip| format!("http://{ip}:{port}/"))
            .unwrap_or_else(|| format!("http://127.0.0.1:{port}/")),
        port,
        root,
        auth: auth.is_some(),
    };

    if let Ok(mut guard) = state.inner.lock() {
        *guard = Some(RunningShare {
            info: info.clone(),
            stop: Some(stop_tx),
        });
    }
    Ok(info)
}

#[tauri::command]
pub fn stop_share(state: tauri::State<'_, ShareState>) -> Result<(), String> {
    let mut guard = state.inner.lock().map_err(|_| "状态锁失败")?;
    if let Some(mut running) = guard.take() {
        if let Some(stop) = running.stop.take() {
            let _ = stop.send(());
        }
    }
    Ok(())
}

#[tauri::command]
pub fn share_status(state: tauri::State<'_, ShareState>) -> Option<ShareInfo> {
    state
        .inner
        .lock()
        .ok()
        .and_then(|guard| guard.as_ref().map(|running| running.info.clone()))
}

#[tauri::command]
pub fn share_qr(text: String) -> Result<String, String> {
    use qrcode::render::svg;
    let code = qrcode::QrCode::new(text.as_bytes()).map_err(|err| err.to_string())?;
    Ok(code
        .render::<svg::Color>()
        .min_dimensions(180, 180)
        .dark_color(svg::Color("#1f2328"))
        .light_color(svg::Color("#ffffff"))
        .build())
}

/// 首次运行时用于预填共享目录（用户主目录）。
#[tauri::command]
pub fn default_share_root() -> String {
    std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(|path| path.to_string_lossy().to_string())
        .unwrap_or_default()
}

#[tauri::command]
pub async fn pick_directory() -> Option<String> {
    rfd::AsyncFileDialog::new()
        .pick_folder()
        .await
        .map(|folder| folder.path().to_string_lossy().to_string())
}

#[cfg(windows)]
fn serve_exe_candidates() -> Vec<PathBuf> {
    let mut candidates = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join("mdleaf-serve.exe"));
            candidates.push(dir.join("resources").join("mdleaf-serve.exe"));
        }
    }
    if let Some(path) = std::env::var_os("MDLEAF_SERVE_EXE") {
        candidates.push(PathBuf::from(path));
    }
    candidates
}

#[cfg(windows)]
fn find_serve_exe() -> Option<PathBuf> {
    serve_exe_candidates().into_iter().find(|path| path.is_file())
}

#[cfg(windows)]
#[tauri::command]
pub fn autostart_set(
    enabled: bool,
    root: String,
    port: u16,
    auth: Option<String>,
) -> Result<(), String> {
    use winreg::enums::HKEY_CURRENT_USER;
    use winreg::RegKey;

    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let (key, _) = hkcu
        .create_subkey(r"Software\Microsoft\Windows\CurrentVersion\Run")
        .map_err(|err| err.to_string())?;

    if enabled {
        let exe = find_serve_exe()
            .ok_or_else(|| "未找到 mdleaf-serve.exe，请先安装「共享组件」".to_string())?;

        // 先把当前面板配置写入统一 config.json，自启命令只引用配置文件
        let mut file = mdleaf_server::load_file_config(None);
        file.root = Some(root);
        file.port = Some(port);
        if let Some(raw) = auth.filter(|value| !value.is_empty()) {
            if let Some((user, password)) = raw.split_once(':') {
                file.auth = Some(mdleaf_server::AuthConfig {
                    enabled: !user.is_empty(),
                    username: user.to_string(),
                    password: password.to_string(),
                });
            }
        }
        mdleaf_server::save_file_config(&file)?;

        let cfg = mdleaf_server::config_path();
        let command = format!("\"{}\" --config \"{}\" --quiet", exe.display(), cfg.display());
        key.set_value("mdLeafShare", &command)
            .map_err(|err| err.to_string())?;
    } else {
        let _ = key.delete_value("mdLeafShare");
    }
    Ok(())
}

#[cfg(not(windows))]
#[tauri::command]
pub fn autostart_set(
    _enabled: bool,
    _root: String,
    _port: u16,
    _auth: Option<String>,
) -> Result<(), String> {
    Err("当前平台暂不支持一键开机自启".to_string())
}

#[cfg(windows)]
#[tauri::command]
pub fn autostart_get() -> bool {
    use winreg::enums::HKEY_CURRENT_USER;
    use winreg::RegKey;
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    hkcu.open_subkey(r"Software\Microsoft\Windows\CurrentVersion\Run")
        .ok()
        .and_then(|key| key.get_value::<String, _>("mdLeafShare").ok())
        .is_some()
}

#[cfg(not(windows))]
#[tauri::command]
pub fn autostart_get() -> bool {
    false
}
