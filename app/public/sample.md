# mdLeaf 示例文档

这是一个用来检查渲染效果的示例，覆盖常见 Markdown 语法。支持 **粗体**、*斜体*、~~删除线~~、==高亮== 与 `行内代码`。

## 列表

- 无序列表
- 嵌套列表
  - 第二层
  - 第二层 B
- [x] 已完成的任务
- [ ] 未完成的任务

1. 有序列表
2. 第二项
3. 第三项

## 表格

| 能力 | 支持 |
| :--- | :---: |
| 双击打开 | ✅ |
| 数学公式 | KaTeX |
| Mermaid | ✅ |
| 只读 | ✅ |

## 代码

```js
function greet(name) {
  const message = `Hello, ${name}!`;
  console.log(message);
  return message;
}
```

```python
def fib(n: int) -> int:
    return n if n < 2 else fib(n - 1) + fib(n - 2)
```

## 引用与公式

> 只读场景也可以很安静。
>
> 引用里还能嵌套 **样式**。

行内公式 $E = mc^2$，块级公式：

$$
\int_0^1 x^2 dx = \frac{1}{3}
$$

## Mermaid 占位

```mermaid
graph TD
  A[双击 .md] --> B{解析}
  B --> C[渲染]
  C --> D[阅读]
```

## 链接与图片

- [GitHub](https://github.com)
- [相对链接示例](./sample.md)

![占位图](data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='640' height='120'><rect width='640' height='120' fill='%23eaeef2'/><text x='320' y='68' font-size='20' text-anchor='middle' fill='%2357606a'>mdLeaf</text></svg>)

---

## 结尾

如果这些内容都能正确显示，说明解析与渲染的主干已经跑通。
