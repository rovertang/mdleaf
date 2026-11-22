# 第三方组件

mdLeaf 自身代码以 MIT 许可发布。以下第三方组件随应用分发，遵循各自许可：

| 组件 | 用途 | 许可 | 位置 |
| --- | --- | --- | --- |
| KaTeX | 数学公式渲染 | MIT | `app/public/vendor/katex/`（含字体，SIL OFL） |
| Mermaid | 图表渲染 | MIT | `app/public/vendor/mermaid/mermaid.min.js` |
| Tauri | 桌面壳 | Apache-2.0 / MIT | 构建依赖 |
| axum / tokio / tower-http / rust-embed 等 | 服务端 | MIT / Apache-2.0 | Cargo 依赖 |

KaTeX 字体文件使用 SIL Open Font License；分发时请保留 `app/public/vendor/katex/` 内的
许可证声明与字体文件。
