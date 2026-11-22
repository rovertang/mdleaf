import type { OutlineItem } from '../core/index.js';
import { assignOutlineNumbers, buildOutline, parse, renderToHtml } from '../core/index.js';
import {
  assetUrl,
  closeDesktopWindow,
  documentMtime,
  initDesktop,
  isDesktop,
  openDesktopDocument,
  openExternalLink,
  openLocalFile,
  pickDesktopDocument,
  printDesktopWindow,
  resolveRelativePath,
  setDesktopTitle,
} from './desktop.js';
import { closeFind, installCodeTools, installFinder, resetFind, restorePosition, trackPosition } from './features.js';
import { handleServerClick, initServerMode, isServerMode, openLocalMarkdown, reloadServerDocument, SERVER_TOC_KEY } from './server-mode.js';
import { maybeShowFirstRun } from './first-run.js';
import { initRichContent, renderRichContent } from './rich-content.js';
import { installSharePanel, openSharePanel } from './share-panel.js';
import { icon } from './icons.js';
import { sanitizeHtml } from './sanitize.js';
import { installViewer, isViewerOpen, openDiagram, openImage } from './viewer.js';
import { installFileTab, setFileTabActive, setFileTabDir } from './file-tab.js';
import { installWordCount } from './word-count.js';
import { exportSingleFile } from './export-html.js';

function el<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`missing element #${id}`);
  return node as T;
}

const content = el<HTMLDivElement>('content');
const welcome = el<HTMLDivElement>('welcome');
const tocPanel = el<HTMLElement>('toc-panel');
const toc = el<HTMLElement>('toc');
const status = el<HTMLDivElement>('status');
const reader = document.querySelector<HTMLElement>('.reader');
const tabOutline = el<HTMLButtonElement>('sidebar-tab-outline');
const tabFiles = el<HTMLButtonElement>('sidebar-tab-files');
const paneOutline = el<HTMLElement>('pane-outline');
const paneFiles = el<HTMLElement>('pane-files');
const numberingButton = el<HTMLButtonElement>('toc-numbering');

const THEME_KEY = 'mdleaf.theme';
const TOC_KEY = 'mdleaf.toc';
const TAB_KEY = 'mdleaf.sidebar.tab';
const NUMBER_KEY = 'mdleaf.numbering';
const COLLAPSE_KEY = 'mdleaf.toc.collapsed';
/** 与 app.css 中收起目录的窄屏断点保持一致。 */
const COMPACT_QUERY = '(max-width: 900px)';

type SidebarTab = 'outline' | 'files';
type ReloadTarget =
  | { kind: 'desktop'; path: string }
  | { kind: 'file'; file: File }
  | { kind: 'url'; url: string }
  | null;

let currentName = '';
let currentPath = '';
let currentDir = '';
let currentKey = '';
let currentOutline: OutlineItem[] = [];
let currentNumbers = new Map<string, string>();
let activeAnchors = new Map<string, HTMLAnchorElement>();
let sidebarTab: SidebarTab = 'outline';
let collapsed = new Set<string>();
let fileTabInstalled = false;
let reloadTarget: ReloadTarget = null;
let watchPath = '';
let watchMtime = 0;
let watchBusy = false;
/** 文件站 Markdown 页内嵌目录的容器（不是全局侧栏）；其他模式为 null。 */
let serverTocNav: HTMLElement | null = null;

function applyTheme(theme: 'light' | 'dark' | 'auto'): void {
  const resolved =
    theme === 'auto'
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
        ? 'dark'
        : 'light'
      : theme;
  document.documentElement.dataset.theme = resolved;
  localStorage.setItem(THEME_KEY, theme);
  window.dispatchEvent(new CustomEvent('mdleaf:theme-changed'));
}

function toggleTheme(): void {
  const current = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
  applyTheme(current === 'dark' ? 'light' : 'dark');
}

function applyNumbering(enabled: boolean): void {
  document.documentElement.dataset.numbering = enabled ? '1' : '0';
  localStorage.setItem(NUMBER_KEY, enabled ? '1' : '0');
  numberingButton.classList.toggle('is-active', enabled);
  numberingButton.setAttribute('aria-pressed', String(enabled));
}

function toggleNumbering(): void {
  applyNumbering(document.documentElement.dataset.numbering !== '1');
}

