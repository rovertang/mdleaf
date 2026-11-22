use std::collections::BTreeSet;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::time::Duration;

use clap::Parser;
use mdleaf_server::{
    config_path, load_file_config, save_file_config_to, serve, AuthConfig, Config, FileConfig,
    DEFAULT_HOST, DEFAULT_PORT, DEFAULT_TITLE,
};
use percent_encoding::{utf8_percent_encode, NON_ALPHANUMERIC};

#[derive(Parser, Debug)]
#[command(name = "mdleaf-serve", version, about = "mdLeaf LAN share server")]
struct Cli {
    /// 要分享的根目录（默认当前目录）
    #[arg(long)]
    root: Option<String>,
    /// 监听地址，默认 0.0.0.0（--open 模式下默认 127.0.0.1）
    #[arg(long)]
    host: Option<String>,
    /// 监听端口，默认 8081
    #[arg(long)]
    port: Option<u16>,
    /// 站点标题
    #[arg(long)]
    title: Option<String>,
    /// 开启 Basic Auth：user:pass
    #[arg(long)]
    auth: Option<String>,
    /// 屏蔽目录（可重复，相对根目录）
    #[arg(long)]
    deny: Vec<String>,
    /// 反向代理子路径前缀（如 /mdleaf），需由代理传入 X-Forwarded-Prefix；服务本身始终在根路径
    #[arg(long)]
    base_path: Option<String>,
    /// 配置文件路径（默认使用统一 config.json）
    #[arg(long)]
    config: Option<String>,
    /// 交互式生成配置文件后退出
    #[arg(long)]
    init: bool,
    /// 启动并用系统浏览器打开（可带一个文件路径）
    #[arg(long, num_args = 0..=1, default_missing_value = "", value_name = "FILE")]
    open: Option<String>,
    /// 安装开机自启（Windows 当前用户 / Linux systemd / macOS launchd）
    #[arg(long)]
    install_service: bool,
    /// 卸载开机自启
    #[arg(long)]
    uninstall_service: bool,
    /// 配合 --install-service：安装为当前用户服务（Linux systemd --user）
    #[arg(long)]
    user: bool,
    /// 打印最终配置后退出
    #[arg(long, hide = true)]
    print_config: bool,
    /// 不打印启动日志（供守护进程/桌面端调用）
    #[arg(long)]
    quiet: bool,
}

#[tokio::main]
async fn main() {
    let cli = Cli::parse();
    let cfg_file = cli
        .config
        .as_deref()
        .map(PathBuf::from)
        .unwrap_or_else(config_path);

    if cli.init {
        run_init(&cfg_file);
        return;
    }

    let file_cfg = load_file_config(cli.config.as_deref().map(Path::new));
    let host_explicit = cli.host.is_some() || file_cfg.host.is_some();

    let root = cli
        .root
        .clone()
        .or(file_cfg.root.clone())
        .unwrap_or_else(|| ".".to_string());
    let mut host = cli
        .host
        .clone()
        .or(file_cfg.host.clone())
        .unwrap_or_else(|| DEFAULT_HOST.to_string());
    let port = cli.port.or(file_cfg.port).unwrap_or(DEFAULT_PORT);
    let title = cli
        .title
        .clone()
        .or(file_cfg.title.clone())
        .unwrap_or_else(|| DEFAULT_TITLE.to_string());
    let base_path = cli
        .base_path
        .clone()
        .or(file_cfg.base_path.clone())
        .unwrap_or_default();

    let auth = match (&cli.auth, file_cfg.auth_pair()) {
        (Some(raw), _) => parse_auth(raw),
        (None, pair) => pair,
    };

    let mut deny: BTreeSet<String> = file_cfg.deny.iter().cloned().collect();
    for item in &cli.deny {
        deny.insert(item.clone());
    }

    if cli.install_service || cli.uninstall_service {
        if !cfg_file.exists() {
            eprintln!(
                "未找到配置文件 {}，请先运行：mdleaf-serve --init",
                cfg_file.display()
            );
            std::process::exit(2);
        }
        let result = if cli.install_service {
            install_service(&cfg_file, cli.user)
        } else {
            uninstall_service(cli.user)
        };
        if let Err(err) = result {
            eprintln!("{err}");
            std::process::exit(2);
        }
        return;
    }

    // --open：本地浏览器查看模式，默认只监听回环地址
    if cli.open.is_some() && !host_explicit {
        host = "127.0.0.1".to_string();
    }

    let config = Config {
        root: PathBuf::from(root),
        host,
        port,
        title,
        auth,
        deny: deny.into_iter().collect(),
        base_path,
        quiet: cli.quiet,
    };

    if cli.print_config {
        println!(
            "{}",
            serde_json::to_string_pretty(&serde_json::json!({
                "root": config.root,
                "host": config.host,
                "port": config.port,
                "title": config.title,
                "auth": config.auth.is_some(),
                "deny": config.deny,
                "base_path": config.base_path,
                "config": cfg_file.display().to_string(),
                "version": env!("CARGO_PKG_VERSION"),
            }))
            .unwrap()
        );
        return;
    }

    if let Some(file) = &cli.open {
        let url = build_url(&config, file);
        println!("mdLeaf · {url}");
        spawn_browser(url, port);
    }

    if let Err(err) = serve(config, shutdown_signal()).await {
        eprintln!("{err}");
        std::process::exit(2);
    }
}

