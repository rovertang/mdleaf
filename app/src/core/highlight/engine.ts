import { escapeHtml } from '../util.js';

/** token 类别，与 theme/code.css 的 .tok-* 一一对应。 */
export type TokClass =
  | 'com'
  | 'str'
  | 'num'
  | 'key'
  | 'fn'
  | 'typ'
  | 'var'
  | 'op'
  | 'tag'
  | 'attr'
  | 'builtin';

/** 输出缓冲：全部文本先转义，绝不产生可执行 HTML。 */
export class Tokens {
  private readonly parts: string[] = [];

  add(cls: TokClass | null, text: string): void {
    if (text.length === 0) return;
    this.parts.push(cls === null ? escapeHtml(text) : `<span class="tok-${cls}">${escapeHtml(text)}</span>`);
  }

  done(): string {
    return this.parts.join('');
  }
}

export const IDENT = /[A-Za-z_$\p{L}][\p{L}\p{N}_$]*/uy;

const CHAR_LITERAL = /'(?:\\.|[^'\\\n])'/y;
const RAW_HEAD = /(?:br|rb|r|b)(#*)"/y;
const TAG_NAME = /[A-Za-z][\w:.-]*/y;
const ATTR_NAME = /[^\s"'>/=]+/y;
const DECORATOR = /@[A-Za-z_$][\w$.]*/y;
const DIRECTIVE = /#[ \t]*[A-Za-z_]+/y;
const SPACE = /[ \t\r\n]/;
const DIGIT = /[0-9]/;
const WORD_CHAR = /[\p{L}\p{N}_$]/u;

export interface WordCtx {
  nextChar: string;
  afterDot: boolean;
  prevWord: string | null;
}

export interface CodeConfig {
  lineComments?: readonly string[];
  blockComments?: ReadonlyArray<readonly [string, string]>;
  quotes?: string;
  tripleQuote?: boolean;
  prefixes?: readonly string[];
  hashedRaw?: boolean;
  singleQuote?: 'string' | 'char';
  backtickRaw?: boolean;
  jsonKeys?: boolean;
  decorators?: boolean;
  directives?: boolean;
  jsx?: boolean;
  ident: RegExp;
  number: RegExp;
  ops: RegExp;
  keywords: ReadonlySet<string>;
  types?: ReadonlySet<string>;
  builtins?: ReadonlySet<string>;
  ignoreCase?: boolean;
  noUpperType?: boolean;
  declKeywords?: ReadonlySet<string>;
  classify?: (word: string, ctx: WordCtx) => TokClass | null;
}

/** 粘性匹配：只认 at 位置。 */
export function matchAt(re: RegExp, src: string, at: number): string | null {
  re.lastIndex = at;
  const found = re.exec(src);
  return found !== null && found.index === at ? found[0] : null;
}

/** at 之后第一个非空格字符（不跨行）。 */
export function nextMeaningful(src: string, at: number): string {
  for (let i = at; i < src.length; i += 1) {
    const ch = src[i];
    if (ch !== ' ' && ch !== '\t') return ch;
  }
  return '';
}

function endOfLine(src: string, at: number): number {
  const nl = src.indexOf('\n', at);
  return nl === -1 ? src.length : nl;
}

/** 引号字符串；未闭合时单行止于行尾、三引号止于文件尾。 */
export function scanQuoted(src: string, at: number, quote: string, triple: boolean, escaped: boolean): number {
  const sep = triple ? quote + quote + quote : quote;
  let i = at + sep.length;
  while (i < src.length) {
    const ch = src[i];
    if (escaped && ch === '\\') {
      i += 2;
      continue;
    }
    if (!triple && ch === '\n') return i;
    if (ch === quote) {
      if (!triple) return i + 1;
      if (src.startsWith(sep, i)) return i + sep.length;
    }
    i += 1;
  }
  return src.length;
}

function scanHashedRaw(src: string, quoteAt: number, hashes: number): number {
  const close = '"' + '#'.repeat(hashes);
  const found = src.indexOf(close, quoteAt + 1);
  return found === -1 ? src.length : found + close.length;
}

function matchPrefix(src: string, at: number, prefixes: readonly string[] | undefined): string | null {
  let best: string | null = null;
  for (const prefix of prefixes ?? []) {
    if (prefix.length === 0 || !src.startsWith(prefix, at)) continue;
    if (best === null || prefix.length > best.length) best = prefix;
  }
  return best;
}

function matchBlock(
  src: string,
  at: number,
  pairs: ReadonlyArray<readonly [string, string]> | undefined,
): readonly [string, string] | null {
  for (const pair of pairs ?? []) if (src.startsWith(pair[0], at)) return pair;
  return null;
}

/** 带前缀字符串（python r/b/f、rust r/b / r#"..."#）。 */
function tryPrefixed(src: string, at: number, cfg: CodeConfig): number | null {
  if (!/[A-Za-z]/.test(src[at] ?? '')) return null;
  if (cfg.hashedRaw === true) {
    const head = matchAt(RAW_HEAD, src, at);
    if (head !== null) {
      const hashes = (head.slice(0, -1).match(/#/g) ?? []).length;
      return scanHashedRaw(src, at + head.length - 1, hashes);
    }
  }
  for (const prefix of cfg.prefixes ?? []) {
    if (!src.startsWith(prefix, at)) continue;
    const quote = src[at + prefix.length];
    if (quote !== '"' && quote !== "'") continue;
    return scanQuoted(src, at + prefix.length, quote, cfg.tripleQuote === true && src.startsWith(quote.repeat(3), at + prefix.length), true);
  }
  return null;
}

function scanDirective(src: string, at: number, t: Tokens): number {
  const head = matchAt(DIRECTIVE, src, at);
  if (head === null) {
    t.add('op', '#');
    return at + 1;
  }
  t.add('key', head);
  let i = at + head.length;
  const name = head.slice(1).trim();
  if (name !== 'include' && name !== 'include_next' && name !== 'import' && name !== 'include_str' && name !== 'include_bytes') {
    return i;
  }
  let j = i;
  while (j < src.length && (src[j] === ' ' || src[j] === '\t')) j += 1;
  if (j > i) {
    t.add(null, src.slice(i, j));
    i = j;
  }
  if (src[i] === '<') {
    const close = src.indexOf('>', i);
    const end = close === -1 ? endOfLine(src, i) : close + 1;
    t.add('str', src.slice(i, end));
    return end;
  }
  if (src[i] === '"') {
    const end = scanQuoted(src, i, '"', false, true);
    t.add('str', src.slice(i, end));
    return end;
  }
  return i;
}

const TYPE_WORDS = new Set([
  'class',
  'struct',
  'enum',
  'interface',
  'trait',
  'type',
  'impl',
  'extends',
  'implements',
  'union',
  'namespace',
  'record',
  'protocol',
]);

function classifyWord(word: string, cfg: CodeConfig, ctx: WordCtx): TokClass | null {
  const custom = cfg.classify === undefined ? null : cfg.classify(word, ctx);
  if (custom !== null) return custom;
  const key = cfg.ignoreCase === true ? word.toLowerCase() : word;
  if (cfg.keywords.has(key)) return 'key';
  if (cfg.types !== undefined && cfg.types.has(key)) return 'typ';
  if (cfg.builtins !== undefined && cfg.builtins.has(key)) return 'builtin';
  if (cfg.noUpperType !== true && /^[A-Z][a-z0-9]/.test(word)) return 'typ';
  if (ctx.prevWord !== null && TYPE_WORDS.has(ctx.prevWord)) return 'typ';
  if (ctx.nextChar === '(') return 'fn';
  if (ctx.prevWord !== null && cfg.declKeywords !== undefined && cfg.declKeywords.has(ctx.prevWord)) return 'var';
  if (ctx.afterDot) return 'var';
  return null;
}

/** 通用代码扫描：注释 → 字符串 → 数字 → 标识符 → 运算符，单遍线性。 */
export function scanCode(src: string, cfg: CodeConfig, t: Tokens): void {
  const total = src.length;
  let i = 0;
  let prevWord: string | null = null;
  let afterDot = false;
  let lineStart = true;

  const advance = (end: number): void => {
    prevWord = null;
    afterDot = false;
    lineStart = false;
    i = end;
  };
  const step = (cls: TokClass | null, end: number, word?: string, dot?: boolean): void => {
    t.add(cls, src.slice(i, end));
    advance(end);
    prevWord = word ?? null;
    afterDot = dot ?? false;
  };

  while (i < total) {
    const ch = src[i];

    if (SPACE.test(ch)) {
      let j = i + 1;
      while (j < total && SPACE.test(src[j])) j += 1;
      const run = src.slice(i, j);
      t.add(null, run);
      if (run.indexOf('\n') !== -1) lineStart = true;
      i = j;
      continue;
    }

    if (cfg.directives === true && ch === '#' && lineStart) {
      advance(scanDirective(src, i, t));
      continue;
    }

    const lineComment = matchPrefix(src, i, cfg.lineComments);
    if (lineComment !== null) {
      const end = endOfLine(src, i);
      t.add('com', src.slice(i, end));
      advance(end);
      continue;
    }

    const block = matchBlock(src, i, cfg.blockComments);
    if (block !== null) {
      const close = src.indexOf(block[1], i + block[0].length);
      const end = close === -1 ? total : close + block[1].length;
      step('com', end);
      continue;
    }

    if (cfg.quotes !== undefined && cfg.quotes.indexOf(ch) !== -1) {
      if (ch === "'" && cfg.singleQuote === 'char') {
        const literal = matchAt(CHAR_LITERAL, src, i);
        if (literal === null) {
          step('op', i + 1);
          continue;
        }
        step('str', i + literal.length);
        continue;
      }
      if (ch === '`' && cfg.backtickRaw === true) {
        const close = src.indexOf('`', i + 1);
        step('str', close === -1 ? total : close + 1);
        continue;
      }
      const end = scanQuoted(src, i, ch, cfg.tripleQuote === true && src.startsWith(ch.repeat(3), i), true);
      step(cfg.jsonKeys === true && nextMeaningful(src, end) === ':' ? 'attr' : 'str', end);
      continue;
    }

    const prefixed = tryPrefixed(src, i, cfg);
    if (prefixed !== null) {
      step('str', prefixed);
      continue;
    }

    if (DIGIT.test(ch) || (ch === '.' && DIGIT.test(src[i + 1] ?? ''))) {
      const num = matchAt(cfg.number, src, i);
      if (num !== null && num.length > 0) {
        step('num', i + num.length);
        continue;
      }
    }

    if (cfg.decorators === true && ch === '@') {
      const decorator = matchAt(DECORATOR, src, i);
      if (decorator !== null && decorator.length > 1) {
        step('builtin', i + decorator.length);
        continue;
      }
    }

    if (cfg.jsx === true && ch === '<' && /[A-Za-z/>]/.test(src[i + 1] ?? '')) {
      advance(scanTag(src, i, t));
      continue;
    }

    if (WORD_CHAR.test(ch)) {
      const word = matchAt(cfg.ident, src, i);
      if (word !== null && word.length > 0) {
        const end = i + word.length;
        const ctx: WordCtx = { nextChar: nextMeaningful(src, end), afterDot, prevWord };
        step(classifyWord(word, cfg, ctx), end, word);
        continue;
      }
    }

    const opRun = matchAt(cfg.ops, src, i);
    if (opRun !== null && opRun.length > 0) {
      // JSX 不能把 `<` 吞进运算符串，否则 `}</div>` 的收尾标签会失去着色
      const cut = cfg.jsx === true ? opRun.indexOf('<') : -1;
      const run = cut > 0 ? opRun.slice(0, cut) : opRun;
      step('op', i + run.length, undefined, run[run.length - 1] === '.');
      continue;
    }

    step(null, i + 1);
  }
}

/** JSX 花括号表达式，按普通文本输出。 */
function scanBraces(src: string, at: number): number {
  let depth = 0;
  let i = at;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '"' || ch === "'" || ch === '`') {
      i = scanQuoted(src, i, ch, false, true);
      continue;
    }
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
    i += 1;
  }
  return src.length;
}

/** `<tag attr="v">` / `</tag>` / `<tag />`，返回 `>` 之后的位置。 */
export function scanTag(src: string, at: number, t: Tokens): number {
  let i = at;
  t.add('op', '<');
  i += 1;
  if (src[i] === '/') {
    t.add('op', '/');
    i += 1;
  }
  const name = matchAt(TAG_NAME, src, i);
  if (name !== null) {
    t.add('tag', name);
    i += name.length;
  }
  while (i < src.length) {
    const ch = src[i];
    if (ch === '{') {
      const end = scanBraces(src, i);
      const closed = end - 1 > i && src[end - 1] === '}';
      t.add('op', '{');
      t.add(null, src.slice(i + 1, closed ? end - 1 : end));
      if (closed) t.add('op', '}');
      i = end;
      continue;
    }
    if (ch === '>') {
      t.add('op', '>');
      return i + 1;
    }
    if (ch === '/' && src[i + 1] === '>') {
      t.add('op', '/>');
      return i + 2;
    }
    if (SPACE.test(ch)) {
      let j = i + 1;
      while (j < src.length && SPACE.test(src[j])) j += 1;
      t.add(null, src.slice(i, j));
      i = j;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const end = scanQuoted(src, i, ch, false, true);
      t.add('str', src.slice(i, end));
      i = end;
      continue;
    }
    if (ch === '=') {
      t.add('op', '=');
      i += 1;
      continue;
    }
    const attr = matchAt(ATTR_NAME, src, i);
    if (attr !== null && attr.length > 0) {
      t.add('attr', attr);
      i += attr.length;
      continue;
    }
    t.add(null, ch);
    i += 1;
  }
  return i;
}
