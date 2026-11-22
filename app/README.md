# mdLeaf app（桌面 + 前端）

这是 mdLeaf 的 Tauri 桌面端与共享渲染核心。

## 开发

```bash
pnpm install
node tools/build.mjs          # tsc 编译 src → dist，并复制页面/主题/字体
node tools/dev.mjs            # 本地预览 http://127.0.0.1:5178
```

## 测试

```bash
node --test test/parser.test.mjs test/highlight.test.mjs test/fixture.test.mjs
node --test test/spec.test.mjs      # CommonMark/GFM 一致性（会重写 test/report）
node tools/smoke.mjs                # 浏览器冒烟测试（CDP + Edge）
```

## 桌面端

```bash
node node_modules/@tauri-apps/cli/tauri.js dev
node node_modules/@tauri-apps/cli/tauri.js build --bundles nsis
```

桌面端会内嵌 `../server` 作为「局域网共享」的服务实现；打包前构建脚本会把
`mdleaf-serve` 放到 `src-tauri/resources/`，由 Tauri bundle 带上。

## 目录

```
src/core/        零依赖核心：AST / 解析器 / 渲染器 / 高亮 / 主题 / 大纲
src/app/         阅读器 UI、文件站模式、文件 Tab、全屏查看器、HTML 导出、字数统计、安全清洗
src-tauri/       Tauri 壳（文件关联、单实例、mdleaf://、共享服务、自启）
public/          页面壳、示例文档、KaTeX/Mermaid 本地资源
test/            单元测试、真实文档 fixtures、一致性语料
tools/           构建、开发服务器、冒烟测试、真机验证脚本
```
