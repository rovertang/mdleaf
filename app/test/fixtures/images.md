# 图片

## 基础用法

![mdLeaf 图标](./assets/logo.svg)

![带标题的截图](./assets/screenshot.png "设置面板")

## 尺寸与对齐（内嵌 HTML）

<p align="center">
  <img src="./assets/hero.png" alt="首屏" width="640" />
</p>

<img src="./assets/inline.png" alt="行内图片" height="24" />

## 远程图片

![远程](https://example.com/remote.png "远程图片")

## 失效与异常

![相对路径找不到](../missing/nope.png)

![绝对路径](/static/bg.jpg)

图片也可以出现在链接里：[![图标](./assets/icon.png)](https://example.com/)

## 从旧文档复制过来的 HTML 片段

下面这些是真实文档里常见的复制粘贴产物，渲染时必须按配置决定是否放行：

<img src="x" onerror="alert('xss')" />

<script>alert('xss')</script>

<iframe src="https://evil.example/embed"></iframe>

<div onclick="steal()">点我</div>

---

安全说明：`allowHtml: false` 时上述标签必须整体转义为文本，输出中不得出现可执行的 `<script>`。
