import assert from 'node:assert/strict';
import test from 'node:test';
import { assignOutlineNumbers, buildOutline, parse, renderToHtml } from '../dist/core/index.js';

const render = (md, options = {}) => renderToHtml(parse(md), options);
const html = (md, options = {}) => render(md, options);

test('ATX 标题：层级、id 与 span', () => {
  const doc = parse('# 你好 World\n\n## Hello `code`\n');
  const first = doc.children[0];
  assert.equal(first.type, 'heading');
  assert.equal(first.depth, 1);
  assert.equal(first.id, '你好-world');
  assert.equal(first.span.start, 0);
  assert.equal(first.span.end, 10);
  assert.equal(doc.children[1].type, 'heading');
  assert.equal(doc.children[1].depth, 2);
  assert.equal(html('# Hi'), '<h1 id="hi" data-src="0:4">Hi</h1>');
});

test('Setext 标题', () => {
  const doc = parse('标题一\n===\n\n标题二\n---\n');
  assert.equal(doc.children[0].type, 'heading');
  assert.equal(doc.children[0].depth, 1);
  assert.equal(doc.children[1].depth, 2);
});

test('段落与行内样式', () => {
  const out = html('*em* **strong** ~~del~~ ==mark== `code`');
  assert.match(out, /<em>em<\/em>/);
  assert.match(out, /<strong>strong<\/strong>/);
  assert.match(out, /<del>del<\/del>/);
  assert.match(out, /<mark>mark<\/mark>/);
  assert.match(out, /<code class="inline-code">code<\/code>/);
});

test('代码段内的 * 不解析为强调', () => {
  const out = html('`a*b*c`');
  assert.match(out, /<code class="inline-code">a\*b\*c<\/code>/);
  assert.doesNotMatch(out, /<em>/);
});

test('链接、图片与标题', () => {
  const out = html('[text](https://example.com "T") ![alt](/pic.png "P")');
  assert.match(out, /<a class="md-link" href="https:\/\/example.com" title="T">text<\/a>/);
  assert.match(out, /<img class="md-image" src="\/pic.png" alt="alt" title="P"/);
});

test('自动链接与实体', () => {
  const out = html('<https://a.com> &amp; &lt;');
  assert.match(out, /href="https:\/\/a.com"/);
  assert.match(out, /&amp; &lt;/);
});

test('嵌套列表与任务列表', () => {
  const doc = parse('- a\n  - b\n- [x] done\n- [ ] todo\n');
  const list = doc.children[0];
  assert.equal(list.type, 'list');
  assert.equal(list.children.length, 3);
  assert.equal(list.children[0].children.length, 2, '第一项应包含段落与嵌套列表');
  assert.equal(list.children[1].task, true);
  assert.equal(list.children[2].task, false);
  const out = html('- [x] done');
  assert.match(out, /class="task-checkbox" disabled checked/);
});

test('有序列表起始值', () => {
  const out = html('3. three\n4. four');
  assert.match(out, /<ol start="3"/);
});

test('引用块可嵌套', () => {
  const doc = parse('> quoted\n> > deep\n');
  assert.equal(doc.children[0].type, 'blockquote');
  const inner = doc.children[0].children[1];
  assert.equal(inner.type, 'blockquote');
});

test('围栏代码块语言与内容', () => {
  const doc = parse('```js\nconsole.log(1)\n```\n');
  const code = doc.children[0];
  assert.equal(code.type, 'code');
  assert.equal(code.lang, 'js');
  assert.equal(code.value, 'console.log(1)\n');
  const out = html('```js\nconst a = 1;\n```');
  assert.match(out, /<pre class="code-block" data-src="[\d:]+"><code class="language-js">/);
});

test('表格对齐', () => {
  const doc = parse('| a | b | c |\n| :- | :-: | -: |\n| 1 | 2 | 3 |\n');
  const table = doc.children[0];
  assert.equal(table.type, 'table');
  assert.deepEqual(table.align, ['left', 'center', 'right']);
  assert.equal(table.rows.length, 1);
  const out = html('| a | b |\n| :- | -: |\n| 1 | 2 |');
  assert.match(out, /style="text-align:left"/);
  assert.match(out, /style="text-align:right"/);
});

test('分隔线', () => {
  assert.match(html('---'), /<hr/);
});

