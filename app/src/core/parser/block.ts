import type {
  AlertKind,
  Align,
  BlockNode,
  FootnoteDefinitionNode,
  HeadingNode,
  InlineNode,
  ListItemNode,
  ListNode,
  ParagraphNode,
  RequiredParseOptions,
  SourceSpan,
  TableCellNode,
  TableNode,
} from '../ast.js';
import { normalizeLabel } from './inline.js';
import type { LinkDefinition } from './inline.js';
import { decodeEntitiesInText, unescapePunctuation } from '../util.js';

export interface Line {
  text: string;
  /** 该行首字符在全文中的偏移。 */
  start: number;
  /** 该行行尾（不含换行符）在全文中的偏移。 */
  end: number;
}

export type BlockOptions = RequiredParseOptions;

interface InlineHost {
  children: InlineNode[];
}

export interface PendingInline {
  host: InlineHost;
  raw: string;
  offset: number;
}

export interface ParseContext {
  options: BlockOptions;
  defs: Map<string, LinkDefinition>;
  pending: PendingInline[];
  /** 脚注定义；key 为规范化 label。 */
  footnotes: Map<string, FootnoteDefinitionNode>;
}

const BLANK = (line: Line): boolean => line.text.trim() === '';

export function splitLines(source: string): Line[] {
  const lines: Line[] = [];
  let i = 0;
  while (true) {
    const nl = source.indexOf('\n', i);
    if (nl === -1) {
      lines.push({ text: source.slice(i), start: i, end: source.length });
      break;
    }
    let end = nl;
    if (end > i && source[end - 1] === '\r') end -= 1;
    lines.push({ text: source.slice(i, end), start: i, end });
    i = nl + 1;
    if (i >= source.length) {
      lines.push({ text: '', start: source.length, end: source.length });
      break;
    }
  }
  return lines;
}

/** 前导空白折算成列数（tab 前进到下一个 4 列制表位）。 */
function indentOf(text: string): number {
  let columns = 0;
  for (const ch of text) {
    if (ch === ' ') columns += 1;
    else if (ch === '\t') columns += 4 - (columns % 4);
    else break;
  }
  return columns;
}

/** 把 tab 按 4 列制表位展开成空格。 */
function expandTabs(text: string): string {
  if (!text.includes('\t')) return text;
  let out = '';
  let column = 0;
  for (const ch of text) {
    if (ch === '\t') {
      const width = 4 - (column % 4);
      out += ' '.repeat(width);
      column += width;
    } else {
      out += ch;
      column += 1;
    }
  }
  return out;
}

/** 按列数剥离前导空白（先展开 tab），返回保留原始字符偏移的新行。 */
function stripIndent(line: Line, columns: number): Line {
  if (columns <= 0) return line;
  const expanded = expandTabs(line.text);
  const cut = Math.min(columns, expanded.length);
  let removed = 0;
  let column = 0;
  while (removed < line.text.length && column < cut) {
    const ch = line.text[removed]!;
    column += ch === '\t' ? 4 - (column % 4) : 1;
    removed += 1;
  }
  return { text: expanded.slice(cut), start: line.start + removed, end: line.end };
}

/** 判断一段（可能带引用前缀的）文本是否仍处于段落上下文中。 */
function paragraphLike(text: string): boolean {
  let rest = text;
  while (/^ {0,3}>[ ]?/.test(rest)) rest = rest.replace(/^ {0,3}>[ ]?/, '');
  if (rest.trim() === '') return false;
  if (indentOf(rest) >= 4) return false;
  const fake: Line = { text: rest, start: 0, end: rest.length };
  if (matchListMarker(fake)) return false;
  return !startsBlock(fake, { gfm: true, autolinks: false, math: true, html: true, breaks: false });
}

function spanOf(first: Line, last: Line): SourceSpan {
  return { start: first.start, end: last.end };
}

function deferInline(ctx: ParseContext, host: InlineHost, raw: string, offset: number): void {
  ctx.pending.push({ host, raw, offset });
}

interface FenceInfo {
  char: '`' | '~';
  length: number;
  info: string;
  indent: number;
}

