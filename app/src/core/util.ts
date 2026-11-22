import type { BlockNode, InlineNode } from './ast.js';
import { NAMED_ENTITIES } from './entities.js';

const ESCAPE_MAP: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
};

const ATTR_ESCAPE_MAP: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/** 转义 HTML 文本内容（引号在文本中没有特殊含义，保持原样以对齐 CommonMark 输出）。 */
export function escapeHtml(value: string): string {
  return value.replace(/[&<>]/g, (ch) => ESCAPE_MAP[ch] ?? ch);
}

/** 转义 HTML 属性值（含引号）。 */
export function escapeAttr(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => ATTR_ESCAPE_MAP[ch] ?? ch);
}

/** 取行内节点的纯文本内容（用于标题 id、图片 alt、大纲）。 */
export function inlineText(nodes: InlineNode[]): string {
  let out = '';
  for (const node of nodes) {
    switch (node.type) {
      case 'text':
      case 'code':
      case 'math':
        out += node.value;
        break;
      case 'softbreak':
      case 'hardbreak':
        out += ' ';
        break;
      case 'html':
        break;
      case 'footnote':
        break;
      case 'image':
        out += inlineText(node.alt);
        break;
      default:
        out += inlineText(node.children);
        break;
    }
  }
  return out;
}

const SLUG_STRIP = /[^\p{L}\p{N}\p{M}\s_-]/gu;

export function slugify(text: string, fallback = 'section'): string {
  const base = text
    .normalize('NFKC')
    .toLowerCase()
    .replace(SLUG_STRIP, '')
    .trim()
    .replace(/\s+/g, '-');
  return base || fallback;
}

/** 为文档里所有标题分配唯一 id（原地修改）。 */
export function assignHeadingIds(blocks: BlockNode[]): void {
  const used = new Map<string, number>();
  const visit = (nodes: BlockNode[]): void => {
    for (const node of nodes) {
      if (node.type === 'heading') {
        const base = slugify(inlineText(node.children), `section-${node.depth}`);
        const seen = used.get(base) ?? 0;
        used.set(base, seen + 1);
        node.id = seen === 0 ? base : `${base}-${seen}`;
      } else if (node.type === 'blockquote' || node.type === 'list') {
        if (node.type === 'blockquote') visit(node.children);
        else for (const item of node.children) visit(item.children);
      }
    }
  };
  visit(blocks);
}

/** HTML 规范化（HTML5 数字实体指向 C1 区时按 Windows-1252 映射）。 */
const C1_REPLACEMENTS: Record<number, number> = {
  0x80: 0x20ac,
  0x82: 0x201a,
  0x83: 0x0192,
  0x84: 0x201e,
  0x85: 0x2026,
  0x86: 0x2020,
  0x87: 0x2021,
  0x88: 0x02c6,
  0x89: 0x2030,
  0x8a: 0x0160,
  0x8b: 0x2039,
  0x8c: 0x0152,
  0x8e: 0x017d,
  0x91: 0x2018,
  0x92: 0x2019,
  0x93: 0x201c,
  0x94: 0x201d,
  0x95: 0x2022,
  0x96: 0x2013,
  0x97: 0x2014,
  0x98: 0x02dc,
  0x99: 0x2122,
  0x9a: 0x0161,
  0x9b: 0x203a,
  0x9c: 0x0153,
  0x9e: 0x017e,
  0x9f: 0x0178,
};

/** 解码 HTML 实体；无法识别返回 null。 */
export function decodeEntity(name: string): string | null {
  if (name.startsWith('#')) {
    const hex = name[1] === 'x' || name[1] === 'X';
    let code = Number.parseInt(hex ? name.slice(2) : name.slice(1), hex ? 16 : 10);
    if (!Number.isFinite(code)) return null;
    if (code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return '\uFFFD';
    if (code >= 0x80 && code <= 0x9f) code = C1_REPLACEMENTS[code] ?? code;
    return String.fromCodePoint(code);
  }
  return NAMED_ENTITIES[name] ?? null;
}

export function isWhitespaceChar(ch: string | undefined): boolean {
  return ch === undefined || /\s/u.test(ch);
}

export function isPunctuationChar(ch: string | undefined): boolean {
  return ch !== undefined && /[\p{P}\p{S}]/u.test(ch);
}

const ESCAPABLE_PUNCT = /[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]/;

/** 反斜杠只转义标点；`\b` 这类保留反斜杠本身。 */
export function unescapePunctuation(value: string): string {
  let out = '';
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i]!;
    if (ch === '\\' && i + 1 < value.length && ESCAPABLE_PUNCT.test(value[i + 1]!)) {
      out += value[i + 1];
      i += 1;
      continue;
    }
    out += ch;
  }
  return out;
}

/** 解码文本中的全部 HTML 实体（用于链接目标、title、围栏 info 串）。 */
export function decodeEntitiesInText(value: string): string {
  return value.replace(
    /&(#\d{1,7}|#[xX][0-9a-fA-F]{1,6}|[a-zA-Z][a-zA-Z0-9]{1,31});/g,
    (whole, name: string) => decodeEntity(name) ?? whole,
  );
}

const URL_SAFE = /[A-Za-z0-9\-_.!~*'();/?:@&=+$,#]/;

/** 按 CommonMark 要求做 URL 规范化：保留已有百分号转义，其余非安全字符按 UTF-8 百分号编码。 */
export function normalizeUrl(value: string): string {
  let out = '';
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i]!;
    if (ch === '%' && /^[0-9a-fA-F]{2}$/.test(value.slice(i + 1, i + 3))) {
      out += `%${value.slice(i + 1, i + 3).toUpperCase()}`;
      i += 2;
      continue;
    }
    if (ch.charCodeAt(0) < 128 && URL_SAFE.test(ch)) {
      out += ch;
      continue;
    }
    for (const byte of new TextEncoder().encode(ch)) {
      out += `%${byte.toString(16).toUpperCase().padStart(2, '0')}`;
    }
  }
  return out;
}
