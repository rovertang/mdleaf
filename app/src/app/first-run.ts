// 首次运行向导：选择是否启用局域网共享与开机自启。

import { isDesktop } from './desktop.js';

const KEY = 'mdleaf.onboarded';

interface FirstRunHooks {
  defaultRoot(): Promise<string>;
  showStatus(text: string): void;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  const tauri = window.__TAURI__;
  if (!tauri) return Promise.reject(new Error('仅桌面端可用'));
  return tauri.core.invoke<T>(command, args);
}

export function maybeShowFirstRun(hooks: FirstRunHooks): void {
  if (!isDesktop()) return;
  try {
    if (localStorage.getItem(KEY) === '1') return;
  } catch {
    return;
  }

  const overlay = el('div', 'share-overlay firstrun-overlay');
  const card = el('div', 'share-card firstrun-card');
  card.append(el('div', 'share-title', '欢迎使用 mdLeaf'));
  card.append(
    el(
      'p',
      'firstrun-desc',
      'mdLeaf 既可以在本机双击阅读 Markdown，也可以把它变成一个局域网文件站，让同事或手机浏览器查看本机目录。',
    ),
  );

  const shareRow = el('label', 'share-row share-check');
  const shareToggle = el('input') as HTMLInputElement;
  shareToggle.type = 'checkbox';
  shareToggle.checked = true;
  shareRow.append(shareToggle, el('span', 'share-label', '启用局域网共享'));
  card.append(shareRow);

  const rootRow = el('label', 'share-row');
  rootRow.append(el('span', 'share-label', '共享目录'));
  const rootInput = el('input', 'share-input firstrun-root') as HTMLInputElement;
  rootInput.placeholder = '选择要共享的目录';
  rootRow.append(rootInput);
  const pick = el('button', 'share-btn', '选择…');
  pick.type = 'button';
  rootRow.append(pick);
  card.append(rootRow);

  const autoRow = el('label', 'share-row share-check');
  const autoToggle = el('input') as HTMLInputElement;
  autoToggle.type = 'checkbox';
  autoToggle.checked = true;
  autoRow.append(autoToggle, el('span', 'share-label', '开机自动启动共享'));
  card.append(autoRow);

  const actions = el('div', 'share-actions');
  const finish = el('button', 'share-btn share-primary', '完成');
  finish.type = 'button';
  const later = el('button', 'share-btn', '稍后再说');
  later.type = 'button';
  actions.append(finish, later);
  card.append(actions);

  const hint = el(
    'div',
    'share-hint',
    '共享默认只读、局域网免密；可随时在右上角「⇄」面板中修改或停止。',
  );
  card.append(hint);
  overlay.append(card);
  document.body.appendChild(overlay);

  pick.addEventListener('click', () => {
    void invoke<string | null>('pick_directory').then((dir) => {
      if (dir) rootInput.value = dir;
    });
  });

  const close = (): void => {
    overlay.remove();
    try {
      localStorage.setItem(KEY, '1');
    } catch {
      // ignore
    }
  };

  later.addEventListener('click', close);
  finish.addEventListener('click', () => {
    void (async () => {
      try {
        if (shareToggle.checked) {
          const root = rootInput.value.trim();
          if (root === '') {
            hooks.showStatus('请先选择共享目录');
            return;
          }
          const info = await invoke<{ lan_url: string }>('start_share', {
            root,
            port: 8081,
            title: 'mdLeaf 文件站',
            authUser: null,
            authPassword: null,
          });
          await invoke('share_config_write', {
            config: {
              root,
              port: 8081,
              title: 'mdLeaf 文件站',
              auth_enabled: false,
              auth_user: '',
              auth_password: '',
              autostart: autoToggle.checked,
            },
          });
          hooks.showStatus(`共享已启动：${info.lan_url}`);
          if (autoToggle.checked) {
            await invoke('autostart_set', { enabled: true, root, port: 8081, auth: null }).catch(() => {
              hooks.showStatus('共享已启动；开机自启失败（可能未安装共享组件）');
            });
          }
        }
      } catch (error) {
        hooks.showStatus(`共享启动失败：${String(error)}`);
      } finally {
        close();
      }
    })();
  });

  void hooks.defaultRoot().then((root) => {
    if (root) rootInput.value = root;
  });
}
