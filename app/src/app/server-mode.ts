// 文件站模式：由 mdleaf-serve 提供服务时启用。
// 目录浏览、文件预览、文件名搜索都在浏览器端完成；Markdown 仍由共享 core 渲染。

import { resetFind } from './features.js';
import { icon, leafMark } from './icons.js';
import { isViewerOpen } from './viewer.js';
import { setWordCountHost } from './word-count.js';

export interface ServerConfig {
  title: string;
  auth: boolean;
  version: string;
  /** 子路径前缀（如 `/mdleaf`）；根路径部署时为空。 */
  base?: string;
}

declare global {
  interface Window {
    __MDLEAF_SERVER__?: ServerConfig;
  }
}

interface Entry {
  name: string;
  path: string;
  dir: boolean;
  size: number;
  mtime: number;
  ext: string;
}

interface ListResponse {
  path: string;
  entries: Entry[];
}

export interface ServerHooks {
  content: HTMLElement;
  tocPanel: HTMLElement;
  loadMarkdown(
    name: string,
    text: string,
    base: string,
    rawOf: (rel: string) => string,
    key: string,
    /** 内嵌正文宿主：页头 / 页脚保留在宿主外侧，正文渲染到这里。 */
    mount: HTMLElement,
    /** 内嵌目录栏：大纲渲染到页面框内，而不是全局侧栏。 */
    tocNav: HTMLElement,
  ): { headings: number; elapsed: number };
  /** 当前章节编号开关状态。 */
  numberingEnabled(): boolean;
  toggleNumbering(): void;
  /** 站点级功能：主题切换 / 打开本地文件。 */
  toggleTheme(): void;
  pickFile(): void;
  /** 文档级功能：目录、打印、导出 HTML（仅在 Markdown 阅读页可用）。 */
  toggleToc(): void;
  printCurrent(): void;
  exportCurrent(): void;
  hideStatus(): void;
  showStatus(text: string): void;
}

/** 文件站阅读页内嵌目录的显隐偏好（与桌面端全局侧栏分开记）。 */
export const SERVER_TOC_KEY = 'mdleaf.server.toc';
const FULLSCREEN_KEY = 'mdleaf.fullscreen';

let hooks: ServerHooks | null = null;
let currentPath = '';
let watchTimer: ReturnType<typeof setInterval> | undefined;
let watchPath = '';
let watchEtag = '';
let watchBusy = false;
/** 本地预览的下载 Blob URL；切换页面时释放。 */
let localDownloadUrl: string | null = null;
/** 页内目录按钮与键盘快捷键（Ctrl+Shift+L）的状态同步。 */
let tocSyncHandler: (() => void) | null = null;

export function isServerMode(): boolean {
  return typeof window !== 'undefined' && Boolean(window.__MDLEAF_SERVER__);
}

export function serverConfig(): ServerConfig | null {
  return window.__MDLEAF_SERVER__ ?? null;
}

/** 子路径前缀（无尾斜杠）；根路径部署时返回空串。 */
function basePath(): string {
  const raw = serverConfig()?.base ?? '';
  if (!raw || raw === '/') return '';
  return raw.replace(/\/+$/, '');
}

/** 给以 `/` 开头的站内地址补上子路径前缀。 */
function withBase(path: string): string {
  const base = basePath();
  if (!base) return path;
  return `${base}${path.startsWith('/') ? path : `/${path}`}`;
}

const IMAGE_EXT = new Set(['png', 'jpg', 'jpeg', 'gif', 'svg', 'webp', 'avif', 'bmp', 'ico']);
const VIDEO_EXT = new Set(['mp4', 'webm', 'ogv', 'mov', 'm4v']);
const AUDIO_EXT = new Set(['mp3', 'wav', 'ogg', 'flac', 'm4a', 'aac']);
const MARKDOWN_EXT = new Set(['md', 'markdown', 'mdown', 'mkd', 'mdtext', 'text']);