function updateSidebarVisibility(): void {
  const closed = localStorage.getItem(TOC_KEY) === '0';
  const hasDoc = currentName !== '';
  const hasOutline = toc.childElementCount > 0;
  const filesAvailable = isDesktop() && currentDir !== '';
  const activeTab: SidebarTab = sidebarTab === 'files' && !filesAvailable ? 'outline' : sidebarTab;
  const show = hasDoc && (activeTab === 'files' ? filesAvailable : hasOutline);
  tocPanel.hidden = closed || !show;

  tabOutline.classList.toggle('is-active', activeTab === 'outline');
  tabFiles.classList.toggle('is-active', activeTab === 'files');
  paneOutline.hidden = activeTab !== 'outline';
  paneFiles.hidden = activeTab !== 'files';
}

function setSidebarTab(tab: SidebarTab, persist = true): void {
  if (tab === 'files' && !isDesktop()) tab = 'outline';
  sidebarTab = tab;
  if (persist) localStorage.setItem(TAB_KEY, tab);
  tabFiles.hidden = !isDesktop();
  if (fileTabInstalled) setFileTabActive(tab === 'files');
  updateSidebarVisibility();
}

function toggleToc(): void {
  // 文件站 Markdown 页的目录内嵌在页面框里，与全局侧栏不是同一个元素
  if (isServerMode()) {
    const panel = serverTocNav?.isConnected
      ? serverTocNav.closest<HTMLElement>('.mdleaf-server-toc')
      : null;
    if (!panel || !serverTocNav?.querySelector('a')) {
      showStatus('当前文档没有目录');
      return;
    }
    if (window.matchMedia(COMPACT_QUERY).matches) {
      showStatus('窗口过窄，目录已自动收起');
      return;
    }
    panel.hidden = !panel.hidden;
    localStorage.setItem(SERVER_TOC_KEY, panel.hidden ? '0' : '1');
    // 通知页内目录按钮同步 is-active / aria-pressed（键盘快捷键路径）
    document.dispatchEvent(new CustomEvent('mdleaf:server-toc'));
    return;
  }
  if (currentName === '') return;
  const willShow = tocPanel.hidden;
  if (willShow && toc.childElementCount === 0 && isDesktop() && currentDir !== '') {
    setSidebarTab('files');
  }
  localStorage.setItem(TOC_KEY, willShow ? '1' : '0');
  updateSidebarVisibility();
}

function collapseStoreKey(): string {
  return `${COLLAPSE_KEY}:${currentKey || 'global'}`;
}

function loadCollapsed(): void {
  collapsed = new Set<string>();
  try {
    const raw = localStorage.getItem(collapseStoreKey());
    if (!raw) return;
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      for (const item of parsed) if (typeof item === 'string') collapsed.add(item);
    }
  } catch {
    collapsed = new Set();
  }
}

function saveCollapsed(): void {
  try {
    localStorage.setItem(collapseStoreKey(), JSON.stringify([...collapsed]));
  } catch {
    // localStorage 满或不可用时忽略
  }
}

function decodeBuffer(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(bytes.subarray(3));
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('gb18030').decode(bytes);
  }
}

function renderToc(items: OutlineItem[], container: HTMLElement, depth: number): void {
  for (const item of items) {
    const group = document.createElement('div');
    group.className = `toc-group toc-depth-${Math.min(depth, 4)}`;

    const row = document.createElement('div');
    row.className = 'toc-row';

    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'toc-collapse';
    toggle.setAttribute('aria-label', '展开或收起本节');
    const hasChildren = item.children.length > 0;
    const isCollapsed = collapsed.has(item.id);
    toggle.hidden = !hasChildren;
    toggle.textContent = hasChildren ? (isCollapsed ? '▸' : '▾') : '';
    toggle.setAttribute('aria-expanded', String(hasChildren && !isCollapsed));

    const anchor = document.createElement('a');
    anchor.href = `#${item.id}`;
    anchor.dataset.id = item.id;
    const number = currentNumbers.get(item.id);
    if (number) {
      const numberSpan = document.createElement('span');
      numberSpan.className = 'toc-num';
      numberSpan.textContent = `${number}.`;
      anchor.append(numberSpan);
    }
    anchor.append(document.createTextNode(item.text || '(无标题)'));
    anchor.addEventListener('click', (event) => {
      event.preventDefault();
      const target = document.getElementById(item.id);
      if (target) target.scrollIntoView({ block: 'start' });
    });
    activeAnchors.set(item.id, anchor);

    row.append(toggle, anchor);
    group.append(row);

    if (hasChildren) {
      const childBox = document.createElement('div');
      childBox.className = 'toc-children';
      childBox.hidden = isCollapsed;
      renderToc(item.children, childBox, depth + 1);
      group.append(childBox);
      toggle.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        const nowCollapsed = !childBox.hidden;
        childBox.hidden = nowCollapsed;
        toggle.textContent = nowCollapsed ? '▸' : '▾';
        toggle.setAttribute('aria-expanded', String(!nowCollapsed));
        if (nowCollapsed) collapsed.add(item.id);
        else collapsed.delete(item.id);
        saveCollapsed();
      });
    }

    container.append(group);
  }
}