async fn shutdown_signal() {
    let _ = tokio::signal::ctrl_c().await;
}

fn parse_auth(raw: &str) -> Option<(String, String)> {
    raw.split_once(':')
        .map(|(user, pass)| (user.to_string(), pass.to_string()))
        .filter(|(user, _)| !user.is_empty())
}

fn prompt(label: &str, default: &str) -> String {
    if default.is_empty() {
        print!("{label}: ");
    } else {
        print!("{label} [{default}]: ");
    }
    let _ = io::stdout().flush();
    let mut line = String::new();
    if io::stdin().read_line(&mut line).is_err() {
        return default.to_string();
    }
    let value = line.trim().to_string();
    if value.is_empty() {
        default.to_string()
    } else {
        value
    }
}

fn run_init(path: &Path) {
    println!("mdLeaf 服务端配置向导（直接回车使用默认值）");
    let cwd = std::env::current_dir()
        .map(|dir| dir.display().to_string())
        .unwrap_or_else(|_| ".".to_string());
    let root = prompt("根目录", &cwd);
    let host = prompt("监听地址", DEFAULT_HOST);
    let port = prompt("端口", &DEFAULT_PORT.to_string())
        .parse::<u16>()
        .unwrap_or(DEFAULT_PORT);
    let title = prompt("站点标题", DEFAULT_TITLE);
    let auth_enabled = matches!(
        prompt("启用访问密码? (y/N)", "n").to_ascii_lowercase().as_str(),
        "y" | "yes"
    );
    let (username, password) = if auth_enabled {
        (prompt("用户名", "reader"), prompt("密码", ""))
    } else {
        (String::new(), String::new())
    };
    let deny = prompt("屏蔽目录（逗号分隔，可空）", "")
        .split(',')
        .map(str::trim)
        .filter(|item| !item.is_empty())
        .map(str::to_string)
        .collect::<Vec<_>>();
    let base_path = prompt("反向代理子路径前缀（可空，如 /mdleaf）", "")
        .trim()
        .to_string();

    let config = FileConfig {
        root: Some(root),
        host: Some(host),
        port: Some(port),
        title: Some(title),
        auth: Some(AuthConfig {
            enabled: auth_enabled && !username.is_empty(),
            username,
            password,
        }),
        deny,
        base_path: if base_path.is_empty() { None } else { Some(base_path) },
        autostart: None,
    };

    match save_file_config_to(path, &config) {
        Ok(()) => {
            println!("\n已写入：{}", path.display());
            println!("启动：mdleaf-serve --config \"{}\"", path.display());
            println!("后台运行：mdleaf-serve --config \"{}\" --install-service", path.display());
        }
        Err(err) => eprintln!("写入失败：{err}"),
    }
}

