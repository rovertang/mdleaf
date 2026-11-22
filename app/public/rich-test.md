# 公式与图表测试

行内公式 $E = mc^2$，以及 $\int_0^1 x^2 dx = \frac{1}{3}$。

## 块级公式

$$
\sum_{i=1}^{n} i = \frac{n(n+1)}{2}
$$

## Mermaid 流程图

```mermaid
flowchart LR
    A[办公电脑] --> B{局域网}
    B --> C[文件站]
    B --> D[桌面阅读器]
    C --> E[浏览器阅读]
```

## Mermaid 时序图

```mermaid
sequenceDiagram
    participant U as 用户
    participant S as 文件站
    U->>S: GET /api/list
    S-->>U: JSON
    U->>S: GET /raw/report.md
    S-->>U: Markdown
```