/** 文件站 Markdown 页把正文放在带 data-md-body 的宿主里；桌面/浏览器模式没有宿主。 */
function documentBody(): HTMLElement | null {
  return content.querySelector<HTMLElement>('[data-md-body]');
}

/** 正文容器：文件站是内嵌的正文宿主，其他模式就是 #content 本身。 */
function readingRoot(): HTMLElement {
  return documentBody() ?? content;
}

function injectHeadingNumbers(root: HTMLElement): void {
  const headings = root.querySelectorAll<HTMLElement>('h1,h2,h3,h4,h5,h6');
  for (const heading of headings) {
    const number = heading.id ? currentNumbers.get(heading.id) : undefined;
    if (!number) continue;
    const span = document.createElement('span');
    span.className = 'heading-num';
    span.textContent = `${number}.`;
    heading.prepend(span);
  }
}

function updateActiveHeading(): void {
  if (!reader) return;
  const headings = Array.from(readingRoot().querySelectorAll<HTMLElement>('h1,h2,h3,h4,h5,h6'));
  let activeId = '';
  for (const heading of headings) {
    if (heading.getBoundingClientRect().top <= 120) activeId = heading.id;
    else break;
  }
  for (const [id, anchor] of activeAnchors) {
    anchor.classList.toggle('active', id === activeId);
  }
}

function showStatus(text: string): void {
  status.textContent = text;
  status.hidden = false;
}

interface LoadContext {
  dir?: string;
  assetResolver?: (src: string) => string;
  key?: string;
  preserveScroll?: boolean;
  /** 渲染宿主：文件站 Markdown 页传入内嵌正文容器，其他模式直接用 #content。 */
  mount?: HTMLElement;
  /** 目录宿主：文件站 Markdown 页把大纲渲染到页面框内的目录栏，而不是全局侧栏。 */
  tocNav?: HTMLElement;
}

function loadText(
  name: string,
  text: string,
  context: LoadContext = {},
): { headings: number; elapsed: number } {
  const { dir = '', assetResolver, key = name, preserveScroll = false, mount, tocNav } = context;
  const root = mount ?? content;
  const tocTarget = tocNav ?? toc;
  const top = preserveScroll && reader ? reader.scrollTop : null;
  serverTocNav = tocNav ?? null;

  // 文件站目录页用更宽的版心；进入正文阅读时恢复阅读宽度（有内嵌宿主时由外壳负责）
  if (!mount) content.classList.remove('mdleaf-server-wide');
  const started = performance.now();
  const doc = parse(text, { autolinks: true });
  const html = renderToHtml(doc, {
    allowHtml: true,
    sourceMap: true,
    resolveAsset: assetResolver ?? (dir !== '' && isDesktop() ? assetUrl : undefined),
  });
  resetFind();
  root.replaceChildren(sanitizeHtml(html));
  installCodeTools(root);
  void renderRichContent(root);
  const elapsed = Math.round(performance.now() - started);

  currentName = name;
  currentKey = key;
  welcome.style.display = 'none';
  tocTarget.replaceChildren();
  activeAnchors = new Map();
  loadCollapsed();
  currentOutline = buildOutline(doc);
  currentNumbers = assignOutlineNumbers(currentOutline);
  renderToc(currentOutline, tocTarget, 1);
  injectHeadingNumbers(root);

  if (tocNav) {
    // 文件站阅读页：目录在页面框内，全局侧栏保持隐藏
    tocPanel.hidden = true;
  } else if (currentOutline.length === 0 && isDesktop() && currentDir !== '' && localStorage.getItem(TOC_KEY) !== '0') {
    setSidebarTab('files');
  } else {
    updateSidebarVisibility();
  }

  document.title = name ? `${name} — mdLeaf` : 'mdLeaf';
  const headings = root.querySelectorAll('h1,h2,h3,h4,h5,h6').length;
  // 文件站阅读页的文档信息显示在页面内页脚里，不再占用右下角站点状态条
  if (!mount) {
    showStatus(`${name || '未命名'} · ${text.length} 字符 · ${headings} 个标题 · ${elapsed}ms`);
  }
  if (reader) {
    if (top !== null) {
      reader.scrollTo({ top });
    } else {
      restorePosition(reader, currentKey);
    }
  }
  updateActiveHeading();
  document.dispatchEvent(new CustomEvent('mdleaf:loaded', { detail: { name, doc } }));
  return { headings, elapsed };
}

