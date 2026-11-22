// 浏览器冒烟测试：用 Edge/Chrome 的 DevTools 协议检查真实渲染与交互。
// 用法：node tools/smoke.mjs [url] [--keep-open]
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const EDGE = process.env.MDLEAF_BROWSER || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const url = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : 'http://127.0.0.1:5178/';
const keepOpen = process.argv.includes('--keep-open');
const port = 9333;
const profile = join(process.cwd(), '..', 'temp', 'smoke-profile');

rmSync(profile, { recursive: true, force: true });
mkdirSync(profile, { recursive: true });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const child = spawn(
  EDGE,
  [
    '--headless=new',
    '--disable-gpu',
    '--hide-scrollbars',
    '--no-first-run',
    '--no-default-browser-check',
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profile}`,
    url,
  ],
  { stdio: 'ignore' },
);

let ws;
const pending = new Map();
let nextId = 1;
const errors = [];

function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}

async function evaluate(expression) {
  const result = await send('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.exception?.description || 'evaluate failed');
  }
  return result.result?.value;
}

async function connect() {
  for (let i = 0; i < 60; i += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`);
      const targets = await response.json();
      const page = targets.find((target) => target.type === 'page' && target.webSocketDebuggerUrl);
      if (page) return page.webSocketDebuggerUrl;
    } catch {
      // 等待浏览器起来
    }
    await sleep(250);
  }
  throw new Error('无法连接浏览器调试端口');
}

async function waitFor(expression, timeout = 8000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    try {
      if (await evaluate(expression)) return true;
    } catch {
      // 页面可能还没就绪
    }
    await sleep(120);
  }
  return false;
}

const checks = [];
function check(name, ok, detail = '') {
  checks.push({ name, ok: Boolean(ok), detail: String(detail).slice(0, 200) });
}

try {
  const wsUrl = await connect();
  ws = new WebSocket(wsUrl);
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
      errors.push(message.params.exceptionDetails?.exception?.description ?? 'unknown exception');
    }
    if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') {
      errors.push(message.params.args?.map((arg) => arg.value ?? arg.description).join(' '));
    }
  };

  await send('Runtime.enable');
  await send('Log.enable');

  const loaded = await waitFor("document.querySelectorAll('.content h1').length > 0");
  check('页面加载并渲染标题', loaded);

  const stats = await evaluate(`(() => {
    const content = document.querySelector('.content');
    return {
      headings: content.querySelectorAll('h1,h2,h3').length,
      tocLinks: document.querySelectorAll('#toc a').length,
      tables: content.querySelectorAll('table.md-table').length,
      codeBlocks: content.querySelectorAll('pre.code-block').length,
      copyButtons: content.querySelectorAll('.code-copy').length,
      images: content.querySelectorAll('img').length,
      taskItems: content.querySelectorAll('li.task-item').length,
      headingIds: Array.from(content.querySelectorAll('h2')).slice(0,3).map(el => el.id),
      title: document.title,
    };
  })()`);
  check('标题渲染', stats.headings >= 5, `h1-h3=${stats.headings}`);
  check('目录生成', stats.tocLinks >= 5, `links=${stats.tocLinks}`);
  check('表格渲染', stats.tables >= 1, `tables=${stats.tables}`);
  check('代码块渲染', stats.codeBlocks >= 2, `blocks=${stats.codeBlocks}`);
  check('代码复制按钮', stats.copyButtons === stats.codeBlocks, `buttons=${stats.copyButtons}/${stats.codeBlocks}`);
  check('任务列表', stats.taskItems >= 2, `items=${stats.taskItems}`);
  check('标题锚点', stats.headingIds.every(Boolean), JSON.stringify(stats.headingIds));

  // 查找：模拟 Ctrl+F，输入关键词
  await evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true }))`);
  const barVisible = await evaluate(`(() => { const bar = document.querySelector('.find-bar'); return bar && !bar.hidden; })()`);
  check('Ctrl+F 打开查找栏', barVisible);
  const found = await evaluate(`(() => {
    const input = document.querySelector('.find-input');
    input.value = '列表';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return {
      hits: document.querySelectorAll('mark.find-hit').length,
      active: document.querySelectorAll('mark.find-hit-active').length,
      count: document.querySelector('.find-count')?.textContent,
    };
  })()`);
  check('查找命中并高亮', found.hits > 0, `hits=${found.hits}, count=${found.count}`);
  check('当前命中项高亮', found.active === 1, `active=${found.active}`);

  // 关闭查找
  await evaluate(`document.querySelector('.find-close').click()`);
  const cleared = await evaluate(`document.querySelectorAll('mark.find-hit').length`);
  check('关闭查找后清除高亮', cleared === 0, `left=${cleared}`);

  // 主题切换
  const themeBefore = await evaluate(`document.documentElement.dataset.theme`);
  await evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 't', ctrlKey: true, shiftKey: true, bubbles: true }))`);
  const themeAfter = await evaluate(`document.documentElement.dataset.theme`);
  check('Ctrl+Shift+T 切换主题', themeBefore !== themeAfter, `${themeBefore} -> ${themeAfter}`);
  await evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 't', ctrlKey: true, shiftKey: true, bubbles: true }))`);

  check('无运行时异常', errors.length === 0, errors.slice(0, 3).join(' | '));

  const failed = checks.filter((item) => !item.ok);
  console.log(JSON.stringify({ url, checks, errors, passed: checks.length - failed.length, total: checks.length }, null, 2));
  if (failed.length > 0) process.exitCode = 1;
} catch (error) {
  console.error('[smoke] 失败：', error);
  process.exitCode = 1;
} finally {
  if (!keepOpen) {
    try {
      ws?.close();
    } catch {
      // ignore
    }
    child.kill();
    await sleep(300);
    try {
      rmSync(profile, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
}
