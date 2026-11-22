import type { CodeConfig } from './engine.js';
import { IDENT, matchAt, nextMeaningful, scanQuoted, scanTag, Tokens } from './engine.js';

const w = (s: string): ReadonlySet<string> => new Set(s.split(' ').filter(Boolean));
const isWs = (ch: string): boolean => ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n';

const C_OPS = /[+\-*/%=!<>&|^~?:;,.()[\]{}@#\\]+/y;
const SQL_OPS = /[+\-*/%=<>!|^~?:;,.()[\]{}]+/y;
/** 统一数字字面量：hex/bin/oct、小数、指数、数字分隔符、后缀（u8/i64/f/j/n）。 */
const NUM =
  /0[xX][0-9a-fA-F_']+[uUlLfF]*n?|0[bB][01_']+[uUlL]*n?|0[oO]?[0-7_]+[iu]?|(?:\d[\d_']*(?:\.[\d_]*)?|\.\d[\d_']*)(?:[eE][+-]?\d+)?(?:[jJ]|[uUlLfFdDn](?:8|16|32|64|128|size)?|\d+size)?/y;

/* ---------------------------------------------------------------- 语言配置 */

const JS_KW = w(
  'as async await break case catch class const continue debugger default delete do else export extends finally for ' +
    'from function get if import in instanceof let new of return set static super switch this throw try typeof var ' +
    'void while with yield true false null undefined',
);
const TS_EXTRA = w(
  'abstract accessor asserts declare enum implements infer interface is keyof module namespace override private ' +
    'protected public readonly satisfies symbol type unique using',
);
const JS_BUILTIN = w(
  'console window document globalThis process require module exports Math JSON Object Array String Number Boolean ' +
    'Symbol BigInt Promise Date RegExp Error Map Set WeakMap Proxy Reflect setTimeout setInterval fetch URL ' +
    'localStorage performance navigator NaN Infinity',
);
const TS_KW: ReadonlySet<string> = new Set([...JS_KW, ...TS_EXTRA]);
const C_BASE = { lineComments: ['//'] as const, blockComments: [['/*', '*/']] as const, ident: IDENT, ops: C_OPS };

const JS: CodeConfig = {
  ...C_BASE, quotes: '"\'`', number: NUM, keywords: JS_KW, builtins: JS_BUILTIN, declKeywords: w('const let var'),
};

const PY: CodeConfig = {
  lineComments: ['#'], quotes: '"\'', tripleQuote: true, prefixes: ['rb', 'br', 'fr', 'rf', 'r', 'b', 'f', 'u'],
  decorators: true, ident: IDENT, number: NUM, ops: C_OPS,
  keywords: w(
    'False None True and as assert async await break class continue def del elif else except finally for from global ' +
      'if import in is lambda nonlocal not or pass raise return try while with yield match case',
  ),
  types: w('int float complex str bytes bytearray bool list dict set frozenset tuple range object type memoryview'),
  builtins: w(
    'print len range open enumerate zip map filter sorted reversed sum min max abs any all isinstance issubclass ' +
      'getattr setattr hasattr repr input id hash iter next dir vars format round chr ord hex bin callable super ' +
      'property self cls Exception ValueError TypeError KeyError IndexError RuntimeError',
  ),
};

const RUST: CodeConfig = {
  ...C_BASE, quotes: '"\'', singleQuote: 'char', hashedRaw: true, number: NUM,
  keywords: w(
    'as async await break const continue crate dyn else enum extern fn for if impl in let loop match mod move mut ' +
      'pub ref return self Self static struct super trait type unsafe use where while yield macro_rules true false',
  ),
  types: w(
    'i8 i16 i32 i64 i128 isize u8 u16 u32 u64 u128 usize f32 f64 bool char str String Vec Option Result Box Rc Arc ' +
      'HashMap HashSet BTreeMap Path PathBuf Cow',
  ),
  builtins: w(
    'println print eprintln eprint format vec panic assert assert_eq assert_ne todo unreachable write writeln matches ' +
      'include_str include_bytes env concat stringify Some None Ok Err drop clone',
  ),
  declKeywords: w('let mut const static fn struct enum type impl trait mod use'),
};

const GO: CodeConfig = {
  ...C_BASE, quotes: '"\'`', singleQuote: 'char', backtickRaw: true, number: NUM,
  keywords: w(
    'break case chan const continue default defer else fallthrough for func go goto if import interface map package ' +
      'range return select struct switch type var true false nil iota',
  ),
  types: w(
    'bool byte complex64 complex128 error float32 float64 int int8 int16 int32 int64 rune string uint uint8 uint16 ' +
      'uint32 uint64 uintptr any comparable',
  ),
  builtins: w('append cap close complex copy delete imag len make max min new panic print println real recover clear'),
  declKeywords: w('var const type'),
};

const JAVA: CodeConfig = {
  ...C_BASE, quotes: '"\'', singleQuote: 'char', tripleQuote: true, decorators: true, number: NUM,
  keywords: w(
    'abstract assert boolean break byte case catch char class const continue default do double else enum extends ' +
      'final finally float for goto if implements import instanceof int interface long native new non-sealed package ' +
      'permits private protected public record return sealed short static strictfp super switch synchronized this ' +
      'throw throws transient try var void volatile while yield true false null',
  ),
  types: w(
    'String Integer Long Double Float Boolean Character Byte Short Object List Map Set Optional Stream Exception ' +
      'RuntimeException Throwable Thread Math System Class Number Comparable Collection ArrayList HashMap HashSet ' +
      'StringBuilder',
  ),
  declKeywords: w('var'),
};

const C: CodeConfig = {
  ...C_BASE, quotes: '"\'', singleQuote: 'char', directives: true, number: NUM,
  keywords: w(
    'auto break case char const continue default do double else enum extern float for goto if inline int long ' +
      'register restrict return short signed sizeof static struct switch typedef union unsigned void volatile while ' +
      'class namespace template typename public private protected virtual override final new delete using friend ' +
      'operator explicit constexpr noexcept nullptr true false try catch throw this static_cast dynamic_cast ' +
      'reinterpret_cast const_cast mutable decltype alignof concept requires co_await co_return co_yield export ' +
      'module import thread_local',
  ),
  types: w(
    'size_t ssize_t ptrdiff_t wchar_t char16_t char32_t int8_t uint8_t int16_t uint16_t int32_t uint32_t int64_t ' +
      'uint64_t intptr_t uintptr_t FILE string vector map set pair unique_ptr shared_ptr ostream istream',
  ),
  builtins: w(
    'printf fprintf sprintf snprintf malloc calloc realloc free memcpy memset memmove strlen strcmp strcpy exit abort ' +
      'assert fopen fclose fread fwrite stdout stderr',
  ),
  declKeywords: w('int char float double long short unsigned signed auto const static extern struct enum union void size_t'),
};

const SQL: CodeConfig = {
  lineComments: ['--', '#'], blockComments: [['/*', '*/']], quotes: '"\'', ignoreCase: true, noUpperType: true,
  ident: IDENT, number: NUM, ops: SQL_OPS,
  keywords: w(
    'select from where and or not null is in between like ilike exists group by order having limit offset insert into ' +
      'values update set delete create alter drop truncate table index view join left right inner outer full cross on ' +
      'as distinct union all case when then else end primary key foreign references default unique check constraint ' +
      'returning with recursive asc desc if begin commit rollback grant revoke use database schema trigger procedure ' +
      'function returns declare cast interval over partition',
  ),
  types: w(
    'int integer smallint bigint tinyint decimal numeric float double real char varchar nvarchar text blob date time ' +
      'timestamp datetime boolean bool serial json jsonb uuid',
  ),
  builtins: w(
    'count sum avg min max coalesce cast now current_date current_timestamp concat substring length upper lower trim ' +
      'round abs json_extract array_agg row_number rank',
  ),
};

const JSONC: CodeConfig = { quotes: '"', jsonKeys: true, ident: IDENT, number: NUM, ops: C_OPS, keywords: w('true false null') };

const CONFIGS: Record<string, CodeConfig> = {
  js: JS, ts: { ...JS, keywords: TS_KW }, jsx: { ...JS, jsx: true }, tsx: { ...JS, keywords: TS_KW, jsx: true },
  json: JSONC, python: PY, rust: RUST, go: GO, java: JAVA, c: C, cpp: C, sql: SQL,
};

export function codeConfigFor(key: string): CodeConfig | null {
  return Object.prototype.hasOwnProperty.call(CONFIGS, key) ? CONFIGS[key] : null;
}

/* ---------------------------------------------------------------- 行扫描工具 */

/** 逐行遍历，由这里补回换行符，保证高亮文本与源码完全一致。 */
function eachLine(src: string, t: Tokens, visit: (line: string) => void): void {
  let pos = 0;
  while (pos < src.length) {
    const nl = src.indexOf('\n', pos);
    visit(src.slice(pos, nl === -1 ? src.length : nl));
    if (nl === -1) return;
    t.add(null, '\n');
    pos = nl + 1;
  }
}

/** 行首缩进原样输出，返回去掉缩进后的内容。 */
function trimIndent(line: string, t: Tokens): string {
  let i = 0;
  while (i < line.length && (line[i] === ' ' || line[i] === '\t')) i += 1;
  t.add(null, line.slice(0, i));
  return line.slice(i);
}

/* ---------------------------------------------------------------- Shell */

const SH_KW = w(
  'if then elif else fi for while until do done case esac function in select time return exit local export readonly ' +
    'declare typeset unset shift source alias unalias eval exec trap wait let set umask break continue true false',
);
const SH_CMD = w(
  'echo printf read cd pwd test ls cat grep egrep fgrep sed awk cut sort uniq head tail wc find xargs tr diff cp mv ' +
    'rm mkdir touch chmod chown ln tar gzip zip unzip curl wget git npm pnpm npx yarn node python python3 pip make ' +
    'cmake cargo go docker kubectl ssh scp rsync systemctl kill ps top sudo su apt yum brew jq tee env which man less ' +
    'more vim nano code',
);
const SH_VAR = /\$(?:\{[^}]*\}|\(\(?|[A-Za-z_][\w]*|\d+|[?#@*!$_-])/y;
const SH_FLAG = /--?[A-Za-z][\w-]*/y;
const SH_NUM = /0[xX][0-9a-fA-F]+|(?:\d+(?:\.\d*)?|\.\d+)/y;
const SH_OPS = /[|&;()<>{}[\]!=]+/y;
const SH_WORD = /[^\s|&;()<>{}[\]'"`$#]+/y;

export function scanShell(src: string, t: Tokens): void {
  const total = src.length;
  let i = 0, expectCommand = true, prev = ' ';

  while (i < total) {
    const ch = src[i];

    if (isWs(ch)) {
      let j = i + 1;
      while (j < total && isWs(src[j])) j += 1;
      const run = src.slice(i, j);
      t.add(null, run);
      if (run.indexOf('\n') !== -1) expectCommand = true;
      prev = ' ';
      i = j;
      continue;
    }

    if (ch === '#' && (i === 0 || /[\s;|&(]/.test(prev))) {
      const nl = src.indexOf('\n', i);
      t.add('com', src.slice(i, nl === -1 ? total : nl));
      i = nl === -1 ? total : nl;
      prev = '#';
      continue;
    }

    if (ch === '\\') { t.add('op', src.slice(i, i + 2)); i += 2; prev = 'x'; continue; }

    if (ch === "'") {
      const close = src.indexOf("'", i + 1);
      const end = close === -1 ? total : close + 1;
      t.add('str', src.slice(i, end));
      i = end;
      prev = 'x';
      continue;
    }

    if (ch === '"' || ch === '`') {
      const end = scanQuoted(src, i, ch, false, true);
      t.add('str', src.slice(i, end));
      i = end;
      prev = 'x';
      continue;
    }

    const variable = ch === '$' ? matchAt(SH_VAR, src, i) : null;
    if (variable !== null && variable.length > 1) { t.add('var', variable); i += variable.length; prev = 'x'; continue; }

    const flag = ch === '-' && /[\s]/.test(prev) ? matchAt(SH_FLAG, src, i) : null;
    if (flag !== null) { t.add('attr', flag); i += flag.length; prev = 'x'; continue; }

    const num = /[0-9]/.test(ch) ? matchAt(SH_NUM, src, i) : null;
    if (num !== null) { t.add('num', num); i += num.length; prev = 'x'; continue; }

    if (/[A-Za-z_\p{L}]/u.test(ch)) {
      const word = matchAt(IDENT, src, i);
      if (word !== null) {
        const end = i + word.length;
        if (SH_KW.has(word)) {
          t.add('key', word);
          expectCommand = /^(then|do|else|elif|in)$/.test(word);
        } else if (src[end] === '=') t.add('var', word);
        else if (expectCommand) { t.add('fn', word); expectCommand = false; }
        else t.add(SH_CMD.has(word) ? 'builtin' : null, word);
        i = end;
        prev = 'x';
        continue;
      }
    }

    const wordy = matchAt(SH_WORD, src, i);
    if (wordy !== null && wordy.length > 0) { t.add(null, wordy); i += wordy.length; prev = 'x'; continue; }

    const ops = matchAt(SH_OPS, src, i);
    if (ops !== null && ops.length > 0) {
      t.add('op', ops);
      if (/[|;&(]/.test(ops[ops.length - 1])) expectCommand = true;
      i += ops.length;
      prev = 'x';
      continue;
    }

    t.add(null, ch);
    i += 1;
    prev = ch;
  }
}

/* ---------------------------------------------------------------- HTML / XML */

export function scanHtml(src: string, t: Tokens): void {
  const total = src.length;
  let i = 0;

  while (i < total) {
    if (src[i] !== '<') {
      let end = src.indexOf('<', i);
      if (end === -1) end = total;
      t.add(null, src.slice(i, end));
      i = end;
      continue;
    }
    if (src.startsWith('<!--', i)) {
      const close = src.indexOf('-->', i + 4);
      const end = close === -1 ? total : close + 3;
      t.add('com', src.slice(i, end));
      i = end;
      continue;
    }
    if (src.startsWith('<![CDATA[', i)) {
      const close = src.indexOf(']]>', i);
      const end = close === -1 ? total : close + 3;
      t.add('str', src.slice(i, end));
      i = end;
      continue;
    }
    if (src.startsWith('<!', i) || src.startsWith('<?', i)) {
      const close = src.indexOf('>', i);
      const end = close === -1 ? total : close + 1;
      t.add('builtin', src.slice(i, end));
      i = end;
      continue;
    }
    if (/[A-Za-z/]/.test(src[i + 1] ?? '')) { i = scanTag(src, i, t); continue; }
    t.add(null, src[i]);
    i += 1;
  }
}

/* ---------------------------------------------------------------- CSS */

const CSS_AT = /@[-\w]+/y;
const CSS_IDENT = /-{0,2}[A-Za-z_][\w-]*/y;
const CSS_HEX = /#[0-9a-fA-F]{3,8}\b/y;
const CSS_IMPORTANT = /![ \t]*important\b/y;
const CSS_NUM = /[+-]?(?:\d*\.\d+|\d+)(?:%|[a-zA-Z]+)?/y;
const CSS_OPS = /[{}();:,\[\]>+~=*\/]/y;

export function scanCss(src: string, t: Tokens): void {
  const total = src.length;
  let i = 0, depth = 0;

  while (i < total) {
    const ch = src[i];

    if (isWs(ch)) {
      let j = i + 1;
      while (j < total && isWs(src[j])) j += 1;
      t.add(null, src.slice(i, j));
      i = j;
      continue;
    }

    if (src.startsWith('/*', i)) {
      const close = src.indexOf('*/', i + 2);
      const end = close === -1 ? total : close + 2;
      t.add('com', src.slice(i, end));
      i = end;
      continue;
    }

    if (ch === '"' || ch === "'") {
      const end = scanQuoted(src, i, ch, false, true);
      t.add('str', src.slice(i, end));
      i = end;
      continue;
    }

    if (ch === '@') {
      const at = matchAt(CSS_AT, src, i);
      if (at !== null) { t.add('key', at); i += at.length; continue; }
    }

    if (ch === '!') {
      const important = matchAt(CSS_IMPORTANT, src, i);
      if (important !== null) { t.add('key', important); i += important.length; continue; }
    }

    if (ch === '#') {
      const hex = matchAt(CSS_HEX, src, i);
      if (hex !== null) { t.add('num', hex); i += hex.length; continue; }
      const id = matchAt(CSS_IDENT, src, i + 1);
      if (id !== null) { t.add('var', '#' + id); i += id.length + 1; continue; }
    }

    if (ch === '.' && depth === 0) {
      const cls = matchAt(CSS_IDENT, src, i + 1);
      if (cls !== null) { t.add('var', '.' + cls); i += cls.length + 1; continue; }
    }

    if (/[0-9]/.test(ch) || ((ch === '-' || ch === '+' || ch === '.') && /[0-9]/.test(src[i + 1] ?? ''))) {
      const num = matchAt(CSS_NUM, src, i);
      if (num !== null) { t.add('num', num); i += num.length; continue; }
    }

    const ident = matchAt(CSS_IDENT, src, i);
    if (ident !== null && ident.length > 0) {
      const next = nextMeaningful(src, i + ident.length);
      t.add(
        ident.startsWith('--') ? 'var' : next === '(' ? 'builtin' : depth > 0 && next === ':' ? 'attr' : depth === 0 ? 'tag' : null,
        ident,
      );
      i += ident.length;
      continue;
    }

    const ops = matchAt(CSS_OPS, src, i);
    if (ops !== null && ops.length > 0) {
      t.add('op', ops);
      for (const op of ops) {
        if (op === '{') depth += 1;
        else if (op === '}') depth = Math.max(depth - 1, 0);
      }
      i += ops.length;
      continue;
    }

    t.add(null, ch);
    i += 1;
  }
}

/* ---------------------------------------------------------------- Markdown */

const MD_SPECIAL = /[`*_~[\]<!\\]/;

function scanMdInline(text: string, t: Tokens): void {
  const total = text.length;
  let i = 0;

  while (i < total) {
    const ch = text[i];

    if (ch === '`') {
      const close = text.indexOf('`', i + 1);
      const end = close === -1 ? total : close + 1;
      t.add('str', text.slice(i, end));
      i = end;
      continue;
    }

    if (ch === '*' || ch === '_' || ch === '~') {
      let j = i + 1;
      while (j < total && text[j] === ch) j += 1;
      t.add('op', text.slice(i, j));
      i = j;
      continue;
    }

    if (ch === '[' || (ch === '!' && text[i + 1] === '[')) {
      const open = ch === '!' ? i + 1 : i;
      const closeBracket = text.indexOf(']', open + 1);
      const closeParen = closeBracket === -1 ? -1 : text.indexOf(')', closeBracket + 1);
      if (closeBracket !== -1 && text[closeBracket + 1] === '(' && closeParen !== -1) {
        if (ch === '!') t.add('op', '!');
        t.add('op', '[');
        t.add('var', text.slice(open + 1, closeBracket));
        t.add('op', '](');
        t.add('str', text.slice(closeBracket + 2, closeParen));
        t.add('op', ')');
        i = closeParen + 1;
        continue;
      }
      t.add(null, ch);
      i += 1;
      continue;
    }

    if (ch === '<') {
      const close = text.indexOf('>', i);
      if (close !== -1) { t.add('str', text.slice(i, close + 1)); i = close + 1; continue; }
    }

    if (ch === '\\' && i + 1 < total) { t.add('op', text.slice(i, i + 2)); i += 2; continue; }

    let end = i + 1;
    while (end < total && !MD_SPECIAL.test(text[end])) end += 1;
    t.add(null, text.slice(i, end));
    i = end;
  }
}

export function scanMarkdown(src: string, t: Tokens): void {
  let fence: string | null = null;

  eachLine(src, t, (line) => {
    if (fence !== null) {
      const close = /^\s{0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
      if (close !== null && close[1][0] === fence[0] && close[1].length >= fence.length) {
        t.add('key', close[1]);
        fence = null;
      } else t.add(null, line);
      return;
    }

    const open = /^(\s{0,3})(`{3,}|~{3,})(.*)$/.exec(line);
    if (open !== null) {
      t.add(null, open[1]);
      t.add('key', open[2]);
      const info = open[3];
      t.add(null, info.slice(0, info.length - info.trimStart().length));
      if (info.trim().length > 0) t.add('attr', info.trim());
      fence = open[2];
      return;
    }

    if (line.trim() === '') { t.add(null, line); return; }

    const quote = /^(\s{0,3}(?:>[ \t]?)+)([\s\S]*)$/.exec(line);
    if (quote !== null) { t.add('op', quote[1]); scanMdInline(quote[2], t); return; }

    const heading = /^(\s{0,3})(#{1,6})([ \t]+)([\s\S]*)$/.exec(line);
    if (heading !== null) {
      t.add(null, heading[1]);
      t.add('key', heading[2]);
      t.add(null, heading[3]);
      t.add('typ', heading[4]);
      return;
    }

    if (/^\s{0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/.test(line)) { t.add('op', line); return; }

    const list = /^(\s*)([-+*]|\d{1,9}[.)])([ \t]+)([\s\S]*)$/.exec(line);
    if (list !== null) {
      t.add(null, list[1]);
      t.add('op', list[2]);
      t.add(null, list[3]);
      scanMdInline(list[4], t);
      return;
    }

    scanMdInline(line, t);
  });
}

/* ---------------------------------------------------------------- YAML / INI / TOML */

const SC_WORD = /[A-Za-z_][\w.-]*/y;
const SC_REF = /[&*][\w.-]+/y;
const SC_TAG = /![!<]?[\w.:/-]*/y;
const SC_NUM = /[-+]?(?:\d[\d_]*(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/y;
const SC_DATE = /\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?)?/y;
const SC_OPS = /[:,{}\[\]-]+/y;
const YAML_NULL = new Set(['true', 'false', 'yes', 'no', 'on', 'off', 'null', '~']);

interface ScalarOptions {
  yamlNulls: boolean;
  comments: string;
  dates: boolean;
}

/** YAML/INI/TOML 的值区：字符串、数字、布尔、引用、注释。 */
function scanScalar(text: string, t: Tokens, o: ScalarOptions): void {
  const total = text.length;
  let i = 0;

  while (i < total) {
    const ch = text[i];

    if (ch === ' ' || ch === '\t') {
      let j = i + 1;
      while (j < total && (text[j] === ' ' || text[j] === '\t')) j += 1;
      t.add(null, text.slice(i, j));
      i = j;
      continue;
    }

    if (o.comments.indexOf(ch) !== -1 && (i === 0 || /[ \t]/.test(text[i - 1]))) {
      t.add('com', text.slice(i));
      return;
    }

    if (ch === '"' || ch === "'") {
      const end = scanQuoted(text, i, ch, false, true);
      t.add('str', text.slice(i, end));
      i = end;
      continue;
    }

    if (ch === '|' || ch === '>') {
      let j = i + 1;
      while (j < total && (text[j] === '+' || text[j] === '-')) j += 1;
      t.add('op', text.slice(i, j));
      i = j;
      continue;
    }

    if (ch === '&' || ch === '*') {
      const ref = matchAt(SC_REF, text, i);
      if (ref !== null) { t.add('var', ref); i += ref.length; continue; }
    }

    if (ch === '!') {
      const tag = matchAt(SC_TAG, text, i);
      if (tag !== null) { t.add('builtin', tag); i += tag.length; continue; }
    }

    if (ch === '~') { t.add('key', ch); i += 1; continue; }

    if (o.dates && /[0-9]/.test(ch)) {
      const date = matchAt(SC_DATE, text, i);
      if (date !== null && date.length > 4) { t.add('num', date); i += date.length; continue; }
    }

    if (/[0-9]/.test(ch) || ((ch === '-' || ch === '+' || ch === '.') && /[0-9]/.test(text[i + 1] ?? ''))) {
      const num = matchAt(SC_NUM, text, i);
      if (num !== null) { t.add('num', num); i += num.length; continue; }
    }

    if (/[A-Za-z_$]/.test(ch)) {
      const word = matchAt(SC_WORD, text, i);
      if (word !== null) {
        const lower = word.toLowerCase();
        t.add(o.yamlNulls ? (YAML_NULL.has(lower) ? 'key' : null) : /^(true|false)$/.test(lower) ? 'key' : null, word);
        i += word.length;
        continue;
      }
    }

    const ops = matchAt(SC_OPS, text, i);
    if (ops !== null && ops.length > 0) { t.add('op', ops); i += ops.length; continue; }

    t.add(null, ch);
    i += 1;
  }
}

const YAML_OPTS: ScalarOptions = { yamlNulls: true, comments: '#', dates: false };
const INI_OPTS: ScalarOptions = { yamlNulls: false, comments: '#;', dates: true };

export function scanYaml(src: string, t: Tokens): void {
  eachLine(src, t, (line) => {
    let rest = trimIndent(line, t);
    if (rest.length === 0) return;
    if (rest.startsWith('#')) { t.add('com', rest); return; }
    if (/^(---|\.\.\.)[ \t]*$/.test(rest)) { t.add('key', rest); return; }

    for (let dash = /^-[ \t]+/.exec(rest); dash !== null; dash = /^-[ \t]+/.exec(rest)) {
      t.add('op', '-');
      t.add(null, rest.slice(1, dash[0].length));
      rest = rest.slice(dash[0].length);
    }

    const key = /^([^\s:#][^:#]*?)([ \t]*):(?=\s|$)/.exec(rest);
    if (key !== null && !rest.startsWith('"') && !rest.startsWith("'")) {
      t.add('attr', key[1]);
      t.add(null, key[2]);
      t.add('op', ':');
      scanScalar(rest.slice(key[0].length), t, YAML_OPTS);
    } else scanScalar(rest, t, YAML_OPTS);
  });
}

export function scanIni(src: string, t: Tokens): void {
  eachLine(src, t, (line) => {
    const rest = trimIndent(line, t);
    if (rest.length === 0) return;
    if (rest.startsWith('#') || rest.startsWith(';')) { t.add('com', rest); return; }

    const section = /^(\[+)([^\]]*)(\]+)(.*)$/.exec(rest);
    if (section !== null) {
      t.add('op', section[1]);
      if (section[2].length > 0) t.add('typ', section[2]);
      t.add('op', section[3]);
      scanScalar(section[4], t, INI_OPTS);
      return;
    }

    const pair = /^([^=:\s][^=:]*?)([ \t]*)([=:])(.*)$/.exec(rest);
    if (pair !== null) {
      t.add('attr', pair[1]);
      t.add(null, pair[2]);
      t.add('op', pair[3]);
      scanScalar(pair[4], t, INI_OPTS);
    } else scanScalar(rest, t, INI_OPTS);
  });
}

/* ---------------------------------------------------------------- diff */

const DIFF_HEADER = /^(?:diff |index |similarity |rename |new file|deleted file|old mode|new mode|copy |Binary files)/;

export function scanDiff(src: string, t: Tokens): void {
  eachLine(src, t, (line) => {
    if (line.startsWith('@@')) t.add('builtin', line);
    else if (DIFF_HEADER.test(line) || /^(?:---|\+\+\+) /.test(line)) t.add('typ', line);
    else if (line.startsWith('+')) t.add('str', line);
    else if (line.startsWith('-')) t.add('key', line);
    else if (line.startsWith('\\')) t.add('com', line);
    else t.add(null, line);
  });
}
