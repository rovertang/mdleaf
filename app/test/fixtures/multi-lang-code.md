# 多语言代码块

一个阅读器至少要能正确高亮下面这些语言，且不破坏缩进与制表符。

## Bash

```bash
#!/usr/bin/env bash
set -euo pipefail

readonly ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
for file in "$ROOT"/docs/*.md; do
  printf '%s\n' "处理 ${file##*/}"
done
```

## JavaScript

```js
export function parse(source, options = {}) {
  const resolved = { gfm: true, math: true, ...options };
  if (typeof source !== 'string') throw new TypeError('source must be a string');
  return { type: 'document', children: [], options: resolved };
}
```

## TypeScript

```ts
interface OutlineItem {
  readonly text: string;
  depth: number;
  children: OutlineItem[];
}

export const flatten = (items: readonly OutlineItem[]): OutlineItem[] =>
  items.flatMap((item) => [item, ...flatten(item.children)]);
```

## Python

```python
from dataclasses import dataclass

@dataclass(frozen=True)
class Block:
    kind: str
    start: int
    end: int

    def __post_init__(self) -> None:
        if self.end < self.start:
            raise ValueError(f"bad span: {self.start}:{self.end}")
```

## Rust

```rust
pub fn render(blocks: &[Block]) -> String {
    let mut out = String::with_capacity(blocks.len() * 64);
    for block in blocks {
        out.push_str(&block.html());
        out.push('\n');
    }
    out
}
```

## Go

```go
package main

import "fmt"

func main() {
	items := []string{"a", "b"}
	for i, item := range items {
		fmt.Printf("%d: %s\n", i, item)
	}
}
```

## SQL

```sql
SELECT section, count(*) AS total,
       round(100.0 * sum(passed) / count(*), 1) AS rate
FROM conformance
WHERE suite = 'commonmark'
GROUP BY section
ORDER BY rate ASC;
```

## JSON

```json
{
  "name": "mdleaf",
  "version": "0.1.0",
  "private": true,
  "scripts": { "build": "node tools/build.mjs" }
}
```

## 无语言标记

```
plain text, no highlighting
  indented line keeps two spaces
	tab-indented line keeps a tab
```

## 行内代码

行内 `const x = 1`、`npm run build`、`a|b`、`<div>` 都不应被当作标记解析。
