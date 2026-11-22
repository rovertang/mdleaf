// Tauri 桌面端桥接：文件关联打开、拖放、本地图片协议、窗口标题。
// 在浏览器里运行时所有函数都安全地退化为 no-op。

export interface DesktopDocument {
  path: string;
  name: string;
  dir: string;
  text: string;
  encoding: string;
}

export interface NoteEntry {
  name: string;
  path: string;
  mtime: number;
  size: number;
}

interface DragDropPayload {
  type: 'enter' | 'over' | 'drop' | 'leave';
  paths?: string[];
  position?: { x: number; y: number };
}

interface TauriApi {
  core: { invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> };
  event: { listen<T>(event: string, handler: (event: { payload: T }) => void): Promise<() => void> };
  window: {
    getCurrentWindow(): {
      setTitle(title: string): Promise<void>;
      close(): Promise<void>;
      isMaximized(): Promise<boolean>;
    };
  };
  webview: {
    getCurrentWebview(): {
      onDragDropEvent(handler: (event: { payload: DragDropPayload }) => void): Promise<() => void>;
    };
  };
}

declare global {
  interface Window {
    __TAURI__?: TauriApi;
    __TAURI_INTERNALS__?: unknown;
  }
}

export function isDesktop(): boolean {
  return typeof window !== 'undefined' && Boolean(window.__TAURI__);
}

function api(): TauriApi | null {
  return window.__TAURI__ ?? null;
}

/** 通过 Rust 命令打开文档（编码探测在 Rust 侧完成）。 */
export async function openDesktopDocument(path: string): Promise<DesktopDocument | null> {
  const tauri = api();
  if (!tauri) return null;
  try {
    return await tauri.core.invoke<DesktopDocument>('open_document', { path });
  } catch (error) {
    console.error('[desktop] open_document failed', error);
    return null;
  }
}

/** 弹出系统文件选择框，返回选中的 .md 路径。 */
export async function pickDesktopDocument(): Promise<string | null> {
  const tauri = api();
  if (!tauri) return null;
  try {
    return (await tauri.core.invoke<string | null>('pick_document')) ?? null;
  } catch (error) {
    console.error('[desktop] pick_document failed', error);
    return null;
  }
}

/** 当前文档的修改时间（毫秒）。 */
export async function documentMtime(path: string): Promise<number | null> {
  const tauri = api();
  if (!tauri) return null;
  try {
    return await tauri.core.invoke<number | null>('document_mtime', { path });
  } catch {
    return null;
  }
}

/** 同目录 Markdown 文件列表。 */
export async function listMarkdownFiles(dir: string): Promise<NoteEntry[]> {
  const tauri = api();
  if (!tauri) return [];
  try {
    return await tauri.core.invoke<NoteEntry[]>('list_markdown', { dir });
  } catch (error) {
    console.warn('[desktop] list_markdown failed', error);
    return [];
  }
}

/** 用系统默认浏览器打开外链。 */
export async function openExternalLink(target: string): Promise<void> {
  const normalized = target.startsWith('//') ? `https:${target}` : target;
  const tauri = api();
  if (!tauri) {
    window.open(normalized, '_blank', 'noopener,noreferrer');
    return;
  }
  try {
    await tauri.core.invoke('open_external', { target: normalized });
  } catch (error) {
    console.warn('[desktop] open_external failed', error);
  }
}

/** 调起系统打印对话框（可选择「另存为 PDF」）。 */
export async function printDesktopWindow(): Promise<void> {
  const tauri = api();
  if (!tauri) {
    window.print();
    return;
  }
  try {
    await tauri.core.invoke('print_window');
  } catch (error) {
    console.warn('[desktop] print_window failed', error);
  }
}

/** 用系统默认程序打开文档根内的本地文件。 */
export async function openLocalFile(path: string): Promise<void> {
  const tauri = api();
  if (!tauri) return;
  try {
    await tauri.core.invoke('open_local', { path });
  } catch (error) {
    console.warn('[desktop] open_local failed', error);
  }
}

/** 保存导出的单文件 HTML，返回实际路径。 */
export async function saveHtmlFile(name: string, html: string): Promise<string | null> {
  const tauri = api();
  if (!tauri) return null;
  try {
    return await tauri.core.invoke<string | null>('save_html', { suggestedName: name, html });
  } catch (error) {
    console.warn('[desktop] save_html failed', error);
    return null;
  }
}

/** 把项目根内的资源读成 data URL（导出 HTML 时内嵌图片）。 */
export async function readAssetDataUrl(path: string): Promise<string | null> {
  const tauri = api();
  if (!tauri) return null;
  try {
    return await tauri.core.invoke<string | null>('read_asset_base64', { path });
  } catch {
    return null;
  }
}

export async function setDesktopTitle(title: string): Promise<void> {
  const tauri = api();
  if (!tauri) return;
  try {
    await tauri.window.getCurrentWindow().setTitle(title);
  } catch {
    // 标题设置失败不影响阅读
  }
}

export async function closeDesktopWindow(): Promise<void> {
  const tauri = api();
  if (!tauri) return;
  try {
    await tauri.window.getCurrentWindow().close();
  } catch {
    // ignore
  }
}

export interface DesktopHandlers {
  onPath(path: string): void;
}

/** 监听「双击 .md（单实例转发）」与「拖放文件」事件。 */
export async function initDesktop(handlers: DesktopHandlers): Promise<void> {
  const tauri = api();
  if (!tauri) return;
  await tauri.event.listen<string>('mdleaf://open', (event) => {
    const path = event.payload;
    if (path) handlers.onPath(path);
  });
  try {
    const webview = tauri.webview.getCurrentWebview();
    await webview.onDragDropEvent((event) => {
      if (event.payload.type === 'drop') {
        const path = event.payload.paths?.[0];
        if (path) handlers.onPath(path);
      }
    });
  } catch (error) {
    console.warn('[desktop] drag-drop unavailable', error);
  }
  // 冷启动：命令行传入的 .md（双击文件关联）由后端暂存，前端就绪后取走
  try {
    const pending = await tauri.core.invoke<string | null>('take_pending_path');
    if (pending) handlers.onPath(pending);
  } catch (error) {
    console.warn('[desktop] take_pending_path failed', error);
  }
}

/**
 * 把 Markdown 里的相对图片路径转成自定义协议 URL。
 * Rust 侧 `mdleaf://` 处理器只允许访问当前文档目录树，防路径穿越。
 */
export function assetUrl(src: string): string {
  if (src === '' || /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(src)) return src;
  const encoded = encodeURIComponent(src);
  const windows = typeof navigator !== 'undefined' && /Windows/i.test(navigator.userAgent);
  // 用 query 传原始相对路径，避免浏览器把 URL 里的 `..` 规范化掉。
  return windows ? `http://mdleaf.localhost/?src=${encoded}` : `mdleaf://localhost/?src=${encoded}`;
}

/** 把相对 .md 链接解析成绝对文件路径（用于文档间跳转）。 */
export function resolveRelativePath(basePath: string, href: string): string {
  const separator = basePath.includes('\\') ? '\\' : '/';
  const parts = basePath.split(/[\\/]/);
  parts.pop();
  const target = decodeURIComponent(href.split('#')[0]!.split('?')[0]!);
  for (const segment of target.split(/[\\/]/)) {
    if (segment === '..') parts.pop();
    else if (segment !== '.' && segment !== '') parts.push(segment);
  }
  return parts.join(separator);
}
