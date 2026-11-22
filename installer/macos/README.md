# macOS 构建说明

macOS 产物无法从 Windows 交叉编译（需要 Xcode 工具链与 macOS SDK）。在 Intel Mac 或 Apple Silicon Mac 上均可构建；Universal 包需要两种 target。

## 前置条件

```bash
xcode-select --install        # 或：sudo softwareupdate -i 'Command Line Tools for Xcode-16.4'
curl https://sh.rustup.rs -sSf | sh
npm i -g pnpm
```

## 构建

```bash
bash installer/macos/build-macos.sh
```

脚本会：

1. 构建 macOS 服务端二进制并放入 `app/src-tauri/resources/mdleaf-serve`；
2. 添加 `x86_64-apple-darwin` 与 `aarch64-apple-darwin` target；
3. 分别构建 x64、arm64、universal 三个 `.app`；
4. 用 `hdiutil` 生成 `.dmg`，放在 `output/macos/`。

## 已知问题

- **Tauri 自带 DMG 脚本依赖 Finder AppleScript**，在 SSH/无 GUI 会话下会报 `AppleEvent 已超时 (-1712)`；本脚本改用 `hdiutil` 打包。
- 产物**未签名、未公证**：首次打开需右键「打开」，或到「系统设置 → 隐私与安全性」点「仍要打开」。对外分发建议配置 Apple Developer ID 与 notarization。
- Universal 包体积约为单架构的两倍；只需单一架构时可直接构建 arm64 或 x64。