fn build_url(config: &Config, file: &str) -> String {
    let display_host = match config.host.as_str() {
        "0.0.0.0" | "::" | "" => "127.0.0.1",
        other => other,
    };
    if file.is_empty() {
        return format!("http://{display_host}:{}/", config.port);
    }
    let path = PathBuf::from(file);
    let root = std::fs::canonicalize(&config.root).unwrap_or_else(|_| config.root.clone());
    let absolute = std::fs::canonicalize(&path).unwrap_or(path.clone());
    let relative = absolute
        .strip_prefix(&root)
        .map(|item| item.to_string_lossy().replace('\\', "/"))
        .unwrap_or_else(|_| file.replace('\\', "/"));
    let relative = relative.trim_start_matches('/');
    let route = if absolute.is_dir() { "b" } else { "v" };
    let encoded = relative
        .split('/')
        .map(|segment| utf8_percent_encode(segment, NON_ALPHANUMERIC).to_string())
        .collect::<Vec<_>>()
        .join("/");
    format!("http://{display_host}:{}/{route}/{encoded}", config.port)
}

fn spawn_browser(url: String, port: u16) {
    std::thread::spawn(move || {
        for _ in 0..100 {
            if std::net::TcpStream::connect(("127.0.0.1", port)).is_ok() {
                break;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        if !open_url(&url) {
            eprintln!("未能自动打开浏览器，请手动访问：{url}");
        }
    });
}

#[cfg(windows)]
fn open_url(url: &str) -> bool {
    std::process::Command::new("cmd")
        .args(["/C", "start", "", url])
        .spawn()
        .is_ok()
}

#[cfg(target_os = "macos")]
fn open_url(url: &str) -> bool {
    std::process::Command::new("open").arg(url).spawn().is_ok()
}

#[cfg(all(unix, not(target_os = "macos")))]
fn open_url(url: &str) -> bool {
    if let Ok(browser) = std::env::var("BROWSER") {
        for command in browser.split(':') {
            if !command.is_empty() && std::process::Command::new(command).arg(url).spawn().is_ok() {
                return true;
            }
        }
    }
    std::process::Command::new("xdg-open").arg(url).spawn().is_ok()
}

#[cfg(any(windows, target_os = "linux"))]
fn service_command(config: &Path) -> String {
    let exe = std::env::current_exe()
        .map(|path| path.display().to_string())
        .unwrap_or_else(|_| "mdleaf-serve".to_string());
    format!(
        "\"{exe}\" --config \"{}\" --quiet",
        config.display()
    )
}

#[cfg(target_os = "linux")]
fn install_service(config: &Path, user: bool) -> Result<(), String> {
    let unit = format!(
        "[Unit]\nDescription=mdLeaf file station\nAfter=network.target\n\n[Service]\nType=simple\nExecStart={}\nRestart=on-failure\n\n[Install]\nWantedBy={}\n",
        service_command(config),
        if user { "default.target" } else { "multi-user.target" }
    );
    let path = if user {
        let home = std::env::var_os("HOME").ok_or("HOME 未设置")?;
        PathBuf::from(home)
            .join(".config")
            .join("systemd")
            .join("user")
            .join("mdleaf-serve.service")
    } else {
        PathBuf::from("/etc/systemd/system/mdleaf-serve.service")
    };
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    match std::fs::write(&path, &unit) {
        Ok(()) => {
            println!("已写入 {}", path.display());
            if user {
                println!("systemctl --user daemon-reload");
                println!("systemctl --user enable --now mdleaf-serve.service");
            } else {
                println!("sudo systemctl daemon-reload");
                println!("sudo systemctl enable --now mdleaf-serve.service");
            }
        }
        Err(err) => {
            println!("无权限写入 {}（{err}）。请手动执行：", path.display());
            println!("\nsudo tee {} >/dev/null <<'EOF'\n{}EOF", path.display(), unit);
            println!("sudo systemctl daemon-reload");
            println!("sudo systemctl enable --now mdleaf-serve.service");
        }
    }
    Ok(())
}

#[cfg(windows)]
fn install_service(config: &Path, _user: bool) -> Result<(), String> {
    let command = service_command(config);
    let status = std::process::Command::new("reg")
        .args([
            "add",
            r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run",
            "/v",
            "mdLeafShare",
            "/t",
            "REG_SZ",
            "/d",
            &command,
            "/f",
        ])
        .status()
        .map_err(|err| err.to_string())?;
    if status.success() {
        println!("已设置当前用户开机自启：{command}");
        Ok(())
    } else {
        Err("写入注册表失败".to_string())
    }
}

#[cfg(target_os = "macos")]
fn install_service(config: &Path, _user: bool) -> Result<(), String> {
    let home = std::env::var_os("HOME").ok_or("HOME 未设置")?;
    let path = PathBuf::from(home)
        .join("Library")
        .join("LaunchAgents")
        .join("cn.mdleaf.serve.plist");
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|err| err.to_string())?;
    }
    let exe = std::env::current_exe().map_err(|err| err.to_string())?;
    let plist = format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>cn.mdleaf.serve</string>
  <key>ProgramArguments</key>
  <array>
    <string>{}</string>
    <string>--config</string>
    <string>{}</string>
    <string>--quiet</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
</dict>
</plist>
"#,
        exe.display(),
        config.display()
    );
    std::fs::write(&path, plist).map_err(|err| err.to_string())?;
    println!("已写入 {}", path.display());
    println!("launchctl load -w \"{}\"", path.display());
    Ok(())
}

