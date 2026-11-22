/** 源文本中的字符区间（JS 字符串下标，UTF-16 码元）。 */
export interface SourceSpan {
  start: number;
  end: number;
}

export interface DocumentNode {
  type: 'document';
  children: BlockNode[];
  /** 脚注定义；正文里只保留引用，定义在文末统一渲染。 */
  footnotes?: FootnoteDefinitionNode[];
}

export type AlertKind = 'note' | 'tip' | 'important' | 'warning' | 'caution';

export interface FootnoteDefinitionNode {
  type: 'footnote-definition';
  label: string;
  children: BlockNode[];
  span: SourceSpan;
}

export type BlockNode =
  | HeadingNode
  | ParagraphNode
  | CodeBlockNode
  | BlockquoteNode
  | ListNode
  | ThematicBreakNode
  | TableNode
  | HtmlBlockNode
  | MathBlockNode;

export interface HeadingNode {
  type: 'heading';
  depth: number;
  children: InlineNode[];
  /** 稳定的锚点 id（解析后统一生成，渲染与大纲共用）。 */
  id: string;
  span: SourceSpan;
}

export interface ParagraphNode {
  type: 'paragraph';
  children: InlineNode[];
  span: SourceSpan;
}

export interface CodeBlockNode {
  type: 'code';
  lang: string | null;
  meta: string | null;
  value: string;
  span: SourceSpan;
}

export interface BlockquoteNode {
  type: 'blockquote';
  children: BlockNode[];
  /** GFM 提示块：`> [!NOTE]` 等。 */
  alert?: AlertKind;
  span: SourceSpan;
}

export interface ListNode {
  type: 'list';
  ordered: boolean;
  start: number;
  tight: boolean;
  children: ListItemNode[];
  span: SourceSpan;
}

export interface ListItemNode {
  type: 'item';
  /** null = 普通列表项；true/false = 已完成/未完成的任务项。 */
  task: boolean | null;
  children: BlockNode[];
  span: SourceSpan;
}

export interface ThematicBreakNode {
  type: 'hr';
  span: SourceSpan;
}

export type Align = 'left' | 'center' | 'right';

export interface TableNode {
  type: 'table';
  align: (Align | null)[];
  header: TableCellNode[];
  rows: TableCellNode[][];
  span: SourceSpan;
}

export interface TableCellNode {
  children: InlineNode[];
  span: SourceSpan;
}

export interface HtmlBlockNode {
  type: 'html';
  value: string;
  span: SourceSpan;
}

export interface MathBlockNode {
  type: 'math';
  value: string;
  span: SourceSpan;
}

export type InlineNode =
  | TextNode
  | EmphasisNode
  | StrongNode
  | StrikeNode
  | HighlightNode
  | InlineCodeNode
  | LinkNode
  | ImageNode
  | HtmlInlineNode
  | SoftBreakNode
  | HardBreakNode
  | MathInlineNode
  | FootnoteReferenceNode;

export interface TextNode {
  type: 'text';
  value: string;
  span: SourceSpan;
}

export interface EmphasisNode {
  type: 'emphasis';
  children: InlineNode[];
  span: SourceSpan;
}

export interface StrongNode {
  type: 'strong';
  children: InlineNode[];
  span: SourceSpan;
}

export interface StrikeNode {
  type: 'strike';
  children: InlineNode[];
  span: SourceSpan;
}

export interface HighlightNode {
  type: 'highlight';
  children: InlineNode[];
  span: SourceSpan;
}

export interface InlineCodeNode {
  type: 'code';
  value: string;
  span: SourceSpan;
}

export interface LinkNode {
  type: 'link';
  href: string;
  title: string | null;
  children: InlineNode[];
  span: SourceSpan;
}

export interface ImageNode {
  type: 'image';
  src: string;
  title: string | null;
  alt: InlineNode[];
  span: SourceSpan;
}

export interface HtmlInlineNode {
  type: 'html';
  value: string;
  span: SourceSpan;
}

export interface SoftBreakNode {
  type: 'softbreak';
  span: SourceSpan;
}

export interface HardBreakNode {
  type: 'hardbreak';
  span: SourceSpan;
}

export interface MathInlineNode {
  type: 'math';
  value: string;
  span: SourceSpan;
}

export interface FootnoteReferenceNode {
  type: 'footnote';
  /** 与脚注定义匹配的规范化 label。 */
  label: string;
  span: SourceSpan;
}

export interface ParseOptions {
  /** GFM 扩展：表格、任务列表、删除线。默认 true。 */
  gfm?: boolean;
  /** GFM 裸 URL / 邮箱自动链接（默认 false，应用阅读器显式开启）。 */
  autolinks?: boolean;
  /** 数学公式：$...$ 与 $$...$$。默认 true。 */
  math?: boolean;
  /** 解析原始 HTML（是否放行由渲染选项决定）。默认 true。 */
  html?: boolean;
  /** 单换行即硬换行。默认 false。 */
  breaks?: boolean;
}

export interface RequiredParseOptions {
  gfm: boolean;
  autolinks: boolean;
  math: boolean;
  html: boolean;
  breaks: boolean;
}
