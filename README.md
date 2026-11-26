# mdLeaf（墨叶）

轻量、离线、开源的 Markdown **阅读器** —— 桌面双击即读，也能一键变成局域网文件站。

> 只做「看」这件事：不做编辑、不做写作、不做笔记管理。编辑交给专业工具。

![浅色主题](docs/assets/preview-light.png)

## 特性

**桌面阅读器**

- 双击 `.md` 直接打开，单实例；命令行/拖放/文件关联都走同一条链路
- 自研 Markdown 解析与渲染核心（零第三方解析库；CommonMark 0.31.2 一致性 92.3%，GFM 90.1%）
- 大纲目录 + 滚动高亮、目录折叠、章节自动编号、代码块复制、Ctrl+F 查找（带入选中文字）、F5 重载、阅读位置按路径记忆
- 数学公式（KaTeX）与图表（Mermaid）本地内置、按需加载、跟随深浅主题；支持 `$...$`、`$$...$$`、`\(...\)`、`\[...\]`
- 图片与 Mermaid 图表点击全屏，支持滚轮缩放、拖拽平移
- 脚注、GFM 提示块（`> [!NOTE]`）、裸 URL/邮箱自动链接、任务列表、表格、`==高亮==`
- 本地图片通过 `mdleaf://` 协议安全加载（项目根内支持 `../` 相对路径）
- 文档内相对 `.md` 链接直接跳转；外链交给系统浏览器；本地 PDF / 附件交给系统默认程序
- 同目录 Markdown「文件」Tab，支持按名称/时间排序与自动刷新；外部修改自动重载
- 打印 / 导出 PDF：系统打印对话框自带「另存为 PDF」，打印样式只保留正文
- 导出单文件 HTML（图片与公式字体内嵌，离线可读）；全文/选区字数统计
- GBK / UTF-16 / UTF-8 BOM 自动识别
- 浅色/深色主题，紧凑排版，无广告、无账号、零联网

**局域网文件站（内置）**

- 桌面端「共享」面板：选目录、端口、访问密码，一键启动/停止，显示二维码
- 独立服务端 `mdleaf-serve`：单文件、零依赖，可部署在 Linux/Windows 服务器
- 只读、目录浏览、文件名搜索、图片/PDF/视频/音频预览、下载
- 目录与预览页可切换「标准 / 较宽」页宽；Markdown 阅读页可调正文字号（四档，偏好自动记住）
- 文本 / Markdown 在线预览上限 1 MB；二进制（zip / exe 等）与超大文件只显示下载卡片，避免大文件卡死页面
- 可选 Basic Auth；CSP、路径穿越防护、deny 列表
- Markdown 由浏览器端用同一套渲染核心渲染，与桌面体验一致

![深色主题](docs/assets/preview-dark.png)
![文件站](docs/assets/server-doc.png)

## 安装

| 平台 | 安装包 |
| --- | --- |
| Windows | 组件化安装器（可选：桌面 / 关联 .md / 共享组件 / 开机自启） |
| Linux | `.deb` 或 `AppImage` |
| macOS | Universal / arm64 / x64 `.dmg`（未签名，首次打开需右键「打开」） |

所有安装包与校验和见仓库 Releases 页面；历史版本记录见 [CHANGELOG.md](CHANGELOG.md)。

## 快速开始

### 桌面阅读

安装后双击任意 `.md` 文件即可。也可以：

```bash
mdleaf path/to/note.md
```

### 启动局域网共享

桌面端右上角「⇄」→ 选择目录 → 启动，把显示出来的地址或二维码给同事/手机。

### 服务端模式

```bash
mdleaf-serve --root /path/to/docs --port 8081
mdleaf-serve --root /path/to/docs --port 8081 --auth user:pass
mdleaf-serve --root /path/to/docs --port 8091 --base-path /mdleaf
mdleaf-serve --config /path/to/server.json
```

配置文件示例：

