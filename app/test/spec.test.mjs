/**
 * mdLeaf 一致性测试：CommonMark 0.31.2 / GFM 语料逐例比对。
 *
 * 语料由 tools/fetch-spec.mjs 抓取到 temp/spec/：
 *   commonmark.json  https://spec.commonmark.org/0.31.2/spec.json
 *   gfm.json         https://github.github.com/gfm/spec.json（404 时回退 cmark-gfm test/spec.txt）
 *
 * 运行：
 *   node tools/fetch-spec.mjs && node tools/build.mjs && node --test test/spec.test.mjs
 * 环境变量：
 *   MDLEAF_SPEC_DIR       覆盖语料目录
 *   MDLEAF_SPEC_GATE=1    开启「CommonMark ≥85%」硬性门禁（默认只报告不失败）
 *
 * 零第三方依赖：HTML 规范化器为本文件内的手写 tokenizer + 规范化序列化。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse, renderToHtml } from '../dist/core/index.js';

const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const workspaceRoot = resolve(appRoot, '..');
const topic = 'spec';
const SPEC_DIR = process.env.MDLEAF_SPEC_DIR ?? join(workspaceRoot, 'temp', 'spec');
const REPORT_DIR = join(appRoot, 'test', 'report');

/** 任务规定的渲染口径。 */
const RENDER_OPTIONS = { allowHtml: true, sourceMap: false, headingIds: false };
/** 合格线：CommonMark 初始通过率。 */
const COMMONMARK_THRESHOLD = 0.85;

// ---------------------------------------------------------------------------
// 规范化器：HTML → 规范 token 序列
// ---------------------------------------------------------------------------

const VOID_ELEMENTS = new Set([
  'area', 'base', 'basefont', 'br', 'col', 'embed', 'frame', 'hr', 'img', 'input',
  'isindex', 'keygen', 'link', 'meta', 'param', 'source', 'track', 'wbr',
]);

/** 内容按原样保留、不做空白折叠的元素。 */
const PRE_ELEMENTS = new Set(['pre', 'textarea']);
/** 其子节点之间的纯空白不参与比较（块级容器）。 */
const BLOCK_CONTAINERS = new Set([
  'html', 'body', 'div', 'blockquote', 'ul', 'ol', 'li', 'dl', 'dt', 'dd', 'section',
  'article', 'main', 'header', 'footer', 'nav', 'aside', 'figure', 'figcaption', 'details',
  'summary', 'form', 'fieldset', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'colgroup',
  'menu', 'dir', 'center', 'dialog',
]);
/** 只含 `script`/`style` 内容不做标签解析的元素。 */
const RAW_TEXT_ELEMENTS = new Set(['script', 'style']);

/** 我们额外加的 class：仅用于样式，不参与一致性比较。 */
const IGNORED_CLASSES = new Set([
  'md-link', 'md-image', 'inline-code', 'code-block', 'md-table', 'table-wrap',
  'tight', 'task-item', 'task-checkbox',
]);
/** 我们额外加的属性。 */
const IGNORED_ATTRS = new Set(['loading']);
/** 纯布局包装元素（进入比较时透明化，只比较其子节点）。 */
const TRANSPARENT_CLASSES = new Set(['table-wrap']);

const NAMED_ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', copy: '\u00a9',
  reg: '\u00ae', trade: '\u2122', hellip: '\u2026', mdash: '\u2014', ndash: '\u2013',
  laquo: '\u00ab', raquo: '\u00bb', ldquo: '\u201c', rdquo: '\u201d', lsquo: '\u2018',
  rsquo: '\u2019', times: '\u00d7', divide: '\u00f7', middot: '\u00b7', deg: '\u00b0',
  plusmn: '\u00b1', ensp: '\u2002', emsp: '\u2003', thinsp: '\u2009', zwj: '\u200d',
  zwnj: '\u200c',
};

function decodeEntities(text) {
  if (!text.includes('&')) return text;
  return text.replace(/&(#[0-9]+|#[xX][0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);/g, (whole, body) => {
    if (body[0] === '#') {
      const hex = body[1] === 'x' || body[1] === 'X';
      const code = Number.parseInt(hex ? body.slice(2) : body.slice(1), hex ? 16 : 10);
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return whole;
      return String.fromCodePoint(code);
    }
    return NAMED_ENTITIES[body] ?? whole;
  });
}

/** 从 `start` 处（指向 `<`）解析一个开始标签。 */
function parseStartTag(source, start, rawName) {
  let i = start + 1 + rawName.length;
  const attrs = [];
  let selfClosing = false;
  while (i < source.length) {
    const ch = source[i];
    if (ch === '>') {
      i += 1;
      break;
    }
    if (ch === '/') {
      if (source[i + 1] === '>') {
        selfClosing = true;
        i += 2;
        break;
      }
      i += 1;
      continue;
    }
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    let j = i;
    while (j < source.length && !/[\s=>]/.test(source[j]) && !(source[j] === '/' && source[j + 1] === '>')) {
      j += 1;
    }
    if (j === i) {
      i += 1;
      continue;
    }
    const name = source.slice(i, j).toLowerCase();
    i = j;
    while (i < source.length && /\s/.test(source[i])) i += 1;
    let value = '';
    if (source[i] === '=') {
      i += 1;
      while (i < source.length && /\s/.test(source[i])) i += 1;
      const quote = source[i];
      if (quote === '"' || quote === "'") {
        const end = source.indexOf(quote, i + 1);
        value = source.slice(i + 1, end === -1 ? source.length : end);
        i = end === -1 ? source.length : end + 1;
      } else {
        let k = i;
        while (k < source.length && !/[\s>]/.test(source[k])) k += 1;
        value = source.slice(i, k);
        i = k;
      }
    }
    attrs.push({ name, value });
  }
  return { attrs, selfClosing, end: i };
}