async function openDesktopPath(path: string, preserveScroll = false): Promise<void> {
  const document_ = await openDesktopDocument(path);
  if (!document_) {
    showStatus(`无法打开 ${path}`);
    return;
  }
  currentPath = document_.path;
  currentDir = document_.dir;
  reloadTarget = { kind: 'desktop', path: document_.path };
  loadText(document_.name, document_.text, {
    dir: document_.dir,
    key: document_.path,
    preserveScroll,
  });
  await setDesktopTitle(`${document_.name} — mdLeaf`);
  welcome.style.display = 'none';
  watchPath = document_.path;
  watchMtime = (await documentMtime(document_.path)) ?? 0;
  if (fileTabInstalled) setFileTabDir(currentDir, currentPath);
}

async function openFile(file: File, preserveScroll = false): Promise<void> {
  const buffer = await file.arrayBuffer();
  const text = decodeBuffer(buffer);
  // 文件站里打开本地文件也走站内阅读页外壳（站点页头 + 返回文件站 + 文档工具栏）
  if (isServerMode()) {
    openLocalMarkdown(file.name, text);
    return;
  }
  currentPath = '';
  currentDir = '';
  watchPath = '';
  reloadTarget = { kind: 'file', file };
  loadText(file.name, text, { key: file.name, preserveScroll });
  if (fileTabInstalled) setFileTabDir('', '');
  if (isDesktop()) await setDesktopTitle(`${file.name} — mdLeaf`);
}

