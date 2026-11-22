// 富内容渲染：KaTeX 数学公式与 Mermaid 图表，按需加载、主题联动。
// 资源随应用内置在 /vendor/ 下，不依赖 CDN。

type MermaidApi = {
  initialize(config: Record<string, unknown>): void;
  render(id: string, text: string): Promise<{ svg: string }>;
};

declare global {
  interface Window {
    katex?: {
      render(tex: string, element: HTMLElement, options?: Record<string, unknown>): void;
    };
    mermaid?: MermaidApi;
  }
}

/** 子路径部署时（如 /mdleaf/）给内置 vendor 资源补前缀。 */
function vendor(path: string): string {
  const base = window.__MDLEAF_SERVER__?.base ?? '';
  const prefix = !base || base === '/' ? '' : base.replace(/\/+$/, '');
  return `${prefix}/vendor/${path}`;
}

const KATEX_CSS = (): string => vendor('katex/katex.min.css');
const KATEX_JS = (): string => vendor('katex/katex.min.js');
const MERMAID_JS = (): string => vendor('mermaid/mermaid.min.js');

const scripts = new Map<string, Promise<void>>();

function loadScript(src: string): Promise<void> {
  const cached = scripts.get(src);
  if (cached) return cached;
  const promise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[data-mdleaf-src="${src}"]`);
    if (existing) {
      existing.addEventListener('load', () => resolve());
      existing.addEventListener('error', () => reject(new Error(`加载失败：${src}`)));
      if (existing.dataset.mdleafLoaded === '1') resolve();
      return;
    }
    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.dataset.mdleafSrc = src;
    script.onload = () => {
      script.dataset.mdleafLoaded = '1';
      resolve();
    };
    script.onerror = () => reject(new Error(`加载失败：${src}`));
    document.head.appendChild(script);
  });
  scripts.set(src, promise);
  return promise;
}

function loadStyle(href: string): void {
  if (document.querySelector(`link[data-mdleaf-href="${href}"]`)) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = href;
  link.dataset.mdleafHref = href;
  document.head.appendChild(link);
}

function themeName(): 'dark' | 'default' {
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'default';
}

function renderMath(nodes: HTMLElement[]): void {
  const katex = window.katex;
  if (!katex) return;
  for (const node of nodes) {
    const host = node.parentElement;
    if (!host || host.classList.contains('math-rendered')) continue;
    const tex = node.textContent ?? '';
    const display = host.classList.contains('math-block');
    try {
      katex.render(tex, host, { throwOnError: false, displayMode: display, strict: false });
      host.classList.add('math-rendered');
    } catch {
      host.classList.add('math-error');
    }
  }
}

let mermaidCounter = 0;

async function renderDiagrams(nodes: HTMLElement[]): Promise<void> {
  const mermaid = window.mermaid;
  if (!mermaid) return;
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    theme: themeName(),
    fontFamily: 'inherit',
  });
  for (const node of nodes) {
    const source = node.dataset.source ?? node.querySelector('.diagram-src')?.textContent ?? '';
    if (source.trim() === '') continue;
    node.dataset.source = source;
    mermaidCounter += 1;
    try {
      const { svg } = await mermaid.render(`mdleaf-mermaid-${mermaidCounter}`, source);
      node.innerHTML = svg;
      node.classList.add('diagram-rendered');
    } catch {
      node.classList.add('diagram-error');
    }
  }
}

/** 渲染当前正文中的公式与图表（幂等，可重复调用）。 */
export async function renderRichContent(root: HTMLElement): Promise<void> {
  const mathNodes = Array.from(root.querySelectorAll<HTMLElement>('.math-src'));
  const diagrams = Array.from(root.querySelectorAll<HTMLElement>('.diagram-mermaid'));

  if (mathNodes.length > 0) {
    loadStyle(KATEX_CSS());
    try {
      await loadScript(KATEX_JS());
      renderMath(mathNodes);
    } catch (error) {
      console.warn('[rich-content] KaTeX 加载失败', error);
    }
  }

  if (diagrams.length > 0) {
    try {
      await loadScript(MERMAID_JS());
      await renderDiagrams(diagrams);
    } catch (error) {
      console.warn('[rich-content] Mermaid 加载失败', error);
    }
  }
}

let bound = false;

/** 监听主题变化，重绘图表（公式不需要重绘）。 */
export function initRichContent(root: HTMLElement): void {
  if (bound) return;
  bound = true;
  window.addEventListener('mdleaf:theme-changed', () => {
    const diagrams = Array.from(root.querySelectorAll<HTMLElement>('.diagram-mermaid'));
    if (diagrams.length === 0) return;
    void (async () => {
      try {
        await loadScript(MERMAID_JS());
        await renderDiagrams(diagrams);
      } catch {
        // 主题切换失败不影响阅读
      }
    })();
  });
}
