# 安装包构建

三种平台的打包脚本与说明：

| 平台 | 脚本 | 产物 |
| --- | --- | --- |
| Windows | `windows/build-installer.ps1`（组件勾选，NSIS） | `output/mdLeaf_0.1.0_x64-components-setup.exe` |
| Linux | `linux/build-linux.sh`（deb + AppImage） | `output/linux/*.deb`、`*.AppImage` |
| macOS | `macos/build-macos.sh`（x64 / arm64 / universal） | `output/macos/*.dmg` |

## 前置条件

- Windows：Visual Studio 2022 Build Tools、Rust、Node/pnpm；makensis（Tauri 缓存或单独安装）
- Linux：webkit2gtk-4.1-dev 等依赖、Rust、Node/pnpm
- macOS：Xcode Command Line Tools、Rust（含 x86_64/aarch64 target）、Node/pnpm

## 发布资产收集

```powershell
powershell -ExecutionPolicy Bypass -File installer\release.ps1
```

会把各平台产物复制到 `release/v0.1.0/` 并生成 `SHA256SUMS`，可直接上传到 GitHub Release。

## 注意

- macOS 的 Tauri DMG 脚本依赖 Finder AppleScript，SSH 下会超时；脚本已改为 `hdiutil` 打包。
- macOS 产物默认未签名；对外分发建议配置 Apple Developer ID 与 notarization。
- Linux 与 macOS 构建脚本会把对应平台的服务端二进制放进 `app/src-tauri/resources/mdleaf-serve`，避免把 Windows 的 exe 打进包里。