async function loadUrl(url: string, preserveScroll = false): Promise<void> {
  try {
    const response = await fetch(url, { cache: 'no-store' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const text = await response.text();
    currentPath = '';
    currentDir = '';
    watchPath = '';
    reloadTarget = { kind: 'url', url };
    let display = url.split('/').pop()?.split('?')[0] || url;
    try {
      display = decodeURIComponent(display);
    } catch {
      // 保留原样
    }
    const baseUrl = new URL(url, window.location.href);
    loadText(display, text, {
      key: url,
      preserveScroll,
      assetResolver: (src) =>
        /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(src) ? src : new URL(src, baseUrl).href,
    });
  } catch {
    showStatus(`无法加载 ${url}`);
  }
}

function reloadCurrent(): void {
  if (isServerMode()) {
    // 本地预览没有对应的站内 URL，无法重新读取，避免静默跳回上一个站点页面
    if (content.classList.contains('mdleaf-local-doc')) {
      showStatus('本地预览无法重新载入，请重新打开文件');
      return;
    }
    showStatus('重新载入…');
    reloadServerDocument();
    return;
  }
  if (!reloadTarget) {
    showStatus('没有可重新载入的文档');
    return;
  }
  showStatus('重新载入…');
  if (reloadTarget.kind === 'desktop') void openDesktopPath(reloadTarget.path, true);
  else if (reloadTarget.kind === 'file') void openFile(reloadTarget.file, true);
  else void loadUrl(reloadTarget.url, true);
}

function pickFile(): void {
  if (isDesktop()) {
    void pickDesktopDocument().then((path) => {
      if (path) void openDesktopPath(path);
    });
    return;
  }
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.md,.markdown,.mdown,.mkd,.txt,text/markdown';
  input.addEventListener('change', () => {
    const file = input.files?.[0];
    if (file) void openFile(file);
  });
  input.click();
}

/** 当前是否文件站外壳页（目录 / 图片 / Markdown 等预览页，带 .mdleaf-server-* 外壳）。 */
function isServerShellPage(): boolean {
  return (
    isServerMode() && content.querySelector('.mdleaf-server-page, .mdleaf-server-view') !== null
  );
}

/** 文件站目录 / 预览页的外壳自带交互；Markdown 正文页有内嵌宿主，正文交互照常。 */
function isServerShellOnly(): boolean {
  return isServerShellPage() && !documentBody();
}

function exportCurrent(): void {
  const body = documentBody();
  if (!body && isServerShellOnly()) {
    showStatus('当前页面不能导出，请先打开一篇 Markdown 文档');
    return;
  }
  void exportSingleFile({
    content: body ?? content,
    outline: currentOutline,
    numbers: currentNumbers,
    name: currentName,
    showStatus,
  });
}

/** 打印 / 导出 PDF：桌面端走系统打印对话框，浏览器端走 window.print()。 */
function printCurrent(): void {
  if (currentName === '' || content.childElementCount === 0) {
    showStatus('没有可打印的文档');
    return;
  }
  // 文件站目录 / 图片等预览页不能打印；Markdown 正文页有内嵌宿主，可以打印
  if (isServerShellOnly()) {
    showStatus('当前页面不能打印，请先打开一篇 Markdown 文档');
    return;
  }
  const run = (): void => {
    if (isDesktop()) void printDesktopWindow();
    else window.print();
  };
  // 等字体与图片布局稳定后再弹打印对话框，避免 PDF 里公式/图片错位
  if (document.fonts && document.fonts.ready) {
    void document.fonts.ready.then(() => window.requestAnimationFrame(run));
  } else {
    window.requestAnimationFrame(run);
  }
}

function makeHudButton(tip: string, html: string, onClick: () => void): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.tip = tip;
  button.setAttribute('aria-label', tip);
  button.innerHTML = html;
  button.addEventListener('click', onClick);
  return button;
}

function installHud(): void {
  // 文件站：系统功能（主题 / 打开）放在站点页头，文档功能（目录 / 打印 / 导出 / 全屏）
  // 放在 Markdown 页标题栏，不再使用浮动工具栏。
  if (isServerMode()) return;

  const hud = document.createElement('div');
  hud.className = 'hud';

  hud.append(
    makeHudButton(
      '切换主题（Ctrl+Shift+T）',
      `${icon('moon', 'icon-moon')}${icon('sun', 'icon-sun')}`,
      toggleTheme,
    ),
    makeHudButton('显示/隐藏目录（Ctrl+Shift+L）', icon('toc'), toggleToc),
    makeHudButton('打开文件（Ctrl+O）', icon('open'), pickFile),
    makeHudButton('打印 / 导出 PDF（Ctrl+P）', icon('printer'), printCurrent),
    makeHudButton('导出单文件 HTML', icon('download'), exportCurrent),
  );

  if (isDesktop()) {
    hud.append(makeHudButton('局域网共享', icon('share'), openSharePanel));
  }

  document.body.appendChild(hud);
}

function isMarkdownHref(href: string): boolean {
  const clean = href.split('#')[0]!.split('?')[0]!;
  return /\.(md|markdown|mdown|mkd|mdtext)$/i.test(clean);
}

function isRelativeHref(href: string): boolean {
  return !/^[a-z][a-z0-9+.-]*:/i.test(href) && !href.startsWith('//') && !href.startsWith('#');
}

function imageViewerUrl(href: string): string {
  const clean = href.split('#')[0]!.split('?')[0]!;
  let decoded = clean;
  try {
    decoded = decodeURIComponent(clean);
  } catch {
    // 保留原样
  }
  return assetUrl(decoded);
}

function installContentClicks(): void {
  content.addEventListener('click', (event) => {
    const target = event.target as HTMLElement | null;
    if (!target) return;

    // 文件站图片预览：点击放大，不交给下面的页面导航逻辑
    const serverImage = target.closest<HTMLImageElement>('img.mdleaf-server-image');
    if (serverImage) {
      event.preventDefault();
      openImage(serverImage.src, serverImage.alt);
      return;
    }

    // 文件站目录页 / 图片等预览页的外壳自带点击处理，避免重复导航；
    // Markdown 预览页虽然也有外壳，但正文里的链接仍要走文件站导航。
    if (isServerShellOnly()) return;

    // 外壳上的按钮 / 面包屑 / 品牌链接由各自的监听处理，不能被正文链接逻辑二次接管
    if (isServerMode() && target.closest('.mdleaf-server-view, .mdleaf-server-page') && !target.closest('[data-md-body]')) {
      return;
    }

    // 本地文件预览：没有文件站上下文，正文相对链接不导航；外链仍交给浏览器
    if (content.classList.contains('mdleaf-local-doc')) {
      const anchor = target.closest<HTMLAnchorElement>('a');
      if (anchor) {
        const href = anchor.getAttribute('href') ?? '';
        if (href !== '' && !href.startsWith('#')) {
          event.preventDefault();
          if (!isRelativeHref(href)) {
            if (isDesktop()) void openExternalLink(href);
            else window.open(href, '_blank', 'noopener,noreferrer');
          } else {
            showStatus('本地预览中，相对链接暂不可用');
          }
        }
        return;
      }
    }

    if (handleServerClick(event)) return;

    const anchor = target.closest<HTMLAnchorElement>('a.md-link, a');
    if (anchor) {
      const href = anchor.getAttribute('href') ?? '';
      if (href === '' || href.startsWith('#')) return;

      if (!isRelativeHref(href)) {
        event.preventDefault();
        if (isDesktop()) void openExternalLink(href);
        else window.open(href, '_blank', 'noopener,noreferrer');
        return;
      }

      if (isMarkdownHref(href)) {
        event.preventDefault();
        if (isDesktop() && currentPath !== '') {
          void openDesktopPath(resolveRelativePath(currentPath, href));
        } else if (!isDesktop()) {
          void loadUrl(href);
        }
        return;
      }

      event.preventDefault();
      if (isDesktop() && currentPath !== '') {
        const clean = href.split('#')[0]!.split('?')[0]!;
        const ext = (clean.split('.').pop() ?? '').toLowerCase();
        if (['png', 'jpg', 'jpeg', 'gif', 'svg', 'webp', 'avif', 'bmp', 'ico'].includes(ext)) {
          openImage(imageViewerUrl(href), anchor.textContent?.trim() ?? '');
        } else {
          void openLocalFile(resolveRelativePath(currentPath, href));
        }
      } else {
        window.open(href, '_blank', 'noopener,noreferrer');
      }
      return;
    }

    const image = target.closest<HTMLImageElement>('img.md-image');
    if (image) {
      event.preventDefault();
      openImage(image.src, image.alt);
      return;
    }

    const diagram = target.closest<HTMLElement>('.diagram-mermaid.diagram-rendered');
    if (diagram) {
      event.preventDefault();
      openDiagram(diagram.innerHTML);
    }
  });
}

function installSidebarTabs(): void {
  tabFiles.hidden = !isDesktop();
  tabOutline.addEventListener('click', () => setSidebarTab('outline'));
  tabFiles.addEventListener('click', () => setSidebarTab('files'));
  numberingButton.addEventListener('click', toggleNumbering);
  setSidebarTab(isDesktop() ? sidebarTab : 'outline', false);
}

function installEvents(): void {
  el<HTMLButtonElement>('open-file').addEventListener('click', pickFile);
  el<HTMLButtonElement>('load-demo').addEventListener('click', () => void loadUrl('./sample.md'));

  let dragDepth = 0;
  const hasFiles = (event: DragEvent): boolean =>
    Array.from(event.dataTransfer?.types ?? []).includes('Files');
  const setDragging = (active: boolean): void => {
    document.body.classList.toggle('is-dragging', active);
    welcome.classList.toggle('is-dragging', active);
  };

  window.addEventListener('dragenter', (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    dragDepth += 1;
    setDragging(true);
  });
  window.addEventListener('dragover', (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
  });
  window.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) setDragging(false);
  });
  window.addEventListener('drop', (event) => {
    event.preventDefault();
    dragDepth = 0;
    setDragging(false);
    const file = event.dataTransfer?.files?.[0];
    if (file) void openFile(file);
  });
  window.addEventListener('dragend', () => {
    dragDepth = 0;
    setDragging(false);
  });

  window.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'o') {
      event.preventDefault();
      pickFile();
    }
    if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === 't') {
      event.preventDefault();
      toggleTheme();
    }
    if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === 'l') {
      event.preventDefault();
      toggleToc();
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'p') {
      // 文件站目录 / 预览页交给浏览器默认打印，不拦截；Markdown 正文页走打印排版
      if (currentName === '' || isServerShellOnly()) return;
      event.preventDefault();
      printCurrent();
    }
    if (event.key === 'F5') {
      event.preventDefault();
      reloadCurrent();
    }
    if (event.key === 'Escape') {
      if (isViewerOpen()) return;
      const bar = document.querySelector<HTMLElement>('.find-bar');
      if (bar && !bar.hidden) {
        event.preventDefault();
        closeFind();
        return;
      }
      // 共享面板 / 首次运行向导打开时，Esc 只关闭浮层，不关窗口
      if (document.querySelector('.share-overlay:not([hidden]), .firstrun-overlay')) return;
      if (isDesktop()) {
        event.preventDefault();
        void closeDesktopWindow();
      }
    }
  });

  reader?.addEventListener('scroll', updateActiveHeading, { passive: true });
  if (reader) trackPosition(reader, () => currentKey);
  installFinder(content);
  installContentClicks();
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (localStorage.getItem(THEME_KEY) === 'auto') applyTheme('auto');
  });
}

