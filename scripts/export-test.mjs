/**
 * 导出链路端到端冒烟（无头 Chrome + CDP）：
 * 把当前句子缩短为 1 词 + 2× 语速 → 打开导出页选 540p → 点击导出 →
 * 轮询日志直到“完成/失败”，验证 逐帧 WebGL 渲染 + PNG 编码 + JSZip 打包全链路。
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const outDir = join(__dirname, 'shots');
mkdirSync(outDir, { recursive: true });
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PORT = 9334;
const BASE = 'http://127.0.0.1:5173';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const chrome = spawn(CHROME, [
  '--headless=new', `--remote-debugging-port=${PORT}`, '--remote-allow-origins=*',
  `--user-data-dir=${join(outDir, 'cdp-export-profile')}`,
  '--enable-unsafe-swiftshader', '--use-angle=swiftshader',
  '--no-first-run', '--no-default-browser-check', '--disable-extensions',
  '--window-size=1600,1000', 'about:blank',
], { stdio: 'ignore' });

async function waitCdp() {
  for (let i = 0; i < 60; i++) { try { if ((await fetch(`http://127.0.0.1:${PORT}/json/version`)).ok) return; } catch {} await sleep(500); }
  throw new Error('CDP not ready');
}
async function newTab(url) {
  const u = `http://127.0.0.1:${PORT}/json/new?${encodeURIComponent(url)}`;
  let r = await fetch(u, { method: 'PUT' });
  if (!r.ok) r = await fetch(u);
  return r.json();
}
function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map(); const events = [];
  const ready = new Promise((res, rej) => { ws.addEventListener('open', () => res()); ws.addEventListener('error', rej); });
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result); }
    else if (m.method) events.push(m);
  });
  async function send(method, params = {}) { await ready; const my = ++id; return new Promise((resolve, reject) => { pending.set(my, { resolve, reject }); ws.send(JSON.stringify({ id: my, method, params })); }); }
  async function evalJs(expression) { const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); return r.result?.value; }
  return { send, events, evalJs, close: () => ws.close() };
}

try {
  await waitCdp();
  const tab = await newTab(`${BASE}/#/sentence`);
  const c = cdp(tab.webSocketDebuggerUrl);
  await c.send('Page.enable'); await c.send('Runtime.enable');
  await sleep(5000); // 等 IDB 播种与句子页挂载

  const dur = await c.evalJs(`(() => {
    const s = window.__signStudio.store;
    s.sentence.items = [s.sentence.items[0]];
    s.sentence.speed = 2;
    const tl = s.recomputeTimeline();
    return tl.duration;
  })()`);
  console.log('缩短后时间线时长:', dur);

  await c.send('Page.navigate', { url: `${BASE}/#/export` });
  await sleep(3500);

  // 选 540p
  await c.evalJs(`(() => {
    const sels = [...document.querySelectorAll('select')];
    const res = sels.find(s => [...s.options].some(o => o.value === '540'));
    if (res) { res.value = '540'; res.dispatchEvent(new Event('change', { bubbles: true })); }
    return res ? 'res-540' : 'no-res-select';
  })()`);
  const estimate = await c.evalJs(`document.querySelector('.kv .mono')?.parentElement?.textContent || ''`);
  console.log('导出参数区:', await c.evalJs(`document.querySelector('.card .kv')?.textContent?.replace(/\\s+/g,' ').slice(0,200)`));

  // 点击导出
  const clicked = await c.evalJs(`(() => {
    const b = [...document.querySelectorAll('button')].find(x => x.textContent.includes('开始导出'));
    if (!b) return 'no-button'; b.click(); return 'clicked';
  })()`);
  console.log('导出按钮:', clicked);

  let result = 'timeout';
  for (let i = 0; i < 90; i++) {
    await sleep(2000);
    const log = await c.evalJs(`document.querySelector('#export-log')?.innerText || ''`);
    const prog = await c.evalJs(`document.querySelector('.export-progress + div')?.textContent || ''`);
    if (log.includes('完成') || log.includes('导出失败') || log.includes('取消')) { result = log; break; }
    if (i % 3 === 0) console.log(`  …${i*2}s ${prog}`);
  }
  console.log('\\n=== 导出日志 ===');
  console.log(result.slice(-2000));
  const errors = c.events.filter((e) => e.method === 'Runtime.exceptionThrown').map((e) => e.params.exceptionDetails?.text);
  console.log('\\n异常:', errors.length ? errors : '无');
  const shot = await c.send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(join(outDir, 'export-test.png'), Buffer.from(shot.data, 'base64'));
  c.close();
} catch (e) {
  console.error('EXPORT TEST FAILED', e);
  process.exitCode = 1;
} finally {
  chrome.kill();
  setTimeout(() => process.exit(process.exitCode ?? 0), 800);
}
