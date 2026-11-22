// 桌面端「局域网共享」面板：进程内启停文件站，显示链接/二维码，保存配置与开机自启。

import { isDesktop } from './desktop.js';

interface ShareInfo {
  url: string;
  lan_url: string;
  port: number;
  root: string;
  auth: boolean;
}

interface ShareConfig {
  root: string;
  port: number;
  title: string;
  auth_enabled: boolean;
  auth_user: string;
  auth_password: string;
  autostart: boolean;
}

interface Hooks {
  getDefaultRoot(): string;
  showStatus(text: string): void;
}

let panel: HTMLElement | null = null;
let hooks: Hooks | null = null;
let running: ShareInfo | null = null;

function invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  const tauri = window.__TAURI__;
  if (!tauri) return Promise.reject(new Error('仅桌面端可用'));
  return tauri.core.invoke<T>(command, args);
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function buildPanel(): HTMLElement {
  const overlay = el('div', 'share-overlay');
  overlay.hidden = true;

  const card = el('div', 'share-card');
  const header = el('div', 'share-header');
  header.append(el('span', 'share-title', '局域网共享'));
  const close = el('button', 'share-close', '×');
  close.type = 'button';
  close.addEventListener('click', () => hidePanel());
  header.append(close);
  card.append(header);

  const status = el('div', 'share-state', '未启动');
  card.append(status);

  const rootRow = el('label', 'share-row');
  rootRow.append(el('span', 'share-label', '根目录'));
  const rootInput = el('input', 'share-input share-root') as HTMLInputElement;
  rootInput.placeholder = '选择要共享的目录';
  rootRow.append(rootInput);
  const pick = el('button', 'share-btn', '选择…');
  pick.type = 'button';
  rootRow.append(pick);
  card.append(rootRow);

  const portRow = el('label', 'share-row');
  portRow.append(el('span', 'share-label', '端口'));
  const portInput = el('input', 'share-input share-port') as HTMLInputElement;
  portInput.type = 'number';
  portInput.min = '1';
  portInput.max = '65535';
  portInput.value = '8081';
  portRow.append(portInput);
  card.append(portRow);

  const titleRow = el('label', 'share-row');
  titleRow.append(el('span', 'share-label', '标题'));
  const titleInput = el('input', 'share-input share-title-input') as HTMLInputElement;
  titleInput.placeholder = 'mdLeaf 文件站';
  titleRow.append(titleInput);
  card.append(titleRow);

  const authRow = el('label', 'share-row share-check');
  const authToggle = el('input') as HTMLInputElement;
  authToggle.type = 'checkbox';
  authToggle.className = 'share-auth-toggle';
  authRow.append(authToggle, el('span', 'share-label', '启用访问密码（Basic Auth）'));
  card.append(authRow);

  const authFields = el('div', 'share-auth-fields');
  authFields.hidden = true;
  const userInput = el('input', 'share-input share-auth-user') as HTMLInputElement;
  userInput.placeholder = '用户名';
  const passInput = el('input', 'share-input share-auth-pass') as HTMLInputElement;
  passInput.type = 'password';
  passInput.placeholder = '密码';
  authFields.append(userInput, passInput);
  card.append(authFields);

  const autoRow = el('label', 'share-row share-check');
  const autoToggle = el('input') as HTMLInputElement;
  autoToggle.type = 'checkbox';
  autoToggle.className = 'share-autostart-toggle';
  autoRow.append(autoToggle, el('span', 'share-label', '开机自动启动共享（需安装共享组件）'));
  card.append(autoRow);

  const actions = el('div', 'share-actions');
  const start = el('button', 'share-btn share-primary', '启动共享');
  start.type = 'button';
  const stop = el('button', 'share-btn', '停止共享');
  stop.type = 'button';
  const copy = el('button', 'share-btn', '复制链接');
  copy.type = 'button';
  const save = el('button', 'share-btn', '保存设置');
  save.type = 'button';
  actions.append(start, stop, copy, save);
  card.append(actions);

  const result = el('div', 'share-result');
  result.hidden = true;
  const urlLine = el('div', 'share-url');
  const qrBox = el('div', 'share-qr');
  result.append(urlLine, qrBox);
  card.append(result);

  const hint = el('div', 'share-hint', '同一局域网内，手机或同事电脑打开链接即可阅读。服务只读，数据不离开本机。');
  card.append(hint);

  overlay.append(card);
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) hidePanel();
  });

  const updateAuthFields = (): void => {
    authFields.hidden = !authToggle.checked;
  };
  authToggle.addEventListener('change', updateAuthFields);
  pick.addEventListener('click', () => {
    void invoke<string | null>('pick_directory').then((dir) => {
      if (dir) rootInput.value = dir;
    });
  });
  start.addEventListener('click', () => {
    void startShare();
  });
  stop.addEventListener('click', () => {
    void stopShare();
  });
  copy.addEventListener('click', () => {
    if (!running) return;
    void navigator.clipboard.writeText(running.lan_url).then(() => {
      copy.textContent = '已复制';
      window.setTimeout(() => (copy.textContent = '复制链接'), 1200);
    });
  });
  save.addEventListener('click', () => {
    void saveConfig();
  });
  autoToggle.addEventListener('change', () => {
    void setAutostart(autoToggle.checked);
  });

  return overlay;
}

