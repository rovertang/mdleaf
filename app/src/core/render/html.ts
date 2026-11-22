import type {
  Align,
  BlockNode,
  DocumentNode,
  FootnoteDefinitionNode,
  InlineNode,
  ListItemNode,
  ListNode,
  SourceSpan,
  TableCellNode,
} from '../ast.js';
import { highlight } from '../highlight/index.js';
import { escapeAttr, escapeHtml, inlineText, normalizeUrl } from '../util.js';

export interface RenderOptions {
  /** 是否放行原始 HTML（默认 false，按源码转义）。 */
  allowHtml?: boolean;
  /** 是否输出 data-src 源映射，供就地编辑使用（默认 true）。 */
  sourceMap?: boolean;
  /** 图片 / 相对链接解析钩子。 */
  resolveAsset?: (src: string) => string;
  /** 是否为标题生成 id（默认 true）。 */
  headingIds?: boolean;
  baseUrl?: string;
}

interface FootnoteState {
  defs: Map<string, FootnoteDefinitionNode>;
  numbers: Map<string, number>;
  order: string[];
  refs: Map<string, number>;
}

interface ResolvedOptions {
  allowHtml: boolean;
  sourceMap: boolean;
  resolveAsset: (src: string) => string;
  headingIds: boolean;
  footnotes: FootnoteState;
}

const ALERT_LABELS: Record<string, string> = {
  note: '提示',
  tip: '技巧',
  important: '重要',
  warning: '警告',
  caution: '小心',
};

export function renderToHtml(doc: DocumentNode, options: RenderOptions = {}): string {
  const footnotes: FootnoteState = {
    defs: new Map((doc.footnotes ?? []).map((item) => [item.label, item])),
    numbers: new Map(),
    order: [],
    refs: new Map(),
  };
  const resolved: ResolvedOptions = {
    allowHtml: options.allowHtml ?? false,
    sourceMap: options.sourceMap ?? true,
    resolveAsset: options.resolveAsset ?? ((src: string) => src),
    headingIds: options.headingIds ?? true,
    footnotes,
  };
  const body = renderBlocks(doc.children, resolved, false).join('\n');
  const notes = renderFootnotes(resolved);
  return notes ? `${body}\n${notes}` : body;
}

function srcAttr(span: SourceSpan, options: ResolvedOptions): string {
  return options.sourceMap ? ` data-src="${span.start}:${span.end}"` : '';
}

function renderBlocks(blocks: BlockNode[], options: ResolvedOptions, tight: boolean): string[] {
  return blocks.map((block) => renderBlock(block, options, tight));
}

function renderBlock(block: BlockNode, options: ResolvedOptions, tight: boolean): string {
  switch (block.type) {
    case 'heading': {
      const depth = Math.min(Math.max(block.depth, 1), 6);
      const id = options.headingIds && block.id ? ` id="${escapeAttr(block.id)}"` : '';
      return `<h${depth}${id}${srcAttr(block.span, options)}>${renderInlines(block.children, options)}</h${depth}>`;
    }
    case 'paragraph': {
      const inner = renderInlines(block.children, options);
      return tight ? inner : `<p${srcAttr(block.span, options)}>${inner}</p>`;
    }
    case 'code':
      return renderCodeBlock(block, options);
    case 'blockquote':
      if (block.alert) {
        const label = ALERT_LABELS[block.alert] ?? block.alert;
        return `<div class="md-alert md-alert-${block.alert}"${srcAttr(block.span, options)} role="note"><p class="md-alert-title">${escapeHtml(label)}</p>${renderBlocks(block.children, options, false).join('\n')}</div>`;
      }
      return `<blockquote${srcAttr(block.span, options)}>${renderBlocks(block.children, options, false).join('\n')}</blockquote>`;
    case 'list':
      return renderList(block, options);
    case 'hr':
      return `<hr${srcAttr(block.span, options)} />`;
    case 'table':
      return renderTable(block, options);
    case 'html':
      return options.allowHtml ? block.value : `<pre class="html-block"${srcAttr(block.span, options)}>${escapeHtml(block.value)}</pre>`;
    case 'math':
      return `<div class="math-block"${srcAttr(block.span, options)}><span class="math-src">${escapeHtml(block.value)}</span></div>`;
    default:
      return '';
  }
}

function renderCodeBlock(block: Extract<BlockNode, { type: 'code' }>, options: ResolvedOptions): string {
  const span = srcAttr(block.span, options);
  const lang = block.lang;
  if (lang === 'mermaid' || lang === 'mmd') {
    return `<div class="diagram diagram-mermaid" data-lang="mermaid"${span}><pre class="diagram-src">${escapeHtml(block.value)}</pre></div>`;
  }
  if (lang === 'math' || lang === 'katex' || lang === 'tex') {
    return `<div class="math-block"${span}><pre class="math-src">${escapeHtml(block.value)}</pre></div>`;
  }
  const languageClass = lang ? ` class="language-${escapeAttr(lang)}"` : '';
  const body = lang ? highlight(block.value, lang) : escapeHtml(block.value);
  return `<pre class="code-block"${span}><code${languageClass}>${body}</code></pre>`;
}

function renderList(block: ListNode, options: ResolvedOptions): string {
  const tag = block.ordered ? 'ol' : 'ul';
  const start = block.ordered && block.start !== 1 ? ` start="${block.start}"` : '';
  const tightClass = block.tight ? ' class="tight"' : '';
  const items = block.children.map((item) => renderListItem(item, options, block.tight)).join('\n');
  return `<${tag}${start}${tightClass}${srcAttr(block.span, options)}>\n${items}\n</${tag}>`;
}

