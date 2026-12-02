/** 交互验证：句子页自动匹配（缺词标红）+ 预览页侧面视角截图 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const outDir = join(__dirname, 'shots');
mkdirSync(outDir, { recursive: true });
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PORT = 9335;
const BASE = 'http://127.0.0.1:5173';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const chrome = spawn(CHROME, [
  '--headless=new', `--remote-debugging-port=${PORT}`, '--remote-allow-origins=*',
  `--user-data-dir=${join(outDir, 'cdp-interact-profile')}`,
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
  let id = 0; const pending = new Map();
  const ready = new Promise((res, rej) => { ws.addEventListener('open', () => res()); ws.addEventListener('error', rej); });
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result); }
  });
  async function send(method, params = {}) { await ready; const my = ++id; return new Promise((resolve, reject) => { pending.set(my, { resolve, reject }); ws.send(JSON.stringify({ id: my, method, params })); }); }
  async function evalJs(expression) { const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); return r.result?.value; }
  async function shot(name) { const s = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(join(outDir, name), Buffer.from(s.data, 'base64')); }
  return { send, evalJs, shot, close: () => ws.close() };
}

try {
  await waitCdp();

  // 1) 句子页：填入示例新闻并自动匹配
  let tab = await newTab(`${BASE}/#/sentence`);
  let c = cdp(tab.webSocketDebuggerUrl);
  await c.send('Page.enable'); await c.send('Runtime.enable');
  await sleep(5000);
  await c.evalJs(`(() => {
    const b = [...document.querySelectorAll('button')].find(x => x.textContent.includes('填入示例新闻'));
    b?.click(); return 'filled';
  })()`);
  await sleep(500);
  await c.evalJs(`(() => {
    const b = [...document.querySelectorAll('button')].find(x => x.textContent.includes('自动匹配'));
    b?.click(); return 'matched';
  })()`);
  await sleep(1200);
  const matchInfo = await c.evalJs(`(() => ({
    chips: document.querySelectorAll('.match-result .chip').length,
    matched: document.querySelectorAll('.match-result .chip.matched').length,
    missing: document.querySelectorAll('.match-result .chip.missing').length,
    missingTexts: [...document.querySelectorAll('.match-result .chip.missing')].slice(0, 12).map(e => e.textContent.replace('＋','').trim()),
    summary: document.querySelector('.match-result ~ .muted, .card .muted')?.textContent?.slice(0,120) || '',
  }))()`);
  console.log('匹配结果:', JSON.stringify(matchInfo, null, 2));
  await c.shot('sentence-match.png');
  c.close();
  try { await fetch(`http://127.0.0.1:${PORT}/json/close/${tab.id}`); } catch {}

  // 2) 预览页：切侧面
  tab = await newTab(`${BASE}/#/preview`);
  c = cdp(tab.webSocketDebuggerUrl);
  await c.send('Page.enable'); await c.send('Runtime.enable');
  await sleep(8000);
  await c.evalJs(`(() => {
    const b = [...document.querySelectorAll('.view-btn')].find(x => x.textContent.trim() === '侧面');
    b?.click(); return b ? 'side-clicked' : 'no-side-btn';
  })()`);
  await sleep(2500);
  const sideStatus = await c.evalJs(`document.querySelector('.stage-status')?.textContent?.trim()`);
  console.log('侧面状态:', sideStatus);
  await c.shot('preview-side.png');
  c.close();
} catch (e) {
  console.error('INTERACT TEST FAILED', e);
  process.exitCode = 1;
} finally {
  chrome.kill();
  setTimeout(() => process.exit(process.exitCode ?? 0), 800);
}