const START_TAG = /^<([a-zA-Z][a-zA-Z0-9:-]*)/;
const END_TAG = /^<\/([a-zA-Z][^\s>]*)\s*>/;

function tokenize(source) {
  const tokens = [];
  let i = 0;
  const pushText = (value) => {
    if (value === '') return;
    const last = tokens[tokens.length - 1];
    if (last && last.kind === 'text') last.value += value;
    else tokens.push({ kind: 'text', value });
  };

  while (i < source.length) {
    const lt = source.indexOf('<', i);
    if (lt === -1) {
      pushText(source.slice(i));
      break;
    }
    if (lt > i) pushText(source.slice(i, lt));

    if (source.startsWith('<!--', lt)) {
      const close = source.indexOf('-->', lt + 4);
      const stop = close === -1 ? source.length : close + 3;
      tokens.push({ kind: 'comment', value: source.slice(lt, stop) });
      i = stop;
      continue;
    }
    if (source.startsWith('<![CDATA[', lt)) {
      const close = source.indexOf(']]>', lt);
      const stop = close === -1 ? source.length : close + 3;
      tokens.push({ kind: 'comment', value: source.slice(lt, stop).replace(/\s+/g, ' ') });
      i = stop;
      continue;
    }
    if (/^<[!?]/.test(source.slice(lt, lt + 2))) {
      const close = source.indexOf('>', lt);
      const stop = close === -1 ? source.length : close + 1;
      tokens.push({ kind: 'decl', value: source.slice(lt, stop).replace(/\s+/g, ' ') });
      i = stop;
      continue;
    }

    const endTag = END_TAG.exec(source.slice(lt));
    if (endTag) {
      tokens.push({ kind: 'close', name: endTag[1].toLowerCase() });
      i = lt + endTag[0].length;
      continue;
    }

    const startTag = START_TAG.exec(source.slice(lt));
    if (startTag) {
      const name = startTag[1].toLowerCase();
      const parsed = parseStartTag(source, lt, startTag[1]);
      tokens.push({ kind: 'open', name, attrs: parsed.attrs, selfClosing: parsed.selfClosing });
      i = parsed.end;
      if (!parsed.selfClosing && RAW_TEXT_ELEMENTS.has(name)) {
        const close = new RegExp(`</${name}\\s*>`, 'i').exec(source.slice(i));
        if (close) {
          tokens.push({ kind: 'text', value: source.slice(i, i + close.index) });
          i += close.index;
        }
      }
      continue;
    }

    pushText('<');
    i = lt + 1;
  }
  return tokens;
}

function quote(value) {
  return JSON.stringify(value);
}