function encodeRel(rel: string): string {
  return rel
    .split('/')
    .filter((segment) => segment !== '')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

function rawUrl(rel: string): string {
  return withBase(`/raw/${encodeRel(rel)}`);
}

function viewUrl(rel: string): string {
  return withBase(`/v/${encodeRel(rel)}`);
}

function browseUrl(rel: string): string {
  return rel === '' ? withBase('/') : withBase(`/b/${encodeRel(rel)}`);
}

export function serverAssetUrl(base: string, src: string): string {
  if (src === '' || /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(src)) return src;
  const joined = joinRel(base, src);
  return rawUrl(joined);
}

function joinRel(base: string, href: string): string {
  const clean = decodeURIComponent(href.split('#')[0]!.split('?')[0]!).replace(/\\/g, '/');
  const parts = base === '' ? [] : base.split('/').filter(Boolean);
  for (const segment of clean.split('/')) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..') parts.pop();
    else parts.push(segment);
  }
  return parts.join('/');
}

function dirOf(rel: string): string {
  const index = rel.lastIndexOf('/');
  return index === -1 ? '' : rel.slice(0, index);
}

function formatSize(size: number): string {
  if (size <= 0) return '—';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = size;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(unit === 0 ? 0 : 1)} ${units[unit]}`;
}

function formatTime(seconds: number): string {
  if (!seconds) return '';
  const date = new Date(seconds * 1000);
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** 站点页头 / Markdown 标题栏里的图标按钮（带 tooltip）。 */
function toolButton(tip: string, html: string, onClick: () => void): HTMLButtonElement {
  const button = el('button', 'mdleaf-server-toolbtn');
  button.type = 'button';
  button.dataset.tip = tip;
  button.setAttribute('aria-label', tip);
  button.innerHTML = html;
  button.addEventListener('click', onClick);
  return button;
}

function isFullscreen(): boolean {
  return document.documentElement.dataset.fullscreen === '1';
}

/** 「全屏阅读」只作用于 Markdown 阅读页（页面框铺满浏览器宽度）。 */
function setFullscreen(on: boolean): void {
  document.documentElement.dataset.fullscreen = on ? '1' : '0';
  localStorage.setItem(FULLSCREEN_KEY, on ? '1' : '0');
}

function brandMark(): HTMLElement {
  const mark = el('span', 'mdleaf-brand-mark');
  mark.innerHTML = leafMark('leaf-mark');
  return mark;
}

function serverHeader(): HTMLElement {
  const header = el('header', 'mdleaf-server-header');
  const brand = el('a', 'mdleaf-server-brand');
  brand.href = withBase('/');
  brand.append(brandMark(), el('span', '', 'mdLeaf'));
  brand.addEventListener('click', (event) => {
    event.preventDefault();
    navigate('/');
  });

  const meta = el('div', 'mdleaf-server-meta');
  meta.append(
    el('span', 'mdleaf-server-badge', '只读'),
    el('span', 'mdleaf-server-title', serverConfig()?.title ?? 'mdLeaf 文件站'),
  );

  // 站点级功能：主题切换、打开本地 Markdown（所有页面都可用的系统功能）
  const actions = el('div', 'mdleaf-server-actions');
  const theme = toolButton(
    '切换主题（Ctrl+Shift+T）',
    `${icon('moon', 'icon-moon')}${icon('sun', 'icon-sun')}`,
    () => hooks?.toggleTheme(),
  );
  theme.classList.add('mdleaf-server-theme');
  actions.append(
    theme,
    toolButton('打开本地 Markdown（Ctrl+O）', icon('open'), () => hooks?.pickFile()),
  );

  header.append(brand, meta, actions);
  return header;
}

function serverFooter(info?: string): HTMLElement {
  const footer = el('footer', 'mdleaf-server-footer');
  footer.append(el('span', '', 'mdLeaf · 只读文件站'), el('span', '', info ?? '只读浏览，不会修改文件'));
  return footer;
}

function searchBar(value: string): { toolbar: HTMLElement; input: HTMLInputElement; hint: HTMLElement } {
  const toolbar = el('div', 'mdleaf-server-toolbar');
  const wrap = el('div', 'mdleaf-server-search-wrap');
  const iconHost = el('span', 'mdleaf-server-search-icon');
  iconHost.innerHTML = icon('search');

  const input = el('input', 'mdleaf-server-search') as HTMLInputElement;
  input.type = 'search';
  input.placeholder = '搜索文件名…';
  input.value = value;
  input.setAttribute('aria-label', '搜索文件名');
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      void runSearch(input.value);
    }
  });

  wrap.append(iconHost, input);
  const hint = el('span', 'mdleaf-server-toolbar-hint', '按 Enter 搜索');
  input.addEventListener('input', () => {
    hint.textContent = '按 Enter 搜索';
  });
  toolbar.append(wrap, hint);
  return { toolbar, input, hint };
}

function fileKind(ext: string, dir = false): string {
  if (dir) return 'is-dir';
  if (MARKDOWN_EXT.has(ext)) return 'is-md';
  if (IMAGE_EXT.has(ext)) return 'is-img';
  if (ext === 'pdf') return 'is-pdf';
  if (VIDEO_EXT.has(ext) || AUDIO_EXT.has(ext)) return 'is-media';
  return 'is-file';
}

function fileLabel(ext: string): string {
  if (MARKDOWN_EXT.has(ext)) return 'MD';
  if (ext === 'pdf') return 'PDF';
  if (VIDEO_EXT.has(ext)) return 'VID';
  if (AUDIO_EXT.has(ext)) return 'AUD';
  return ext ? ext.slice(0, 4).toUpperCase() : 'FILE';
}

function fileTypeLabel(ext: string): string {
  if (MARKDOWN_EXT.has(ext)) return 'Markdown';
  if (IMAGE_EXT.has(ext)) return `图片 · ${ext.toUpperCase()}`;
  if (ext === 'pdf') return 'PDF 文档';
  if (VIDEO_EXT.has(ext)) return `视频 · ${ext.toUpperCase()}`;
  if (AUDIO_EXT.has(ext)) return `音频 · ${ext.toUpperCase()}`;
  return ext ? `${ext.toUpperCase()} 文件` : '文件';
}

function fileChip(ext: string, dir = false): HTMLElement {
  const chip = el('span', `mdleaf-file-icon ${fileKind(ext, dir)}`);
  if (dir) chip.innerHTML = icon('folder');
  else chip.textContent = fileLabel(ext);
  return chip;
}

function emptyState(hint: string): HTMLElement {
  const box = el('div', 'mdleaf-empty');
  const iconHost = el('div', 'mdleaf-empty-icon');
  iconHost.innerHTML = icon('folder');
  box.append(
    iconHost,
    el('p', 'mdleaf-empty-title', '这里还是空的'),
    el('p', 'mdleaf-empty-hint', hint),
  );
  return box;
}

function breadcrumbs(path: string): HTMLElement {
  const nav = el('nav', 'mdleaf-crumbs');
  const root = el('a', '', '根目录');
  root.href = withBase('/');
  root.addEventListener('click', (event) => {
    event.preventDefault();
    navigate('/');
  });
  nav.append(root);
  const parts = path.split('/').filter(Boolean);
  let accumulated = '';
  for (const part of parts) {
    accumulated = accumulated === '' ? part : `${accumulated}/${part}`;
    const sep = el('span', 'mdleaf-crumb-sep', '/');
    const link = el('a', '', part);
    const target = accumulated;
    link.href = browseUrl(target);
    link.addEventListener('click', (event) => {
      event.preventDefault();
      navigate(browseUrl(target));
    });
    nav.append(sep, link);
  }
  return nav;
}

function navigate(url: string): void {
  const base = basePath();
  let target = url;
  if (base && target !== base && !target.startsWith(`${base}/`)) {
    target = `${base}${target.startsWith('/') ? target : `/${target}`}`;
  }
  window.history.pushState({}, '', target || withBase('/'));
  void route();
}

function stopWatch(): void {
  if (watchTimer) clearInterval(watchTimer);
  watchTimer = undefined;
  watchPath = '';
  watchEtag = '';
}

async function headEtag(path: string): Promise<string> {
  try {
    const response = await fetch(rawUrl(path), { method: 'HEAD', cache: 'no-store' });
    return response.headers.get('etag') ?? '';
  } catch {
    return '';
  }
}

async function checkExternalChange(): Promise<void> {
  if (watchPath === '' || watchBusy) return;
  if (document.visibilityState !== 'visible' || isViewerOpen()) return;
  const selection = window.getSelection();
  if (selection && !selection.isCollapsed) return;
  const path = watchPath;
  const etag = await headEtag(path);
  if (path !== watchPath || etag === '') return;
  if (watchEtag === '') {
    watchEtag = etag;
    return;
  }
  if (etag !== watchEtag) {
    watchBusy = true;
    watchEtag = etag;
    try {
      await renderFile(path);
    } finally {
      watchBusy = false;
    }
  }
}

function startWatch(path: string): void {
  stopWatch();
  watchPath = path;
  void headEtag(path).then((etag) => {
    if (watchPath === path) watchEtag = etag;
  });
  watchTimer = setInterval(() => {
    void checkExternalChange();
  }, 2200);
}

async function route(): Promise<void> {
  if (!hooks) return;
  stopWatch();
  resetFind();
  hooks.tocPanel.hidden = true;
  let pathname = decodeURIComponent(window.location.pathname);
  const base = basePath();
  if (base && (pathname === base || pathname.startsWith(`${base}/`))) {
    pathname = pathname.slice(base.length) || '/';
  }
  if (pathname.startsWith('/v/')) {
    await renderFile(pathname.slice(3));
  } else if (pathname.startsWith('/b/')) {
    await renderList(pathname.slice(3).replace(/\/$/, ''));
  } else {
    const query = new URLSearchParams(window.location.search).get('q') ?? '';
    if (query.trim() !== '') await runSearch(query);
    else await renderList('');
  }
  // 路由切换后刷新依附于正文的浮标（字数统计在非 Markdown 页面自动隐藏）
  notifyPageChanged();
}

/** 页面内容已替换：通知浮标刷新，避免旧页面的字数 / 查找状态残留。 */
function notifyPageChanged(): void {
  document.dispatchEvent(new CustomEvent('mdleaf:loaded', { detail: { name: '', doc: null } }));
}

/** 离开 Markdown 阅读页时同步撤掉文档态类名并释放本地预览的 Blob URL。 */
function resetDocMode(): void {
  if (!hooks) return;
  hooks.content.classList.remove('mdleaf-server-doc-mode', 'mdleaf-local-doc');
  releaseLocalDownloadUrl();
}

function releaseLocalDownloadUrl(): void {
  if (localDownloadUrl === null) return;
  URL.revokeObjectURL(localDownloadUrl);
  localDownloadUrl = null;
}

async function renderList(path: string): Promise<void> {
  if (!hooks) return;
  currentPath = path;
  const content = hooks.content;
  content.classList.add('mdleaf-server-wide');

  const wrapper = el('div', 'mdleaf-server-page');
  wrapper.append(serverHeader(), breadcrumbs(path));

  const { toolbar, hint } = searchBar(new URLSearchParams(window.location.search).get('q') ?? '');
  wrapper.append(toolbar);

  const listHost = el('div', 'mdleaf-server-list');
  wrapper.append(listHost, serverFooter());
  resetDocMode();
  content.replaceChildren(wrapper);
  // 目录内容先显示外壳；立刻通知浮标，避免上一个 Markdown 页的字数残留到列表加载完成
  notifyPageChanged();
  hooks.showStatus('加载中…');

  try {
    const response = await fetch(withBase(`/api/list?path=${encodeURIComponent(path)}`));
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = (await response.json()) as ListResponse;
    listHost.replaceChildren(buildTable(data.entries, path));
    hint.textContent = `${data.entries.length} 项`;
    hooks.showStatus(`${data.entries.length} 项 · ${path || '根目录'}`);
    document.title = `${serverConfig()?.title ?? 'mdLeaf'} · ${path || '根目录'}`;
  } catch (error) {
    listHost.replaceChildren(el('p', 'mdleaf-server-error', `目录读取失败：${String(error)}`));
    hint.textContent = '';
    hooks.showStatus('目录读取失败');
  }
}

function buildTable(entries: Entry[], base: string, emptyHint = '这个目录里还没有文件'): HTMLElement {
  if (entries.length === 0) return emptyState(emptyHint);

  const table = el('table', 'mdleaf-server-table');
  const head = el('thead');
  const headRow = el('tr');
  for (const title of ['名称', '大小', '修改时间']) {
    const th = el('th', '', title);
    th.scope = 'col';
    headRow.append(th);
  }
  head.append(headRow);
  table.append(head);

  const body = el('tbody');
  for (const entry of entries) {
    const row = el('tr');
    const nameCell = el('td', 'name');
    const link = el('a', 'mdleaf-server-name');
    // 列表接口返回完整相对路径；搜索接口也会带 path，嵌套结果才能正确跳转。
    const target = entry.path !== '' ? entry.path : joinRel(base, entry.name);
    link.href = entry.dir ? browseUrl(target) : viewUrl(target);
    link.title = entry.name;
    link.append(fileChip(entry.ext, entry.dir), el('span', 'mdleaf-file-name', entry.name));
    link.addEventListener('click', (event) => {
      event.preventDefault();
      navigate(link.href.replace(window.location.origin, ''));
    });
    nameCell.append(link);
    row.append(
      nameCell,
      el('td', 'size', entry.dir ? '—' : formatSize(entry.size)),
      el('td', 'time', formatTime(entry.mtime)),
    );
    body.append(row);
  }
  table.append(body);
  return table;
}

async function runSearch(query: string): Promise<void> {
  if (!hooks) return;
  const trimmed = query.trim();
  if (trimmed === '') {
    await renderList('');
    return;
  }
  window.history.replaceState({}, '', `${withBase('/')}?q=${encodeURIComponent(trimmed)}`);
  const content = hooks.content;
  content.classList.add('mdleaf-server-wide');

  const wrapper = el('div', 'mdleaf-server-page');
  wrapper.append(serverHeader(), breadcrumbs(''));

  const { toolbar, hint } = searchBar(trimmed);
  hint.textContent = '搜索中…';
  wrapper.append(toolbar);

  const listHost = el('div', 'mdleaf-server-list');
  wrapper.append(listHost, serverFooter());
  resetDocMode();
  content.replaceChildren(wrapper);
  notifyPageChanged();

  try {
    const response = await fetch(withBase(`/api/search?q=${encodeURIComponent(trimmed)}`));
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = (await response.json()) as { entries: Entry[] };
    listHost.replaceChildren(
      buildTable(data.entries, '', '没有找到匹配的文件名，换个关键词试试'),
    );
    hint.textContent = `${data.entries.length} 个结果`;
    hooks.showStatus(`搜索“${trimmed}” · ${data.entries.length} 个结果`);
  } catch (error) {
    listHost.replaceChildren(el('p', 'mdleaf-server-error', `搜索失败：${String(error)}`));
    hint.textContent = '';
  }
}

async function renderFile(path: string): Promise<void> {
  if (!hooks) return;
  stopWatch();
  currentPath = path;
  const content = hooks.content;
  content.classList.add('mdleaf-server-wide');

  const name = path.split('/').pop() ?? path;
  const ext = name.includes('.') ? name.split('.').pop()!.toLowerCase() : '';
  const base = dirOf(path);

  const wrapper = el('div', 'mdleaf-server-view');
  wrapper.append(serverHeader(), breadcrumbs(base));

  const filehead = el('div', 'mdleaf-server-filehead');
  const chip = fileChip(ext);
  chip.classList.add('mdleaf-server-filehead-icon');

  const titleWrap = el('div', 'mdleaf-server-filetitle-wrap');
  const title = el('h1', 'mdleaf-server-filetitle', name);
  const meta = el('div', 'mdleaf-server-filemeta', fileTypeLabel(ext));
  titleWrap.append(title, meta);

  const actions = el('div', 'mdleaf-server-file-actions');
  const back = el('a', 'mdleaf-server-back');
  back.href = browseUrl(base);
  const backIcon = el('span');
  backIcon.innerHTML = icon('arrowLeft');
  back.append(backIcon, '返回目录');
  back.addEventListener('click', (event) => {
    event.preventDefault();
    navigate(browseUrl(base));
  });

  const download = el('a', 'mdleaf-server-download');
  download.href = `${rawUrl(path)}?dl=1`;
  download.setAttribute('download', name);
  download.title = MARKDOWN_EXT.has(ext) ? '下载 Markdown 源文件' : `下载 ${name}`;
  const downloadIcon = el('span');
  downloadIcon.innerHTML = icon('download');
  download.append(downloadIcon, MARKDOWN_EXT.has(ext) ? '下载源文件' : '下载');

  actions.append(back, download);
  filehead.append(chip, titleWrap, actions);
  wrapper.append(filehead);

  document.title = `${name} · ${serverConfig()?.title ?? 'mdLeaf'}`;

  if (IMAGE_EXT.has(ext)) {
    const img = el('img', 'mdleaf-server-image') as HTMLImageElement;
    img.src = rawUrl(path);
    img.alt = name;
    wrapper.append(img, serverFooter(`${name} · 图片`));
    resetDocMode();
    content.replaceChildren(wrapper);
    hooks.hideStatus();
    return;
  }
  if (ext === 'pdf') {
    const frame = el('iframe', 'mdleaf-server-pdf') as HTMLIFrameElement;
    frame.src = rawUrl(path);
    frame.title = name;
    wrapper.append(frame, serverFooter(`${name} · PDF`));
    resetDocMode();
    content.replaceChildren(wrapper);
    hooks.hideStatus();
    return;
  }
  if (VIDEO_EXT.has(ext)) {
    const video = el('video', 'mdleaf-server-video') as HTMLVideoElement;
    video.src = rawUrl(path);
    video.controls = true;
    wrapper.append(video, serverFooter(`${name} · 视频`));
    resetDocMode();
    content.replaceChildren(wrapper);
    hooks.hideStatus();
    return;
  }
  if (AUDIO_EXT.has(ext)) {
    const audio = el('audio', 'mdleaf-server-audio') as HTMLAudioElement;
    audio.src = rawUrl(path);
    audio.controls = true;
    wrapper.append(audio, serverFooter(`${name} · 音频`));
    resetDocMode();
    content.replaceChildren(wrapper);
    hooks.hideStatus();
    return;
  }

  try {
    const response = await fetch(rawUrl(path));
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const text = await response.text();
    if (MARKDOWN_EXT.has(ext)) {
      renderDocPage({
        name,
        text,
        base,
        rawOf: (rel) => rawUrl(joinRel(base, rel)),
        key: path,
        breadcrumbPath: base,
        downloadHref: `${rawUrl(path)}?dl=1`,
        backLabel: '返回目录',
        onBack: () => navigate(browseUrl(base)),
        watchPath: path,
      });
      return;
    }
    const pre = el('pre', 'mdleaf-server-text', text);
    meta.textContent = `${fileTypeLabel(ext)} · ${formatSize(text.length)}`;
    wrapper.append(pre, serverFooter(`${name} · ${fileTypeLabel(ext)} · ${formatSize(text.length)}`));
    resetDocMode();
    content.replaceChildren(wrapper);
    hooks.hideStatus();
  } catch (error) {
    wrapper.append(el('p', 'mdleaf-server-error', `读取失败：${String(error)}`), serverFooter());
    resetDocMode();
    content.replaceChildren(wrapper);
  }
}

interface DocPageOptions {
  name: string;
  text: string;
  base: string;
  rawOf: (rel: string) => string;
  key: string;
  breadcrumbPath: string;
  /** 本地文件预览：没有文件站路径，显示「本地文件」提示，相对链接不可用。 */
  local?: boolean;
  downloadHref: string;
  backLabel: string;
  onBack: () => void;
  watchPath?: string;
}

/**
 * 文件站 Markdown 阅读页：与目录 / 图片页同宽的页面框；
 * 站点功能在页头，文档功能（目录 / 打印 / 导出 HTML / 全屏）在文件标题栏，
 * 字数与文档信息在页面内页脚，不占用网站级浮层。
 */
function renderDocPage(options: DocPageOptions): void {
  if (!hooks) return;
  const content = hooks.content;
  const { name, text } = options;

  const wrapper = el('div', 'mdleaf-server-view mdleaf-server-doc-view');
  wrapper.append(serverHeader());

  if (options.local) {
    const crumbs = el('nav', 'mdleaf-crumbs');
    crumbs.append(
      el('span', 'mdleaf-crumb-local', '本地文件预览'),
      el('span', 'mdleaf-crumb-sep', '·'),
      el('span', '', '内容不会上传到文件站，相对图片 / 链接不可用'),
    );
    wrapper.append(crumbs);
  } else {
    releaseLocalDownloadUrl();
    wrapper.append(breadcrumbs(options.breadcrumbPath));
  }

  const filehead = el('div', 'mdleaf-server-filehead');
  const chip = fileChip('md');
  chip.classList.add('mdleaf-server-filehead-icon');

  const titleWrap = el('div', 'mdleaf-server-filetitle-wrap');
  titleWrap.append(
    el('h1', 'mdleaf-server-filetitle', name),
    el('div', 'mdleaf-server-filemeta', `Markdown · ${text.length} 字符`),
  );

  const actions = el('div', 'mdleaf-server-file-actions');
  const tools = el('div', 'mdleaf-server-doc-tools');

  const tocAside = el('aside', 'mdleaf-server-toc');
  const tocHead = el('div', 'mdleaf-server-toc-head');
  tocHead.append(el('span', 'mdleaf-server-toc-title', '目录'));
  const numbering = el('button', 'toc-numbering', '编号');
  numbering.type = 'button';
  numbering.title = '显示 / 隐藏章节编号';
  const syncNumbering = (): void => {
    if (!hooks) return;
    const on = hooks.numberingEnabled();
    numbering.classList.toggle('is-active', on);
    numbering.setAttribute('aria-pressed', String(on));
  };
  numbering.addEventListener('click', () => {
    hooks?.toggleNumbering();
    syncNumbering();
  });
  syncNumbering();
  tocHead.append(numbering);

  const tocNav = el('nav', 'toc mdleaf-server-toc-list');
  tocNav.setAttribute('aria-label', '文档目录');
  tocAside.append(tocHead, tocNav);
  if (localStorage.getItem(SERVER_TOC_KEY) === '0') tocAside.hidden = true;

  const body = el('div', 'content mdleaf-md-body');
  body.setAttribute('data-md-body', '');
  const layout = el('div', 'mdleaf-server-doc-layout');
  layout.append(tocAside, body);

  const tocBtn = toolButton('显示 / 隐藏目录（Ctrl+Shift+L）', icon('toc'), () => {
    hooks?.toggleToc();
    syncToc();
  });
  const printBtn = toolButton('打印 / 导出 PDF（Ctrl+P）', icon('printer'), () =>
    hooks?.printCurrent(),
  );
  const exportBtn = toolButton('导出单文件 HTML', icon('upload'), () => hooks?.exportCurrent());
  const fullscreenBtn = toolButton(
    isFullscreen() ? '退出全屏' : '全屏阅读',
    icon(isFullscreen() ? 'collapse' : 'expand'),
    () => {
      setFullscreen(!isFullscreen());
      syncFullscreen();
    },
  );

  function syncToc(): void {
    const visible = !tocAside.hidden;
    tocBtn.classList.toggle('is-active', visible);
    tocBtn.setAttribute('aria-pressed', String(visible));
  }

  function syncFullscreen(): void {
    const on = isFullscreen();
    const tip = on ? '退出全屏' : '全屏阅读';
    fullscreenBtn.innerHTML = icon(on ? 'collapse' : 'expand');
    fullscreenBtn.dataset.tip = tip;
    fullscreenBtn.setAttribute('aria-label', tip);
    fullscreenBtn.setAttribute('aria-pressed', String(on));
    fullscreenBtn.classList.toggle('is-active', on);
  }

  if (tocSyncHandler) document.removeEventListener('mdleaf:server-toc', tocSyncHandler);
  tocSyncHandler = syncToc;
  document.addEventListener('mdleaf:server-toc', tocSyncHandler);
  syncToc();
  syncFullscreen();
  tools.append(tocBtn, printBtn, exportBtn, fullscreenBtn);

  const back = el('a', 'mdleaf-server-back');
  back.href = '#';
  const backIcon = el('span');
  backIcon.innerHTML = icon('arrowLeft');
  back.append(backIcon, options.backLabel);
  back.addEventListener('click', (event) => {
    event.preventDefault();
    options.onBack();
  });

  const download = el('a', 'mdleaf-server-download');
  download.href = options.downloadHref;
  download.setAttribute('download', name);
  download.title = '下载 Markdown 源文件';
  const downloadIcon = el('span');
  downloadIcon.innerHTML = icon('download');
  download.append(downloadIcon, '下载源文件');

  actions.append(tools, back, download);
  filehead.append(chip, titleWrap, actions);
  wrapper.append(filehead);

  const footer = el('footer', 'mdleaf-server-footer mdleaf-server-doc-footer');
  const stats = el('div', 'mdleaf-server-doc-stats');
  const info = el('div', 'mdleaf-server-doc-info');
  footer.append(stats, info);
  wrapper.append(layout, footer);

  content.classList.add('mdleaf-server-wide', 'mdleaf-server-doc-mode');
  content.classList.toggle('mdleaf-local-doc', Boolean(options.local));
  content.replaceChildren(wrapper);
  hooks.hideStatus();

  setWordCountHost(stats);
  const { headings, elapsed } = hooks.loadMarkdown(
    name,
    text,
    options.base,
    options.rawOf,
    options.key,
    body,
    tocNav,
  );

  if (options.local) {
    // 本地文件没有文件站路径，相对图片无法解析：加载失败的直接隐藏
    for (const img of body.querySelectorAll('img')) {
      img.addEventListener(
        'error',
        () => img.classList.add('is-broken-local'),
        { once: true },
      );
    }
  }

  // 没有标题的文档不显示空目录栏，正文占满页面框
  if (tocNav.querySelector('a') === null) tocAside.hidden = true;
  syncToc();
  info.textContent = `${name} · ${text.length} 字符 · ${headings} 个标题 · ${elapsed}ms`;
  document.title = `${name} · ${serverConfig()?.title ?? 'mdLeaf'}`;
  if (options.watchPath) startWatch(options.watchPath);
}

/**
 * 文件站里打开本地 Markdown：使用与站内阅读页一致的外壳，
 * 但没有文件站路径上下文（正文相对链接不可用，下载走 Blob）。
 */
export function openLocalMarkdown(name: string, text: string): void {
  stopWatch();
  resetFind();
  releaseLocalDownloadUrl();
  currentPath = '';
  const blob = new Blob([text], { type: 'text/markdown;charset=utf-8' });
  const downloadUrl = URL.createObjectURL(blob);
  localDownloadUrl = downloadUrl;
  renderDocPage({
    name,
    text,
    base: '',
    rawOf: (src) => src,
    key: `local:${name}`,
    breadcrumbPath: '',
    local: true,
    downloadHref: downloadUrl,
    backLabel: '返回文件站',
    onBack: () => {
      void route();
    },
  });
}

/** 处理正文内的链接（文件站模式）。返回 true 表示已接管。 */
export function handleServerClick(event: MouseEvent): boolean {
  if (!hooks) return false;
  const target = event.target as HTMLElement | null;
  const anchor = target?.closest<HTMLAnchorElement>('a');
  if (!anchor) return false;
  const href = anchor.getAttribute('href');
  if (!href || href.startsWith('#')) return false;

  // 外链交给浏览器新标签，避免把文件站本身导航走
  if (/^(?:https?:|mailto:|tel:|\/\/)/i.test(href)) {
    event.preventDefault();
    window.open(href, '_blank', 'noopener,noreferrer');
    return true;
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(href)) return false;

  const rel = joinRel(dirOf(currentPath), href);
  const clean = href.split('#')[0]!.split('?')[0]!;
  const ext = (clean.split('.').pop() ?? '').toLowerCase();
  event.preventDefault();
  if (MARKDOWN_EXT.has(ext) || IMAGE_EXT.has(ext) || VIDEO_EXT.has(ext) || AUDIO_EXT.has(ext) || ext === 'pdf') {
    navigate(viewUrl(rel));
  } else {
    window.open(rawUrl(rel), '_blank', 'noopener,noreferrer');
  }
  return true;
}

/** F5 / 自动刷新：按当前 URL 重新取文件。 */
export function reloadServerDocument(): void {
  void route();
}

export function initServerMode(options: ServerHooks): void {
  hooks = options;
  // 恢复「全屏阅读」偏好；只作用于 Markdown 阅读页（.mdleaf-server-doc-mode）
  document.documentElement.dataset.fullscreen =
    localStorage.getItem(FULLSCREEN_KEY) === '1' ? '1' : '0';
  window.addEventListener('popstate', () => {
    void route();
  });
  document.title = `${serverConfig()?.title ?? 'mdLeaf 文件站'}`;
  void route();
}
