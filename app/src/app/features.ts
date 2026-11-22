const HIT_CLASS = 'find-hit';
const ACTIVE_CLASS = 'find-hit-active';
const POS_PREFIX = 'mdleaf.pos:';

let findMarks: HTMLElement[] = [];
let findIndex = -1;
let findBar: HTMLElement | null = null;
let findCount: HTMLElement | null = null;
let findInput: HTMLInputElement | null = null;
let findContent: HTMLElement | null = null;

/** 文件站 Markdown 页只在正文宿主里查找，跳过页头 / 页脚等外壳文字。 */
function findRoot(): HTMLElement | null {
  if (!findContent) return null;
  return findContent.querySelector<HTMLElement>('[data-md-body]') ?? findContent;
}

function clearMarks(): void {
  for (const mark of findMarks) {
    const parent = mark.parentNode;
    if (!parent) continue;
    parent.replaceChild(document.createTextNode(mark.textContent ?? ''), mark);
    parent.normalize();
  }
  findMarks = [];
  findIndex = -1;
}

function updateCount(): void {
  if (!findCount) return;
  findCount.textContent = findMarks.length === 0 ? '0/0' : `${findIndex + 1}/${findMarks.length}`;
}

function setActive(index: number, scroll = true): void {
  if (findMarks.length === 0) {
    updateCount();
    return;
  }
  findIndex = (index + findMarks.length) % findMarks.length;
  findMarks.forEach((mark, i) => mark.classList.toggle(ACTIVE_CLASS, i === findIndex));
  if (scroll) findMarks[findIndex]?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  updateCount();
}

function highlightTextNode(node: Text, query: string): HTMLElement[] {
  const haystack = node.data.toLowerCase();
  const needle = query.toLowerCase();
  const positions: number[] = [];
  let cursor = haystack.indexOf(needle);
  while (cursor !== -1) {
    positions.push(cursor);
    cursor = haystack.indexOf(needle, cursor + needle.length);
  }
  const marks: HTMLElement[] = [];
  for (const position of positions.reverse()) {
    try {
      const range = document.createRange();
      range.setStart(node, position);
      range.setEnd(node, position + needle.length);
      const mark = document.createElement('mark');
      mark.className = HIT_CLASS;
      range.surroundContents(mark);
      marks.unshift(mark);
    } catch {
      // 跨节点选区等异常场景直接跳过
    }
  }
  return marks;
}

/** 在正文中查找并高亮。返回新建 mark 的数量。 */
export function searchIn(content: HTMLElement, query: string): number {
  clearMarks();
  const needle = query.trim();
  if (needle === '') {
    updateCount();
    return 0;
  }
  const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = (node as Text).parentElement;
      if (!parent) return NodeFilter.FILTER_REJECT;
      if (parent.closest('.code-copy, script, style')) return NodeFilter.FILTER_REJECT;
      return (node as Text).data.trim() === '' ? NodeFilter.FILTER_SKIP : NodeFilter.FILTER_ACCEPT;
    },
  });
  const nodes: Text[] = [];
  let node = walker.nextNode();
  while (node) {
    nodes.push(node as Text);
    node = walker.nextNode();
  }
  for (const text of nodes) findMarks.push(...highlightTextNode(text, needle));
  findMarks = findMarks.filter((mark) => mark.isConnected);
  if (findMarks.length > 0) setActive(0);
  else updateCount();
  return findMarks.length;
}

/** 打开查找栏并聚焦；若正文中有选中文字，自动带入搜索。 */
export function openFind(selectAll = true): void {
  if (!findBar || !findInput) return;
  findBar.hidden = false;
  const selection = window.getSelection();
  const root = findRoot();
  if (
    selection &&
    !selection.isCollapsed &&
    root &&
    selection.anchorNode &&
    root.contains(selection.anchorNode)
  ) {
    const selected = selection.toString().split('\n')[0]?.trim().slice(0, 200) ?? '';
    if (selected !== '') {
      findInput.value = selected;
      searchIn(root, selected);
    }
  }
  findInput.focus();
  if (selectAll) findInput.select();
}

export function closeFind(): void {
  if (!findBar) return;
  findBar.hidden = true;
  clearMarks();
  updateCount();
}

/** 文档切换时清理残留高亮。 */
export function resetFind(): void {
  clearMarks();
  updateCount();
}

/** 安装查找栏（只调用一次）。 */
export function installFinder(content: HTMLElement): void {
  findContent = content;
  const bar = document.createElement('div');
  bar.className = 'find-bar';
  bar.hidden = true;

  const input = document.createElement('input');
  input.className = 'find-input';
  input.type = 'search';
  input.placeholder = '在文档中查找 · Enter 下一个 · Esc 关闭';

  const count = document.createElement('span');
  count.className = 'find-count';
  count.textContent = '0/0';

  const previous = document.createElement('button');
  previous.type = 'button';
  previous.className = 'find-btn';
  previous.title = '上一个（Shift+Enter）';
  previous.textContent = '↑';

  const next = document.createElement('button');
  next.type = 'button';
  next.className = 'find-btn';
  next.title = '下一个（Enter）';
  next.textContent = '↓';

  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'find-btn find-close';
  close.title = '关闭（Esc）';
  close.textContent = '✕';

  bar.append(input, count, previous, next, close);
  document.body.appendChild(bar);

  findBar = bar;
  findInput = input;
  findCount = count;

  input.addEventListener('input', () => {
    const root = findRoot();
    if (root) searchIn(root, input.value);
  });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      if (findMarks.length === 0) return;
      setActive(findIndex + (event.shiftKey ? -1 : 1));
    } else if (event.key === 'Escape') {
      event.preventDefault();
      closeFind();
    }
  });
  previous.addEventListener('click', () => setActive(findIndex - 1));
  next.addEventListener('click', () => setActive(findIndex + 1));
  close.addEventListener('click', () => closeFind());

  window.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
      if (document.body.classList.contains('viewer-open')) return;
      event.preventDefault();
      openFind();
    }
  });
}

/** 给每个代码块加「复制」按钮（每次渲染后调用）。 */
export function installCodeTools(content: HTMLElement): void {
  const blocks = content.querySelectorAll<HTMLElement>('pre.code-block');
  blocks.forEach((pre) => {
    if (pre.querySelector('.code-copy')) return;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'code-copy';
    button.textContent = '复制';
    button.addEventListener('click', (event) => {
      event.stopPropagation();
      const code = pre.querySelector('code')?.textContent ?? '';
      void navigator.clipboard
        .writeText(code)
        .then(() => {
          button.textContent = '已复制';
          window.setTimeout(() => (button.textContent = '复制'), 1200);
        })
        .catch(() => {
          button.textContent = '复制失败';
          window.setTimeout(() => (button.textContent = '复制'), 1200);
        });
    });
    pre.appendChild(button);
  });
}

/** 恢复某文档的阅读位置；key 应为完整路径（桌面/文件站）或来源标识。 */
export function restorePosition(reader: HTMLElement, key: string): void {
  if (!key) return;
  const saved = Number(localStorage.getItem(POS_PREFIX + key) ?? '0');
  if (saved > 0) {
    requestAnimationFrame(() => {
      reader.scrollTo({ top: saved });
    });
  } else {
    reader.scrollTo({ top: 0 });
  }
}

/** 记录阅读位置（节流保存）。 */
export function trackPosition(reader: HTMLElement, getKey: () => string): void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  reader.addEventListener(
    'scroll',
    () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const key = getKey();
        if (key) localStorage.setItem(POS_PREFIX + key, String(reader.scrollTop));
      }, 250);
    },
    { passive: true },
  );
}
