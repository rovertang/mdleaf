// 桌面端「文件」Tab：列出当前文档同目录的 Markdown 文件，支持排序与自动刷新。

import { listMarkdownFiles } from './desktop.js';
import type { NoteEntry } from './desktop.js';

export interface FileTabHooks {
  host: HTMLElement;
  open(path: string): void;
}

const SORT_KEY = 'mdleaf.files.sort';
const ORDER_KEY = 'mdleaf.files.order';

let hooks: FileTabHooks | null = null;
let listHost: HTMLElement | null = null;
let pathLabel: HTMLElement | null = null;
let sortName: HTMLButtonElement | null = null;
let sortTime: HTMLButtonElement | null = null;
let currentDir = '';
let currentPath = '';
let active = false;
let timer: ReturnType<typeof setInterval> | undefined;
let signature = '';
let loading = false;
let pendingRefresh = false;

type SortKey = 'name' | 'mtime';

function storedSort(): SortKey {
  return localStorage.getItem(SORT_KEY) === 'mtime' ? 'mtime' : 'name';
}

function storedOrder(): 'asc' | 'desc' {
  return localStorage.getItem(ORDER_KEY) === 'desc' ? 'desc' : 'asc';
}

let sortKey: SortKey = storedSort();
let sortOrder: 'asc' | 'desc' = storedOrder();

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function formatTime(ms: number): string {
  if (!ms) return '';
  const date = new Date(ms);
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  const pad = (value: number): string => String(value).padStart(2, '0');
  if (sameDay) return `今天 ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function sortEntries(entries: NoteEntry[]): NoteEntry[] {
  const direction = sortOrder === 'asc' ? 1 : -1;
  return [...entries].sort((a, b) => {
    if (sortKey === 'mtime') {
      return (a.mtime - b.mtime) * direction || a.name.localeCompare(b.name, 'zh-Hans-CN');
    }
    return a.name.localeCompare(b.name, 'zh-Hans-CN', { numeric: true, sensitivity: 'base' }) * direction;
  });
}

function updateSortButtons(): void {
  const arrow = sortOrder === 'asc' ? '↑' : '↓';
  if (sortName) {
    sortName.textContent = sortKey === 'name' ? `名称 ${arrow}` : '名称';
    sortName.classList.toggle('is-active', sortKey === 'name');
  }
  if (sortTime) {
    sortTime.textContent = sortKey === 'mtime' ? `时间 ${arrow}` : '时间';
    sortTime.classList.toggle('is-active', sortKey === 'mtime');
  }
}

function render(entries: NoteEntry[]): void {
  if (!listHost) return;
  const scrollTop = hooks?.host.scrollTop ?? 0;
  listHost.replaceChildren();
  if (entries.length === 0) {
    const empty = el('div', 'files-empty');
    empty.append(el('p', 'files-empty-title', '这个目录下没有 Markdown 文件'), el('p', 'files-empty-hint', '把 .md 文件放在同一目录即可在这里看到'));
    listHost.append(empty);
    if (hooks) hooks.host.scrollTop = scrollTop;
    return;
  }
  for (const entry of entries) {
    const item = el('button', 'file-item');
    item.type = 'button';
    item.title = entry.path;
    item.classList.toggle('is-active', entry.path === currentPath);
    item.append(
      el('span', 'file-item-name', entry.name),
      el('span', 'file-item-time', formatTime(entry.mtime)),
    );
    item.addEventListener('click', () => {
      if (entry.path === currentPath) return;
      hooks?.open(entry.path);
    });
    listHost.append(item);
  }
  if (hooks) hooks.host.scrollTop = scrollTop;
}

async function refresh(force = false): Promise<void> {
  if (!hooks) return;
  if (loading) {
    pendingRefresh = true;
    return;
  }
  const dir = currentDir;
  if (!dir) {
    if (listHost) listHost.replaceChildren(el('p', 'files-empty-hint', '尚未打开文档'));
    if (pathLabel) pathLabel.textContent = '';
    return;
  }
  loading = true;
  try {
    const entries = sortEntries(await listMarkdownFiles(dir));
    const next = JSON.stringify(entries.map((entry) => [entry.name, entry.mtime, entry.path === currentPath]));
    if (!force && next === signature) return;
    signature = next;
    if (pathLabel) {
      pathLabel.textContent = dir.split(/[\\/]/).filter(Boolean).pop() ?? dir;
      pathLabel.title = dir;
    }
    render(entries);
  } finally {
    loading = false;
    if (pendingRefresh) {
      pendingRefresh = false;
      void refresh(true);
    }
  }
}

function toggleSort(key: SortKey): void {
  if (sortKey === key) {
    sortOrder = sortOrder === 'asc' ? 'desc' : 'asc';
  } else {
    sortKey = key;
    sortOrder = key === 'mtime' ? 'desc' : 'asc';
  }
  localStorage.setItem(SORT_KEY, sortKey);
  localStorage.setItem(ORDER_KEY, sortOrder);
  updateSortButtons();
  signature = '';
  void refresh(true);
}

/** 安装文件 Tab 的顶部工具条与列表。 */
export function installFileTab(options: FileTabHooks): void {
  hooks = options;
  options.host.replaceChildren();

  const head = el('div', 'files-head');
  const pathRow = el('div', 'files-path-row');
  pathLabel = el('span', 'files-path');
  pathLabel.textContent = '尚未打开文档';
  const refreshButton = el('button', 'files-refresh', '↻') as HTMLButtonElement;
  refreshButton.type = 'button';
  refreshButton.title = '刷新文件列表';
  refreshButton.addEventListener('click', () => {
    signature = '';
    void refresh(true);
  });
  pathRow.append(pathLabel, refreshButton);

  const sortRow = el('div', 'files-sort');
  sortName = el('button', 'files-sort-btn', '名称') as HTMLButtonElement;
  sortTime = el('button', 'files-sort-btn', '时间') as HTMLButtonElement;
  sortName.type = 'button';
  sortTime.type = 'button';
  sortName.addEventListener('click', () => toggleSort('name'));
  sortTime.addEventListener('click', () => toggleSort('mtime'));
  sortRow.append(sortName, sortTime);
  updateSortButtons();

  head.append(pathRow, sortRow);
  listHost = el('div', 'files-list');
  options.host.append(head, listHost);
}

/** 切换当前文档目录；目录变化时才重新读取。 */
export function setFileTabDir(dir: string, path: string): void {
  currentPath = path;
  if (dir === currentDir) {
    signature = '';
    void refresh(true);
    return;
  }
  currentDir = dir;
  signature = '';
  void refresh(true);
}

export function setFileTabCurrent(path: string): void {
  if (path === currentPath) return;
  currentPath = path;
  signature = '';
  void refresh(true);
}

export function setFileTabActive(value: boolean): void {
  active = value;
  if (!value) {
    if (timer) clearInterval(timer);
    timer = undefined;
    return;
  }
  if (!timer) {
    timer = setInterval(() => {
      if (active && document.visibilityState === 'visible') void refresh();
    }, 2500);
  }
  signature = '';
  void refresh(true);
}