function collectConfig(): ShareConfig {
  if (!panel) throw new Error('面板未初始化');
  const value = (selector: string): string =>
    (panel!.querySelector<HTMLInputElement>(selector)?.value ?? '').trim();
  return {
    root: value('.share-root'),
    port: Number(value('.share-port')) || 8081,
    title: value('.share-title-input') || 'mdLeaf 文件站',
    auth_enabled: Boolean(panel.querySelector<HTMLInputElement>('.share-auth-toggle')?.checked),
    auth_user: value('.share-auth-user'),
    auth_password: value('.share-auth-pass'),
    autostart: Boolean(panel.querySelector<HTMLInputElement>('.share-autostart-toggle')?.checked),
  };
}

function showError(message: string): void {
  if (!panel) return;
  const status = panel.querySelector<HTMLElement>('.share-state');
  if (status) {
    status.textContent = message;
    status.classList.add('share-state-error');
  }
}

function renderRunning(info: ShareInfo | null): void {
  if (!panel) return;
  running = info;
  const status = panel.querySelector<HTMLElement>('.share-state');
  const result = panel.querySelector<HTMLElement>('.share-result');
  const urlLine = panel.querySelector<HTMLElement>('.share-url');
  const qrBox = panel.querySelector<HTMLElement>('.share-qr');
  if (!status || !result || !urlLine || !qrBox) return;
  status.classList.remove('share-state-error');
  if (info) {
    status.textContent = `运行中 · 端口 ${info.port}${info.auth ? ' · 已启用密码' : ''}`;
    urlLine.textContent = info.lan_url;
    result.hidden = false;
    void invoke<string>('share_qr', { text: info.lan_url }).then((svg) => {
      qrBox.innerHTML = svg;
    });
  } else {
    status.textContent = '未启动';
    result.hidden = true;
    qrBox.innerHTML = '';
  }
}

async function startShare(): Promise<void> {
  const config = collectConfig();
  try {
    const info = await invoke<ShareInfo>('start_share', {
      root: config.root,
      port: config.port,
      title: config.title,
      authUser: config.auth_enabled ? config.auth_user : null,
      authPassword: config.auth_enabled ? config.auth_password : null,
    });
    renderRunning(info);
    hooks?.showStatus(`共享已启动：${info.lan_url}`);
    await saveConfig();
  } catch (error) {
    showError(`启动失败：${String(error)}`);
  }
}

async function stopShare(): Promise<void> {
  try {
    await invoke('stop_share');
    renderRunning(null);
    hooks?.showStatus('共享已停止');
  } catch (error) {
    showError(`停止失败：${String(error)}`);
  }
}

async function saveConfig(): Promise<void> {
  try {
    await invoke('share_config_write', { config: collectConfig() });
    hooks?.showStatus('共享设置已保存');
  } catch (error) {
    showError(`保存失败：${String(error)}`);
  }
}

async function setAutostart(enabled: boolean): Promise<void> {
  const config = collectConfig();
  try {
    await invoke('autostart_set', {
      enabled,
      root: config.root,
      port: config.port,
      auth: config.auth_enabled && config.auth_user ? `${config.auth_user}:${config.auth_password}` : null,
    });
    hooks?.showStatus(enabled ? '已设置开机自启' : '已取消开机自启');
  } catch (error) {
    const toggle = panel?.querySelector<HTMLInputElement>('.share-autostart-toggle');
    if (toggle) toggle.checked = false;
    showError(`自启设置失败：${String(error)}`);
  }
}

async function loadIntoPanel(): Promise<void> {
  if (!panel) return;
  try {
    const config = await invoke<ShareConfig>('share_config_read');
    const rootInput = panel.querySelector<HTMLInputElement>('.share-root');
    const portInput = panel.querySelector<HTMLInputElement>('.share-port');
    const titleInput = panel.querySelector<HTMLInputElement>('.share-title-input');
    const authToggle = panel.querySelector<HTMLInputElement>('.share-auth-toggle');
    const userInput = panel.querySelector<HTMLInputElement>('.share-auth-user');
    const passInput = panel.querySelector<HTMLInputElement>('.share-auth-pass');
    const autoToggle = panel.querySelector<HTMLInputElement>('.share-autostart-toggle');
    const authFields = panel.querySelector<HTMLElement>('.share-auth-fields');
    const defaultRoot = hooks?.getDefaultRoot() ?? '';
    if (rootInput) rootInput.value = config.root || defaultRoot;
    if (portInput) portInput.value = String(config.port || 8081);
    if (titleInput) titleInput.value = config.title || 'mdLeaf 文件站';
    if (authToggle) authToggle.checked = Boolean(config.auth_enabled);
    if (userInput) userInput.value = config.auth_user || '';
    if (passInput) passInput.value = config.auth_password || '';
    if (autoToggle) autoToggle.checked = Boolean(config.autostart);
    if (authFields) authFields.hidden = !config.auth_enabled;
    const status = await invoke<ShareInfo | null>('share_status');
    renderRunning(status);
  } catch (error) {
    showError(`读取设置失败：${String(error)}`);
  }
}

export function openSharePanel(): void {
  if (!panel) return;
  panel.hidden = false;
  void loadIntoPanel();
}

export function hidePanel(): void {
  if (panel) panel.hidden = true;
}

export function installSharePanel(hooksIn: Hooks): void {
  if (!isDesktop() || panel) return;
  hooks = hooksIn;
  panel = buildPanel();
  document.body.appendChild(panel);
  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && panel && !panel.hidden) {
      event.preventDefault();
      hidePanel();
    }
  });
}
