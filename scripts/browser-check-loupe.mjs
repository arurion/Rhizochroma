// 実ブラウザ (Chromium) で、「形を整える」の拡大プレビュー窓と、短い線の曲げを確かめる検査 (SPEC §3.3.1 / §5.4)。
// 手順は scripts/browser-check.mjs と同じ (一時ディレクトリへ @sparticuz/chromium と puppeteer-core を入れ、
// このファイルをそこへ複製して実行する)。
//   (cd apps/studio && npx vite build --outDir /tmp/dist-loupe --emptyOutDir)
//   node browser-check-loupe.mjs 1280 800 mouse     # デスクトップ幅・マウス
//   node browser-check-loupe.mjs 390 800 touch      # スマホ幅・タッチ
//   node browser-check-loupe.mjs 390 800 touch 2    # 5 番目の引数 = キャンバスのズーム倍率 (既定 1)
// 出力: 測定値と OK / NG (NG があれば終了コード 1)。ドラッグ中のスクリーンショットを /tmp/loupe-<mouse|touch>-<幅>-z<ズーム>.png に保存する。
// 窓は中身の一辺 min(160px, 画面幅の 42%)。映る範囲 (EM) は 窓の実寸 ÷ (倍率 × 画面上の 1EM)、倍率 = clamp(2.4 ÷ zoom, 1.05, 1.5)。
// 長い線と、全長約 40 EM の短い線を描き、短い線の始点のつまみをドラッグして、窓の出入り・位置・中身と、終点が動かないことを確かめる。
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import chromium from '@sparticuz/chromium';
import puppeteer from 'puppeteer-core';
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
const serve = (dir) => new Promise((res) => { const s = http.createServer((q, r) => { let p = path.join(dir, decodeURIComponent(q.url.split('?')[0])); if (p.endsWith('/')) p += 'index.html'; fs.readFile(p, (e, b) => (e ? (r.writeHead(404), r.end()) : (r.writeHead(200, { 'content-type': MIME[path.extname(p)] ?? 'application/octet-stream' }), r.end(b)))); }).listen(0, () => res(s)); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const [W, H, kind = 'mouse'] = [Number(process.argv[2] ?? 1280), Number(process.argv[3] ?? 800), process.argv[4]];
const ZOOM = Number(process.argv[5] ?? 1);
const server = await serve('/tmp/dist-loupe');
const browser = await puppeteer.launch({ args: [...chromium.args, '--no-sandbox'], executablePath: await chromium.executablePath(), headless: 'shell' });
const page = await browser.newPage();
await page.setViewport({ width: W, height: H, deviceScaleFactor: 2, hasTouch: kind === 'touch', isMobile: kind === 'touch' });
await page.goto(`http://localhost:${server.address().port}/`);
await page.waitForSelector('.stage'); await sleep(400);
await page.evaluate(() => { const i = document.querySelector('input[aria-label="追加する文字"]'); i.value = 'あ'; i.form.requestSubmit(); });
await sleep(300);

const paperRect = () => page.evaluate(() => { const r = document.querySelector('.paper').getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; });
const P = await paperRect();
const at = (fx, fy) => [P.x + P.w * fx, P.y + P.h * fy];
const drag = async (pts) => {
  if (kind === 'touch') { await page.touchscreen.touchStart(...pts[0]); for (const p of pts.slice(1)) { await page.touchscreen.touchMove(...p); await sleep(8); } await page.touchscreen.touchEnd(); }
  else { await page.mouse.move(...pts[0]); await page.mouse.down(); for (const p of pts.slice(1)) { await page.mouse.move(...p); await sleep(8); } await page.mouse.up(); }
};
const line = (a, b, n = 12) => Array.from({ length: n + 1 }, (_, i) => [a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n + Math.sin(i) * 1.5]);
// 画 A: 長い線。画 B: 全長 約 40 EM のごく短い線
await page.evaluate(() => { const b = Array.from(document.querySelectorAll('button')).find((x) => x.getAttribute('aria-label')?.includes('ペン')); void b; });
await drag(line(at(0.15, 0.30), at(0.85, 0.34)));
await sleep(200);
await drag(line(at(0.40, 0.65), at(0.44, 0.65), 5)); // 4% × 1000 = 40 EM
await sleep(300);
const strokes = await page.evaluate(() => document.querySelectorAll('.stroke-row').length);
console.log('画の数:', strokes);

// 2 本目 (短い線) を選んで「形を整える」へ
await page.evaluate(() => { const rows = document.querySelectorAll('.stroke-row'); rows[rows.length - 1].querySelector('.row-hit').click(); });
await sleep(100);
await page.evaluate(() => { const row = document.querySelector('.stroke-row.is-selected, .stroke-row'); const rows = document.querySelectorAll('.stroke-row'); const r = rows[rows.length - 1]; Array.from(r.querySelectorAll('button')).find((b) => b.getAttribute('aria-label')?.startsWith('形を整える')).click(); });
await sleep(300);

if (ZOOM !== 1) {
  await page.evaluate((z) => {
    const st = document.querySelector('.stage'); const r = st.getBoundingClientRect();
    st.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, ctrlKey: true, deltaY: -Math.log(z) / 0.0125, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }));
  }, ZOOM);
  await sleep(500);
}
const nodes = () => page.evaluate(() => Array.from(document.querySelectorAll('.edit-node')).map((c) => { const r = c.getBoundingClientRect(); return { cx: +c.getAttribute('cx'), cy: +c.getAttribute('cy'), sx: r.left + r.width / 2, sy: r.top + r.height / 2 }; }));
const before = await nodes();
console.log('つまみ (EM):', before.map((n) => `(${n.cx.toFixed(1)}, ${n.cy.toFixed(1)})`).join('  '));
const loupeInfo = () => page.evaluate(() => {
  const l = document.querySelector('.edit-loupe'); const st = document.querySelector('.stage').getBoundingClientRect(); const cs = getComputedStyle(l); const r = l.getBoundingClientRect(); const p = document.querySelector('.paper').getBoundingClientRect();
  const face = l.querySelector('.loupe-face').getBoundingClientRect();
  return { display: cs.display, pointerEvents: cs.pointerEvents, hidden: l.hidden, box: [r.left - st.left, r.top - st.top, r.width, r.height].map((v) => +v.toFixed(1)), face: [face.width, face.height], stageW: +st.width.toFixed(0), side: l.className.replace('edit-loupe glass ', ''), paper: [p.left, p.top, p.width, p.height].map((v) => +v.toFixed(2)),
    zoom: +(/scale\(([\d.e+-]+)\)/.exec(document.querySelector('.paper').style.transform)?.[1] ?? 1), paperPx: p.width,
    guides: Array.from(l.querySelectorAll('.loupe-guides > *')).map((e) => e.getAttribute('class')).sort(), guidesFirst: l.querySelector('svg').firstElementChild?.getAttribute('class'), hasText: !!l.querySelector('text'),
    paths: { others: l.querySelectorAll('.loupe-stroke').length, ghost: l.querySelectorAll('.loupe-ghost').length, edited: l.querySelectorAll('.loupe-edited').length, cross: l.querySelectorAll('.loupe-cross').length }, viewBox: l.querySelector('svg').getAttribute('viewBox') };
});
console.log('ドラッグ前:', JSON.stringify(await loupeInfo()));

