import type { InlineNode, SourceSpan } from '../ast.js';
import {
  decodeEntitiesInText,
  decodeEntity,
  isPunctuationChar,
  isWhitespaceChar,
  unescapePunctuation,
} from '../util.js';

const ESCAPABLE = new Set('!"#$%&\'()*+,-./:;<=>?@[\\]^_`{|}~'.split(''));

interface Delim {
  kind: 'delim';
  char: '*' | '_' | '~' | '=';
  count: number;
  canOpen: boolean;
  canClose: boolean;
  span: SourceSpan;
}

type Token = InlineNode | Delim;

function isDelim(token: Token): token is Delim {
  return (token as Delim).kind === 'delim';
}

export interface LinkDefinition {
  href: string;
  title: string | null;
}

export interface InlineOptions {
  math: boolean;
  gfm: boolean;
  autolinks: boolean;
  breaks: boolean;
  /** 引用式链接定义表（标签已规范化）。 */
  defs?: Map<string, LinkDefinition>;
  /** 已定义的脚注 label（规范化后）。 */
  footnotes?: Set<string>;
}

const DEFAULT_OPTIONS: InlineOptions = { math: true, gfm: true, autolinks: false, breaks: false };

/** 引用标签规范化：反转义、折叠空白、大小写折叠。 */
export function normalizeLabel(raw: string): string {
  return raw.replace(/\\(.)/g, '$1').trim().replace(/\s+/g, ' ').toLowerCase();
}

function countChar(value: string, needle: string): number {
  let count = 0;
  for (const ch of value) if (ch === needle) count += 1;
  return count;
}

/** 括号数学定界符的内容是否像公式；避免把 CommonMark 的 `\[` 转义误判成公式。 */
function looksLikeMath(content: string): boolean {
  return (
    /[\p{L}\p{N}]/u.test(content) ||
    /\\[A-Za-z]/.test(content) ||
    /[\^_=+\-*/><]/.test(content)
  );
}

interface BareAutolink {
  node: InlineNode;
  next: number;
}

/**
 * GFM 裸 URL / 邮箱自动链接。
 * 只有行首、空白或标点前才触发，避免把单词中间的内容误判成链接。
 */
