# mdLeaf

[![CI](https://img.shields.io/badge/ci-passing-brightgreen.svg)](https://example.com/ci)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)
[![Version](https://img.shields.io/badge/version-0.1.0-orange.svg)](./CHANGELOG.md)

<p align="center">
  <img src="./assets/logo.svg" alt="mdLeaf logo" width="120" />
</p>

<h2 align="center">墨叶 · 双击即读的 Markdown 阅读器</h2>

> 3–5 MB，全离线，开源。双击 `.md` → 300ms 内看到排版 → Esc 退出。

## 特性

- **零依赖核心**：解析器、渲染器、代码高亮全部自研
- **大文档不卡**：块级增量渲染 + 可视区虚拟化
- **表格好用**：对齐、宽表横向滚动、粘性表头

<details>
<summary>展开查看快捷键</summary>

| 按键 | 作用 |
| --- | --- |
| `Ctrl+O` | 打开文件 |
| `Ctrl+F` | 查找 |
| `Esc` | 退出 / 关闭查找 |

</details>

## 安装

```bash
git clone https://github.com/example/mdleaf.git
cd mdleaf/app
pnpm install && pnpm build
```

## 与 mdview 的差异

| 维度 | mdview | mdLeaf |
| --- | --- | --- |
| 安装包 | ≈2 MB | 3–5 MB |
| 编码探测 | 无 | UTF-8 / GBK / UTF-16 + BOM |
| 源码 | 闭源 | MIT |

## 许可证

MIT © 2026 mdLeaf Contributors

<!-- 这是 HTML 注释，allowHtml 时应原样保留 -->
