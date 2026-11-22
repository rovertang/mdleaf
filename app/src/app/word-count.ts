// 字数统计浮标：常显全文，选中文字时同时显示选区字数。
// 口径：中日韩字符按字计，西文/数字按词计。

const CJK = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/g;
const WORD = /[\p{L}\p{N}]+(?:['’\-][\p{L}\p{N}]+)*/gu;

let content: HTMLElement | null = null;
let widget: HTMLElement | null = null;
let fullHost: HTMLElement | null = null;
let selectedHost: HTMLElement | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;

function format(value: number): string {
  return new Intl.NumberFormat('zh-CN').format(value);
}

function countText(text: string): number {
  if (text === '') return 0;
  const cjk = text.match(CJK)?.length ?? 0;
  const rest = text.replace(CJK, ' ');
  const words = rest.match(WORD)?.length ?? 0;
  return cjk + words;
}

function visibleText(root: HTMLElement): string {
  const clone = root.cloneNode(true) as HTMLElement;
  clone.querySelectorAll('.code-copy, .heading-num, .footnote-backref').forEach((node) => node.remove());
  return clone.textContent ?? '';
}

/** 文件站 Markdown 页的正文宿主；目录 / 图片等预览页没有宿主。 */
function bodyRoot(): HTMLElement | null {
  return content?.querySelector<HTMLElement>('[data-md-body]') ?? null;
}

function selectedText(): string {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0 || !content) return '';
  const root = bodyRoot() ?? content;
  const range = selection.getRangeAt(0);
  if (!root.contains(range.commonAncestorContainer)) return '';
  return selection.toString();
}

function update(): void {
  if (!content || !widget || !fullHost || !selectedHost) return;
  const body = bodyRoot();
  if (content.childElementCount === 0 || (content.querySelector('.mdleaf-server-page, .mdleaf-server-view') && !body)) {
    widget.hidden = true;
    return;
  }
  const full = countText(visibleText(body ?? content));
  const selected = countText(selectedText());
  fullHost.textContent = `全文 ${format(full)} 字`;
  if (selected > 0) {
    selectedHost.textContent = ` · 选中 ${format(selected)} 字`;
    selectedHost.hidden = false;
  } else {
    selectedHost.textContent = '';
    selectedHost.hidden = true;
  }
  widget.hidden = false;
}

function schedule(): void {
  clearTimeout(timer);
  timer = setTimeout(update, 120);
}

/** 安装字数浮标；正文加载后自动更新，选区变化时更新选中字数。 */
export function installWordCount(root: HTMLElement): void {
  content = root;
  widget = document.createElement('div');
  widget.className = 'word-count';
  widget.title = '中文字符按字计，西文按词计';
  fullHost = document.createElement('span');
  fullHost.className = 'word-count-full';
  selectedHost = document.createElement('span');
  selectedHost.className = 'word-count-selected';
  widget.append(fullHost, selectedHost);
  document.body.append(widget);

  document.addEventListener('selectionchange', schedule);
  // 页面切换后立即刷新：避免离开 Markdown 页时字数浮标短暂残留在目录 / 图片页
  document.addEventListener('mdleaf:loaded', update);
  window.addEventListener('mdleaf:theme-changed', schedule);
  schedule();
}

/**
 * 把字数统计移进页面内宿主（文件站 Markdown 页脚），传 null 时回到右下角浮标。
 * 文件站里文档级信息不占用网站级浮层。
 */
export function setWordCountHost(host: HTMLElement | null): void {
  if (!widget) return;
  if (host) {
    widget.classList.add('is-inline');
    host.append(widget);
  } else {
    widget.classList.remove('is-inline');
    document.body.append(widget);
  }
  update();
}