function renderListItem(item: ListItemNode, options: ResolvedOptions, tight: boolean): string {
  const attrs = `${item.task !== null ? ' class="task-item"' : ''}${srcAttr(item.span, options)}`;
  const marker =
    item.task !== null
      ? `<input type="checkbox" class="task-checkbox" disabled${item.task ? ' checked' : ''} /> `
      : '';
  const body = renderBlocks(item.children, options, tight).join(tight ? '' : '\n');
  return `<li${attrs}>${marker}${body}</li>`;
}

function renderTable(block: Extract<BlockNode, { type: 'table' }>, options: ResolvedOptions): string {
  const cell = (tag: 'th' | 'td', node: TableCellNode, align: Align | null): string => {
    const alignAttr = align ? ` style="text-align:${align}"` : '';
    return `<${tag}${alignAttr}>${renderInlines(node.children, options)}</${tag}>`;
  };
  const head = block.header
    .map((node, index) => cell('th', node, block.align[index] ?? null))
    .join('');
  const body = block.rows
    .map((row) => `<tr>${row.map((node, index) => cell('td', node, block.align[index] ?? null)).join('')}</tr>`)
    .join('\n');
  return [
    `<div class="table-wrap"${srcAttr(block.span, options)}>`,
    '<table class="md-table">',
    `<thead><tr>${head}</tr></thead>`,
    body ? `<tbody>\n${body}\n</tbody>` : '',
    '</table>',
    '</div>',
  ]
    .filter(Boolean)
    .join('\n');
}

function renderInlines(nodes: InlineNode[], options: ResolvedOptions): string {
  return nodes.map((node) => renderInline(node, options)).join('');
}

function renderInline(node: InlineNode, options: ResolvedOptions): string {
  switch (node.type) {
    case 'text':
      return escapeHtml(node.value);
    case 'emphasis':
      return `<em>${renderInlines(node.children, options)}</em>`;
    case 'strong':
      return `<strong>${renderInlines(node.children, options)}</strong>`;
    case 'strike':
      return `<del>${renderInlines(node.children, options)}</del>`;
    case 'highlight':
      return `<mark>${renderInlines(node.children, options)}</mark>`;
    case 'code':
      return `<code class="inline-code">${escapeHtml(node.value)}</code>`;
    case 'link': {
      const href = safeLinkHref(node.href);
      const title = node.title ? ` title="${escapeAttr(node.title)}"` : '';
      return `<a class="md-link" href="${escapeAttr(href)}"${title}>${renderInlines(node.children, options)}</a>`;
    }
    case 'image': {
      const src = safeImageSrc(options.resolveAsset(node.src));
      const alt = escapeAttr(inlineText(node.alt));
      const title = node.title ? ` title="${escapeAttr(node.title)}"` : '';
      return `<img class="md-image" src="${escapeAttr(src)}" alt="${alt}"${title} loading="lazy" />`;
    }
    case 'html':
      return options.allowHtml ? node.value : escapeHtml(node.value);
    case 'softbreak':
      return '\n';
    case 'hardbreak':
      return '<br />\n';
    case 'math':
      return `<span class="math-inline"><span class="math-src">${escapeHtml(node.value)}</span></span>`;
    case 'footnote': {
      const state = options.footnotes;
      const definition = state.defs.get(node.label);
      if (!definition) return escapeHtml(`[^${node.label}]`);
      let number = state.numbers.get(node.label);
      if (number === undefined) {
        number = state.order.length + 1;
        state.numbers.set(node.label, number);
        state.order.push(node.label);
      }
      const count = (state.refs.get(node.label) ?? 0) + 1;
      state.refs.set(node.label, count);
      const id = count === 1 ? `fnref-${number}` : `fnref-${number}-${count}`;
      return `<sup class="footnote-ref" id="${id}"><a href="#fn-${number}" role="doc-noteref">${number}</a></sup>`;
    }
    default:
      return '';
  }
}

/** 渲染文末脚注区；只输出正文真正引用过的定义。 */
function renderFootnotes(options: ResolvedOptions): string {
  const state = options.footnotes;
  if (state.order.length === 0) return '';
  const items: string[] = [];
  for (let index = 0; index < state.order.length; index += 1) {
    const label = state.order[index]!;
    const definition = state.defs.get(label);
    if (!definition) continue;
    const number = state.numbers.get(label) ?? index + 1;
    const count = state.refs.get(label) ?? 1;
    const backrefs: string[] = [];
    for (let ref = 0; ref < count; ref += 1) {
      const id = ref === 0 ? `fnref-${number}` : `fnref-${number}-${ref + 1}`;
      backrefs.push(
        `<a href="#${id}" class="footnote-backref" aria-label="回到正文">↩</a>`,
      );
    }
    const content = renderBlocks(definition.children, options, false).join('\n');
    items.push(`<li id="fn-${number}">${content}${backrefs.join(' ')}</li>`);
  }
  if (items.length === 0) return '';
  return [
    '<section class="footnotes" role="doc-endnotes">',
    '<hr />',
    '<ol>',
    items.join('\n'),
    '</ol>',
    '</section>',
  ].join('\n');
}

const DANGEROUS_SCHEME = /^(?:javascript|vbscript|data|file):/i;

/** 链接地址：拦截危险协议，再按 CommonMark 做 URL 百分号编码。 */
function safeLinkHref(href: string): string {
  const trimmed = href.trim();
  if (trimmed === '') return '';
  if (DANGEROUS_SCHEME.test(trimmed)) return '#';
  return normalizeUrl(trimmed);
}

/** 图片地址：允许 data:image，拦截危险协议。 */
function safeImageSrc(src: string): string {
  const trimmed = src.trim();
  if (/^data:image\//i.test(trimmed)) return trimmed;
  if (DANGEROUS_SCHEME.test(trimmed)) return '';
  return normalizeUrl(trimmed);
}
