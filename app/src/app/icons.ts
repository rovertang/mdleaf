// 界面图标：内联 SVG 字符串，避免额外字体/图标库，保持离线与零依赖。
// 所有图标默认 24×24、1.8px 描边，颜色跟随 currentColor。

const SVG_OPEN =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" ' +
  'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">';

const PATHS = {
  sun:
    '<circle cx="12" cy="12" r="4"/>' +
    '<path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/>',
  moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z"/>',
  toc: '<path d="M4 6h16M4 12h16M4 18h10"/>',
  open:
    '<path d="M3 7.5A1.5 1.5 0 0 1 4.5 6H9l2 2h8.5A1.5 1.5 0 0 1 21 9.5v8A1.5 1.5 0 0 1 19.5 19h-15A1.5 1.5 0 0 1 3 17.5Z"/>' +
    '<path d="M12 11v5M9.5 13.5 12 11l2.5 2.5"/>',
  share:
    '<circle cx="18" cy="5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="19" r="2.5"/>' +
    '<path d="m8.4 10.8 7.2-4.5M8.4 13.2l7.2 4.5"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  printer:
    '<path d="M6 9V3h12v6"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/>' +
    '<path d="M6 14h12v7H6z"/>' +
    '<path d="M18 12h.01"/>',
  folder:
    '<path d="M3 7.5A1.5 1.5 0 0 1 4.5 6H9l2 2h8.5A1.5 1.5 0 0 1 21 9.5v8A1.5 1.5 0 0 1 19.5 19h-15A1.5 1.5 0 0 1 3 17.5Z"/>',
  upload:
    '<path d="M12 16V4m0 0L7 9m5-5 5 5"/>' +
    '<path d="M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/>',
  download:
    '<path d="M12 3v12m0 0 4.5-4.5M12 15 7.5 10.5"/>' +
    '<path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/>',
  expand:
    '<path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M16 3h3a2 2 0 0 1 2 2v3"/>' +
    '<path d="M21 16v3a2 2 0 0 1-2 2h-3"/><path d="M8 21H5a2 2 0 0 1-2-2v-3"/>',
  // 页宽：向外展开表示「较宽」，向内收拢表示「标准」
  widthWide:
    '<path d="M3 12h18"/><path d="m8 7-5 5 5 5"/><path d="m16 7 5 5-5 5"/>',
  widthNarrow:
    '<path d="M2 12h8"/><path d="m5 7 5 5-5 5"/>' +
    '<path d="M22 12h-8"/><path d="m19 7-5 5 5 5"/>',
  collapse:
    '<path d="M4 9h3a2 2 0 0 0 2-2V4"/><path d="M20 9h-3a2 2 0 0 1-2-2V4"/>' +
    '<path d="M20 15h-3a2 2 0 0 0-2 2v3"/><path d="M4 15h3a2 2 0 0 1 2 2v3"/>',
  arrowLeft: '<path d="M19 12H5m0 0 6-6m-6 6 6 6"/>',
  arrowRight: '<path d="M5 12h14m0 0-6-6m6 6-6 6"/>',
} as const;

export type IconName = keyof typeof PATHS;

export function icon(name: IconName, className = ''): string {
  const cls = className ? ` class="${className}"` : '';
  return `${SVG_OPEN.replace('<svg ', `<svg${cls} `)}${PATHS[name]}</svg>`;
}

/** 叶形品牌标记的路径（外边可套 .leaf-mark / .mdleaf-brand-mark）。 */
export const leafPaths =
  '<path class="leaf-body" d="M26 4C14.5 4.5 6.5 11.5 7 20c.2 4.5 3.8 8 8.3 7.8C24.5 27.5 27 16.5 26 4Z"/>' +
  '<path class="leaf-vein" d="M9.5 25C13 18.5 18 12 24.5 6"/>' +
  '<path class="leaf-vein leaf-vein-sm" d="M14 19.5c2.2 0 4 .5 5.5 1.5M17 14.5c1.9 0 3.5.4 4.8 1.2"/>';

export function leafMark(className = 'leaf-mark'): string {
  return (
    `<svg class="${className}" viewBox="0 0 32 32" aria-hidden="true" focusable="false">` +
    `${leafPaths}</svg>`
  );
}
