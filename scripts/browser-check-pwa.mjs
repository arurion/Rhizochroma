// 実ブラウザ (Chromium) で、ビルド済みアプリを GitHub Pages と同じサブパス (/Rhizochroma/) で配信し、
// manifest・アイコン・<link> の参照が壊れていないかを確かめる検査 (HANDOFF「公式ロゴと PWA アイコン」)。
// Chrome 自身のマニフェスト解析 (CDP の Page.getAppManifest) のエラーと、インストール可否のエラー (Page.getInstallabilityErrors) も出す。
// 手順は scripts/browser-check.mjs と同じ (一時ディレクトリへ @sparticuz/chromium と puppeteer-core を入れ、このファイルをそこへ複製する):
//   (cd apps/studio && VITE_BASE=/Rhizochroma/ npx vite build --outDir /tmp/dist-pages --emptyOutDir)
//   node browser-check-pwa.mjs /tmp/dist-pages /Rhizochroma/       # 引数 = ビルド先, 配信するサブパス (既定 /Rhizochroma/)
// 出力: manifest の内容と、各アイコン・リンクの OK / NG。404 や NG があれば終了コード 1。
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import chromium from '@sparticuz/chromium';
import puppeteer from 'puppeteer-core';
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const [dist, prefix] = [process.argv[2], process.argv[3] ?? '/Rhizochroma/'];
const hits = [];
const server = await new Promise((res) => { const s = http.createServer((q, r) => {
  const url = decodeURIComponent(q.url.split('?')[0]);
  if (!url.startsWith(prefix)) { hits.push([404, url]); r.writeHead(404); return r.end(); }
  let p = path.join(dist, url.slice(prefix.length)); if (p.endsWith('/') || p === dist) p = path.join(p, 'index.html');
  fs.readFile(p, (e, b) => { hits.push([e ? 404 : 200, url]); e ? (r.writeHead(404), r.end()) : (r.writeHead(200, { 'content-type': MIME[path.extname(p)] ?? 'application/octet-stream' }), r.end(b)); });
}).listen(0, () => res(s)); });
const port = server.address().port;
const browser = await puppeteer.launch({ args: [...chromium.args, '--no-sandbox'], executablePath: await chromium.executablePath(), headless: 'shell' });
const page = await browser.newPage(); await page.setViewport({ width: 390, height: 800, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
const errs = []; page.on('pageerror', (e) => errs.push(String(e))); page.on('console', (m) => m.type() === 'error' && errs.push(m.text()));
await page.goto(`http://localhost:${port}${prefix}`); await page.waitForSelector('.stage'); await new Promise((r) => setTimeout(r, 600));
const cdp = await page.createCDPSession();
const { url, errors, data } = await cdp.send('Page.getAppManifest');
console.log('manifest url:', url); console.log('manifest errors:', JSON.stringify(errors));
const m = JSON.parse(data);
console.log('name/short_name:', m.name, '/', m.short_name, ' display:', m.display, ' theme:', m.theme_color, ' bg:', m.background_color, ' start_url:', m.start_url, ' scope:', m.scope);
let bad = 0;
for (const ic of m.icons) {
  const abs = new URL(ic.src, url).href; // マニフェストの URL を基準に解決 (Chrome と同じ)
  const r = await page.evaluate(async (u) => { const x = await fetch(u); const b = await x.blob(); return { status: x.status, type: x.headers.get('content-type'), size: b.size }; }, abs);
  let dim = ''; if (ic.type === 'image/png') dim = await page.evaluate((u) => new Promise((res) => { const i = new Image(); i.onload = () => res(`${i.naturalWidth}x${i.naturalHeight}`); i.onerror = () => res('ERR'); i.src = u; }), abs);
  const ok = r.status === 200 && (ic.type !== 'image/png' || dim === ic.sizes);
  if (!ok) bad++;
  console.log(`${ok ? 'OK' : 'NG'}  ${ic.purpose.padEnd(9)} ${ic.sizes.padEnd(8)} ${abs.replace(`http://localhost:${port}`, '')} -> ${r.status} ${r.type} ${r.size}B ${dim}`);
}
const links = await page.evaluate(() => Array.from(document.querySelectorAll('link[rel]')).filter((l) => /icon|manifest/.test(l.rel)).map((l) => ({ rel: l.rel, href: l.href })));
for (const l of links) { const r = await page.evaluate(async (u) => (await fetch(u)).status, l.href); if (r !== 200) bad++; console.log(`${r === 200 ? 'OK' : 'NG'}  <link rel=${l.rel}> ${l.href.replace(`http://localhost:${port}`, '')} -> ${r}`); }
const inst = await cdp.send('Page.getInstallabilityErrors').catch((e) => ({ installabilityErrors: [{ errorId: 'unsupported: ' + e.message }] }));
console.log('installability errors:', JSON.stringify(inst.installabilityErrors));
const miss = hits.filter(([s]) => s !== 200); console.log('404 になったリクエスト:', JSON.stringify(miss));
console.log('コンソールエラー:', JSON.stringify(errs));
await browser.close(); server.close();
process.exit(bad === 0 && miss.length === 0 ? 0 : 1);
