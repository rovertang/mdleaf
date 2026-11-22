// 桌面端真机验证：连接已启动的 Tauri/WebView2 调试端口，检查渲染、命令与本地图片协议。
// 用法：node tools/verify-desktop.mjs <port> <markdown-path> [screenshot-path]
import { writeFileSync } from 'node:fs';

const port = Number(process.argv[2] ?? 9334);
const docPath = process.argv[3];
const screenshotPath = process.argv[4];
if (!docPath) {
  console.error('usage: node tools/verify-desktop.mjs <port> <markdown-path> [screenshot]');
  process.exit(2);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const checks = [];
const errors = [];
let nextId = 1;
const pending = new Map();
let ws;

function check(name, ok, detail = '') {
  checks.push({ name, ok: Boolean(ok), detail: String(detail).slice(0, 240) });
}

async function findPage() {
  for (let i = 0; i < 120; i += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`);
      const targets = await response.json();
      const page = targets.find((target) => target.type === 'page' && target.webSocketDebuggerUrl);
      if (page) return page;
    } catch {
      // WebView2 还没起来
    }
    await sleep(100);
  }
  return null;
}

function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}

async function evaluate(expression) {
  const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.exception?.description ?? 'evaluate failed');
  }
  return result.result?.value;
}

async function waitFor(expression, timeout = 15000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    try {
      if (await evaluate(expression)) return true;
    } catch {
      // 页面还没就绪
    }
    await sleep(100);
  }
  return false;
}

const started = Date.now();
try {
  const page = await findPage();
  if (!page) throw new Error('WebView2 调试端口未就绪');
  const readyMs = Date.now() - started;

  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = reject;
  });
  ws.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) reject(new Error(message.error.message));
      else resolve(message.result);
      return;
    }
    if (message.method === 'Runtime.exceptionThrown') {
      errors.push(message.params.exceptionDetails?.exception?.description ?? 'unknown');
    }
    if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') {
      errors.push(message.params.args?.map((arg) => arg.value ?? arg.description).join(' '));
    }
  };

  await send('Runtime.enable');
  await send('Page.enable');

  const shellReady = await waitFor("Boolean(document.querySelector('.welcome')) && Boolean(window.__TAURI__)");
  check('Tauri 全局 API 注入', shellReady, `ready in ${Date.now() - started}ms`);
  check('冷启动到首屏 < 2000ms', Date.now() - started < 2000, `${Date.now() - started}ms`);

  const title = await evaluate('document.title');
  const welcomeText = await evaluate("document.querySelector('.welcome-sub')?.textContent ?? ''");
  const hudCount = await evaluate("document.querySelectorAll('.hud button').length");
  check('窗口标题', title.includes('mdLeaf'), title);
  check('欢迎页文案', welcomeText.includes('md') || welcomeText.includes('拖'), welcomeText);
  check('HUD 按钮', hudCount >= 3, `buttons=${hudCount}`);

  // 通过单实例事件通道打开文档（与双击 .md 的路径一致）；--no-open 时跳过（验证命令行参数打开）
  const openViaEvent = !process.argv.includes('--no-open');
  if (openViaEvent) {
    const escaped = JSON.stringify(docPath);
    await evaluate(`window.__TAURI__.event.emit('mdleaf://open', ${escaped})`);
  }
  const opened = await waitFor("document.querySelectorAll('.content h1').length > 0", 15000);
  check(openViaEvent ? '通过事件打开文档' : '命令行参数打开文档（双击等价）', opened);

  const stats = await evaluate(`(() => {
    const content = document.querySelector('.content');
    return {
      h1: content.querySelector('h1')?.textContent ?? '',
      headings: content.querySelectorAll('h1,h2,h3').length,
      tables: content.querySelectorAll('table.md-table').length,
      codeBlocks: content.querySelectorAll('pre.code-block').length,
      copyButtons: content.querySelectorAll('.code-copy').length,
      tocLinks: document.querySelectorAll('#toc a').length,
      images: Array.from(content.querySelectorAll('img')).map((img) => img.getAttribute('src')),
      welcomeHidden: document.querySelector('.welcome')?.style.display === 'none',
      theme: document.documentElement.dataset.theme,
    };
  })()`);
  check('文档标题渲染', stats.h1.includes('桌面验证'), stats.h1);
  check('标题数量', stats.headings >= 3, `h=${stats.headings}`);
  check('表格渲染', stats.tables >= 1, `tables=${stats.tables}`);
  check('代码块与复制按钮', stats.codeBlocks >= 2 && stats.copyButtons === stats.codeBlocks, `${stats.copyButtons}/${stats.codeBlocks}`);
  check('目录生成', stats.tocLinks >= 3, `links=${stats.tocLinks}`);
  check('欢迎页隐藏', stats.welcomeHidden);
  check('主题已应用', stats.theme === 'light' || stats.theme === 'dark', stats.theme);
  const localImages = stats.images.filter((src) => src && src.includes('mdleaf'));
  check('本地图片走 mdleaf:// 协议', localImages.length >= 1, JSON.stringify(stats.images));

  // 相对链接跳转：点击文档内 ./desktop-target.md 链接
  const linkCheck = await evaluate(`(() => {
    const link = Array.from(document.querySelectorAll('a.md-link')).find((a) => (a.getAttribute('href') || '').includes('desktop-target'));
    return Boolean(link);
  })()`);
  check('相对 .md 链接已渲染', linkCheck);
  if (linkCheck) {
    await evaluate(`(() => {
      const link = Array.from(document.querySelectorAll('a.md-link')).find((a) => (a.getAttribute('href') || '').includes('desktop-target'));
      link.click();
    })()`);
    const jumped = await waitFor("document.querySelector('.content h1')?.textContent?.includes('第二篇') ?? false", 15000);
    check('相对链接在应用内跳转', jumped);
  }

  check('无运行时异常', errors.length === 0, errors.slice(0, 2).join(' | '));

  if (screenshotPath) {
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(screenshotPath, Buffer.from(shot.data, 'base64'));
    check('截图已保存', true, screenshotPath);
  }

  const failed = checks.filter((item) => !item.ok);
  console.log(JSON.stringify({ readyMs, checks, errors, passed: checks.length - failed.length, total: checks.length }, null, 2));
  if (failed.length > 0) process.exitCode = 1;
} catch (error) {
  console.error('[verify-desktop] 失败：', error);
  process.exitCode = 1;
} finally {
  try {
    ws?.close();
  } catch {
    // ignore
  }
}