/** 属性规范化：排序、忽略我们额外加的属性/class、align 与 text-align 等价。 */
function canonicalAttrs(attrs) {
  const map = new Map();
  let hadTransparentClass = false;
  for (const { name, value } of attrs) {
    if (IGNORED_ATTRS.has(name) || name.startsWith('data-')) continue;
    const decoded = decodeEntities(value);
    if (name === 'class') {
      const all = decoded.split(/\s+/).filter(Boolean);
      if (all.some((cls) => TRANSPARENT_CLASSES.has(cls))) hadTransparentClass = true;
      const kept = all.filter((cls) => !IGNORED_CLASSES.has(cls) && !TRANSPARENT_CLASSES.has(cls)).sort();
      if (kept.length === 0) continue;
      map.set('class', kept.join(' '));
      continue;
    }
    if (name === 'align') {
      map.set('style', `text-align:${decoded.trim().toLowerCase()}`);
      continue;
    }
    if (name === 'style') {
      const align = /text-align\s*:\s*([a-z-]+)/i.exec(decoded);
      if (align) {
        map.set('style', `text-align:${align[1].toLowerCase()}`);
        continue;
      }
      map.set('style', decoded.replace(/\s+/g, ' ').trim());
      continue;
    }
    map.set(name, decoded);
  }
  const entries = [...map.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return {
    key: entries.map(([k, v]) => `${k}=${quote(v)}`).join(','),
    transparent: hadTransparentClass && !map.has('class'),
  };
}

/**
 * HTML → 规范 token 序列。
 * 每个元素形如 { key, kind, name }，key 是唯一比较依据。
 */
function canonicalize(html) {
  const tokens = tokenize(String(html));
  const out = [];
  const stack = [];
  const activeContainer = () => {
    for (let i = stack.length - 1; i >= 0; i -= 1) if (!stack[i].transparent) return stack[i].name;
    return '#root';
  };
  const inPre = () => stack.some((entry) => PRE_ELEMENTS.has(entry.name));

  for (const token of tokens) {
    switch (token.kind) {
      case 'text': {
        let text = decodeEntities(token.value);
        if (inPre()) {
          if (text !== '') out.push({ key: `T:${quote(text)}`, kind: 'text', name: '' });
          break;
        }
        text = text.replace(/[ \t\r\n\f]+/g, ' ');
        // 块级容器里行内文本的首尾空白在 HTML 渲染中不可见，忽略；行内容器里保留（如 `</em> <em>`）。
        const parent = activeContainer();
        if (parent === '#root' || BLOCK_CONTAINERS.has(parent)) {
          text = text.trim();
          if (text === '') break;
        }
        out.push({ key: `T:${quote(text)}`, kind: 'text', name: '' });
        break;
      }
      case 'comment':
      case 'decl': {
        out.push({ key: `K:${quote(token.value.replace(/\s+/g, ' ').trim())}`, kind: 'comment', name: '' });
        break;
      }
      case 'open': {
        const attrs = canonicalAttrs(token.attrs);
        if (attrs.transparent) {
          stack.push({ name: token.name, transparent: true });
          break;
        }
        const entry = { name: token.name, transparent: false };
        if (VOID_ELEMENTS.has(token.name) || token.selfClosing) {
          out.push({ key: `V:${token.name}(${attrs.key})`, kind: 'void', name: token.name });
          break;
        }
        stack.push(entry);
        out.push({ key: `O:${token.name}(${attrs.key})`, kind: 'open', name: token.name });
        break;
      }
      case 'close': {
        let index = -1;
        for (let i = stack.length - 1; i >= 0; i -= 1) {
          if (stack[i].name === token.name) {
            index = i;
            break;
          }
        }
        if (index === -1) {
          out.push({ key: `C:${token.name}`, kind: 'close', name: token.name });
          break;
        }
        const closing = stack.splice(index);
        for (const entry of closing.reverse()) {
          if (entry.transparent) continue;
          out.push({ key: `C:${entry.name}`, kind: 'close', name: entry.name });
        }
        break;
      }
      default:
        break;
    }
  }
  return out;
}

function canonicalHtml(html) {
  return canonicalize(html).map((token) => token.key);
}

function firstDiff(expected, actual) {
  const max = Math.max(expected.length, actual.length);
  for (let i = 0; i < max; i += 1) {
    if (expected[i] !== actual[i]) return i;
  }
  return -1;
}

function unwrap(key) {
  if (key.startsWith('T:')) return `text ${key.slice(2)}`;
  if (key.startsWith('K:')) return `comment ${key.slice(2)}`;
  if (key.startsWith('O:')) return `open ${key.slice(2)}`;
  if (key.startsWith('C:')) return `close ${key.slice(2)}`;
  if (key.startsWith('V:')) return `void ${key.slice(2)}`;
  return key;
}

// ---------------------------------------------------------------------------
// 语料
// ---------------------------------------------------------------------------

const CORPORA = [
  {
    id: 'commonmark',
    file: 'commonmark.json',
    label: 'CommonMark 0.31.2',
    url: 'https://spec.commonmark.org/0.31.2/spec.json',
    required: true,
    gate: COMMONMARK_THRESHOLD,
  },
  {
    id: 'gfm',
    file: 'gfm.json',
    label: 'GFM 0.29 (cmark-gfm)',
    url: 'https://github.github.com/gfm/spec.json',
    required: false,
    gate: null,
    // GFM 裸 URL 自动链接是扩展能力；应用阅读器显式开启，规范测试只在 GFM 语料开启。
    options: { autolinks: true },
  },
];

function loadCorpus(corpus) {
  const path = join(SPEC_DIR, corpus.file);
  if (!existsSync(path)) return { ...corpus, path, missing: true, examples: null };
  try {
    const data = JSON.parse(readFileSync(path, 'utf8'));
    if (!Array.isArray(data) || data.length === 0) throw new Error('不是非空数组');
    return { ...corpus, path, missing: false, examples: data };
  } catch (error) {
    return { ...corpus, path, missing: true, broken: error.message, examples: null };
  }
}

const corpora = CORPORA.map(loadCorpus);

// ---------------------------------------------------------------------------
// 统计与失败归类
// ---------------------------------------------------------------------------

const REF_DEF = /(^|\n) {0,3}\[[^\]\n]+\]:/;
const ENTITY = /&(?:[a-zA-Z][a-zA-Z0-9]{1,31}|#\d+|#[xX][0-9a-fA-F]+);/;

function countTags(tokens) {
  const map = new Map();
  for (const token of tokens) {
    if (token.kind === 'open' || token.kind === 'void') {
      map.set(token.name, (map.get(token.name) ?? 0) + 1);
    }
  }
  return map;
}

/** 用「spec section + 结构性标签差异 + 首个分歧 token」给失败归类，供 Lead 定位解析器模块。 */
function classifyFailure({ section, markdown, expectedTokens, actualTokens }) {
  const expected = countTags(expectedTokens);
  const actual = countTags(actualTokens);
  const missing = [];
  const extra = [];
  for (const [tag, count] of expected) {
    const delta = count - (actual.get(tag) ?? 0);
    if (delta > 0) missing.push({ tag, delta });
  }
  for (const [tag, count] of actual) {
    const delta = count - (expected.get(tag) ?? 0);
    if (delta > 0) extra.push({ tag, delta });
  }

  const hasMissing = (...tags) => missing.some((entry) => tags.includes(entry.tag));
  const hasExtra = (...tags) => extra.some((entry) => tags.includes(entry.tag));
  const expectedTargets = (expected.get('a') ?? 0) + (expected.get('img') ?? 0);
  const actualTargets = (actual.get('a') ?? 0) + (actual.get('img') ?? 0);

  // 1) 明确的语法特性缺口：优先用 section + 内容信号判定根因。
  if (REF_DEF.test(markdown) && expectedTargets > 0 && actualTargets === 0) {
    return '引用式链接定义（[label]: url 未解析）';
  }
  if (section === 'Link reference definitions') return '引用式链接定义（[label]: url 未解析）';
  if (section === 'Tabs') return '制表符（tab 未按 4 列停顿展开）';
  if (/Autolinks \(extension\)/.test(section)) return 'GFM 扩展自动链接（裸 URL / 邮箱）';
  if (/Disallowed Raw HTML/.test(section)) return 'GFM tagfilter（禁止标签未过滤）';
  if (/Tables \(extension\)/.test(section)) return 'GFM 表格（转义竖线 / 缺列行）';
  if (section === 'HTML blocks' || section === 'Raw HTML') return 'HTML 块 / 原始 HTML 判定（类型 1–7）';
  if (section === 'Entity and numeric character references') return 'HTML 实体表（命名实体解码不完整）';

  // 2) 结构性差异。
  if (hasMissing('table') || hasExtra('table')) return '表格（GFM 表格）';
  if (hasMissing('blockquote') || hasExtra('blockquote')) return '引用块（> 嵌套 / 惰性续行）';
  if (hasMissing('li', 'ul', 'ol') || hasExtra('li', 'ul', 'ol')) return '列表结构（嵌套 / 紧凑判定）';
  if (hasMissing('pre') || hasExtra('pre')) return '代码块（围栏 / 缩进）';
  if (hasMissing('h1', 'h2', 'h3', 'h4', 'h5', 'h6') || hasExtra('h1', 'h2', 'h3', 'h4', 'h5', 'h6')) {
    return '标题（ATX / Setext）';
  }
  if (hasMissing('a') || hasExtra('a')) return '链接（行内 / 自动 / 引用式）';

  // 3) 属性与文本级差异。
  const diff = firstDiff(expectedTokens.map((t) => t.key), actualTokens.map((t) => t.key));
  const expectedAt = diff === -1 ? null : expectedTokens[diff];
  const actualAt = diff === -1 ? null : actualTokens[diff];

  if (
    expectedAt && actualAt &&
    expectedAt.kind === actualAt.kind &&
    expectedAt.name === actualAt.name &&
    (expectedAt.kind === 'open' || expectedAt.kind === 'void')
  ) {
    if (expectedAt.name === 'a' || expectedAt.name === 'img') {
      return /%[0-9A-Fa-f]{2}/.test(expectedAt.key)
        ? 'URL 百分号编码（空格 / 非 ASCII / 反斜杠）'
        : '链接 / 图片属性（title、转义）';
    }
    if (expectedAt.name === 'ol') return '有序列表起始值';
    if (expectedAt.name === 'code' || expectedAt.name === 'pre') return '代码块信息串（info string）';
    return `属性差异（${expectedAt.name || '?'}）`;
  }
  if (hasMissing('strong', 'em', 'del') || hasExtra('strong', 'em', 'del')) return '强调 / 删除线（分隔符算法）';
  if (hasMissing('br') || hasExtra('br')) return '换行（硬换行 / 软换行）';
  if (hasMissing('hr') || hasExtra('hr')) return '分隔线（与 Setext / 列表的歧义）';
  if (hasMissing('input') || hasExtra('input')) return '任务列表';
  if (hasMissing('img') || hasExtra('img')) return '图片';

  if (expectedAt && actualAt && expectedAt.kind === 'text' && actualAt.kind === 'text') {
    return ENTITY.test(markdown) ? 'HTML 实体 / 转义' : '文本内容差异';
  }
  if (section) return `其他（${section}）`;
  return '其他';
}

function snippet(text, limit = 200) {
  const value = String(text);
  return value.length > limit ? `${value.slice(0, limit)}…` : value;
}

/** 报告中用 fencing 包裹样例时，围栏长度要大于内容里最长的反引号串。 */
function longestBacktickRun(text) {
  return (String(text).match(/`+/g) ?? []).reduce((max, run) => Math.max(max, run.length), 0);
}

/** 分散取样：先按失败类别（数量降序）各取 1 个，再按 example 顺序补齐，最后按 example 排序。 */
function pickSamples(failures, limit) {
  const byReason = new Map();
  for (const failure of failures) {
    const group = byReason.get(failure.reason) ?? [];
    group.push(failure);
    byReason.set(failure.reason, group);
  }
  const picked = [];
  const groups = [...byReason.values()].sort((a, b) => b.length - a.length || a[0].example - b[0].example);
  for (const group of groups) {
    if (picked.length >= limit) break;
    picked.push(group[0]);
  }
  if (picked.length < limit) {
    for (const failure of failures) {
      if (picked.length >= limit) break;
      if (!picked.includes(failure)) picked.push(failure);
    }
  }
  return picked.sort((a, b) => a.example - b.example);
}

function percent(value) {
  return `${(value * 100).toFixed(1)}%`;
}

function runCorpus(corpus) {
  const failures = [];
  const sections = new Map();
  let passed = 0;
  let crashed = 0;
  /** `example disabled` 标记的用例：规范自身不要求实现，跳过但单独记录参考结果。 */
  const runnable = corpus.examples.filter((example) => example.disabled !== true);
  const disabledExamples = corpus.examples.filter((example) => example.disabled === true);
  const skipped = disabledExamples.length;

  for (const example of runnable) {
    const id = example.example;
    const section = example.section || '（未分组）';
    const expected = typeof example.html === 'string' ? example.html : '';
    const markdown = typeof example.markdown === 'string' ? example.markdown : '';
    let actual = '';
    let error = null;
    try {
      actual = renderToHtml(parse(markdown, corpus.options), RENDER_OPTIONS);
    } catch (cause) {
      error = cause;
      crashed += 1;
    }

    const expectedTokens = canonicalize(expected);
    const actualTokens = canonicalize(actual);
    const diff = error ? -1 : firstDiff(expectedTokens.map((t) => t.key), actualTokens.map((t) => t.key));
    const ok = !error && diff === -1;

    const bucket = sections.get(section) ?? { section, total: 0, passed: 0, failed: 0 };
    bucket.total += 1;
    if (ok) {
      bucket.passed += 1;
      passed += 1;
    } else {
      bucket.failed += 1;
      const reason = error
        ? `未捕获异常：${error.message}`
        : classifyFailure({ section, markdown, expectedTokens, actualTokens });
      const context = error || diff === -1
        ? { expected: '（无分歧）', actual: '（无分歧）' }
        : {
            expected: unwrap(expectedTokens[diff]?.key ?? '（期望序列已结束）'),
            actual: unwrap(actualTokens[diff]?.key ?? '（实际序列已结束）'),
          };
      failures.push({
        example: id,
        section,
        reason,
        markdown,
        expected,
        actual,
        error: error ? `${error.name}: ${error.message}` : null,
        diff,
        context,
      });
    }
    sections.set(section, bucket);
  }

  const disabled = disabledExamples.map((example) => {
    const markdown = typeof example.markdown === 'string' ? example.markdown : '';
    const expected = typeof example.html === 'string' ? example.html : '';
    try {
      const actual = renderToHtml(parse(markdown, corpus.options), RENDER_OPTIONS);
      const ok = firstDiff(canonicalHtml(expected), canonicalHtml(actual)) === -1;
      return { example: example.example, section: example.section, ok };
    } catch (error) {
      return { example: example.example, section: example.section, ok: false, error: error.message };
    }
  });

  const total = runnable.length;
  const buckets = new Map();
  for (const failure of failures) buckets.set(failure.reason, (buckets.get(failure.reason) ?? 0) + 1);

  return {
    ...corpus,
    total,
    passed,
    failed: total - passed,
    crashed,
    skipped,
    disabled,
    rate: total === 0 ? 0 : passed / total,
    failures,
    sections: [...sections.values()].sort((a, b) => a.passed / a.total - b.passed / b.total || b.total - a.total),
    buckets: [...buckets.entries()].sort((a, b) => b[1] - a[1]),
  };
}

const results = corpora.map((corpus) =>
  corpus.examples
    ? runCorpus(corpus)
    : {
        ...corpus,
        total: 0, passed: 0, failed: 0, crashed: 0, skipped: 0, rate: 0,
        disabled: [], failures: [], sections: [], buckets: [],
      },
);

// ---------------------------------------------------------------------------
// 报告
// ---------------------------------------------------------------------------

function rel(path) {
  const value = relative(workspaceRoot, path);
  return value.startsWith('..') ? path : value.split('\\').join('/');
}

function renderReport(generatedAt) {
  const lines = [];
  lines.push('# mdLeaf 一致性测试报告（CommonMark / GFM）');
  lines.push('');
  lines.push(`- 生成时间：${generatedAt}`);
  lines.push(`- 被测实现：\`app/src/core\`（parse → renderToHtml，自研解析器，零第三方解析库）`);
  lines.push(`- 渲染口径：\`renderToHtml(parse(markdown), { allowHtml: true, sourceMap: false, headingIds: false })\``);
  lines.push(`- 语料目录：\`${rel(SPEC_DIR)}\``);
  lines.push(`- 抓取脚本：\`app/tools/fetch-spec.mjs\`（幂等；GFM 的 spec.json 目前 404，自动回退 cmark-gfm 官方 \`test/spec.txt\` 并转换为同结构 JSON）`);
  lines.push(`- 报告脚本：\`app/test/spec.test.mjs\`（\`node --test test/spec.test.mjs\` 自动重写本文件）`);
  lines.push('');

  lines.push('## 1. 总览');
  lines.push('');
  lines.push('| 语料 | 用例数 | 通过 | 失败 | 通过率 | 合格线 | 结论 |');
  lines.push('| --- | ---: | ---: | ---: | ---: | ---: | --- |');
  const notes = [];
  for (const result of results) {
    if (!result.examples) {
      lines.push(`| ${result.label} | - | - | - | - | ${result.gate ? percent(result.gate) : '-'} | 语料缺失，跳过 |`);
      continue;
    }
    const verdict = result.gate === null
      ? '仅统计'
      : result.rate >= result.gate
        ? '达标'
        : `未达标（差 ${((result.gate - result.rate) * 100).toFixed(1)} 个百分点）`;
    lines.push(
      `| ${result.label} | ${result.total} | ${result.passed} | ${result.failed} | ${percent(result.rate)} | ${result.gate ? percent(result.gate) : '-'} | ${verdict} |`,
    );
    if (result.skipped > 0) {
      notes.push(`> ${result.label}：另有 ${result.skipped} 个标记 \`example disabled\` 的用例按规范跳过（不计入分母），参考结果见 §5。`);
    }
  }
  if (notes.length > 0) {
    lines.push('');
    lines.push(...notes);
  }
  lines.push('');
  const gateResult = results.find((item) => item.gate !== null && item.examples);
  if (gateResult) {
    lines.push(`**合格线判定**：${gateResult.label} 通过率 ${percent(gateResult.rate)}，合格线 ${percent(gateResult.gate)} → **${gateResult.rate >= gateResult.gate ? '达标' : '未达标'}**。`);
    lines.push('');
    lines.push('> 默认以「报告」方式运行；在 CI 里需要硬性门禁时执行 `MDLEAF_SPEC_GATE=1 node --test test/spec.test.mjs`。');
    lines.push('');
  }

  lines.push('## 2. 按 spec section 统计');
  lines.push('');
  for (const result of results) {
    if (!result.examples) continue;
    lines.push(`### ${result.label}`);
    lines.push('');
    lines.push('| section | 用例数 | 通过 | 失败 | 通过率 |');
    lines.push('| --- | ---: | ---: | ---: | ---: |');
    for (const section of result.sections) {
      const rate = section.passed / section.total;
      const mark = section.failed === 0 ? '' : rate < 0.5 ? ' ⚠️' : '';
      lines.push(`| ${section.section}${mark} | ${section.total} | ${section.passed} | ${section.failed} | ${percent(rate)} |`);
    }
    lines.push('');
  }

  lines.push('## 3. 失败原因归类（自动）');
  lines.push('');
  for (const result of results) {
    if (!result.examples || result.failures.length === 0) continue;
    lines.push(`### ${result.label}`);
    lines.push('');
    lines.push('| 失败类别 | 数量 | 占失败比 |');
    lines.push('| --- | ---: | ---: |');
    for (const [bucket, count] of result.buckets) {
      lines.push(`| ${bucket} | ${count} | ${percent(count / result.failures.length)} |`);
    }
    lines.push('');
  }

  lines.push('## 4. 失败样例');
  lines.push('');
  for (const result of results) {
    if (!result.examples) continue;
    lines.push(`### ${result.label}（8 个失败样例，按失败类别分散取样，输入/期望/实际各截断 200 字符）`);
    lines.push('');
    if (result.failures.length === 0) {
      lines.push('无失败。');
      lines.push('');
      continue;
    }
    for (const [index, failure] of pickSamples(result.failures, 8).entries()) {
      lines.push(`#### ${index + 1}. example ${failure.example} · ${failure.section}`);
      lines.push('');
      lines.push(`- 归类：${failure.reason}`);
      if (failure.error) lines.push(`- 异常：\`${failure.error}\``);
      else lines.push(`- 首个分歧：期望 \`${failure.context.expected}\` / 实际 \`${failure.context.actual}\``);
      lines.push('');
      const sample = [
        `输入: ${snippet(failure.markdown)}`,
        `期望: ${snippet(failure.expected)}`,
        `实际: ${snippet(failure.actual)}`,
      ].join('\n');
      const fence = '`'.repeat(Math.max(4, longestBacktickRun(sample) + 1));
      lines.push(`${fence}text`);
      lines.push(sample);
      lines.push(fence);
      lines.push('');
    }
  }

  lines.push('## 5. 参考：disabled 用例（不计入通过率）');
  lines.push('');
  lines.push('语料中标注 `example disabled` 的用例，规范本身不要求实现（cmark 也不跑），此处只做参考记录。');
  lines.push('');
  let hasDisabled = false;
  for (const result of results) {
    if (!result.examples || result.disabled.length === 0) continue;
    hasDisabled = true;
    const ok = result.disabled.filter((item) => item.ok).length;
    lines.push(`- ${result.label}：${ok}/${result.disabled.length} 参考通过（${result.disabled
      .map((item) => `example ${item.example}${item.ok ? ' ✓' : ' ✗'}`)
      .join('、')}）`);
  }
  if (!hasDisabled) lines.push('（无语料带 disabled 标记）');
  lines.push('');

  lines.push('## 6. 规范化规则（哪些差异被刻意忽略）');
  lines.push('');
  lines.push('为了只度量「解析语义」而非「标记风格」，比较前对两侧 HTML 都做同一套规范化：');
  lines.push('');
  lines.push('1. 标签名小写；属性按名字排序；无值属性与空值等价（`disabled` == `disabled=""`）。');
  lines.push('2. 忽略属性：`class`（先剔除我们额外加的 ' + IGNORED_CLASSES.size + ' 个类：' +
    [...IGNORED_CLASSES].map((c) => `\`${c}\``).join('、') + '）、`loading`、所有 `data-*`。');
  lines.push('3. 保留 `language-*` 等其它 class 参与比较（用于校验围栏代码块 info string）。');
  lines.push('4. 纯布局包装 `<div class="table-wrap">` 视为透明（只比较其子节点），因为它只服务于 CSS。');
  lines.push('5. 表格对齐两种等价写法归一：`align="left"` ≡ `style="text-align:left"`。');
  lines.push('6. 文本节点做 HTML 实体解码（`&amp;`、`&#x26;` 等）。');
  lines.push('7. `pre`/`textarea` 内空白原样保留；其它位置连续空白折叠为单个空格；块级容器之间的纯空白忽略，块级容器内行内文本的首尾空白忽略（HTML 中不可见）。');
  lines.push('8. 空元素自闭合差异忽略（`<br>` ≡ `<br />`）。');
  lines.push('');
  lines.push('未被忽略的差异（真实一致性缺口）：标签结构、文本内容、`href`/`src`/`title`/`alt`、`language-*`、列表 `start`、缩进与嵌套关系。');
  lines.push('');

  return `${lines.join('\n')}\n`;
}

function summaryJson() {
  return {
    generatedAt: new Date().toISOString(),
    renderOptions: RENDER_OPTIONS,
    corpora: results.map((result) => ({
      id: result.id,
      label: result.label,
      corpus: result.examples ? rel(result.path) : null,
      total: result.total,
      passed: result.passed,
      failed: result.failed,
      rate: Number(result.rate.toFixed(4)),
      threshold: result.gate,
      crashed: result.crashed,
      skipped: result.skipped,
      disabled: result.disabled,
      buckets: result.buckets.map(([reason, count]) => ({ reason, count })),
      sections: result.sections.map((section) => ({
        section: section.section,
        total: section.total,
        passed: section.passed,
        rate: Number((section.passed / section.total).toFixed(4)),
      })),
      failures: result.failures.map((failure) => ({
        example: failure.example,
        section: failure.section,
        reason: failure.reason,
        markdown: snippet(failure.markdown),
        expected: snippet(failure.expected),
        actual: snippet(failure.actual),
      })),
    })),
  };
}

function printSummary() {
  console.log('\n=== mdLeaf 一致性测试摘要 ===');
  for (const result of results) {
    if (!result.examples) {
      console.log(`- ${result.label}: 语料缺失（${rel(result.path)}），已跳过`);
      continue;
    }
    console.log(
      `- ${result.label}: ${result.passed}/${result.total} 通过（${percent(result.rate)}），失败 ${result.failed}` +
        (result.crashed > 0 ? `，其中异常 ${result.crashed}` : '') +
        (result.skipped > 0 ? `，跳过 disabled ${result.skipped}` : ''),
    );
    const weakest = result.sections.filter((s) => s.failed > 0).slice(0, 5);
    if (weakest.length > 0) {
      console.log(`  弱项 section（通过率升序）：${weakest
        .map((s) => `${s.section} ${percent(s.passed / s.total)}（${s.failed} 失败）`)
        .join('；')}`);
    }
    const top = result.buckets.slice(0, 5);
    if (top.length > 0) {
      console.log(`  失败主因：${top.map(([reason, count]) => `${reason} ×${count}`).join('；')}`);
    }
  }
  console.log(`- 报告：${join(REPORT_DIR, 'conformance.md')}`);
  console.log('');
}

let reportWritten = false;
function ensureReport() {
  if (reportWritten) return;
  mkdirSync(REPORT_DIR, { recursive: true });
  const generatedAt = new Date().toISOString();
  writeFileSync(join(REPORT_DIR, 'conformance.md'), renderReport(generatedAt), 'utf8');
  writeFileSync(join(REPORT_DIR, 'conformance.json'), `${JSON.stringify(summaryJson(), null, 2)}\n`, 'utf8');
  reportWritten = true;
}

const missingRequired = corpora.filter((corpus) => corpus.required && !corpus.examples);
if (missingRequired.length > 0) {
  const list = missingRequired.map((corpus) => `${corpus.file}（期望位置：${corpus.path}）`).join('；');
  console.warn(`[spec] 未找到必需语料：${list}`);
  console.warn('[spec] 先运行：node tools/fetch-spec.mjs   —— 再执行本测试。');
}

// ---------------------------------------------------------------------------
// 测试
// ---------------------------------------------------------------------------

test('CommonMark 0.31.2 规范一致性', (t) => {
  const result = results.find((item) => item.id === 'commonmark');
  if (!result.examples) {
    t.skip(`语料缺失：${result.broken ?? rel(result.path)}（先运行 node tools/fetch-spec.mjs）`);
    return;
  }
  ensureReport();
  printSummary();
  console.log(`  CommonMark 通过率 ${percent(result.rate)}（${result.passed}/${result.total}）`);
  assert.ok(result.total > 0, '语料不应为空');
});

test('GFM 规范一致性', (t) => {
  const result = results.find((item) => item.id === 'gfm');
  if (!result.examples) {
    t.skip(`GFM 语料缺失：${result.broken ?? rel(result.path)}（可选，不影响主流程）`);
    return;
  }
  ensureReport();
  console.log(`  GFM 通过率 ${percent(result.rate)}（${result.passed}/${result.total}）`);
  assert.ok(result.total > 0, '语料不应为空');
});

test('规范化器自检：该忽略的忽略，该发现的必须发现', () => {
  const same = [
    ['我们额外加的 class', '<p><a class="md-link" href="/x">a</a></p>', '<p><a href="/x">a</a></p>'],
    ['code-block class', '<pre class="code-block"><code>x</code></pre>', '<pre><code>x</code></pre>'],
    ['table-wrap 包装', '<div class="table-wrap"><table><tbody><tr><td>x</td></tr></tbody></table></div>', '<table><tbody><tr><td>x</td></tr></tbody></table>'],
    ['data-* 属性', '<p data-src="1:2">x</p>', '<p>x</p>'],
    ['loading=lazy', '<p><img src="a.png" loading="lazy" /></p>', '<p><img src="a.png" /></p>'],
    ['自闭合差异', '<p>a<br />b</p>', '<p>a<br>b</p>'],
    ['属性顺序', '<p><img alt="a" src="b.png" /></p>', '<p><img src="b.png" alt="a" /></p>'],
    ['实体与字符', '<p>a &amp; b</p>', '<p>a &#38; b</p>'],
    ['块间空白', '<ul>\n<li>a</li>\n</ul>', '<ul><li>a</li></ul>'],
    ['表格对齐写法', '<table><tr><th align="left">a</th></tr></table>', '<table><tr><th style="text-align:left">a</th></tr></table>'],
  ];
  const different = [
    ['文本不同', '<p>foo</p>', '<p>bar</p>'],
    ['列表项数量不同', '<ul><li>a</li></ul>', '<ul><li>a</li><li>b</li></ul>'],
    ['强调丢失', '<p><em>a</em></p>', '<p>a</p>'],
    ['代码块尾随换行', '<pre><code>a\n</code></pre>', '<pre><code>a</code></pre>'],
    ['代码块语言不同', '<pre><code class="language-js">a</code></pre>', '<pre><code class="language-py">a</code></pre>'],
    ['链接地址不同', '<p><a href="/a">x</a></p>', '<p><a href="/b">x</a></p>'],
    ['链接 title 不同', '<p><a href="/a" title="t">x</a></p>', '<p><a href="/a">x</a></p>'],
    ['块级与行内结构不同', '<p>a<br />b</p>', '<p>a b</p>'],
    ['行内元素里的空白有含义', '<p><em>a</em> <em>b</em></p>', '<p><em>a</em><em>b</em></p>'],
    ['段落数量不同', '<p>a</p>\n<p>b</p>', '<p>a</p>'],
    ['表格单元格数量不同', '<table><tr><td>a</td></tr></table>', '<table><tr><td>a</td><td>b</td></tr></table>'],
  ];
  for (const [label, left, right] of same) {
    assert.deepEqual(canonicalHtml(left), canonicalHtml(right), `应视为等价：${label}`);
  }
  for (const [label, left, right] of different) {
    assert.notDeepEqual(canonicalHtml(left), canonicalHtml(right), `应判定为不同：${label}`);
  }
});

test('CommonMark 达到 85% 合格线（默认只报告，MDLEAF_SPEC_GATE=1 时硬失败）', (t) => {
  const result = results.find((item) => item.id === 'commonmark');
  if (!result.examples) {
    t.skip('语料缺失，无法判定合格线');
    return;
  }
  ensureReport();
  const met = result.rate >= COMMONMARK_THRESHOLD;
  const detail = result.sections
    .filter((section) => section.failed > 0)
    .slice(0, 5)
    .map((section) => `${section.section}=${percent(section.passed / section.total)}`)
    .join('，');
  console.log(
    `  合格线 ${percent(COMMONMARK_THRESHOLD)}：${met ? '达标' : `未达标（差 ${((COMMONMARK_THRESHOLD - result.rate) * 100).toFixed(1)} 个百分点）`}` +
      `，当前 ${percent(result.rate)}（${result.passed}/${result.total}）`,
  );
  console.log(`  未达标时的弱项：${detail || '无'}`);

  if (!met && process.env.MDLEAF_SPEC_GATE === '1') {
    assert.fail(
      `CommonMark 通过率 ${percent(result.rate)}（${result.passed}/${result.total}）低于合格线 ${percent(COMMONMARK_THRESHOLD)}；` +
        `弱项：${detail}；详见 test/report/conformance.md`,
    );
  }
  assert.ok(result.total > 0, '语料不应为空');
});
