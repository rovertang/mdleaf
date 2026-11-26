# 构建说明

## 通用依赖

- Node.js 22+、pnpm 11+（仓库已声明 `packageManager`，可用 `corepack enable` 后直接 `pnpm install`）
- Rust stable（rustup）
- 平台系统依赖见下

## Windows

1. 安装 Visual Studio 2022 Build Tools（C++ 工作负载）与 Rust；
2. 构建桌面端：
   ```powershell
   cd app
   pnpm install
   node tools/build.mjs
   node node_modules/@tauri-apps/cli/tauri.js build --bundles nsis
   ```
3. 构建组件化安装器（需要 NSIS 的 makensis，Tauri 缓存里自带）：
   ```powershell
   powershell -ExecutionPolicy Bypass -File installer\windows\build-installer.ps1
   ```
   产物：`output/mdLeaf_0.1.1_x64-components-setup.exe`

国内网络若 Tauri 下载 NSIS 超时，可手动把 `nsis-3.13.zip` 与 `nsis_tauri_utils.dll` 放进 `%LOCALAPPDATA%\tauri\NSIS`。

## Linux

```bash
sudo apt install libwebkit2gtk-4.1-dev build-essential curl wget file \
  libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev patchelf
cd app
pnpm install
node tools/build.mjs
node node_modules/@tauri-apps/cli/tauri.js build --bundles deb,appimage
```

或直接运行 `bash installer/linux/build-linux.sh`。

## macOS

需要 Xcode Command Line Tools（`sudo softwareupdate -i 'Command Line Tools for Xcode-16.4'` 或 `xcode-select --install`）、Rust、Node、pnpm。

```bash
cd app
pnpm install
node tools/build.mjs
node node_modules/@tauri-apps/cli/tauri.js build --target universal-apple-darwin --bundles app
```

> Tauri 的 DMG 脚本依赖 Finder AppleScript，在 SSH/无 GUI 会话下会超时（-1712）。
> 用 `hdiutil` 手工打包：
> ```bash
> STAGE=$(mktemp -d)
> cp -R app/src-tauri/target/universal-apple-darwin/release/bundle/macos/mdLeaf.app "$STAGE/"
> ln -sfn /Applications "$STAGE/Applications"
> hdiutil create -volname mdLeaf -srcfolder "$STAGE" -ov -format UDZO mdLeaf.dmg
> ```

Universal 需要先执行 `rustup target add x86_64-apple-darwin aarch64-apple-darwin`。

## CI

仓库根目录 `.github/workflows/build-mdleaf.yml` 提供三平台手动触发的构建工作流。

## 服务端

```bash
cd server
cargo build --release
# 产物 server/target/release/mdleaf-server
```

## 发布构建注意（避免泄漏构建机路径）

Rust 默认会把构建机上的绝对路径（如 `<用户目录>/.cargo/...`、`/home/<name>/...`）写进 panic 信息。
发布前建议加路径重映射：

```bash
export RUSTFLAGS="--remap-path-prefix=$HOME=/build --remap-path-prefix=$PWD=/src"
```

Windows PowerShell：

```powershell
$env:RUSTFLAGS = "--remap-path-prefix=$env:USERPROFILE=/build --remap-path-prefix=$PWD=/src"
```

Linux/macOS 的安装脚本已内置该处理；Windows 打包时请手动设置后再执行 `cargo build` / `tauri build`。
