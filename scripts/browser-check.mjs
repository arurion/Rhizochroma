// 実ブラウザ (Chromium) でスタジオを動かして、紙のレイアウトとカメラ (見ている場所) を測る検査。
// happy-dom はレイアウトをしないので、CSS の不具合 (紙の中心がずれる等) は単体テストでは見つからない。これはその穴を埋める。
//
// 使い方 (リポジトリの依存には入れない。一時ディレクトリへ入れる。許可されたドメインは npm レジストリだけで、
// Chromium は @sparticuz/chromium が同梱している):
//   mkdir -p /tmp/browser && cd /tmp/browser && npm init -y && npm i @sparticuz/chromium puppeteer-core
//   (cd apps/studio && npx vite build --outDir /tmp/dist-new --emptyOutDir)
//   cp scripts/browser-check.mjs /tmp/browser/ && cd /tmp/browser
//   node browser-check.mjs 390 800 新=/tmp/dist-new            # 幅 390 × 高さ 800 (スマホ)。label=ビルド先 は複数並べて比較できる
// 出力: 各場面の測定値 (JSON) と、検査 (OK / NG)。NG があれば終了コード 1。
//
// 場面: A) 初期表示 (fit) から送り幅 1000 → 6000。B) 拡大して動かしてから送り幅 1000 → 6000。C) 「表示位置を戻す」を押す。
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import chromium from '@sparticuz/chromium';
import puppeteer from 'puppeteer-core';

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
function serve(dir) {
  return new Promise((res) => {
    const s = http.createServer((q, r) => {
      let p = path.join(dir, decodeURIComponent(q.url.split('?')[0]));
      if (p.endsWith('/')) p += 'index.html';
      fs.readFile(p, (e, b) => (e ? (r.writeHead(404), r.end()) : (r.writeHead(200, { 'content-type': MIME[path.extname(p)] ?? 'application/octet-stream' }), r.end(b))));
    }).listen(0, () => res(s));
  });
}

const measure = (page) => page.evaluate(() => {
  const stage = document.querySelector('.stage').getBoundingClientRect();
  const paperEl = document.querySelector('.paper');
  const pr = paperEl.getBoundingClientRect();
  const [fx, fy, fw, fh] = document.querySelector('svg.guides').getAttribute('viewBox').split(' ').map(Number);
  const sc = { x: stage.left + stage.width / 2, y: stage.top + stage.height / 2 };
  const pc = { x: pr.left + pr.width / 2, y: pr.top + pr.height / 2 };
  const m = /translate\(([-\d.e]+)px, ([-\d.e]+)px\) scale\(([-\d.e]+)\)/.exec(paperEl.style.transform);
  const ox = Math.max(0, Math.min(pr.right, stage.right) - Math.max(pr.left, stage.left));
  const oy = Math.max(0, Math.min(pr.bottom, stage.bottom) - Math.max(pr.top, stage.top));
  return {
    stage: `${stage.width.toFixed(0)}x${stage.height.toFixed(0)}`,
    paperCss: `${paperEl.style.width} x ${paperEl.style.height}`,
    zoom: +(+m[3]).toFixed(4), pan: [+(+m[1]).toFixed(1), +(+m[2]).toFixed(1)],
    paperCenterMinusStageCenter: [+(pc.x - sc.x).toFixed(1), +(pc.y - sc.y).toFixed(1)],
    emAtStageCenter: [+(fx + ((sc.x - pr.left) / pr.width) * fw).toFixed(1), +(fy + ((sc.y - pr.top) / pr.height) * fh).toFixed(1)],
    paperVisiblePct: +((100 * ox * oy) / (pr.width * pr.height)).toFixed(1),
    fitBtnVisible: !document.querySelector('.fit-btn').hidden,
  };
});

