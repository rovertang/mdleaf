// 连接 WebView2 调试端口执行一段表达式，打印结果。
// 用法：node tools/cdp-eval.mjs <port> "<expression>" [--json]
const port = Number(process.argv[2] ?? 9334);
const expression = process.argv[3];
if (!expression) {
  console.error('usage: node tools/cdp-eval.mjs <port> "<expression>"');
  process.exit(2);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let nextId = 1;
const pending = new Map();

async function findPage() {
  for (let i = 0; i < 60; i += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`);
      const targets = await response.json();
      const page = targets.find((target) => target.type === 'page' && target.webSocketDebuggerUrl);
      if (page) return page;
    } catch {
      // retry
    }
    await sleep(100);
  }
  return null;
}

const page = await findPage();
if (!page) {
  console.error('no debuggable page');
  process.exit(1);
}

const ws = new WebSocket(page.webSocketDebuggerUrl);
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
  }
};

function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}

await send('Runtime.enable');
const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
ws.close();
if (result.exceptionDetails) {
  console.error(result.exceptionDetails.exception?.description ?? 'evaluate failed');
  process.exit(1);
}
const value = result.result?.value;
console.log(typeof value === 'string' ? value : JSON.stringify(value));