```json
{
  "root": "/path/to/docs",
  "host": "0.0.0.0",
  "port": 8081,
  "title": "我的文件站",
  "auth": { "enabled": false, "username": "reader", "password": "" },
  "deny": ["private"],
  "base_path": "/mdleaf"
}
```

默认地址：`http://<IP>:8081/`；`/v/<相对路径>` 阅读，`/b/<相对路径>` 浏览目录。
`base_path` 用于子目录反向代理：代理剥掉 `/mdleaf` 前缀后，通过 `X-Forwarded-Prefix: /mdleaf` 告诉服务真实前缀，前端生成的 API/静态资源地址会自动带上它。服务本身始终只监听根路径，直接访问 `http://<IP>:<端口>/mdleaf/` 不会命中。

Caddy 示例与上面的 `--base-path /mdleaf` 配合使用。代理在剥除前缀后，还需明确传入匹配的请求头。

```caddyfile
docs.example.com {
    redir /mdleaf /mdleaf/ 308
    handle_path /mdleaf/* {
        reverse_proxy 127.0.0.1:8091 {
            header_up X-Forwarded-Prefix /mdleaf
        }
    }
}
```

部署后确认页面中的 `window.__MDLEAF_SERVER__.base` 为 `/mdleaf`，并验证子目录跳转、刷新及文档阅读。直接访问服务端根路径时，该值为空。

### 配置与服务安装（新）

桌面「共享」面板与服务端现在共用同一份配置文件：

- Windows：`%APPDATA%\mdLeaf\config.json`
- macOS：`~/Library/Application Support/mdLeaf/config.json`
- Linux：`~/.config/mdleaf/config.json`

```bash
# 交互式生成配置（根目录、端口、标题、访问密码、屏蔽目录）
mdleaf-serve --init

# 用系统浏览器直接查看（默认只监听 127.0.0.1，可带一个文件）
mdleaf-serve --open
mdleaf-serve --open ~/notes/today.md

# 安装开机自启：Linux systemd / macOS launchd / Windows 当前用户
mdleaf-serve --install-service
mdleaf-serve --install-service --user   # Linux systemd --user

# 卸载自启
mdleaf-serve --uninstall-service
```

## 构建

需要 Node 22+、pnpm、Rust stable；桌面端另需各平台系统依赖。

```bash
cd app
pnpm install
node tools/build.mjs

# Windows（Tauri 官方 NSIS）
node node_modules/@tauri-apps/cli/tauri.js build --bundles nsis

# Linux
node node_modules/@tauri-apps/cli/tauri.js build --bundles deb,appimage

# macOS
node node_modules/@tauri-apps/cli/tauri.js build --bundles app,dmg
```

带组件选择的 Windows 安装器：

```powershell
powershell -ExecutionPolicy Bypass -File installer\windows\build-installer.ps1
```

服务端：

```bash
cd server
cargo build --release
```

更多见 [docs/BUILD.md](docs/BUILD.md)。

## 架构

```
app/
  src/core/       零依赖渲染核心：解析器 / 渲染器 / 高亮 / 主题 / 大纲
  src/app/        阅读器 UI、文件 Tab、全屏查看、HTML 导出、字数统计、文件站模式、共享面板、安全清洗
  src-tauri/      Tauri 桌面壳（文件关联、单实例、mdleaf:// 协议、共享服务）
server/           mdleaf-serve：单文件局域网文件站（axum），内嵌前端资源
installer/        Windows 组件安装器、Linux、macOS 构建脚本
docs/             设计文档与截图
```

设计取舍见 [docs/DESIGN.md](docs/DESIGN.md)。

## 已知限制

- macOS 包未签名、未公证，首次打开需右键「打开」
- 只读：不支持上传、编辑、删除
- 不做全文搜索（文件名搜索 + 浏览器内 Ctrl+F 已够用）
- 不做编辑、历史版本、多标签、脑图：这些功能会显著增重，且与「只读阅读器」定位冲突
- 外部修改自动刷新：桌面端轮询文件 mtime，文件站通过 HEAD + ETag 检测；也可随时按 F5 重载

## 许可

[MIT](LICENSE)