async function scenario(dist, label, vp) {
  const server = await serve(dist);
  const browser = await puppeteer.launch({ args: [...chromium.args, '--no-sandbox'], executablePath: await chromium.executablePath(), headless: 'shell' });
  const page = await browser.newPage();
  await page.setViewport({ ...vp, deviceScaleFactor: 2, hasTouch: true, isMobile: vp.width < 600 });
  await page.goto(`http://localhost:${server.address().port}/`);
  await page.waitForSelector('.stage');
  await new Promise((r) => setTimeout(r, 400));
  await page.evaluate(() => { const i = document.querySelector('input[aria-label="追加する文字"]'); i.value = 'あ'; i.form.requestSubmit(); });
  await new Promise((r) => setTimeout(r, 300));
  const setAdv = (v) => page.evaluate((v) => { const n = document.querySelector('input[aria-label="送り幅 (数値で指定)"]'); n.value = String(v); n.dispatchEvent(new Event('change', { bubbles: true })); }, v);
  const wait = () => new Promise((r) => setTimeout(r, 350));
  const out = { label, viewport: `${vp.width}x${vp.height}` };
  out.A0_初期 = await measure(page);
  await setAdv(6000); await wait();
  out.A1_送り幅6000 = await measure(page);
  // B: 拡大して見ている場所をずらしてから、送り幅を変える
  await setAdv(1000); await wait();
  await page.evaluate(() => { document.querySelector('.fit-btn').click(); });
  await wait();
  await page.evaluate(() => {
    const st = document.querySelector('.stage'); const r = st.getBoundingClientRect();
    const w = (o) => st.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, clientX: r.left + r.width / 2 + 40, clientY: r.top + r.height / 2 + 30, ...o }));
    w({ ctrlKey: true, deltaY: -160 }); w({ deltaX: -70, deltaY: -40 });
  });
  await wait();
  out.B0_拡大して移動 = await measure(page);
  await setAdv(6000); await wait();
  out.B1_送り幅6000 = await measure(page);
  await page.evaluate(() => document.querySelector('.fit-btn').click());
  await wait();
  out.C_fitボタン後 = await measure(page);
  await browser.close(); server.close();
  return out;
}


/** 紙が小さすぎる誤差を許す比較 */
const near = (a, b, eps = 1) => Math.abs(a - b) <= eps;
function judge(out) {
  const r = [];
  const t = (name, ok) => r.push([name, ok]);
  t('A: 送り幅を広げても、画面中央の EM 座標が変わらない', near(out.A1_送り幅6000.emAtStageCenter[0], out.A0_初期.emAtStageCenter[0]) && near(out.A1_送り幅6000.emAtStageCenter[1], out.A0_初期.emAtStageCenter[1]));
  t('A: 送り幅を広げても、勝手に縮小 (fit) しない', out.A1_送り幅6000.zoom === out.A0_初期.zoom);
  t('A: 紙が画面に (一部でも) 映っている', out.A1_送り幅6000.paperVisiblePct > 1);
  t('A: 「表示位置を戻す」ボタンが出ている', out.A1_送り幅6000.fitBtnVisible === true);
  t('B: 拡大して動かしたあと送り幅を広げても、画面中央の EM 座標が変わらない', near(out.B1_送り幅6000.emAtStageCenter[0], out.B0_拡大して移動.emAtStageCenter[0], 0.5) && near(out.B1_送り幅6000.emAtStageCenter[1], out.B0_拡大して移動.emAtStageCenter[1], 0.5));
  t('B: 倍率が変わらない', out.B1_送り幅6000.zoom === out.B0_拡大して移動.zoom);
  t('C: fit すると、紙の中心がステージの中心に一致する (紙がステージより大きくても)', near(out.C_fitボタン後.paperCenterMinusStageCenter[0], 0) && near(out.C_fitボタン後.paperCenterMinusStageCenter[1], 0));
  t('C: fit すると、紙全体が画面に収まる', out.C_fitボタン後.paperVisiblePct > 99);
  return r;
}

const [w, h, ...pairs] = process.argv.slice(2);
const vp = { width: Number(w ?? 390), height: Number(h ?? 800) };
const targets = pairs.map((p) => p.split(/=(.*)/s).slice(0, 2));
if (targets.length === 0) { console.error('使い方: node browser-check.mjs <幅> <高さ> ラベル=ビルド先 [...]'); process.exit(2); }
let ng = 0;
for (const [label, dir] of targets) {
  const out = await scenario(dir, label, vp);
  console.log(JSON.stringify(out, null, 1));
  for (const [name, ok] of judge(out)) { console.log(`${ok ? 'OK' : 'NG'}  [${label}] ${name}`); if (!ok) ng++; }
}
process.exit(ng > 0 ? 1 : 0);
