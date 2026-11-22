// 导出单文件 HTML：内联主题 CSS、图片、KaTeX 字体，生成可离线分发的 .html。
// Mermaid 在阅读时已经渲染成内联 SVG，导出时原样保留。

import type { OutlineItem } from '../core/index.js';
import { escapeHtml } from '../core/index.js';
import { isDesktop, readAssetDataUrl, saveHtmlFile } from './desktop.js';

export interface ExportHooks {
  content: HTMLElement;
  outline: OutlineItem[];
  numbers: Map<string, string>;
  name: string;
  showStatus(text: string): void;
}

function serverPrefix(): string {
  const base = window.__MDLEAF_SERVER__?.base ?? '';
  if (!base || base === '/') return '';
  return base.replace(/\/+$/, '');
}

function appAsset(path: string): string {
  return `${serverPrefix()}${path.startsWith('/') ? path : `/${path}`}`;
}

function vendorAsset(path: string): string {
  return `${serverPrefix()}/vendor/${path}`;
}

async function fetchText(url: string): Promise<string> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.text();
}

async function fetchBinary(url: string): Promise<ArrayBuffer> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.arrayBuffer();
}

function base64FromBuffer(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/** 把 mdleaf://localhost/?src=... 或旧式 /... 路径还原成项目根内相对路径。 */
function desktopAssetPath(src: string): string | null {
  const marker = src.indexOf('?src=');
  if (marker !== -1) {
    return src.slice(marker + 5).split('&')[0] ?? null;
  }
  const custom = /^(?:mdleaf:\/\/localhost|http:\/\/mdleaf\.localhost)\/(.*)$/i.exec(src);
  return custom ? (custom[1] ?? '') : null;
}

async function inlineImages(root: HTMLElement): Promise<void> {
  const images = Array.from(root.querySelectorAll<HTMLImageElement>('img'));
  await Promise.all(
    images.map(async (img) => {
      const src = img.getAttribute('src') ?? '';
      if (!src || src.startsWith('data:')) return;

      if (isDesktop()) {
        const relative = desktopAssetPath(src);
        if (relative) {
          const data = await readAssetDataUrl(relative);
          if (data) {
            img.setAttribute('src', data);
            return;
          }
        }
      }

      try {
        const response = await fetch(src);
        if (!response.ok) return;
        img.setAttribute('src', await blobToDataUrl(await response.blob()));
      } catch {
        // 外链图片跨域失败时保留原地址，不阻断导出
      }
    }),
  );
}

function fontMime(name: string): string {
  if (name.endsWith('.woff2')) return 'font/woff2';
  if (name.endsWith('.woff')) return 'font/woff';
  if (name.endsWith('.ttf')) return 'font/ttf';
  return 'application/octet-stream';
}

/** KaTeX 的字体会以相对 fonts/ 路径出现；导出时逐字体内嵌，保证公式离线可用。 */
async function inlineKatexCss(css: string): Promise<string> {
  const cache = new Map<string, string>();
  const matches = [...css.matchAll(/url\((['"]?)fonts\/([^)'"]+)\1\)/g)];
  for (const match of matches) {
    const file = match[2]!;
    let dataUrl = cache.get(file);
    if (!dataUrl) {
      try {
        const buffer = await fetchBinary(vendorAsset(`katex/fonts/${file}`));
        dataUrl = `data:${fontMime(file)};base64,${base64FromBuffer(buffer)}`;
        cache.set(file, dataUrl);
      } catch {
        continue;
      }
    }
    css = css.replaceAll(match[0], `url("${dataUrl}")`);
  }
  return css;
}

function tocMarkup(items: OutlineItem[], numbers: Map<string, string>): string {
  if (items.length === 0) return '';
  const list = items
    .map((item) => {
      const number = numbers.get(item.id);
      const prefix = number ? `<span class="toc-num">${escapeHtml(number)}.</span>` : '';
      const children = tocMarkup(item.children, numbers);
      return `<li><a href="#${escapeHtml(item.id)}">${prefix}${escapeHtml(item.text || '(无标题)')}</a>${
        children ? `<ul>${children}</ul>` : ''
      }</li>`;
    })
    .join('');
  return list;
}

const EXPORT_LAYOUT_CSS = `
html, body { margin: 0; background: var(--bg); color: var(--fg); }
body { font-family: var(--font-body); }
.export-layout { display: flex; min-height: 100vh; align-items: flex-start; }
.export-toc {
  position: sticky; top: 0; flex: 0 0 260px; max-height: 100vh; overflow: auto;
  padding: 28px 16px 32px 24px; border-right: 1px solid var(--border-soft);
  background: var(--bg-soft); font-size: 13px;
}
.export-toc-title { margin-bottom: 10px; color: var(--fg-subtle); font-size: 11px; font-weight: 600; letter-spacing: .12em; text-transform: uppercase; }
.export-toc ul { margin: 0; padding-left: 14px; list-style: none; }
.export-toc > ul { padding-left: 0; }
.export-toc li { margin: 3px 0; }
.export-toc a { color: var(--fg-muted); text-decoration: none; }
.export-toc a:hover { color: var(--accent); }
.export-main { flex: 1 1 auto; min-width: 0; padding: 40px 32px 80px; }
.export-main .content { max-width: var(--content-width); margin: 0 auto; padding: 0; }
.export-footer { max-width: var(--content-width); margin: 48px auto 0; padding-top: 12px; border-top: 1px solid var(--border-soft); color: var(--fg-subtle); font-size: 12px; }
@media (max-width: 900px) { .export-toc { display: none; } .export-main { padding: 24px 18px 64px; } }
@media print { .export-toc, .export-footer { display: none; } .export-main { padding: 0; } }
`;

async function buildStandaloneHtml(hooks: ExportHooks): Promise<string> {
  const clone = hooks.content.cloneNode(true) as HTMLElement;
  clone.classList.remove('mdleaf-server-wide');
  clone.querySelectorAll('.code-copy').forEach((node) => node.remove());
  clone.querySelectorAll('mark.find-hit').forEach((mark) => {
    mark.replaceWith(document.createTextNode(mark.textContent ?? ''));
  });
  clone.querySelectorAll('[data-src]').forEach((node) => node.removeAttribute('data-src'));
  await inlineImages(clone);

  let css = '';
  for (const file of ['base.css', 'light.css', 'code.css']) {
    try {
      css += `\n/* ${file} */\n${await fetchText(appAsset(`/theme/${file}`))}`;
    } catch (error) {
      console.warn('[export] 读取样式失败', file, error);
    }
  }

  if (clone.querySelector('.katex')) {
    try {
      const katexCss = await fetchText(vendorAsset('katex/katex.min.css'));
      css += `\n/* katex */\n${await inlineKatexCss(katexCss)}`;
    } catch (error) {
      console.warn('[export] 读取 KaTeX 样式失败', error);
    }
  }

  const theme = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
  const numbering = document.documentElement.dataset.numbering === '1' ? '1' : '0';
  const toc = tocMarkup(hooks.outline, hooks.numbers);
  const title = hooks.name.replace(/\.(md|markdown|mdown|mkd|mdtext)$/i, '') || 'mdLeaf';
  const tocBlock = toc
    ? `<nav class="export-toc"><div class="export-toc-title">目录</div><ul>${toc}</ul></nav>`
    : '';

  return `<!DOCTYPE html>
<html lang="zh-CN" data-theme="${theme}" data-numbering="${numbering}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="generator" content="mdLeaf" />
<title>${escapeHtml(title)}</title>
<style>${css}${EXPORT_LAYOUT_CSS}</style>
</head>
<body>
<div class="export-layout">
${tocBlock}
<main class="export-main">
<article class="content">${clone.innerHTML}</article>
<footer class="export-footer">由 mdLeaf 导出 · 单文件离线可读</footer>
</main>
</div>
</body>
</html>
`;
}

/** 导出当前文档；桌面端弹保存对话框，浏览器端直接下载。 */
export async function exportSingleFile(hooks: ExportHooks): Promise<void> {
  if (!hooks.name || hooks.content.childElementCount === 0) {
    hooks.showStatus('没有可导出的文档');
    return;
  }
  hooks.showStatus('正在生成单文件 HTML…');
  try {
    const html = await buildStandaloneHtml(hooks);
    const name = `${hooks.name.replace(/\.(md|markdown|mdown|mkd|mdtext)$/i, '') || 'mdleaf'}.html`;
    if (isDesktop()) {
      const saved = await saveHtmlFile(name, html);
      hooks.showStatus(saved ? `已导出：${saved}` : '已取消导出');
      return;
    }
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
    hooks.showStatus(`已导出 ${name}`);
  } catch (error) {
    console.error('[export] 失败', error);
    hooks.showStatus(`导出失败：${String(error)}`);
  }
}