#[cfg(not(any(target_os = "linux", windows, target_os = "macos")))]
fn install_service(_config: &Path, _user: bool) -> Result<(), String> {
    Err("当前平台暂不支持安装服务".to_string())
}

#[cfg(target_os = "linux")]
fn uninstall_service(user: bool) -> Result<(), String> {
    let path = if user {
        let home = std::env::var_os("HOME").ok_or("HOME 未设置")?;
        PathBuf::from(home)
            .join(".config")
            .join("systemd")
            .join("user")
            .join("mdleaf-serve.service")
    } else {
        PathBuf::from("/etc/systemd/system/mdleaf-serve.service")
    };
    match std::fs::remove_file(&path) {
        Ok(()) => {
            println!("已删除 {}", path.display());
            if user {
                println!("systemctl --user disable --now mdleaf-serve.service");
            } else {
                println!("sudo systemctl disable --now mdleaf-serve.service");
            }
        }
        Err(err) => println!(
            "无法删除 {}（{err}）。请手动执行：sudo rm -f {}",
            path.display(),
            path.display()
        ),
    }
    Ok(())
}

#[cfg(windows)]
fn uninstall_service(_user: bool) -> Result<(), String> {
    let status = std::process::Command::new("reg")
        .args([
            "delete",
            r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run",
            "/v",
            "mdLeafShare",
            "/f",
        ])
        .status()
        .map_err(|err| err.to_string())?;
    if status.success() {
        println!("已移除当前用户开机自启");
        Ok(())
    } else {
        println!("注册表中没有 mdLeafShare 自启项");
        Ok(())
    }
}

#[cfg(target_os = "macos")]
fn uninstall_service(_user: bool) -> Result<(), String> {
    let home = std::env::var_os("HOME").ok_or("HOME 未设置")?;
    let path = PathBuf::from(home)
        .join("Library")
        .join("LaunchAgents")
        .join("cn.mdleaf.serve.plist");
    let _ = std::process::Command::new("launchctl")
        .args(["unload", "-w"])
        .arg(&path)
        .status();
    match std::fs::remove_file(&path) {
        Ok(()) => println!("已删除 {}", path.display()),
        Err(err) => println!("无法删除 {}：{err}", path.display()),
    }
    Ok(())
}

#[cfg(not(any(target_os = "linux", windows, target_os = "macos")))]
fn uninstall_service(_user: bool) -> Result<(), String> {
    Err("当前平台暂不支持".to_string())
}
