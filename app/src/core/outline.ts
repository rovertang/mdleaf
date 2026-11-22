import type { BlockNode, DocumentNode } from './ast.js';
import { inlineText } from './util.js';

export interface OutlineItem {
  id: string;
  text: string;
  depth: number;
  children: OutlineItem[];
}

interface FlatHeading {
  id: string;
  text: string;
  depth: number;
}

/** 从 AST 生成层级大纲（按标题深度自动嵌套）。 */
export function buildOutline(doc: DocumentNode): OutlineItem[] {
  const flat: FlatHeading[] = [];
  collect(doc.children, flat);

  const root: OutlineItem[] = [];
  const stack: OutlineItem[] = [];
  for (const heading of flat) {
    const item: OutlineItem = { id: heading.id, text: heading.text, depth: heading.depth, children: [] };
    while (stack.length > 0 && stack[stack.length - 1]!.depth >= item.depth) stack.pop();
    const parent = stack[stack.length - 1];
    if (parent) parent.children.push(item);
    else root.push(item);
    stack.push(item);
  }
  return root;
}

/**
 * 给大纲分配 1 / 1.1 / 1.1.1 形式的章节号。
 * 与 mdview 一致：全文只有一个 h1 时 h1 不编号，二级标题从 1 开始。
 */
export function assignOutlineNumbers(items: OutlineItem[]): Map<string, string> {
  const numbers = new Map<string, string>();
  const h1Count = countDepth(items, 1);
  const skipSingleH1 = h1Count === 1;

  const visit = (list: OutlineItem[], parent: string | undefined): void => {
    list.forEach((item, index) => {
      const number = parent === undefined ? String(index + 1) : `${parent}.${index + 1}`;
      if (!(skipSingleH1 && item.depth === 1)) numbers.set(item.id, number);
      visit(item.children, numbers.has(item.id) ? number : undefined);
    });
  };
  visit(items, undefined);
  return numbers;
}

function countDepth(items: OutlineItem[], depth: number): number {
  let count = 0;
  for (const item of items) {
    if (item.depth === depth) count += 1;
    count += countDepth(item.children, depth);
  }
  return count;
}

function collect(blocks: BlockNode[], out: FlatHeading[]): void {
  for (const block of blocks) {
    if (block.type === 'heading') {
      out.push({ id: block.id, text: inlineText(block.children).trim(), depth: block.depth });
    } else if (block.type === 'blockquote') {
      collect(block.children, out);
    } else if (block.type === 'list') {
      for (const item of block.children) collect(item.children, out);
    }
  }
}