function restorePreferences(): void {
  applyTheme((localStorage.getItem(THEME_KEY) as 'light' | 'dark' | 'auto' | null) ?? 'auto');
  tocPanel.hidden = localStorage.getItem(TOC_KEY) === '0';
  sidebarTab = isDesktop() && localStorage.getItem(TAB_KEY) === 'files' ? 'files' : 'outline';
  applyNumbering(localStorage.getItem(NUMBER_KEY) === '1');
  const forced = new URLSearchParams(window.location.search).get('theme');
  if (forced === 'light' || forced === 'dark') applyTheme(forced);
}

function startAutoRefresh(): void {
  if (!isDesktop()) return;
  setInterval(() => {
    void checkExternalChange();
  }, 1800);
}

async function checkExternalChange(): Promise<void> {
  if (!isDesktop() || watchPath === '' || watchBusy) return;
  if (document.visibilityState !== 'visible' || isViewerOpen()) return;
  const selection = window.getSelection();
  if (selection && !selection.isCollapsed) return;

  const path = watchPath;
  const mtime = await documentMtime(path);
  if (path !== watchPath) return;
  if (mtime === null) return;
  if (watchMtime !== 0 && mtime !== watchMtime) {
    watchBusy = true;
    watchMtime = mtime;
    try {
      await openDesktopPath(path, true);
      showStatus('文件已在外部更新，已自动刷新');
    } finally {
      watchBusy = false;
    }
  } else {
    watchMtime = mtime;
  }
}

