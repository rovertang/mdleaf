import type { BlockNode, DocumentNode, ParseOptions, RequiredParseOptions } from '../ast.js';
import { assignHeadingIds } from '../util.js';
import { parseBlocks, splitLines } from './block.js';
import type { ParseContext } from './block.js';
import { parseInline } from './inline.js';
import type { LinkDefinition } from './inline.js';

export const DEFAULT_PARSE_OPTIONS: RequiredParseOptions = {
  gfm: true,
  autolinks: false,
  math: true,
  html: true,
  breaks: false,
};

/** 把 Markdown 源文本解析为 AST。 */
export function parse(source: string, options: ParseOptions = {}): DocumentNode {
  const resolved: RequiredParseOptions = { ...DEFAULT_PARSE_OPTIONS, ...options };
  const ctx: ParseContext = {
    options: resolved,
    defs: new Map<string, LinkDefinition>(),
    pending: [],
    footnotes: new Map(),
  };

  const children = parseBlocks(splitLines(source), ctx);

  // 第二遍：所有块解析完成、引用定义收集齐之后，再统一解析行内内容。
  const inlineOptions = {
    math: resolved.math,
    gfm: resolved.gfm,
    autolinks: resolved.autolinks,
    breaks: resolved.breaks,
    defs: ctx.defs,
    footnotes: new Set(ctx.footnotes.keys()),
  };
  for (const item of ctx.pending) {
    item.host.children = parseInline(item.raw, item.offset, inlineOptions);
  }

  applyTightness(children, source);
  assignHeadingIds(children);
  const footnotes = [...ctx.footnotes.values()];
  for (const footnote of footnotes) applyTightness(footnote.children, source);
  return { type: 'document', children, footnotes };
}

function hasBlankLine(source: string, from: number, to: number): boolean {
  if (to <= from) return false;
  return /\n[ \t]*\n/.test(source.slice(from, to));
}

/** 依据源文本中块之间的空行，判定每个列表的紧凑 / 松散（逐层独立）。 */
function applyTightness(blocks: BlockNode[], source: string): void {
  for (const block of blocks) {
    if (block.type === 'list') {
      let loose = false;
      for (let i = 1; i < block.children.length && !loose; i += 1) {
        if (hasBlankLine(source, block.children[i - 1]!.span.end, block.children[i]!.span.start)) {
          loose = true;
        }
      }
      if (!loose) {
        for (const item of block.children) {
          for (let k = 1; k < item.children.length; k += 1) {
            if (hasBlankLine(source, item.children[k - 1]!.span.end, item.children[k]!.span.start)) {
              loose = true;
              break;
            }
          }
          if (loose) break;
        }
      }
      block.tight = !loose;
      for (const item of block.children) applyTightness(item.children, source);
    } else if (block.type === 'blockquote') {
      applyTightness(block.children, source);
    }
  }
}
