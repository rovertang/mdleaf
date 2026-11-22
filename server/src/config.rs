// 统一配置文件：桌面「共享」面板与服务端 mdleaf-serve 共用同一份 config.json。

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

pub const DEFAULT_TITLE: &str = "mdLeaf 文件站";
pub const DEFAULT_PORT: u16 = 8081;
pub const DEFAULT_HOST: &str = "0.0.0.0";

#[derive(Clone, Debug, Serialize, Deserialize, Default)]
pub struct AuthConfig {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default)]
    pub username: String,
    #[serde(default)]
    pub password: String,
}

#[derive(Clone, Debug, Serialize, Deserialize, Default)]
pub struct FileConfig {
    #[serde(default)]
    pub root: Option<String>,
    #[serde(default)]
    pub host: Option<String>,
    #[serde(default)]
    pub port: Option<u16>,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub auth: Option<AuthConfig>,
    #[serde(default)]
    pub deny: Vec<String>,
    /// 反向代理子路径前缀（如 `/mdleaf`），由代理通过 X-Forwarded-Prefix 传入；服务本身始终在根路径。
    #[serde(default)]
    pub base_path: Option<String>,
    #[serde(default)]
    pub autostart: Option<bool>,
}

impl FileConfig {
    pub fn auth_pair(&self) -> Option<(String, String)> {
        let auth = self.auth.as_ref()?;
        if auth.enabled && !auth.username.is_empty() {
            Some((auth.username.clone(), auth.password.clone()))
        } else {
            None
        }
    }

    pub fn resolved_root(&self) -> PathBuf {
        self.root
            .clone()
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from("."))
    }

    pub fn resolved_port(&self) -> u16 {
        self.port.unwrap_or(DEFAULT_PORT)
    }

    pub fn resolved_title(&self) -> String {
        self.title.clone().unwrap_or_else(|| DEFAULT_TITLE.to_string())
    }
}

/// 平台配置目录：
/// - Windows: `%APPDATA%\mdLeaf`
/// - macOS:   `~/Library/Application Support/mdLeaf`
/// - Linux:   `$XDG_CONFIG_HOME/mdleaf`（默认 `~/.config/mdleaf`）
pub fn config_dir() -> Option<PathBuf> {
    if cfg!(windows) {
        std::env::var_os("APPDATA").map(|base| PathBuf::from(base).join("mdLeaf"))
    } else if cfg!(target_os = "macos") {
        std::env::var_os("HOME")
            .map(|home| PathBuf::from(home).join("Library").join("Application Support").join("mdLeaf"))
    } else {
        std::env::var_os("XDG_CONFIG_HOME")
            .map(PathBuf::from)
            .or_else(|| std::env::var_os("HOME").map(|home| PathBuf::from(home).join(".config")))
            .map(|base| base.join("mdleaf"))
    }
}

pub fn config_path() -> PathBuf {
    config_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("config.json")
}

fn legacy_candidates(base: &Path) -> Vec<PathBuf> {
    let mut list = vec![
        base.join("config.json"),
        base.join("share.json"),
        base.join("server.json"),
    ];
    // 旧版 Linux 桌面端用的是大写目录名 mdLeaf
    if let Some(parent) = base.parent() {
        list.push(parent.join("mdLeaf").join("share.json"));
    }
    // 旧版 macOS 配置在 ~/.config 下
    if cfg!(target_os = "macos") {
        if let Some(home) = std::env::var_os("HOME") {
            let legacy = PathBuf::from(home).join(".config");
            list.push(legacy.join("mdLeaf").join("share.json"));
            list.push(legacy.join("mdleaf").join("server.json"));
        }
    }
    list
}

/// 读取配置。显式传入路径时只读该文件；否则依次尝试新配置与旧版配置并做迁移。
pub fn load_file_config(path: Option<&Path>) -> FileConfig {
    let candidates = match path {
        Some(file) => vec![file.to_path_buf()],
        None => config_dir()
            .map(|base| legacy_candidates(&base))
            .unwrap_or_else(|| vec![PathBuf::from("config.json")]),
    };
    for file in candidates {
        if !file.exists() {
            continue;
        }
        match std::fs::read_to_string(&file) {
            Ok(text) => match serde_json::from_str::<FileConfig>(&text) {
                Ok(cfg) => return cfg,
                Err(new_err) => {
                    // 尝试旧版桌面 share.json 结构
                    if let Ok(old) = serde_json::from_str::<LegacyShareConfig>(&text) {
                        return old.into();
                    }
                    eprintln!("配置文件解析失败 ({}): {new_err}", file.display());
                }
            },
            Err(err) => eprintln!("配置文件读取失败 ({}): {err}", file.display()),
        }
    }
    FileConfig::default()
}

pub fn save_file_config(config: &FileConfig) -> Result<(), String> {
    save_file_config_to(&config_path(), config)
}

pub fn save_file_config_to(path: &Path, config: &FileConfig) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|err| err.to_string())?;
    }
    let text = serde_json::to_string_pretty(config).map_err(|err| err.to_string())?;
    std::fs::write(path, text).map_err(|err| err.to_string())
}

#[derive(Debug, Deserialize)]
struct LegacyShareConfig {
    #[serde(default)]
    root: String,
    #[serde(default)]
    port: u16,
    #[serde(default)]
    title: String,
    #[serde(default)]
    auth_enabled: bool,
    #[serde(default)]
    auth_user: String,
    #[serde(default)]
    auth_password: String,
    #[serde(default)]
    autostart: bool,
}

impl From<LegacyShareConfig> for FileConfig {
    fn from(old: LegacyShareConfig) -> Self {
        FileConfig {
            root: if old.root.is_empty() { None } else { Some(old.root) },
            host: None,
            port: if old.port == 0 { None } else { Some(old.port) },
            title: if old.title.is_empty() { None } else { Some(old.title) },
            auth: Some(AuthConfig {
                enabled: old.auth_enabled,
                username: old.auth_user,
                password: old.auth_password,
            }),
            deny: Vec::new(),
            base_path: None,
            autostart: Some(old.autostart),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn legacy_share_config_converts() {
        let text = r#"{"root":"/tmp/docs","port":9000,"title":"T","auth_enabled":true,"auth_user":"u","auth_password":"p","autostart":true}"#;
        let old: LegacyShareConfig = serde_json::from_str(text).unwrap();
        let cfg: FileConfig = old.into();
        assert_eq!(cfg.root.as_deref(), Some("/tmp/docs"));
        assert_eq!(cfg.port, Some(9000));
        assert_eq!(cfg.auth_pair(), Some(("u".to_string(), "p".to_string())));
        assert_eq!(cfg.autostart, Some(true));
    }

    #[test]
    fn auth_disabled_has_no_pair() {
        let cfg = FileConfig {
            auth: Some(AuthConfig {
                enabled: false,
                username: "u".into(),
                password: "p".into(),
            }),
            ..Default::default()
        };
        assert!(cfg.auth_pair().is_none());
    }
}