restorePreferences();
installViewer();
installSidebarTabs();
installHud();
installEvents();
installWordCount(content);
initRichContent(content);
startAutoRefresh();

if (isDesktop()) {
  installFileTab({
    host: paneFiles,
    open: (path) => void openDesktopPath(path),
  });
  fileTabInstalled = true;
  setFileTabActive((sidebarTab as SidebarTab) === 'files');
  installSharePanel({
    getDefaultRoot: () => {
      if (currentPath === '') return '';
      const index = Math.max(currentPath.lastIndexOf('\\'), currentPath.lastIndexOf('/'));
      return index > 0 ? currentPath.slice(0, index) : '';
    },
    showStatus,
  });
  maybeShowFirstRun({
    defaultRoot: async () => {
      try {
        const tauri = window.__TAURI__;
        return tauri ? await tauri.core.invoke<string>('default_share_root') : '';
      } catch {
        return '';
      }
    },
    showStatus,
  });
}

if (isServerMode()) {
  // 文件站模式：由 mdleaf-serve 提供服务，目录浏览与 Markdown 渲染都在浏览器端完成
  welcome.style.display = 'none';
  setSidebarTab('outline', false);
  initServerMode({
    content,
    tocPanel,
    loadMarkdown: (name, text, base, rawOf, key, mount, tocNav) =>
      loadText(name, text, { dir: base, assetResolver: rawOf, key, mount, tocNav }),
    numberingEnabled: () => document.documentElement.dataset.numbering === '1',
    toggleNumbering,
    toggleTheme,
    pickFile,
    toggleToc,
    printCurrent,
    exportCurrent,
    hideStatus: () => {
      status.hidden = true;
    },
    showStatus,
  });
} else if (isDesktop()) {
  // 桌面端：等待文件关联 / 拖放事件，不自动加载示例
  void initDesktop({ onPath: (path) => void openDesktopPath(path) });
} else {
  const fileParam = new URLSearchParams(window.location.search).get('file');
  if (fileParam) void loadUrl(fileParam);
  else void loadUrl('./sample.md');
}