function matchFence(line: Line): FenceInfo | null {
  const match = /^( {0,3})(`{3,}|~{3,})([^\n]*)$/.exec(line.text);
  if (!match) return null;
  const fence = match[2]!;
  const rest = match[3]!.trim();
  if (fence[0] === '`' && rest.includes('`')) return null;
  return { char: fence[0] as '`' | '~', length: fence.length, info: rest, indent: match[1]!.length };
}

interface AtxInfo {
  depth: number;
  content: string;
  contentOffset: number;
}

function matchAtx(line: Line): AtxInfo | null {
  const match = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?[ \t]*$/.exec(line.text);
  if (!match) return null;
  const depth = match[1]!.length;
  let offset = match[0].indexOf(match[1]!) + depth;
  while (offset < line.text.length && (line.text[offset] === ' ' || line.text[offset] === '\t')) offset += 1;
  const content = line.text
    .slice(offset)
    .replace(/[ \t]+#+[ \t]*$/, '')
    .trimEnd();
  return { depth, content, contentOffset: offset };
}

function matchHr(line: Line): boolean {
  const trimmed = line.text.replace(/^ {0,3}/, '');
  return /^(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/.test(trimmed);
}

interface MarkerInfo {
  ordered: boolean;
  start: number;
  indent: number;
  contentColumn: number;
  contentChars: number;
  content: string;
  /** 无序列表的项目符号字符，或有序列表的分隔符（`.` / `)`）。 */
  bullet: string;
}

function matchListMarker(line: Line): MarkerInfo | null {
  const match = /^( {0,3})([-+*]|\d{1,9}[.)])([ \t]+|$)(.*)$/.exec(line.text);
  if (!match) return null;
  const indent = match[1]!.length;
  const marker = match[2]!;
  const spaces = match[3] ?? '';
  const content = match[4] ?? '';
  const ordered = /\d/.test(marker);
  const markerColumn = indent + marker.length;
  let column = markerColumn;
  let chars = markerColumn;
  for (const ch of spaces) {
    column = ch === '\t' ? column + 4 - (column % 4) : column + 1;
    chars += 1;
  }
  let contentColumn: number;
  let contentChars: number;
  if (content === '') {
    contentColumn = markerColumn + 1;
    contentChars = markerColumn + 1;
  } else if (column - markerColumn > 4) {
    contentColumn = markerColumn + 1;
    contentChars = markerColumn + 1;
  } else {
    contentColumn = column;
    contentChars = chars;
  }
  return {
    ordered,
    start: ordered ? Number.parseInt(marker, 10) : 1,
    indent,
    contentColumn,
    contentChars,
    content,
    bullet: ordered ? marker.slice(-1) : marker,
  };
}

function setextDepth(line: Line): 1 | 2 | null {
  const match = /^ {0,3}(=+|-+)[ \t]*$/.exec(line.text);
  if (!match) return null;
  return match[1]![0] === '=' ? 1 : 2;
}

const BLOCK_TAGS = new Set([
  'address', 'article', 'aside', 'base', 'basefont', 'blockquote', 'body', 'caption', 'center', 'col',
  'colgroup', 'dd', 'details', 'dialog', 'dir', 'div', 'dl', 'dt', 'fieldset', 'figcaption', 'figure',
  'footer', 'form', 'frame', 'frameset', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'head', 'header', 'hr',
  'html', 'iframe', 'legend', 'li', 'link', 'main', 'menu', 'menuitem', 'nav', 'noframes', 'ol',
  'optgroup', 'option', 'p', 'param', 'section', 'source', 'summary', 'table', 'tbody', 'td', 'tfoot',
  'th', 'thead', 'title', 'tr', 'track', 'ul', 'script', 'style', 'pre', 'textarea',
]);

type HtmlBlockKind = 'comment' | 'cdata' | 'declaration' | 'raw' | 'tag';

function htmlBlockKind(line: Line, allowType7 = false): HtmlBlockKind | null {
  const trimmed = line.text.replace(/^ {0,3}/, '');
  if (trimmed.startsWith('<!--')) return 'comment';
  if (trimmed.startsWith('<![CDATA[')) return 'cdata';
  if (/^<![A-Z]/.test(trimmed)) return 'declaration';
  const raw = /^<(script|pre|style|textarea)([\s>]|$)/i.exec(trimmed);
  if (raw) return 'raw';
  if (trimmed.startsWith('<?')) return 'comment';
  const match = /^<\/?([a-zA-Z][a-zA-Z0-9-]*)([\s>/]|$)/.exec(trimmed);
  if (match) {
    const tag = match[1]!.toLowerCase();
    if (BLOCK_TAGS.has(tag)) return 'tag';
  }
  // type 7：整行只有一个完整的开/闭标签（可中断规则：不能打断段落）
  if (allowType7) {
    const complete =
      /^ {0,3}(?:<[a-zA-Z][\w-]*(?:\s+(?:[^<>"']|"[^"]*"|'[^']*')*)?\s*\/?>|<\/[a-zA-Z][\w-]*\s*>)[ \t]*$/;
    if (complete.test(line.text)) return 'tag';
  }
  return null;
}

interface Parsed<T> {
  node: T;
  next: number;
}

export function parseBlocks(lines: Line[], ctx: ParseContext): BlockNode[] {
  const out: BlockNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i]!;
    if (BLANK(line)) {
      i += 1;
      continue;
    }

    // 缩进代码块
    if (indentOf(line.text) >= 4) {
      const chunk: Line[] = [];
      while (i < lines.length) {
        const current = lines[i]!;
        if (BLANK(current)) {
          chunk.push(current);
          i += 1;
        } else if (indentOf(current.text) >= 4) {
          chunk.push(current);
          i += 1;
        } else break;
      }
      while (chunk.length > 0 && BLANK(chunk[chunk.length - 1]!)) chunk.pop();
      if (chunk.length > 0) {
        const value = chunk.map((l) => stripIndent(l, 4).text).join('\n') + '\n';
        out.push({ type: 'code', lang: null, meta: null, value, span: spanOf(chunk[0]!, chunk[chunk.length - 1]!) });
      }
      continue;
    }

    // 脚注定义（GFM 扩展；必须在引用式链接定义之前识别，避免 `[^1]:` 被当成链接）
    if (ctx.options.gfm) {
      const footnote = parseFootnoteDefinition(lines, i, ctx);
      if (footnote) {
        i = footnote.next;
        continue;
      }
    }

    // 围栏代码块
    const fence = matchFence(line);
    if (fence) {
      const parsed = parseFence(lines, i, fence);
      out.push(parsed.node);
      i = parsed.next;
      continue;
    }

    // ATX 标题
    const atx = matchAtx(line);
    if (atx) {
      const node: HeadingNode = { type: 'heading', depth: atx.depth, children: [], id: '', span: spanOf(line, line) };
      deferInline(ctx, node, atx.content, line.start + atx.contentOffset);
      out.push(node);
      i += 1;
      continue;
    }

    // 分隔线
    if (matchHr(line)) {
      out.push({ type: 'hr', span: spanOf(line, line) });
      i += 1;
      continue;
    }

    // 引用块
    if (/^ {0,3}>/.test(line.text)) {
      const parsed = parseBlockquote(lines, i, ctx);
      out.push(parsed.node);
      i = parsed.next;
      continue;
    }

    // 列表
    const marker = matchListMarker(line);
    if (marker) {
      const parsed = parseList(lines, i, ctx, marker);
      out.push(parsed.node);
      i = parsed.next;
      continue;
    }

    // 数学块
    if (ctx.options.math && line.text.trim().startsWith('$$')) {
      const parsed = parseMathBlock(lines, i);
      if (parsed) {
        out.push(parsed.node);
        i = parsed.next;
        continue;
      }
    }

    // `\[ ... \]` 数学块
    if (ctx.options.math && line.text.trim().startsWith('\\[')) {
      const parsed = parseBracketMathBlock(lines, i);
      if (parsed) {
        out.push(parsed.node);
        i = parsed.next;
        continue;
      }
    }

    // HTML 块
    if (ctx.options.html) {
      const kind = htmlBlockKind(line, true);
      if (kind) {
        const parsed = parseHtmlBlock(lines, i, kind);
        out.push(parsed.node);
        i = parsed.next;
        continue;
      }
    }

    // 表格（需要一个表头行 + 分隔行）
    if (ctx.options.gfm && line.text.includes('|') && lines[i + 1]) {
      const align = parseAlignRow(lines[i + 1]!, splitRow(line).cells.length);
      if (align) {
        const parsed = parseTable(lines, i, align, ctx);
        out.push(parsed.node);
        i = parsed.next;
        continue;
      }
    }

    // 引用式链接定义（只能出现在段落起始处）
    const afterDefs = consumeDefinitions(lines, i, ctx);
    if (afterDefs > i) {
      i = afterDefs;
      continue;
    }

    // 段落 / Setext 标题
    const parsed = parseParagraph(lines, i, ctx);
    out.push(parsed.node);
    i = parsed.next;
  }

  return out;
}

function parseFence(lines: Line[], i: number, fence: FenceInfo): Parsed<BlockNode> {
  const start = lines[i]!;
  const closer = new RegExp(`^ {0,3}${fence.char === '`' ? '`' : '~'}{${fence.length},}[ \\t]*$`);
  const body: string[] = [];
  let j = i + 1;
  let last = start;
  while (j < lines.length) {
    const line = lines[j]!;
    if (closer.test(line.text)) {
      last = line;
      j += 1;
      break;
    }
    body.push(stripIndent(line, Math.min(fence.indent, indentOf(line.text))).text);
    last = line;
    j += 1;
  }
  const words = decodeEntitiesInText(unescapePunctuation(fence.info)).split(/\s+/).filter(Boolean);
  const lang = words.length > 0 ? words[0]!.toLowerCase() : null;
  const meta = words.length > 1 ? words.slice(1).join(' ') : null;
  const value = body.length > 0 ? body.join('\n') + '\n' : '';
  return { node: { type: 'code', lang, meta, value, span: spanOf(start, last) }, next: j };
}

function parseBlockquote(lines: Line[], i: number, ctx: ParseContext): Parsed<BlockNode> {
  const start = lines[i]!;
  const inner: Line[] = [];
  let j = i;
  let last = start;
  let lazyParagraph = false;

  while (j < lines.length) {
    const line = lines[j]!;
    const expanded = expandTabs(line.text);
    const match = /^ {0,3}>[ ]?(.*)$/.exec(expanded);
    if (match) {
      const content = match[1]!;
      const consumed = expanded.length - content.length;
      inner.push({ text: content, start: line.start + consumed, end: line.end });
      last = line;
      lazyParagraph = paragraphLike(content);
      j += 1;
      continue;
    }
    if (BLANK(line)) {
      // 真正的空行结束引用块；只有带 `>` 的空行才会留在块内
      break;
    }
    // 惰性续行：段落未结束时，允许省略 `>`
    if (lazyParagraph && paragraphLike(line.text)) {
      inner.push(line);
      last = line;
      j += 1;
      continue;
    }
    break;
  }

  // GFM 提示块：`> [!NOTE]` 必须是引用块的第一行，标记后可跟空白。
  let alert: AlertKind | undefined;
  const firstInner = inner[0];
  if (ctx.options.gfm && firstInner) {
    const marker = /^ {0,3}\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*$/i.exec(firstInner.text);
    if (marker) {
      alert = marker[1]!.toLowerCase() as AlertKind;
      inner.shift();
      if (inner[0] && BLANK(inner[0])) inner.shift();
    }
  }

  return {
    node: { type: 'blockquote', children: parseBlocks(inner, ctx), alert, span: spanOf(start, last) },
    next: j,
  };
}

function parseList(lines: Line[], i: number, ctx: ParseContext, first: MarkerInfo): Parsed<ListNode> {
  const ordered = first.ordered;
  const startNumber = first.start;
  const startLine = lines[i]!;
  const items: ListItemNode[] = [];
  let j = i;
  let lastLine = startLine;
  let previousContentColumn = first.contentColumn;

  while (j < lines.length) {
    const line = lines[j]!;
    const marker = matchListMarker(line);
    if (
      !marker ||
      marker.ordered !== ordered ||
      marker.bullet !== first.bullet ||
      marker.indent >= previousContentColumn
    ) {
      break;
    }

    const firstCut = Math.min(marker.contentChars, line.text.length);
    const firstText = line.text.slice(firstCut);
    const itemLines: Line[] = [{ text: firstText, start: line.start + firstCut, end: line.end }];
    const itemStart = line.start;
    let itemLast = line;
    let j2 = j + 1;

    while (j2 < lines.length) {
      const current = lines[j2]!;
      if (BLANK(current)) {
        let k = j2;
        while (k < lines.length && BLANK(lines[k]!)) k += 1;
        const next = lines[k];
        if (!next) {
          j2 = k;
          break;
        }
        const nextMarker = matchListMarker(next);
        if (
          nextMarker &&
          nextMarker.ordered === ordered &&
          nextMarker.bullet === first.bullet &&
          nextMarker.indent < marker.contentColumn
        ) {
          j2 = k;
          break;
        }
        if (indentOf(next.text) >= marker.contentColumn) {
          itemLines.push({ text: '', start: current.start, end: current.end });
          j2 += 1;
          continue;
        }
        j2 = k;
        break;
      }

      if (indentOf(current.text) >= marker.contentColumn) {
        itemLines.push(stripIndent(current, marker.contentColumn));
        itemLast = current;
        j2 += 1;
        continue;
      }
      // 惰性续行：段落未结束时可省略缩进；但列表标记会打断段落，不能吞
      if (indentOf(current.text) < 4 && !matchListMarker(current) && !startsBlock(current, ctx.options)) {
        itemLines.push(current);
        itemLast = current;
        j2 += 1;
        continue;
      }
      break;
    }

    let task: boolean | null = null;
    const head = itemLines[0];
    if (head) {
      const taskMatch = /^\[([ xX])\][ \t]+/.exec(head.text);
      if (taskMatch) {
        task = taskMatch[1]!.toLowerCase() === 'x';
        itemLines[0] = {
          text: head.text.slice(taskMatch[0].length),
          start: head.start + taskMatch[0].length,
          end: head.end,
        };
      }
    }

    const children = parseBlocks(itemLines, ctx);
    lastLine = lines[Math.max(j2 - 1, j)] ?? line;
    lastLine = itemLast;
    items.push({ type: 'item', task, children, span: { start: itemStart, end: itemLast.end } });
    previousContentColumn = marker.contentColumn;
    j = j2;
  }

  return {
    node: {
      type: 'list',
      ordered,
      start: startNumber,
      tight: true,
      children: items,
      span: spanOf(startLine, lastLine),
    },
    next: j,
  };
}

interface RowSplit {
  cells: string[];
  spans: SourceSpan[];
}

function splitRow(line: Line): RowSplit {
  const text = line.text;
  let start = 0;
  let end = text.length;
  while (start < end && (text[start] === ' ' || text[start] === '\t')) start += 1;
  while (end > start && (text[end - 1] === ' ' || text[end - 1] === '\t')) end -= 1;
  if (text[start] === '|') start += 1;
  if (end > start && text[end - 1] === '|' && text[end - 2] !== '\\') end -= 1;

  const cells: string[] = [];
  const spans: SourceSpan[] = [];
  let cellStart = start;
  let index = start;
  while (index < end) {
    const ch = text[index]!;
    if (ch === '\\') {
      index += 2;
      continue;
    }
    if (ch === '|') {
      const raw = text.slice(cellStart, index);
      const lead = raw.length - raw.trimStart().length;
      cells.push(raw.trim());
      spans.push({ start: line.start + cellStart + lead, end: line.start + cellStart + raw.trimEnd().length });
      cellStart = index + 1;
    }
    index += 1;
  }
  const raw = text.slice(cellStart, end);
  const lead = raw.length - raw.trimStart().length;
  cells.push(raw.trim());
  spans.push({ start: line.start + cellStart + lead, end: line.start + cellStart + raw.trimEnd().length });
  return { cells, spans };
}

function parseAlignRow(line: Line, expected: number): (Align | null)[] | null {
  const { cells } = splitRow(line);
  if (cells.length !== expected) return null;
  const out: (Align | null)[] = [];
  for (const raw of cells) {
    const cell = raw.trim();
    if (!/^:?-+:?$/.test(cell)) return null;
    const left = cell.startsWith(':');
    const right = cell.endsWith(':');
    out.push(left && right ? 'center' : right ? 'right' : left ? 'left' : null);
  }
  return out;
}

function parseTable(lines: Line[], i: number, align: (Align | null)[], ctx: ParseContext): Parsed<BlockNode> {
  const headerLine = lines[i]!;
  const headerSplit = splitRow(headerLine);
  const header: TableCellNode[] = headerSplit.cells.map((cell, index) => {
    const node: TableCellNode = { children: [], span: headerSplit.spans[index]! };
    deferInline(ctx, node, cell, headerSplit.spans[index]!.start);
    return node;
  });

  const rows: TableCellNode[][] = [];
  let j = i + 2;
  let last = lines[i + 1]!;
  while (j < lines.length) {
    const line = lines[j]!;
    if (BLANK(line) || !line.text.includes('|')) break;
    const split = splitRow(line);
    const cells: TableCellNode[] = [];
    for (let c = 0; c < align.length; c += 1) {
      const text = split.cells[c] ?? '';
      const span = split.spans[c] ?? { start: line.start, end: line.end };
      const node: TableCellNode = { children: [], span };
      deferInline(ctx, node, text, span.start);
      cells.push(node);
    }
    rows.push(cells);
    last = line;
    j += 1;
  }

  const node: TableNode = { type: 'table', align, header, rows, span: spanOf(headerLine, last) };
  return { node, next: j };
}

function parseMathBlock(lines: Line[], i: number): Parsed<BlockNode> | null {
  const line = lines[i]!;
  const trimmed = line.text.trim();

  if (trimmed === '$$') {
    const body: string[] = [];
    let j = i + 1;
    let last = line;
    let closed = false;
    while (j < lines.length) {
      const current = lines[j]!;
      if (current.text.trim() === '$$') {
        last = current;
        closed = true;
        j += 1;
        break;
      }
      body.push(current.text);
      last = current;
      j += 1;
    }
    if (!closed) return null;
    return { node: { type: 'math', value: body.join('\n'), span: spanOf(line, last) }, next: j };
  }

  const match = /^\$\$([\s\S]+?)\$\$$/.exec(trimmed);
  if (match) {
    const value = match[1]!.trim();
    if (value === '') return null;
    return { node: { type: 'math', value, span: spanOf(line, line) }, next: i + 1 };
  }

  return null;
}

/** `\[ ... \]` 块级公式；与 `$$` 一样支持单行和跨行两种写法。 */
function parseBracketMathBlock(lines: Line[], i: number): Parsed<BlockNode> | null {
  const line = lines[i]!;
  const trimmed = line.text.trim();

  if (trimmed === '\\[') {
    const body: string[] = [];
    let j = i + 1;
    let last = line;
    let closed = false;
    while (j < lines.length) {
      const current = lines[j]!;
      if (current.text.trim() === '\\]') {
        last = current;
        closed = true;
        j += 1;
        break;
      }
      body.push(current.text);
      last = current;
      j += 1;
    }
    if (!closed) return null;
    return { node: { type: 'math', value: body.join('\n'), span: spanOf(line, last) }, next: j };
  }

  const match = /^\\\[([\s\S]+?)\\\]$/.exec(trimmed);
  if (match) {
    const value = match[1]!.trim();
    if (value === '') return null;
    return { node: { type: 'math', value, span: spanOf(line, line) }, next: i + 1 };
  }

  return null;
}

function parseHtmlBlock(lines: Line[], i: number, kind: HtmlBlockKind): Parsed<BlockNode> {
  const start = lines[i]!;
  const body: string[] = [];
  let j = i;
  let last = start;

  if (kind === 'comment' || kind === 'cdata' || kind === 'declaration') {
    const close = kind === 'comment' ? '-->' : kind === 'cdata' ? ']]>' : '>';
    while (j < lines.length) {
      const line = lines[j]!;
      body.push(line.text);
      last = line;
      j += 1;
      if (body.join('\n').endsWith(close) || body.join('\n').includes(close)) break;
    }
  } else if (kind === 'raw') {
    const tag = /^<(script|pre|style|textarea)/i.exec(start.text.replace(/^ {0,3}/, ''))![1]!.toLowerCase();
    const closeRe = new RegExp(`</${tag}>`, 'i');
    while (j < lines.length) {
      const line = lines[j]!;
      body.push(line.text);
      last = line;
      j += 1;
      if (closeRe.test(line.text)) break;
    }
  } else {
    while (j < lines.length) {
      const line = lines[j]!;
      if (j > i && BLANK(line)) break;
      body.push(line.text);
      last = line;
      j += 1;
    }
  }

  return { node: { type: 'html', value: body.join('\n'), span: spanOf(start, last) }, next: j };
}

function startsBlock(line: Line, options: BlockOptions): boolean {
  if (matchFence(line) || matchAtx(line) || matchHr(line)) return true;
  if (/^ {0,3}>/.test(line.text)) return true;
  const marker = matchListMarker(line);
  if (marker && marker.content !== '' && (!marker.ordered || marker.start === 1)) return true;
  if (options.html && htmlBlockKind(line)) return true;
  if (options.math) {
    const trimmed = line.text.trim();
    if (trimmed === '$$' || trimmed === '\\[' || /^\\\[[\s\S]+?\\\]$/.test(trimmed)) return true;
  }
  return false;
}

function parseParagraph(lines: Line[], i: number, ctx: ParseContext): Parsed<BlockNode> {
  const start = lines[i]!;
  const parts: string[] = [start.text.replace(/^ {0,3}/, '')];
  let j = i + 1;
  let last = start;

  while (j < lines.length) {
    const line = lines[j]!;
    if (BLANK(line)) break;

    const depth = setextDepth(line);
    if (depth !== null) {
      const node: HeadingNode = { type: 'heading', depth, children: [], id: '', span: spanOf(start, line) };
      deferInline(ctx, node, parts.join('\n').trim(), start.start);
      return { node, next: j + 1 };
    }

    if (startsBlock(line, ctx.options)) break;

    parts.push(line.text);
    last = line;
    j += 1;
  }

  const node: ParagraphNode = { type: 'paragraph', children: [], span: spanOf(start, last) };
  deferInline(ctx, node, parts.join('\n'), start.start);
  return { node, next: j };
}

interface FootnoteResult {
  node: FootnoteDefinitionNode;
  next: number;
}

/**
 * 解析 `[^label]: 内容` 脚注定义。
 * 续行按 GFM 习惯要求 4 空格缩进；空白行只有在后续仍有缩进内容时才保留。
 */
function parseFootnoteDefinition(lines: Line[], i: number, ctx: ParseContext): FootnoteResult | null {
  const first = lines[i]!;
  const match = /^ {0,3}\[\^([^\]\s]+)\]:[ \t]*(.*)$/.exec(first.text);
  if (!match) return null;
  const label = normalizeLabel(match[1]!);
  if (label === '') return null;

  const body = match[2] ?? '';
  const contentLines: Line[] = [];
  const consumed = first.text.length - body.length;
  contentLines.push({ text: body, start: first.start + consumed, end: first.end });

  let j = i + 1;
  let last = first;
  while (j < lines.length) {
    const line = lines[j]!;
    if (BLANK(line)) {
      let k = j + 1;
      while (k < lines.length && BLANK(lines[k]!)) k += 1;
      if (k < lines.length && indentOf(lines[k]!.text) >= 4) {
        for (let b = j; b < k; b += 1) contentLines.push(lines[b]!);
        j = k;
        continue;
      }
      break;
    }
    if (indentOf(line.text) >= 4) {
      contentLines.push(stripIndent(line, 4));
      last = line;
      j += 1;
      continue;
    }
    break;
  }

  while (contentLines.length > 0 && BLANK(contentLines[contentLines.length - 1]!)) contentLines.pop();
  const children = parseBlocks(contentLines, ctx);
  const node: FootnoteDefinitionNode = {
    type: 'footnote-definition',
    label,
    children,
    span: spanOf(first, last),
  };
  if (!ctx.footnotes.has(label)) ctx.footnotes.set(label, node);
  return { node, next: j };
}

interface DefinitionResult {
  label: string;
  href: string;
  title: string | null;
  next: number;
}

function readTitle(text: string): { title: string; after: string } | null {
  const trimmed = text.replace(/^[ \t]*/, '');
  const opener = trimmed[0];
  if (opener !== '"' && opener !== "'" && opener !== '(') return null;
  const closer = opener === '(' ? ')' : opener;
  let value = '';
  let i = 1;
  while (i < trimmed.length) {
    const ch = trimmed[i]!;
    if (ch === '\\' && i + 1 < trimmed.length) {
      value += ch + trimmed[i + 1]!;
      i += 2;
      continue;
    }
    if (ch === closer) {
      return { title: decodeEntitiesInText(unescapePunctuation(value)), after: trimmed.slice(i + 1) };
    }
    value += ch;
    i += 1;
  }
  return null;
}

function readDestination(text: string): { href: string; rest: string } | null {
  const trimmed = text.replace(/^[ \t]*/, '');
  if (trimmed === '') return null;
  if (trimmed.startsWith('<')) {
    let href = '';
    let i = 1;
    while (i < trimmed.length) {
      const ch = trimmed[i]!;
      if (ch === '\\' && i + 1 < trimmed.length) {
        href += ch + trimmed[i + 1]!;
        i += 2;
        continue;
      }
      if (ch === '>') {
        return { href: decodeEntitiesInText(unescapePunctuation(href)), rest: trimmed.slice(i + 1) };
      }
      if (ch === '<') return null;
      href += ch;
      i += 1;
    }
    return null;
  }
  let href = '';
  let parens = 0;
  let i = 0;
  while (i < trimmed.length) {
    const ch = trimmed[i]!;
    if (ch === '\\' && i + 1 < trimmed.length) {
      href += ch + trimmed[i + 1]!;
      i += 2;
      continue;
    }
    if (/[ \t]/.test(ch)) break;
    if (ch === '(') parens += 1;
    else if (ch === ')') {
      if (parens === 0) break;
      parens -= 1;
    }
    href += ch;
    i += 1;
  }
  if (href === '') return null;
  return { href: decodeEntitiesInText(unescapePunctuation(href)), rest: trimmed.slice(i) };
}

function parseDefinition(lines: Line[], i: number): DefinitionResult | null {
  const line = lines[i]!;
  const match = /^ {0,3}\[((?:[^[\]\\\n]|\\.){1,999})\]:[ \t]*(.*)$/.exec(line.text);
  if (!match) return null;
  // `[^label]:` 是脚注定义，不能落到引用式链接表里。
  if (match[1]!.startsWith('^')) return null;
  const label = normalizeLabel(match[1]!);
  if (label === '') return null;

  let rest = match[2] ?? '';
  let destLine = i;
  let dest = readDestination(rest);
  if (!dest) {
    const next = lines[i + 1];
    if (!next || BLANK(next)) return null;
    dest = readDestination(next.text);
    if (!dest) return null;
    destLine = i + 1;
  }
  rest = dest.rest;

  let title: string | null = null;
  let next = destLine + 1;
  if (rest.trim() !== '') {
    // title 前必须有空白分隔：`[foo]: <bar>(baz)` 不是合法定义
    if (!/^[ \t]/.test(rest)) return null;
    const parsed = readTitle(rest);
    if (!parsed || parsed.after.trim() !== '') return null;
    title = parsed.title;
  } else {
    const candidate = lines[next];
    if (candidate && !BLANK(candidate)) {
      const parsed = readTitle(candidate.text.replace(/^ {0,3}/, ''));
      if (parsed && parsed.after.trim() === '') {
        title = parsed.title;
        next += 1;
      }
    }
  }

  return { label, href: dest.href, title, next };
}

function consumeDefinitions(lines: Line[], i: number, ctx: ParseContext): number {
  let j = i;
  while (j < lines.length) {
    const definition = parseDefinition(lines, j);
    if (!definition) break;
    if (!ctx.defs.has(definition.label)) {
      ctx.defs.set(definition.label, { href: definition.href, title: definition.title });
    }
    j = definition.next;
  }
  return j;
}