function matchBareAutolink(src: string, i: number, base: number): BareAutolink | null {
  const prev = i > 0 ? src[i - 1] : undefined;
  if (prev !== undefined && /[\p{L}\p{N}_@]/u.test(prev)) return null;

  // `<https://...>` 这类被尖括号包住的文本交给 CommonMark 自动链接 / 原文处理
  let before = i - 1;
  while (before >= 0 && /\s/u.test(src[before]!)) before -= 1;
  if (before >= 0 && src[before] === '<') return null;

  const rest = src.slice(i);
  const email = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.exec(rest);
  const url = /^(?:https?:\/\/|www\.)[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]+/i.exec(rest);

  let raw: string;
  let href: string;
  if (url) {
    raw = url[0];
    for (;;) {
      const last = raw[raw.length - 1];
      if (!last) return null;
      if (/[.,;:!?'"”’、。，；：！？*]/u.test(last)) {
        raw = raw.slice(0, -1);
        continue;
      }
      if (last === ')' && countChar(raw, '(') < countChar(raw, ')')) {
        raw = raw.slice(0, -1);
        continue;
      }
      if (last === ']' && countChar(raw, '[') < countChar(raw, ']')) {
        raw = raw.slice(0, -1);
        continue;
      }
      break;
    }
    href = /^www\./i.test(raw) ? `http://${raw}` : raw;
    if (/^www\./i.test(raw) && !/\.[A-Za-z]{2,}/.test(raw.slice(4))) return null;
    if (raw.length < 5) return null;
  } else if (email) {
    raw = email[0];
    for (;;) {
      const last = raw[raw.length - 1];
      if (!last || !/[.,;:!?'"”’、。，；：！？]/.test(last)) break;
      raw = raw.slice(0, -1);
    }
    if (raw.length < 4) return null;
    href = `mailto:${raw}`;
  } else {
    return null;
  }

  const span: SourceSpan = { start: base + i, end: base + i + raw.length };
  return {
    node: {
      type: 'link',
      href,
      title: null,
      children: [{ type: 'text', value: raw, span }],
      span,
    },
    next: i + raw.length,
  };
}

/** 解析行内 Markdown。base 为 src 在全文中的起始偏移。 */
export function parseInline(src: string, base = 0, options: InlineOptions = DEFAULT_OPTIONS): InlineNode[] {
  const tokens: Token[] = [];

  const pushText = (value: string, start: number, end: number): void => {
    const last = tokens[tokens.length - 1];
    if (last && !isDelim(last) && last.type === 'text') {
      last.value += value;
      last.span.end = end;
    } else {
      tokens.push({ type: 'text', value, span: { start, end } });
    }
  };

  /** 取出末尾文本节点的尾随空格数，用于硬换行判断。 */
  const takeTrailingSpaces = (): number => {
    const last = tokens[tokens.length - 1];
    if (!last || isDelim(last) || last.type !== 'text') return 0;
    const match = / +$/.exec(last.value);
    if (!match) return 0;
    const count = match[0].length;
    last.value = last.value.slice(0, -count);
    if (last.value === '') tokens.pop();
    return count;
  };

  const n = src.length;
  let i = 0;
  while (i < n) {
    const ch = src[i]!;

    // 反斜杠转义 / 硬换行
    if (ch === '\\') {
      const next = src[i + 1];
      // `\( ... \)` / `\[ ... \]` 数学定界符（KaTeX 常见写法）
      if (options.math && (next === '(' || next === '[')) {
        const closer = next === '(' ? '\\)' : '\\]';
        const end = src.indexOf(closer, i + 2);
        if (end !== -1) {
          const content = src.slice(i + 2, end);
          if (content.trim() !== '' && looksLikeMath(content)) {
            tokens.push({
              type: 'math',
              value: content,
              span: { start: base + i, end: base + end + closer.length },
            });
            i = end + closer.length;
            continue;
          }
        }
      }
      if (next === '\n') {
        tokens.push({ type: 'hardbreak', span: { start: base + i, end: base + i + 2 } });
        i += 2;
        continue;
      }
      if (next !== undefined && ESCAPABLE.has(next)) {
        pushText(next, base + i, base + i + 2);
        i += 2;
        continue;
      }
      pushText('\\', base + i, base + i + 1);
      i += 1;
      continue;
    }

    // 代码段
    if (ch === '`') {
      let run = 0;
      while (src[i + run] === '`') run += 1;
      let search = i + run;
      let closed = -1;
      while (search < n) {
        const idx = src.indexOf('`'.repeat(run), search);
        if (idx === -1) break;
        let len = 0;
        while (src[idx + len] === '`') len += 1;
        if (len === run) {
          closed = idx;
          break;
        }
        search = idx + len;
      }
      if (closed === -1) {
        pushText(src.slice(i, i + run), base + i, base + i + run);
        i += run;
        continue;
      }
      let content = src.slice(i + run, closed).replace(/\n/g, ' ');
      if (content.length >= 2 && content.startsWith(' ') && content.endsWith(' ') && content.trim() !== '') {
        content = content.slice(1, -1);
      }
      tokens.push({ type: 'code', value: content, span: { start: base + i, end: base + closed + run } });
      i = closed + run;
      continue;
    }

    // 脚注引用 `[^label]`（只匹配已定义的脚注，避免抢普通链接）
    if (ch === '[' && options.footnotes && options.footnotes.size > 0) {
      const ref = /^\[\^([^\]\s]+)\]/.exec(src.slice(i));
      if (ref) {
        const label = normalizeLabel(ref[1]!);
        if (options.footnotes.has(label)) {
          tokens.push({
            type: 'footnote',
            label,
            span: { start: base + i, end: base + i + ref[0].length },
          });
          i += ref[0].length;
          continue;
        }
      }
    }

    // 图片与链接
    if ((ch === '!' && src[i + 1] === '[') || ch === '[') {
      const parsed = parseLinkOrImage(src, i, base, ch === '!', options);
      if (parsed) {
        tokens.push(parsed.node);
        i = parsed.next;
        continue;
      }
    }

    // 自动链接 / 行内 HTML
    if (ch === '<') {
      const slice = src.slice(i);
      const auto = /^<([a-zA-Z][a-zA-Z0-9+.-]{1,31}:[^\s<>]*)>/.exec(slice);
      if (auto) {
        const url = auto[1]!;
        tokens.push({
          type: 'link',
          href: url,
          title: null,
          children: [{ type: 'text', value: url, span: { start: base + i + 1, end: base + i + 1 + url.length } }],
          span: { start: base + i, end: base + i + auto[0].length },
        });
        i += auto[0].length;
        continue;
      }
      const email = /^<([^\s@<>\\]+@[^\s@<>\\]+\.[^\s@<>\\]+)>/.exec(slice);
      if (email) {
        const addr = email[1]!;
        tokens.push({
          type: 'link',
          href: `mailto:${addr}`,
          title: null,
          children: [{ type: 'text', value: addr, span: { start: base + i + 1, end: base + i + 1 + addr.length } }],
          span: { start: base + i, end: base + i + email[0].length },
        });
        i += email[0].length;
        continue;
      }
      const raw = /^(?:<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<![A-Z][^>]*>)/.exec(slice);
      if (raw) {
        tokens.push({ type: 'html', value: raw[0], span: { start: base + i, end: base + i + raw[0].length } });
        i += raw[0].length;
        continue;
      }
      const tag = /^<\/?[a-zA-Z][\w-]*(?:\s+(?:[^<>"']|"[^"]*"|'[^']*')*)?\s*\/?>/.exec(slice);
      if (tag) {
        tokens.push({ type: 'html', value: tag[0], span: { start: base + i, end: base + i + tag[0].length } });
        i += tag[0].length;
        continue;
      }
      pushText('<', base + i, base + i + 1);
      i += 1;
      continue;
    }

    // GFM 裸 URL / 邮箱自动链接
    if (options.autolinks) {
      const bare = matchBareAutolink(src, i, base);
      if (bare) {
        tokens.push(bare.node);
        i = bare.next;
        continue;
      }
    }

    // 实体
    if (ch === '&') {
      const entity = /^&(#\d{1,7}|#[xX][0-9a-fA-F]{1,6}|[a-zA-Z][a-zA-Z0-9]{1,31});/.exec(src.slice(i));
      if (entity) {
        const decoded = decodeEntity(entity[1]!);
        if (decoded !== null) {
          pushText(decoded, base + i, base + i + entity[0].length);
          i += entity[0].length;
          continue;
        }
      }
      pushText('&', base + i, base + i + 1);
      i += 1;
      continue;
    }

    // 换行
    if (ch === '\n') {
      const spaces = takeTrailingSpaces();
      const hard = spaces >= 2 || options.breaks;
      tokens.push({ type: hard ? 'hardbreak' : 'softbreak', span: { start: base + i, end: base + i + 1 } });
      i += 1;
      continue;
    }

    // 数学公式
    if (ch === '$' && options.math) {
      const isDouble = src.startsWith('$$', i);
      const marker = isDouble ? '$$' : '$';
      const end = src.indexOf(marker, i + marker.length);
      if (end !== -1) {
        const content = src.slice(i + marker.length, end);
        const usable =
          content.trim() !== '' && !content.includes('\n') && !content.startsWith(' ') && !content.endsWith(' ');
        if (usable) {
          tokens.push({ type: 'math', value: content, span: { start: base + i, end: base + end + marker.length } });
          i = end + marker.length;
          continue;
        }
      }
      pushText(ch, base + i, base + i + 1);
      i += 1;
      continue;
    }

    // 强调分隔符
    if (ch === '*' || ch === '_' || ch === '~' || ch === '=') {
      const char = ch as Delim['char'];
      let run = 1;
      while (src[i + run] === ch) run += 1;
      const prev = i > 0 ? src[i - 1] : undefined;
      const next = src[i + run];
      const leftFlanking =
        !isWhitespaceChar(next) && (!isPunctuationChar(next) || isWhitespaceChar(prev) || isPunctuationChar(prev));
      const rightFlanking =
        !isWhitespaceChar(prev) && (!isPunctuationChar(prev) || isWhitespaceChar(next) || isPunctuationChar(next));

      let canOpen: boolean;
      let canClose: boolean;
      if (char === '_') {
        canOpen = leftFlanking && (!rightFlanking || isPunctuationChar(prev));
        canClose = rightFlanking && (!leftFlanking || isPunctuationChar(next));
      } else {
        canOpen = leftFlanking;
        canClose = rightFlanking;
      }
      if (char === '~' || char === '=') {
        canOpen = canOpen && run >= 2;
        canClose = canClose && run >= 2;
      }
      tokens.push({
        kind: 'delim',
        char,
        count: run,
        canOpen,
        canClose,
        span: { start: base + i, end: base + i + run },
      });
      i += run;
      continue;
    }

    pushText(ch, base + i, base + i + 1);
    i += 1;
  }

  return mergeText(resolveEmphasis(tokens));
}

function delimToText(token: Delim): InlineNode {
  return { type: 'text', value: token.char.repeat(token.count), span: token.span };
}

function mergeText(nodes: InlineNode[]): InlineNode[] {
  const out: InlineNode[] = [];
  for (const node of nodes) {
    const last = out[out.length - 1];
    if (node.type === 'text' && node.value === '') continue;
    if (last && last.type === 'text' && node.type === 'text') {
      last.value += node.value;
      last.span.end = node.span.end;
      continue;
    }
    out.push(node);
  }
  return out;
}

function resolveEmphasis(input: Token[], depth = 0): InlineNode[] {
  if (depth > 32) return input.map((token) => (isDelim(token) ? delimToText(token) : token));

  let tokens: Token[] = input;
  let stack: number[] = [];
  let i = 0;
  let guard = 0;

  while (i < tokens.length && guard < 100_000) {
    guard += 1;
    const token = tokens[i];
    if (!token || !isDelim(token)) {
      i += 1;
      continue;
    }

    if (token.canClose && token.count > 0) {
      let found = -1;
      for (let k = stack.length - 1; k >= 0; k -= 1) {
        const idx = stack[k]!;
        const opener = tokens[idx];
        if (opener && isDelim(opener) && opener.char === token.char && opener.count > 0) {
          found = idx;
          break;
        }
      }
      if (found !== -1) {
        const opener = tokens[found] as Delim;
        const isStar = token.char === '*' || token.char === '_';
        const use = isStar ? (opener.count >= 2 && token.count >= 2 ? 2 : 1) : 2;
        if (opener.count >= use && token.count >= use) {
          const children = resolveEmphasis(tokens.slice(found + 1, i), depth + 1);
          const span: SourceSpan = { start: opener.span.start, end: token.span.end };
          const type =
            token.char === '~'
              ? 'strike'
              : token.char === '='
                ? 'highlight'
                : use === 2
                  ? 'strong'
                  : 'emphasis';
          const node = { type, children, span } as InlineNode;

          opener.count -= use;
          token.count -= use;

          const before = tokens.slice(0, found);
          const mid: Token[] = [];
          let openerIndex = -1;
          let closerIndex = -1;
          if (opener.count > 0) {
            openerIndex = before.length;
            mid.push(opener);
          }
          mid.push(node);
          if (token.count > 0) {
            closerIndex = before.length + mid.length;
            mid.push(token);
          }
          tokens = [...before, ...mid, ...tokens.slice(i + 1)];
          stack = stack.filter((idx) => idx < found);
          if (openerIndex >= 0 && opener.canOpen) stack.push(openerIndex);
          i = closerIndex >= 0 ? closerIndex : before.length + mid.length;
          continue;
        }
      }
    }

    if (token.canOpen && token.count > 0) stack.push(i);
    i += 1;
  }

  return tokens.map((token) => (isDelim(token) ? delimToText(token) : token));
}

interface LinkResult {
  node: InlineNode;
  next: number;
}

function findClosingBracket(src: string, open: number): number {
  let depth = 0;
  for (let j = open; j < src.length; j += 1) {
    const ch = src[j];
    if (ch === '\\') {
      j += 1;
      continue;
    }
    if (ch === '`') {
      let run = 0;
      while (src[j + run] === '`') run += 1;
      const fence = '`'.repeat(run);
      const idx = src.indexOf(fence, j + run);
      if (idx !== -1) {
        j = idx + run - 1;
        continue;
      }
    }
    if (ch === '[') depth += 1;
    else if (ch === ']') {
      depth -= 1;
      if (depth === 0) return j;
    }
  }
  return -1;
}

interface InlineDestination {
  href: string;
  title: string | null;
  next: number;
}

function parseInlineDestination(src: string, from: number): InlineDestination | null {
  let k = from;
  while (k < src.length && /[ \t\n]/.test(src[k]!)) k += 1;

  let href = '';
  if (src[k] === '<') {
    k += 1;
    while (k < src.length && src[k] !== '>') {
      if (src[k] === '\\' && k + 1 < src.length) {
        href += src[k]! + src[k + 1]!;
        k += 2;
      } else {
        href += src[k];
        k += 1;
      }
    }
    if (src[k] !== '>') return null;
    k += 1;
  } else {
    let parens = 0;
    while (k < src.length) {
      const ch = src[k]!;
      if (ch === '\\' && k + 1 < src.length) {
        href += ch + src[k + 1]!;
        k += 2;
        continue;
      }
      if (/[ \t\n]/.test(ch)) break;
      if (ch === '(') parens += 1;
      else if (ch === ')') {
        if (parens === 0) break;
        parens -= 1;
      }
      href += ch;
      k += 1;
    }
  }

  while (k < src.length && /[ \t\n]/.test(src[k]!)) k += 1;

  let title: string | null = null;
  const quote = src[k];
  if (quote === '"' || quote === "'" || quote === '(') {
    const closer = quote === '(' ? ')' : quote;
    let value = '';
    k += 1;
    while (k < src.length && src[k] !== closer) {
      if (src[k] === '\\' && k + 1 < src.length) {
        value += src[k]! + src[k + 1]!;
        k += 2;
      } else {
        value += src[k];
        k += 1;
      }
    }
    if (src[k] !== closer) return null;
    k += 1;
    title = value;
    while (k < src.length && /[ \t\n]/.test(src[k]!)) k += 1;
  }

  if (src[k] !== ')') return null;
  return {
    href: decodeEntitiesInText(unescapePunctuation(href)),
    title: title === null ? null : decodeEntitiesInText(unescapePunctuation(title)),
    next: k + 1,
  };
}

function parseLinkOrImage(
  src: string,
  start: number,
  base: number,
  isImage: boolean,
  options: InlineOptions,
): LinkResult | null {
  const open = isImage ? start + 1 : start;
  if (src[open] !== '[') return null;
  const close = findClosingBracket(src, open);
  if (close === -1) return null;

  const inner = src.slice(open + 1, close);
  const after = src[close + 1];
  const children = (): InlineNode[] => parseInline(inner, base + open + 1, options);

  // 1) 行内链接 `[text](dest "title")`
  if (after === '(') {
    const destination = parseInlineDestination(src, close + 2);
    if (!destination) return null;
    const span: SourceSpan = { start: base + start, end: base + destination.next };
    if (isImage) {
      return {
        node: { type: 'image', src: destination.href, title: destination.title, alt: children(), span },
        next: destination.next,
      };
    }
    return {
      node: { type: 'link', href: destination.href, title: destination.title, children: children(), span },
      next: destination.next,
    };
  }

  const defs = options.defs;
  if (!defs) return null;

  // 2) 完整 / 折叠引用 `[text][label]`、`[text][]`
  let label: string | null = null;
  let next = close + 1;
  if (after === '[') {
    const labelClose = findClosingBracket(src, close + 1);
    if (labelClose === -1) return null;
    const raw = src.slice(close + 2, labelClose);
    label = raw.trim() === '' ? inner : raw;
    next = labelClose + 1;
  } else if (inner !== '') {
    // 3) 快捷引用 `[text]`
    label = inner;
  }
  if (label === null) return null;

  const definition = defs.get(normalizeLabel(label));
  if (!definition) return null;
  const span: SourceSpan = { start: base + start, end: base + next };
  if (isImage) {
    return {
      node: { type: 'image', src: definition.href, title: definition.title, alt: children(), span },
      next,
    };
  }
  return {
    node: { type: 'link', href: definition.href, title: definition.title, children: children(), span },
    next,
  };
}
