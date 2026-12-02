/**
 * 无头 Chrome + CDP 逐页截图并收集控制台错误（无需 puppeteer）。
 * 用法：node scripts/shot.mjs [route...]
 */
import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '..');
const outDir = join(__dirname, 'shots');
mkdirSync(outDir, { recursive: true });

const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PORT = 9333;
const BASE = 'http://127.0.0.1:5173';
const routes = process.argv.slice(2).length ? process.argv.slice(2) : ['library', 'record', 'sentence', 'expression', 'preview', 'export'];
const W = 1600; const H = 1000;
const WAIT_MS = 9000;

const chrome = spawn(CHROME, [
  '--headless=new',
  `--remote-debugging-port=${PORT}`,
  '--remote-allow-origins=*',
  `--user-data-dir=${join(outDir, 'cdp-profile')}`,
  '--enable-unsafe-swiftshader',
  '--use-angle=swiftshader',
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-extensions',
  `--window-size=${W},${H}`,
  'about:blank',
], { stdio: 'ignore' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitCdp() {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/json/version`);
      if (r.ok) return;
    } catch { /* retry */ }
    await sleep(500);
  }
  throw new Error('CDP not ready');
}

async function newTab(url) {
  const u = `http://127.0.0.1:${PORT}/json/new?${encodeURIComponent(url)}`;
  let r = await fetch(u, { method: 'PUT' });
  if (!r.ok) r = await fetch(u);
  return r.json();
}

function cdpClient(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0;
  const pending = new Map();
  const events = [];
  const ready = new Promise((res, rej) => {
    ws.addEventListener('open', () => res());
    ws.addEventListener('error', (e) => rej(e));
  });
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(JSON.stringify(msg.error)));
      else resolve(msg.result);
    } else if (msg.method) {
      events.push(msg);
    }
  });
  async function send(method, params = {}) {
    await ready;
    const myId = ++id;
    return new Promise((resolve, reject) => {
      pending.set(myId, { resolve, reject });
      ws.send(JSON.stringify({ id: myId, method, params }));
    });
  }
  return {
    send,
    events,
    close: () => ws.close(),
  };
}

async function shootRoute(route) {
  const url = `${BASE}/#/${route}`;
  const tab = await newTab(url);
  const client = cdpClient(tab.webSocketDebuggerUrl);
  const errors = [];
  client.events; // noop
  await client.send('Page.enable');
  await client.send('Runtime.enable');
  await client.send('Log.enable');
  await client.send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });

  // 收集异常/控制台错误（轮询 events）
  const collect = () => {
    for (const e of client.events.splice(0)) {
      if (e.method === 'Runtime.exceptionThrown') {
        errors.push('EXCEPTION: ' + (e.params.exceptionDetails?.exception?.description || e.params.exceptionDetails?.text));
      } else if (e.method === 'Runtime.consoleAPICalled' && e.params.type === 'error') {
        errors.push('CONSOLE.error: ' + e.params.args.map((a) => a.value || a.description || '').join(' '));
      } else if (e.method === 'Log.entryAdded' && e.params.entry?.level === 'error') {
        errors.push('LOG: ' + e.params.entry.text);
      }
    }
  };

  await client.send('Page.navigate', { url });
  await sleep(WAIT_MS);
  collect();

  const diag = await client.send('Runtime.evaluate', {
    expression: `(() => {
      const s = window.__signStudio?.store;
      const canvas = document.querySelector('canvas');
      const status = document.querySelector('.stage-status')?.textContent || '';
      const h2 = document.querySelector('.page-head h2')?.textContent || '';
      return JSON.stringify({
        words: s?.words?.length ?? null,
        items: s?.sentence?.items?.length ?? null,
        tlDuration: s?.timeline?.duration ?? null,
        canvas: canvas ? { w: canvas.width, h: canvas.height } : null,
        status: status.trim().slice(0, 120),
        h2,
      });
    })()`,
    returnByValue: true,
  });

  const shot = await client.send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(join(outDir, `${route}.png`), Buffer.from(shot.data, 'base64'));
  collect();
  client.close();
  try { await fetch(`http://127.0.0.1:${PORT}/json/close/${tab.id}`); } catch { /* noop */ }
  console.log(`\n[${route}] diag=${diag.result.value}`);
  if (errors.length) console.log(`[${route}] errors:\n  ${[...new Set(errors)].slice(0, 12).join('\n  ')}`);
  else console.log(`[${route}] no console errors`);
}

try {
  await waitCdp();
  for (const r of routes) {
    try { await shootRoute(r); } catch (e) { console.error(`[${r}] FAILED`, e); }
  }
} finally {
  chrome.kill();
  setTimeout(() => process.exit(0), 500);
}