test('HTML 默认转义，allowHtml 放行', () => {
  const escaped = html('<div class="x">hi</div>');
  assert.match(escaped, /&lt;div/);
  const allowed = html('<div class="x">hi</div>', { allowHtml: true });
  assert.match(allowed, /<div class="x">hi<\/div>/);
});

test('数学公式（行内与块级）', () => {
  assert.match(html('公式 $x^2$ 结束'), /class="math-inline"/);
  const doc = parse('$$\ny = x\n$$\n');
  assert.equal(doc.children[0].type, 'math');
  assert.equal(doc.children[0].value, 'y = x');
});

test('硬换行', () => {
  const out = html('a  \nb');
  assert.match(out, /a<br \/>/);
});

test('大纲层级', () => {
  const outline = buildOutline(parse('# A\n\n## B\n\n# C\n'));
  assert.equal(outline.length, 2);
  assert.equal(outline[0].text, 'A');
  assert.equal(outline[0].children.length, 1);
  assert.equal(outline[0].children[0].text, 'B');
});

test('源映射 span 指向真实源码', () => {
  const source = '# Title\n\nparagraph text\n';
  const doc = parse(source);
  for (const block of doc.children) {
    const slice = source.slice(block.span.start, block.span.end);
    assert.ok(slice.length > 0, 'span 不应为空');
  }
  assert.equal(source.slice(doc.children[1].span.start, doc.children[1].span.end), 'paragraph text');
});

test('CRLF 换行', () => {
  const doc = parse('# Hi\r\n\r\ntext\r\n');
  assert.equal(doc.children[0].type, 'heading');
  assert.equal(doc.children[1].type, 'paragraph');
});

test('脚注：引用、编号与文末定义', () => {
  const out = html('脚注[^1] 与复用[^1]。\n\n[^1]: 脚注内容\n');
  assert.match(out, /<sup class="footnote-ref" id="fnref-1"><a href="#fn-1"[^>]*>1<\/a><\/sup>/);
  assert.match(out, /<section class="footnotes"/);
  assert.match(out, /<li id="fn-1">/);
  assert.match(out, /脚注内容/);
  assert.match(out, /footnote-backref/);
  // 不应再被误解析成链接
  assert.doesNotMatch(out, /href="脚注内容"/);
});

test('GFM 提示块', () => {
  const out = html('> [!NOTE]\n> 提示正文\n\n> [!WARNING]\n> 警告正文');
  assert.match(out, /class="md-alert md-alert-note"/);
  assert.match(out, /md-alert-title">提示/);
  assert.match(out, /class="md-alert md-alert-warning"/);
  assert.match(out, /警告正文/);
});

test('括号数学定界符', () => {
  assert.match(html('行内 \\(x^2\\) 结束'), /class="math-inline"[\s\S]*x\^2/);
  assert.match(html('\\[\ny = x\n\\]'), /class="math-block"[\s\S]*y = x/);
  // CommonMark 的 `\[not a link]` 不应被当成公式或打断段落
  const out = html('a\n\\[not a link](/foo)');
  assert.doesNotMatch(out, /math-inline/);
  assert.match(out, /\[not a link\]\(\/foo\)/);
});

test('裸 URL 自动链接默认关闭，显式开启后生效', () => {
  assert.doesNotMatch(html('访问 https://example.com'), /href="https:\/\/example.com"/);
  const on = renderToHtml(parse('访问 https://example.com 和 www.test.com 以及 me@example.com', { autolinks: true }));
  assert.match(on, /href="https:\/\/example.com"/);
  assert.match(on, /href="http:\/\/www.test.com"/);
  assert.match(on, /href="mailto:me@example.com"/);
});

test('章节编号：单 h1 不编号', () => {
  const outline = buildOutline(parse('# 总标题\n\n## A\n\n### A1\n\n## B\n'));
  const numbers = assignOutlineNumbers(outline);
  assert.equal(numbers.get(outline[0].id), undefined);
  assert.equal(numbers.get(outline[0].children[0].id), '1');
  assert.equal(numbers.get(outline[0].children[0].children[0].id), '1.1');
  assert.equal(numbers.get(outline[0].children[1].id), '2');
});

test('章节编号：多个 h1 从 1 开始', () => {
  const outline = buildOutline(parse('# A\n\n## A1\n\n# B\n'));
  const numbers = assignOutlineNumbers(outline);
  assert.equal(numbers.get(outline[0].id), '1');
  assert.equal(numbers.get(outline[0].children[0].id), '1.1');
  assert.equal(numbers.get(outline[1].id), '2');
});
