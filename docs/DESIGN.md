# 设计说明

## 定位

mdLeaf 是一个**只读**的 Markdown 阅读器，两种形态：

1. 桌面应用：双击 `.md` 即读，零配置、全离线；
2. 局域网文件站：把本机/服务器目录通过浏览器分享给同网段的同事或手机。

明确不做：编辑、写作、笔记管理、云同步、账号体系。编辑交给专业编辑器。

## 视觉与品牌

- 定位是“安静的阅读器”：界面低对比、少装饰，正文优先。
- 品牌色为墨绿（浅色 `#16794f`，深色 `#5cc98f`），用于链接、焦点、主按钮和目录当前项；其余界面保持中性灰阶。
- 侧栏分「大纲 / 文件」两个 Tab：大纲支持折叠与章节编号，文件 Tab 只列同目录 Markdown，避免引入多标签的复杂度。
- 右下角状态条显示渲染信息，左下角字数浮标显示全文/选区字数；图片与图表用全屏查看器缩放，不额外增加工具栏。
- 图标使用内联 SVG（`app/src/app/icons.ts`），不引入图标字体或组件库。
- 全部颜色走 `app/src/core/theme/light.css` 的语义变量，`<html data-theme>` 在浅色/深色间切换；打印样式单独兜底。
- 不引入 Pico 等 classless 框架：现有 `.content` / `.hud` / `.mdleaf-*` 选择器会覆盖其元素级规则，反而形成补丁式样式；引入还会带来两套主题变量、额外的排版回归和中文行高/打印细节的维护成本。需要约束时优先补语义变量，而不是加一层框架。

## 架构

```
app/src/core（TS，零运行时依赖）
  ast.ts / parser/      自研块级 + 行内解析器
  render/html.ts        AST -> HTML，带 data-src 源映射
  highlight/            自研 tokenizer（15+ 语言）
  theme/                CSS 变量主题
  outline.ts            大纲树

app/src/app（浏览器/WebView UI）
  main.ts               启动、文件加载、桌面/浏览器/文件站三种模式
  server-mode.ts        文件站模式：目录浏览、预览、搜索、ETag 自动刷新
  share-panel.ts        桌面端共享控制台（进程内启停服务）
  file-tab.ts           桌面端同目录 Markdown「文件」Tab
  viewer.ts             图片 / Mermaid 全屏查看器（缩放、平移）
  export-html.ts        导出单文件 HTML（内联 CSS / 图片 / 公式字体）
  word-count.ts         全文与选区字数统计
  rich-content.ts       KaTeX / Mermaid 按需加载
  sanitize.ts           渲染结果白名单清洗

app/src-tauri（Rust）
  文件关联 / 单实例 / mdleaf:// 本地资源协议 / 编码识别 / 共享状态

server（Rust，axum）
  /api/list /api/search /api/config /api/health
  /raw/*（Range）/ 目录 SPA / 内嵌前端资源
  只读、路径穿越防护、deny 列表、CSP、gzip/br
```

## 关键决策

| 决策 | 理由 |
| --- | --- |
| 自研解析器/渲染器 | 体积可控、无第三方解析依赖；CommonMark 一致性 92.3% 够用 |
| 在线版客户端渲染 | 与桌面共用一套渲染核心，体验一致；服务端只做文件服务，单文件部署 |
| 不做编辑 / 历史版本 | 编辑器需要缓存、冲突处理、撤销栈；历史版本还会引入 SQLite、快照与 diff，与轻量只读定位冲突 |
| 不做多标签 | 多标签要管理每标签的渲染、滚动、目录、查找状态；用「文件 Tab + 阅读位置记忆」覆盖大部分场景 |
| 不做脑图 | 布局与交互成本高，日常阅读频率低 |
| 不做全文搜索 | 文件名搜索 + 浏览器 Ctrl+F 已覆盖主要场景 |
| 提供单文件 HTML 导出 | 阅读器的自然分享出口：不依赖对方安装工具，离线可读 |
| 打印 / PDF 复用系统对话框 | WebView 原生打印即可「另存为 PDF」，不引入 PDF 生成库；分页由系统打印引擎控制 |
| 数学用 KaTeX、图表用 Mermaid | 这两个引擎自研不现实；本地托管、按需加载、主题联动 |
| 只读 + 可选 Basic Auth | 局域网默认免密；需要时可加密码 |
| NSIS 组件安装 | 用户按需选择桌面/共享/自启 |

## 安全边界

- 原始 HTML 默认清洗（标签/属性白名单），阻断 `javascript:` 等危险协议
- 自定义协议只允许读取项目根（`.git` 等标记 / 常见 assets 父目录）内的文件；`mdleaf://` 用 query 传原始相对路径，避免浏览器把 `..` 规范化掉
- 外链只允许 http(s)/mailto/tel，交给系统浏览器；本地附件必须位于项目根内
- 服务端拒绝 `..` 与越界符号链接；deny 目录在列表/直链/搜索中都不可见
- 服务端仅响应 GET/HEAD；CSP、nosniff、Referrer-Policy；`/raw/*` 返回 ETag 供自动刷新

## 已知限制

- macOS 包未签名（需 Apple Developer ID 才能无警告分发）
- 只读；不支持上传/删除
- 大文档（数 MB）为整篇渲染，未做虚拟化
- 外部修改自动刷新：桌面端轮询文件 mtime，文件站通过 HEAD + ETag 检测
- 导出单文件 HTML 会把本地图片和 KaTeX 字体内嵌，含公式的文档导出体积会明显增大
- 打印 / PDF 的纸张、页边距与分页由系统打印对话框控制，应用只负责提供干净的打印样式

## 配置

桌面共享面板与服务端共用 `config.json`（Windows `%APPDATA%\mdLeaf`，macOS `~/Library/Application Support/mdLeaf`，Linux `~/.config/mdleaf`）。字段包括根目录、监听地址/端口、标题、Basic Auth、deny 列表与自启标记；旧版 `share.json` / `server.json` 会在首次读取时自动迁移。服务端通过 `--init` 生成配置，`--install-service` 安装 systemd / launchd / 当前用户自启。