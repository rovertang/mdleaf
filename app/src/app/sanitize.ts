const DANGEROUS = new Set([
  'script',
  'style',
  'iframe',
  'object',
  'embed',
  'link',
  'meta',
  'base',
  'form',
  'textarea',
  'select',
  'option',
  'button',
  'svg',
  'math',
]);

const ALLOWED_TAGS = new Set([
  'a', 'abbr', 'b', 'blockquote', 'br', 'center', 'code', 'dd', 'del', 'details', 'div', 'dl', 'dt',
  'em', 'figcaption', 'figure', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'i', 'img', 'input', 'ins',
  'kbd', 'li', 'mark', 'ol', 'p', 'pre', 's', 'section', 'small', 'span', 'strike', 'strong', 'sub', 'summary',
  'sup', 'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'tr', 'u', 'ul',
]);

const ALLOWED_ATTRS = new Set([
  'href', 'src', 'alt', 'title', 'class', 'id', 'align', 'width', 'height', 'colspan', 'rowspan',
  'start', 'checked', 'disabled', 'type', 'open', 'style', 'rel', 'target', 'loading', 'data-src',
  'role', 'aria-label', 'aria-hidden',
]);

function safeUrl(value: string, allowDataImage: boolean): boolean {
  const url = value.trim();
  if (url.startsWith('#')) return true;
  if (/^(https?:|mailto:|tel:|mdleaf:)/i.test(url)) return true;
  if (allowDataImage && /^data:image\//i.test(url)) return true;
  if (url.startsWith('//')) return true;
  return !/^[a-z][a-z0-9+.-]*:/i.test(url);
}

function filterStyle(value: string): string {
  return value
    .split(';')
    .map((decl) => decl.trim())
    .filter((decl) => /^text-align\s*:\s*(left|center|right)\s*$/i.test(decl))
    .join('; ');
}

/** 白名单清洗渲染结果，去掉脚本、事件属性与危险 URL。 */
export function sanitizeHtml(html: string): DocumentFragment {
  const template = document.createElement('template');
  template.innerHTML = html;
  const fragment = template.content;

  const walk = (node: Node): void => {
    const children = Array.from(node.childNodes);
    for (const child of children) {
      if (child.nodeType !== Node.ELEMENT_NODE) continue;
      const element = child as Element;
      const tag = element.tagName.toLowerCase();

      if (DANGEROUS.has(tag)) {
        element.remove();
        continue;
      }

      if (!ALLOWED_TAGS.has(tag)) {
        // 未知标签：保留内容，去掉标签本身
        element.replaceWith(...Array.from(element.childNodes));
        continue;
      }

      for (const attr of Array.from(element.attributes)) {
        const name = attr.name.toLowerCase();
        const value = attr.value;
        if (name.startsWith('on') || !ALLOWED_ATTRS.has(name)) {
          element.removeAttribute(attr.name);
          continue;
        }
        if (name === 'href' && !safeUrl(value, false)) {
          element.setAttribute('href', '#');
        }
        if (name === 'src' && !safeUrl(value, true)) {
          element.removeAttribute('src');
        }
        if (name === 'style') {
          const filtered = filterStyle(value);
          if (filtered) element.setAttribute('style', filtered);
          else element.removeAttribute('style');
        }
      }

      if (tag === 'a' && element.getAttribute('target') === '_blank') {
        element.setAttribute('rel', 'noopener noreferrer');
      }
      if (tag === 'input') {
        element.setAttribute('disabled', '');
        if (element.getAttribute('type') !== 'checkbox') element.remove();
      }

      walk(element);
    }
  };

  walk(fragment);
  return fragment;
}
