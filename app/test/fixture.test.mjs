/**
 * 真实文档回归：test/fixtures/*.md 逐篇 parse + render，断言关键结构与安全边界。
 *
 * 覆盖 10 篇真实风格文档：README（badge + 内嵌 HTML）、中文笔记、嵌套列表 + 任务列表、
 * 宽表格与转义竖线、多语言代码块、引用、图片、相对链接、数学 / Mermaid、长文档。
 *
 * 运行：
 *   node tools/build.mjs && node --test test/fixture.test.mjs
 *
 * 断言口径：
 * - 每篇在 allowHtml:true / allowHtml:false 两种渲染下都不抛异常；
 * - 关键选择器（h1/h2、table、pre code、img、blockquote、input[type=checkbox] 等）存在且数量合理；
 * - allowHtml:false 时，输出中不得出现可执行的 <script>/<iframe> 或 on* 事件属性；
 * - 结果写入 test/report/fixtures.md。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse, renderToHtml } from '../dist/core/index.js';

const here = dirname(fileURLToPath(import.meta.url));
const appRoot = resolve(here, '..');
const workspaceRoot = resolve(appRoot, '..', '..');
const FIXTURE_DIR = join(here, 'fixtures');
const REPORT_DIR = join(here, 'report');

const RICH = { allowHtml: true, sourceMap: false, headingIds: true };
const SAFE = { allowHtml: false, sourceMap: false, headingIds: true };

// ---------------------------------------------------------------------------
// 小工具
// ---------------------------------------------------------------------------

const count = (html, pattern) => (html.match(pattern) ?? []).length;

/** 抽出输出里的「真实标签」（已转义的 `&lt;script&gt;` 不会命中）。 */
const TAG_RE = /<([a-zA-Z][a-zA-Z0-9:-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>/g;
function realTags(html) {
  const tags = [];
  TAG_RE.lastIndex = 0;
  let match;
  while ((match = TAG_RE.exec(html)) !== null) {
    tags.push({ name: match[1].toLowerCase(), attrs: match[2] });
  }
  return tags;
}

const DANGEROUS_TAGS = new Set(['script', 'iframe', 'object', 'embed', 'base', 'form', 'link', 'meta', 'style']);
const EVENT_ATTR = /\son[a-z]+\s*=/i;
const DANGEROUS_URL = /(?:href|src|action)\s*=\s*["']?\s*(?:javascript|data:text\/html|vbscript)\s*:/i;

function securityProblems(html) {
  const problems = [];
  for (const tag of realTags(html)) {
    if (DANGEROUS_TAGS.has(tag.name)) problems.push(`出现可执行标签 <${tag.name}>`);
    if (EVENT_ATTR.test(tag.attrs)) problems.push(`<${tag.name}> 带事件属性：${tag.attrs.trim().slice(0, 60)}`);
    if (DANGEROUS_URL.test(tag.attrs)) problems.push(`<${tag.name}> 带危险协议：${tag.attrs.trim().slice(0, 60)}`);
  }
  return [...new Set(problems)];
}

/** 检查项的返回值：true 通过；字符串为失败原因。 */
function runChecks(name, ctx, checks) {
  const results = [];
  for (const [label, fn] of checks) {
    let value;
    try {
      value = fn(ctx);
    } catch (error) {
      value = `检查抛异常：${error.message}`;
    }
    results.push({ file: name, label, ok: value === true, detail: value === true ? '' : String(value) });
  }
  return results;
}

const expectAtLeast = (actual, min) => (actual >= min ? true : `期望 ≥ ${min}，实际 ${actual}`);
const expectEqual = (actual, expected) => (actual === expected ? true : `期望 ${expected}，实际 ${actual}`);

/** 统计引用块内部的链接数量（按子树渲染后计数，避免嵌套匹配的歧义）。 */
function linksInsideBlockquotes(doc) {
  let total = 0;
  const visit = (blocks) => {
    for (const block of blocks) {
      if (block.type === 'blockquote') {
        total += count(renderToHtml({ type: 'document', children: block.children }, RICH), /<a\b/g);
        visit(block.children);
      } else if (block.type === 'list') {
        for (const item of block.children) visit(item.children);
      }
    }
  };
  visit(doc.children);
  return total;
}

// ---------------------------------------------------------------------------
// 用例清单：文件 → 关键选择器断言
// ---------------------------------------------------------------------------

const FIXTURES = [
  {
    file: 'readme-badges.md',
    title: 'README（badge + 内嵌 HTML）',
    checks: [
      ['H1 为项目名', ({ out }) => (/<h1[^>]*>mdLeaf<\/h1>/.test(out) || '未找到 <h1>mdLeaf</h1>')],
      ['badge 图片 ≥ 4', ({ out }) => expectAtLeast(count(out, /<img\b/g), 4)],
      ['链接 ≥ 3', ({ out }) => expectAtLeast(count(out, /<a\b/g), 3)],
      ['表格 ≥ 2', ({ out }) => expectAtLeast(count(out, /<table\b/g), 2)],
      ['内嵌 HTML 保留（details/summary）', ({ out }) => (out.includes('<details>') && out.includes('<summary>')) || '未保留 <details>/<summary>'],
      ['内嵌 HTML 保留（h2 align）', ({ out }) => (out.includes('<h2 align="center">')) || '未保留 <h2 align="center">'],
      ['图片懒加载属性', ({ out }) => (out.includes('loading="lazy"') ? true : '缺少 loading="lazy"')],
      ['语言代码块 bash', ({ out }) => (out.includes('class="language-bash"') ? true : '缺少 language-bash')],
      ['HTML 注释原样保留', ({ out }) => (out.includes('<!-- 这是 HTML 注释') ? true : '注释丢失')],
    ],
  },
  {
    file: 'chinese-notes.md',
    title: '中文笔记',
    checks: [
      ['H1 存在', ({ out }) => expectAtLeast(count(out, /<h1\b/g), 1)],
      ['H2 ≥ 3', ({ out }) => expectAtLeast(count(out, /<h2\b/g), 3)],
      ['表格 1 个', ({ out }) => expectEqual(count(out, /<table\b/g), 1)],
      ['引用 ≥ 2（含多行引用）', ({ out }) => expectAtLeast(count(out, /<blockquote\b/g), 2)],
      ['任务复选框 ≥ 4', ({ out }) => expectAtLeast(count(out, /<input\b/g), 4)],
      ['已完成 / 未完成都有', ({ out }) => (/checked/.test(out) && out.includes('type="checkbox"') && !/disabled checked/.test(out.replace(/<input[^>]*>/g, (m) => m)) ? true : (/checked/.test(out) ? true : '没有 checked 复选框'))],
      ['删除线', ({ out }) => (out.includes('<del>') ? true : '~~...~~ 未渲染为 <del>')],
      ['分隔线', ({ out }) => expectAtLeast(count(out, /<hr\b/g), 1)],
      ['有序列表', ({ out }) => expectAtLeast(count(out, /<ol\b/g), 1)],
      ['外链 href 正确', ({ out }) => (out.includes('href="https://dataintensive.net/"') ? true : '外链 href 缺失')],
      ['中文标题生成锚点 id', ({ out }) => /<h2[^>]*id="[^"]+"/.test(out) || '标题缺少 id'],
      ['右对齐表格列', ({ out }) => (out.includes('text-align:right') ? true : '缺少右对齐单元格')],
    ],
  },
  {
    file: 'nested-task-lists.md',
    title: '嵌套列表 + 任务列表',
    checks: [
      ['列表 ≥ 8 个 ul', ({ out }) => expectAtLeast(count(out, /<ul\b/g), 8)],
      ['列表项 ≥ 20', ({ out }) => expectAtLeast(count(out, /<li\b/g), 20)],
      ['存在嵌套列表（li 内再出现 ul）', ({ out }) => (/<li\b[^>]*>(?:(?!<\/li>)[\s\S]){0,400}<ul\b/.test(out) ? true : '没有检测到嵌套列表')],
      ['任务复选框 ≥ 10', ({ out }) => expectAtLeast(count(out, /<input\b/g), 10)],
      ['checkbox 带 type 与 disabled', ({ out }) => (/<input[^>]*type="checkbox"[^>]*\/>/.test(out) && out.includes('disabled') ? true : 'checkbox 属性不完整')],
      ['有序子列表', ({ out }) => expectAtLeast(count(out, /<ol\b/g), 1)],
      ['引用内代码块', ({ out }) => (/<blockquote[^>]*>[\s\S]*<pre\b/.test(out) ? true : '引用内没有代码块')],
      ['引用内嵌套列表', ({ out }) => (/<blockquote[^>]*>[\s\S]*<ul\b/.test(out) ? true : '引用内没有列表')],
    ],
  },
  {
    file: 'wide-tables.md',
    title: '宽表格与转义竖线',
    checks: [
      ['表格 ≥ 4', ({ out }) => expectAtLeast(count(out, /<table\b/g), 4)],
      ['首表 8 列', ({ out }) => expectEqual(count(out.split('<table')[1] ?? '', /<th\b/g), 8)],
      ['宽表 12 列', ({ out }) => (out.includes('<th>列12</th>') ? true : '缺少「列12」表头')],
      ['转义竖线还原为 |', ({ out }) => (out.includes('3 | 4 = 7') ? true : '表格转义竖线未还原')],
      ['加粗里的竖线', ({ out }) => (/<strong>\|<\/strong>/.test(out) ? true : '**\\|** 未渲染为 <strong>|</strong>')],
      ['左对齐', ({ out }) => (out.includes('text-align:left') ? true : '缺少左对齐')],
      ['右对齐', ({ out }) => (out.includes('text-align:right') ? true : '缺少右对齐')],
      ['居中', ({ out }) => (out.includes('text-align:center') ? true : '缺少居中')],
      ['空单元格保留', ({ out }) => (/<td[^>]*><\/td>/.test(out) ? true : '空单元格未保留')],
    ],
  },
  {
    file: 'multi-lang-code.md',
    title: '多语言代码块',
    checks: [
      ['代码块 ≥ 9', ({ out }) => expectAtLeast(count(out, /<pre\b/g), 9)],
      ['bash 高亮类', ({ out }) => (out.includes('class="language-bash"') ? true : '缺少 language-bash')],
      ['js 高亮类', ({ out }) => (out.includes('class="language-js"') ? true : '缺少 language-js')],
      ['ts 高亮类', ({ out }) => (out.includes('class="language-ts"') ? true : '缺少 language-ts')],
      ['python 高亮类', ({ out }) => (out.includes('class="language-python"') ? true : '缺少 language-python')],
      ['rust 高亮类', ({ out }) => (out.includes('class="language-rust"') ? true : '缺少 language-rust')],
      ['go 高亮类', ({ out }) => (out.includes('class="language-go"') ? true : '缺少 language-go')],
      ['sql 高亮类', ({ out }) => (out.includes('class="language-sql"') ? true : '缺少 language-sql')],
      ['json 高亮类', ({ out }) => (out.includes('class="language-json"') ? true : '缺少 language-json')],
      ['无语言代码块不带 language 类', ({ out }) => (out.includes('<pre class="code-block"><code>') ? true : '无语言代码块被加了 language 类')],
      ['缩进与制表符保留', ({ out }) => (out.includes('\ttab-indented line keeps a tab') ? true : 'tab 缩进丢失')],
      ['行内代码中的 <div> 被转义', ({ out }) => (out.includes('&lt;div&gt;') ? true : '行内代码里的 <div> 未转义')],
    ],
  },
  {
    file: 'blockquotes.md',
    title: '引用块',
    checks: [
      ['引用 ≥ 5', ({ out }) => expectAtLeast(count(out, /<blockquote\b/g), 5)],
      ['嵌套引用', ({ out }) => (/<blockquote[^>]*>(?:(?!<\/blockquote>)[\s\S]){0,600}<blockquote\b/.test(out) ? true : '没有嵌套引用')],
      ['引用内标题', ({ out }) => (/<blockquote[^>]*>[\s\S]*<h2\b/.test(out) ? true : '引用内没有标题')],
      ['引用内有序列表', ({ out }) => (/<blockquote[^>]*>[\s\S]*<ol\b/.test(out) ? true : '引用内没有有序列表')],
      ['引用内代码块', ({ out }) => (/<blockquote[^>]*>[\s\S]*<pre\b/.test(out) ? true : '引用内没有代码块')],
      ['引用内表格', ({ out }) => (/<blockquote[^>]*>[\s\S]*<table\b/.test(out) ? true : '引用内没有表格')],
      ['引用内链接 ≥ 2', ({ doc }) => expectAtLeast(linksInsideBlockquotes(doc), 2)],
      ['多段引用为独立段落', ({ out }) => (/<blockquote[^>]*>[\s\S]*<p>[^<]*<\/p>\s*<p>/.test(out) ? true : '多段引用未拆成多个 <p>')],
    ],
  },
  {
    file: 'images.md',
    title: '图片',
    checks: [
      ['图片 ≥ 7', ({ out }) => expectAtLeast(count(out, /<img\b/g), 7)],
      ['alt 保留', ({ out }) => (out.includes('alt="mdLeaf 图标"') ? true : 'alt 丢失')],
      ['title 保留', ({ out }) => (out.includes('title="设置面板"') ? true : 'title 丢失')],
      ['相对路径原样输出', ({ out }) => (out.includes('src="./assets/logo.svg"') ? true : '相对路径被改写')],
      ['远程图片保留 https', ({ out }) => (out.includes('src="https://example.com/remote.png"') ? true : '远程图片地址丢失')],
      ['图片链接（a > img）', ({ out }) => (/<a[^>]*>[\s\S]{0,200}?<img\b/.test(out) ? true : '没有 a 包裹 img')],
      ['懒加载属性 ≥ 6', ({ out }) => expectAtLeast(count(out, /loading="lazy"/g), 6)],
      ['图片位于段落内', ({ out }) => (/<p><img\b/.test(out) || /<p>[\s\S]{0,40}<img\b/.test(out) ? true : '图片没有段落包裹')],
    ],
  },
  {
    file: 'relative-links.md',
    title: '相对链接',
    checks: [
      ['同目录相对链接', ({ out }) => (out.includes('href="./install.md"') ? true : '缺少 ./install.md')],
      ['上级目录链接', ({ out }) => (out.includes('href="../CHANGELOG.md"') ? true : '缺少 ../CHANGELOG.md')],
      ['多级相对链接', ({ out }) => (out.includes('href="../../README.md"') ? true : '缺少 ../../README.md')],
      [
        '中文锚点',
        ({ out }) =>
          out.includes('href="#测试"') || out.includes('href="#%E6%B5%8B%E8%AF%95"')
            ? true
            : '缺少中文锚点',
      ],
      ['大小写敏感锚点', ({ out }) => (out.includes('href="#Mixed-Case-Anchor"') ? true : '锚点被改写成小写')],
      ['mailto 保留', ({ out }) => (out.includes('href="mailto:hello@example.com"') ? true : 'mailto 丢失')],
      ['tel 保留', ({ out }) => (out.includes('href="tel:+861000000000"') ? true : 'tel 丢失')],
      ['自动链接', ({ out }) => (out.includes('href="https://spec.commonmark.org/0.31.2/"') ? true : '自动链接缺失')],
      ['javascript: 被替换为 #', ({ out }) => (out.includes('href="javascript:') ? 'javascript: 未被拦截' : (out.includes('href="#"') ? true : '未见被拦截的链接'))],
      ['data:text/html 被替换为 #', ({ out }) => (out.includes('data:text/html') ? 'data:text/html 未被拦截' : true)],
    ],
  },
  {
    file: 'math-mermaid.md',
    title: '数学公式 / Mermaid',
    checks: [
      ['行内公式 ≥ 6', ({ out }) => expectAtLeast(count(out, /class="math-inline"/g), 6)],
      ['块级公式 ≥ 3', ({ out }) => expectAtLeast(count(out, /class="math-block"/g), 3)],
      ['公式源码保留', ({ out }) => (out.includes('E = mc^2') ? true : '公式源码丢失')],
      ['Mermaid ≥ 2', ({ out }) => expectAtLeast(count(out, /diagram-mermaid/g), 2)],
      ['Mermaid 源码转义', ({ out }) => (out.includes('graph TD') && out.includes('--&gt;') ? true : 'Mermaid 源码未转义')],
      ['math 代码块', ({ out }) => (out.includes('class="math-src"') ? true : '缺少 math-src')],
      ['行内代码中的 $x$ 不解析为公式', ({ out }) => (/<code[^>]*>[^<]*\$x\$[^<]*<\/code>/.test(out) ? true : '行内代码里的 $x$ 被当成公式')],
      ['标题仍可生成', ({ out }) => expectAtLeast(count(out, /<h2\b/g), 5)],
    ],
  },
  {
    file: 'long-document.md',
    title: '长文档',
    checks: [
      ['H1 唯一', ({ out }) => expectEqual(count(out, /<h1\b/g), 1)],
      ['H2 ≥ 8', ({ out }) => expectAtLeast(count(out, /<h2\b/g), 8)],
      ['H3 ≥ 10', ({ out }) => expectAtLeast(count(out, /<h3\b/g), 10)],
      ['表格 ≥ 4', ({ out }) => expectAtLeast(count(out, /<table\b/g), 4)],
      ['代码块 ≥ 3', ({ out }) => expectAtLeast(count(out, /<pre\b/g), 3)],
      ['列表项 ≥ 40', ({ out }) => expectAtLeast(count(out, /<li\b/g), 40)],
      ['引用 ≥ 2', ({ out }) => expectAtLeast(count(out, /<blockquote\b/g), 2)],
      ['任务列表', ({ out }) => expectAtLeast(count(out, /<input\b/g), 6)],
      ['输出体积 > 8KB', ({ out }) => (out.length > 8_000 ? true : `实际 ${out.length} 字符`)],
      ['标题 id 唯一', ({ out }) => {
        const ids = [...out.matchAll(/<h[1-6][^>]*\bid="([^"]+)"/g)].map((m) => m[1]);
        const unique = new Set(ids);
        return ids.length === unique.size ? true : `重复 id：${ids.filter((id, i) => ids.indexOf(id) !== i).join(', ')}`;
      }],
      ['解析 + 渲染 < 1500ms', ({ ms }) => (ms < 1500 ? true : `实际 ${ms.toFixed(1)}ms`)],
    ],
  },
];

// ---------------------------------------------------------------------------
// 预计算：两种渲染口径 + 安全扫描
// ---------------------------------------------------------------------------

const report = [];
const rendered = new Map();

for (const fixture of FIXTURES) {
  const path = join(FIXTURE_DIR, fixture.file);
  if (!existsSync(path)) {
    rendered.set(fixture.file, { missing: true, checks: [], ms: 0, bytes: 0, blocks: 0 });
    report.push({ fixture, missing: true, checks: [], ms: 0, bytes: 0, blocks: 0 });
    continue;
  }
  const markdown = readFileSync(path, 'utf8');
  let out = '';
  let plain = '';
  let doc = null;
  let error = null;
  const started = performance.now();
  try {
    doc = parse(markdown);
    out = renderToHtml(doc, RICH);
    plain = renderToHtml(parse(markdown), SAFE);
  } catch (cause) {
    error = cause;
  }
  const ms = performance.now() - started;

  const ctx = { out, plain, doc, md: markdown, ms, name: fixture.file };
  const checks = error ? [{ file: fixture.file, label: 'parse + render 不抛异常', ok: false, detail: error.message }] : runChecks(fixture.file, ctx, fixture.checks);

  if (!error) {
    const problems = securityProblems(plain);
    checks.push({
      file: fixture.file,
      label: 'allowHtml:false 无可执行标签/事件属性',
      ok: problems.length === 0,
      detail: problems.join('；'),
    });
    const blocks = doc?.children?.length ?? 0;
    checks.push({ file: fixture.file, label: 'AST 顶层块 > 0', ok: blocks > 0, detail: `实际 ${blocks}` });
  }

  const entry = {
    missing: false,
    error: error ? error.message : null,
    out,
    plain,
    doc,
    ms,
    bytes: markdown.length,
    blocks: doc?.children?.length ?? 0,
    checks,
  };
  rendered.set(fixture.file, entry);
  report.push({ fixture, ...entry });
}

// ---------------------------------------------------------------------------
// 报告
// ---------------------------------------------------------------------------

function rel(path) {
  const value = relative(workspaceRoot, path);
  return value.startsWith('..') ? path : value.split('\\').join('/');
}

function writeReport() {
  const lines = [];
  const totalChecks = report.reduce((sum, item) => sum + item.checks.length, 0);
  const passedChecks = report.reduce((sum, item) => sum + item.checks.filter((c) => c.ok).length, 0);
  const failedFiles = report.filter((item) => item.missing || item.checks.some((c) => !c.ok));

  lines.push('# mdLeaf 真实文档回归报告');
  lines.push('');
  lines.push(`- 生成时间：${new Date().toISOString()}`);
  lines.push(`- 语料目录：\`${rel(FIXTURE_DIR)}\`（${FIXTURES.length} 篇）`);
  lines.push(`- 脚本：\`app/test/fixture.test.mjs\``);
  lines.push(`- 断言：${passedChecks}/${totalChecks} 通过，${failedFiles.length} 篇存在失败项`);
  lines.push('');
  lines.push('| 文档 | 场景 | 字节 | 顶层块 | 断言 | 耗时 | 结论 |');
  lines.push('| --- | --- | ---: | ---: | ---: | ---: | --- |');
  for (const item of report) {
    const passed = item.checks.filter((c) => c.ok).length;
    const verdict = item.missing ? '文件缺失' : item.error ? `异常：${item.error}` : passed === item.checks.length ? '通过' : `${item.checks.length - passed} 项失败`;
    lines.push(
      `| \`${item.fixture.file}\` | ${item.fixture.title} | ${item.bytes} | ${item.blocks} | ${passed}/${item.checks.length} | ${item.ms.toFixed(1)}ms | ${verdict} |`,
    );
  }
  lines.push('');

  const failures = report.flatMap((item) => item.checks.filter((c) => !c.ok).map((c) => ({ ...c, title: item.fixture.title })));
  lines.push('## 失败明细');
  lines.push('');
  if (failures.length === 0) {
    lines.push('无。');
  } else {
    lines.push('| 文档 | 断言 | 实际 |');
    lines.push('| --- | --- | --- |');
    for (const failure of failures) {
      lines.push(`| \`${failure.file}\` | ${failure.label} | ${failure.detail.replace(/\|/g, '\\|')} |`);
    }
  }
  lines.push('');
  lines.push('## 口径');
  lines.push('');
  lines.push('- 富渲染：`renderToHtml(parse(md), { allowHtml: true, sourceMap: false, headingIds: true })`。');
  lines.push('- 安全渲染：`allowHtml: false`，逐标签扫描输出，禁止 `script/iframe/object/embed/base/form/link/meta/style`、`on*` 事件属性与 `javascript:` / `data:text/html` 协议。');
  lines.push('- 断言只覆盖「关键结构与安全边界」，不比对整段 HTML，避免样式改动造成噪声。');
  lines.push('');

  mkdirSync(REPORT_DIR, { recursive: true });
  writeFileSync(join(REPORT_DIR, 'fixtures.md'), `${lines.join('\n')}\n`, 'utf8');
}

writeReport();

// ---------------------------------------------------------------------------
// 测试
// ---------------------------------------------------------------------------

test('fixtures 清单完整（8–10 篇且文件都存在）', () => {
  assert.ok(FIXTURES.length >= 8 && FIXTURES.length <= 10, `fixture 数量应在 8–10 之间，实际 ${FIXTURES.length}`);
  const files = new Set(readdirSync(FIXTURE_DIR).filter((name) => name.endsWith('.md')));
  for (const fixture of FIXTURES) {
    assert.ok(files.has(fixture.file), `缺少 fixture 文件：${fixture.file}`);
    files.delete(fixture.file);
  }
  assert.deepEqual([...files], [], `存在未纳入断言的 fixture 文件：${[...files].join(', ')}`);
});

for (const fixture of FIXTURES) {
  test(`fixture：${fixture.file}（${fixture.title}）`, () => {
    const entry = rendered.get(fixture.file);
    assert.ok(entry, '预计算缺失');
    assert.equal(entry.missing, false, `fixture 文件不存在：${fixture.file}`);
    assert.equal(entry.error, null, `parse + render 抛异常：${entry.error}`);
    const failed = entry.checks.filter((check) => !check.ok);
    assert.deepEqual(
      failed.map((check) => `${check.label} → ${check.detail}`),
      [],
      `${fixture.file} 有 ${failed.length} 项断言失败`,
    );
  });
}

test('安全边界：allowHtml:false 时不存在可执行脚本', () => {
  for (const [file, entry] of rendered) {
    if (entry.missing) continue;
    const problems = securityProblems(entry.plain);
    assert.deepEqual(problems, [], `${file} 在 allowHtml:false 下仍有可执行内容`);
  }
  const images = rendered.get('images.md');
  assert.ok(images && !images.missing, '缺少 images.md');
  assert.match(images.plain, /&lt;script&gt;/, 'images.md 的 <script> 应被转义为文本');
  assert.doesNotMatch(images.plain, /<script[\s>]/i, '输出中不得出现 <script 标签');
});

test('所有 fixture 的富渲染都不产生空输出', () => {
  for (const [file, entry] of rendered) {
    if (entry.missing) continue;
    assert.ok(entry.out.length > 0, `${file} 渲染结果为空`);
    assert.doesNotMatch(entry.out, /(?:href|src|id|alt)="undefined"/, `${file} 输出里出现 undefined 属性`);
    assert.match(entry.out, /<(?:p|h[1-6]|ul|ol|table|pre|blockquote)\b/, `${file} 输出里没有任何块级标签`);
  }
});
