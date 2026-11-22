// 图片 / Mermaid 图表全屏查看器：滚轮缩放、拖拽平移、Esc 关闭。

let overlay: HTMLElement | null = null;
let stage: HTMLElement | null = null;
let content: HTMLElement | null = null;
let title: HTMLElement | null = null;
let scaleLabel: HTMLElement | null = null;

let scale = 1;
let offsetX = 0;
let offsetY = 0;
let dragging = false;
let dragStartX = 0;
let dragStartY = 0;
let baseOffsetX = 0;
let baseOffsetY = 0;
let moved = false;
let startedOnStage = false;

const MIN_SCALE = 0.2;
const MAX_SCALE = 8;

function ensureViewer(): void {
  if (overlay) return;

  const root = document.createElement('div');
  root.className = 'viewer';
  root.hidden = true;

  const bar = document.createElement('div');
  bar.className = 'viewer-bar';

  title = document.createElement('span');
  title.className = 'viewer-title';

  const actions = document.createElement('div');
  actions.className = 'viewer-actions';

  const zoomOut = document.createElement('button');
  zoomOut.type = 'button';
  zoomOut.className = 'viewer-btn';
  zoomOut.title = '缩小（-）';
  zoomOut.textContent = '−';
  zoomOut.addEventListener('click', () => zoomBy(1 / 1.2));

  scaleLabel = document.createElement('span');
  scaleLabel.className = 'viewer-scale';
  scaleLabel.textContent = '100%';

  const zoomIn = document.createElement('button');
  zoomIn.type = 'button';
  zoomIn.className = 'viewer-btn';
  zoomIn.title = '放大（+）';
  zoomIn.textContent = '+';
  zoomIn.addEventListener('click', () => zoomBy(1.2));

  const reset = document.createElement('button');
  reset.type = 'button';
  reset.className = 'viewer-btn viewer-reset';
  reset.title = '原始大小（0）';
  reset.textContent = '1:1';
  reset.addEventListener('click', () => {
    scale = 1;
    offsetX = 0;
    offsetY = 0;
    apply();
  });

  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'viewer-btn viewer-close';
  close.title = '关闭（Esc）';
  close.textContent = '✕';
  close.addEventListener('click', closeViewer);

  actions.append(zoomOut, scaleLabel, zoomIn, reset, close);
  bar.append(title, actions);

  stage = document.createElement('div');
  stage.className = 'viewer-stage';
  content = document.createElement('div');
  content.className = 'viewer-content';
  stage.append(content);

  root.append(bar, stage);
  document.body.append(root);
  overlay = root;

  stage.addEventListener('pointerdown', (event) => {
    if (!content || event.button !== 0) return;
    dragging = true;
    moved = false;
    startedOnStage = event.target === stage;
    dragStartX = event.clientX;
    dragStartY = event.clientY;
    baseOffsetX = offsetX;
    baseOffsetY = offsetY;
    stage?.setPointerCapture(event.pointerId);
    root.classList.add('is-panning');
    event.preventDefault();
  });
  stage.addEventListener('pointermove', (event) => {
    if (!dragging) return;
    const dx = event.clientX - dragStartX;
    const dy = event.clientY - dragStartY;
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) moved = true;
    offsetX = baseOffsetX + dx;
    offsetY = baseOffsetY + dy;
    apply();
  });
  const endDrag = (event: PointerEvent): void => {
    if (!dragging) return;
    dragging = false;
    root.classList.remove('is-panning');
    try {
      stage?.releasePointerCapture(event.pointerId);
    } catch {
      // ignore
    }
    if (!moved && startedOnStage) closeViewer();
  };
  stage.addEventListener('pointerup', endDrag);
  stage.addEventListener('pointercancel', endDrag);

  stage.addEventListener(
    'wheel',
    (event) => {
      event.preventDefault();
      zoomBy(event.deltaY < 0 ? 1.12 : 1 / 1.12);
    },
    { passive: false },
  );

  window.addEventListener(
    'keydown',
    (event) => {
      if (!overlay || overlay.hidden) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeViewer();
      } else if (event.key === '+' || event.key === '=') {
        event.preventDefault();
        zoomBy(1.2);
      } else if (event.key === '-') {
        event.preventDefault();
        zoomBy(1 / 1.2);
      } else if (event.key === '0') {
        event.preventDefault();
        scale = 1;
        offsetX = 0;
        offsetY = 0;
        apply();
      }
    },
    true,
  );
}

function apply(): void {
  if (!content) return;
  content.style.transform = `translate(${offsetX}px, ${offsetY}px) scale(${scale})`;
  if (scaleLabel) scaleLabel.textContent = `${Math.round(scale * 100)}%`;
}

function zoomBy(factor: number): void {
  scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale * factor));
  apply();
}

function fitToStage(): void {
  if (!content || !stage) return;
  const width = content.offsetWidth;
  const height = content.offsetHeight;
  if (width <= 0 || height <= 0) return;
  const availableWidth = Math.max(0, stage.clientWidth - 64);
  const availableHeight = Math.max(0, stage.clientHeight - 64);
  const fit = Math.min(1, availableWidth / width, availableHeight / height);
  scale = fit > 0 ? fit : 1;
  offsetX = 0;
  offsetY = 0;
  apply();
}

function show(): void {
  if (!overlay) return;
  overlay.hidden = false;
  document.body.classList.add('viewer-open');
}

export function openImage(src: string, alt = ''): void {
  ensureViewer();
  if (!content || !title || !src) return;
  content.className = 'viewer-content is-image';
  content.replaceChildren();
  const img = document.createElement('img');
  img.src = src;
  img.alt = alt;
  img.draggable = false;
  img.addEventListener('load', () => fitToStage());
  content.append(img);
  title.textContent = alt || '图片';
  scale = 1;
  offsetX = 0;
  offsetY = 0;
  apply();
  show();
}

export function openDiagram(svg: string, label = '图表'): void {
  ensureViewer();
  if (!content || !title || !svg.trim()) return;
  content.className = 'viewer-content is-diagram';
  content.innerHTML = svg;
  const graphic = content.querySelector<SVGSVGElement>('svg');
  if (graphic) {
    const viewBox = graphic.getAttribute('viewBox')?.trim().split(/[\s,]+/).map(Number) ?? [];
    graphic.removeAttribute('style');
    if (viewBox.length === 4 && Number.isFinite(viewBox[2]) && Number.isFinite(viewBox[3])) {
      graphic.setAttribute('width', String(Math.max(1, viewBox[2]!)));
      graphic.setAttribute('height', String(Math.max(1, viewBox[3]!)));
    }
  }
  title.textContent = label;
  scale = 1;
  offsetX = 0;
  offsetY = 0;
  apply();
  show();
  requestAnimationFrame(() => fitToStage());
}

export function closeViewer(): void {
  if (!overlay) return;
  overlay.hidden = true;
  document.body.classList.remove('viewer-open');
  content?.replaceChildren();
}

export function isViewerOpen(): boolean {
  return Boolean(overlay && !overlay.hidden);
}

/** 安装一次即可；点击事件由 main.ts 绑定。 */
export function installViewer(): void {
  ensureViewer();
}