// 始点のつまみを、下へ 40px・右へ 30px ドラッグして、押したまま観察
const n0 = before[0];
const pts = [[n0.sx, n0.sy], ...Array.from({ length: 8 }, (_, i) => [n0.sx + (30 * (i + 1)) / 8, n0.sy + (40 * (i + 1)) / 8])];
if (kind === 'touch') { await page.touchscreen.touchStart(...pts[0]); for (const p of pts.slice(1)) { await page.touchscreen.touchMove(...p); await sleep(8); } }
else { await page.mouse.move(...pts[0]); await page.mouse.down(); for (const p of pts.slice(1)) { await page.mouse.move(...p); await sleep(8); } }
await sleep(250);
const during = await loupeInfo();
console.log('ドラッグ中:', JSON.stringify(during));
await page.screenshot({ path: `/tmp/loupe-${kind}-${W}-z${ZOOM}.png` });
const duringNodes = await nodes();
// 離す
if (kind === 'touch') await page.touchscreen.touchEnd(); else await page.mouse.up();
const afterUp = await loupeInfo(); // 待たずに測る: 離した瞬間に消えているか
console.log('離した直後:', JSON.stringify({ display: afterUp.display, hidden: afterUp.hidden, paper: afterUp.paper }));
await sleep(300);
const after = await nodes();
console.log('つまみ (EM) 曲げた後:', after.map((n) => `(${n.cx.toFixed(1)}, ${n.cy.toFixed(1)})`).join('  '));
const last = before.length - 1;
console.log(`始点: (${before[0].cx.toFixed(1)}, ${before[0].cy.toFixed(1)}) → (${after[0].cx.toFixed(1)}, ${after[0].cy.toFixed(1)})   終点: (${before[last].cx.toFixed(1)}, ${before[last].cy.toFixed(1)}) → (${after[last].cx.toFixed(1)}, ${after[last].cy.toFixed(1)})`);
const vbW = Number(during.viewBox.split(' ')[2]);
const magnify = Math.max(1.05, Math.min(1.5, 2.4 / during.zoom));
const facePx = Math.min(160, 0.42 * W);
const pxPerEm = during.paperPx / 1000; // 紙の矩形は拡大後の大きさ (標準の紙 = 1000 EM)
const expectedSpan = during.face[0] / (magnify * pxPerEm);
console.log(`ズーム ${during.zoom.toFixed(3)} / 倍率 ${magnify.toFixed(3)} / 窓の実寸 ${during.face[0]}px / 映る範囲 ${vbW.toFixed(1)} EM (式: ${expectedSpan.toFixed(1)} EM)`);
const checks = [
  ['ドラッグ前は出ていない', (await loupeInfo()).display === 'none'],
  ['ドラッグ中は出ている', during.display !== 'none' && !during.hidden],
  ['窓は上隅 (top 10px) で、左右どちらかの端から 10px', during.box[1] === 10 && (during.box[0] === 10 || Math.abs(during.box[0] + during.box[2] - during.stageW) <= 10.5)],
  [`白面は min(160px, 画面幅の 42%) = ${facePx.toFixed(1)}px の正方形。枠はその外側に 4px ずつ`, Math.abs(during.face[0] - facePx) < 0.6 && Math.abs(during.face[0] - during.face[1]) < 0.01 && Math.abs(during.box[2] - (during.face[0] + 8)) < 0.6],
  ['映る範囲は、窓の実寸 ÷ (倍率 × 画面上の 1EM) に一致する (viewBox と実寸が矛盾しない)', Math.abs(vbW - expectedSpan) < 0.5],
  ['視野は 窓の実寸 ÷ (1.5 × 画面上の 1EM) 以下で、1.05 倍のときの広さを超えない', vbW <= during.face[0] / (1.05 * pxPerEm) + 0.5 && vbW >= during.face[0] / (1.5 * pxPerEm) - 0.5],
  ['ポインタを素通しする (pointer-events: none)', during.pointerEvents === 'none'],
  ['窓の出入りで、紙の位置・大きさが動かない', JSON.stringify((await loupeInfo()).paper) === JSON.stringify(during.paper) && JSON.stringify(afterUp.paper) === JSON.stringify(during.paper)],
  ['中身: ゴースト・編集後・十字・他の画', during.paths.ghost === 1 && during.paths.edited === 1 && during.paths.cross === 1 && during.paths.others === 1],
  ['窓の中に基準線 (EM 枠・ベースライン・送り幅) があり、画より奥 (最初の子)。文字は出さない', during.guidesFirst === 'loupe-guides' && during.guides.join(',') === 'guide guide-baseline,guide guide-em,guide-advance' && !during.hasText],
  ['離した瞬間に消えている', afterUp.display === 'none'],
  ['短い線 (約 40 EM): 始点を曲げても終点は動かない', Math.abs(after[last].cx - before[last].cx) < 1e-6 && Math.abs(after[last].cy - before[last].cy) < 1e-6],
  ['始点は実際に動いた', Math.hypot(after[0].cx - before[0].cx, after[0].cy - before[0].cy) > 20],
];
for (const [n, ok] of checks) console.log(`${ok ? 'OK' : 'NG'}  ${n}`);
await browser.close(); server.close();
process.exit(checks.every(([, ok]) => ok) ? 0 : 1);
