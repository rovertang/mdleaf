# 数学公式与 Mermaid 图

## 行内公式

质能方程 $E = mc^2$ 是最有名的公式；欧拉恒等式 $e^{i\pi} + 1 = 0$ 常被称为最美公式。

行内公式里的下标 $a_1, a_2, \dots, a_n$ 与分数 $\frac{1}{2}$ 都应原样保留。

## 块级公式

$$
\int_{-\infty}^{\infty} e^{-x^2}\,\mathrm{d}x = \sqrt{\pi}
$$

$$
\begin{aligned}
\nabla \cdot \mathbf{E} &= \frac{\rho}{\varepsilon_0} \\
\nabla \cdot \mathbf{B} &= 0 \\
\nabla \times \mathbf{E} &= -\frac{\partial \mathbf{B}}{\partial t}
\end{aligned}
$$

## 用 math 代码块写公式

```math
P(A \mid B) = \frac{P(B \mid A)\,P(A)}{P(B)}
```

## Mermaid

```mermaid
graph TD
  A[用户双击 .md] --> B{编码探测}
  B -->|UTF-8| C[parse]
  B -->|GBK| D[转码后 parse]
  C --> E[renderToHtml]
  D --> E
  E --> F[DOM 渲染]
  F --> G[大纲 / 源映射]
```

```mermaid
sequenceDiagram
  participant U as 用户
  participant W as WebView
  participant R as Rust 侧
  U->>W: 打开文件
  W->>R: 读取字节
  R-->>W: UTF-8 文本
  W->>W: parse + render
```

## 不是公式的美元符号

一本书卖 $5，另一本卖 $10，合计 $15，这里不应出现公式。
价格区间 $5–$10 也不应触发公式解析。

## 公式与其他行内标记混排

- **加粗里的公式**：$\alpha + \beta$
- *斜体里的公式*：$\gamma$
- `行内代码里的 $x$ 保持字面`
