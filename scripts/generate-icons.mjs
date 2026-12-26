// 公式ロゴ (apps/studio/public/icon.svg) から、PWA / ホーム画面用の PNG を生成する (実際の Chromium で描画する)。
//
// 使い方 (リポジトリの依存には入れない。scripts/browser-check.mjs と同じ手順で、一時ディレクトリへ入れる):
//   mkdir -p /tmp/browser && cd /tmp/browser && npm init -y && npm i @sparticuz/chromium puppeteer-core
//   cp scripts/generate-icons.mjs /tmp/browser/ && cd /tmp/browser
//   node generate-icons.mjs /path/to/Rhizochroma      # 引数 = リポジトリのルート。apps/studio/public/ に上書き出力する
//
// 生成物 (ロゴを変えたら、これを再実行してコミットする。apps/studio/src/pwa.test.ts が寸法と参照を検査する):
//   icon-192.png / icon-512.png   ロゴそのまま (角丸の背景。透過)                       manifest の purpose: any
//   icon-maskable-512.png         全面塗りの背景 + ロゴを安全領域 (中心の直径 80%) に収める  manifest の purpose: maskable (Android がマスクで切る)
//   apple-touch-icon.png (180)    全面塗りの不透明 (iOS が自分で角丸にする。透過だと黒く出る)
import fs from 'node:fs';
import path from 'node:path';
import chromium from '@sparticuz/chromium';
import puppeteer from 'puppeteer-core';

const root = path.resolve(process.argv[2] ?? '.');
const pub = path.join(root, 'apps/studio/public');
const svg = fs.readFileSync(path.join(pub, 'icon.svg'), 'utf-8');

const GLYPH_OPEN = '<g transform="translate(-5.2 1)">';
if (!svg.includes('rx="28"') || !svg.includes(GLYPH_OPEN) || !svg.trimEnd().endsWith('</g>\n</svg>')) {
  throw new Error('icon.svg の構造が想定と違います (背景の rx="28"・ロゴの <g transform="translate(-5.2 1)">)。スクリプトを直してください');
}
/** 全面塗り (角丸なし) */
const fullBleed = svg.replace('rx="28"', 'rx="0"');
/** 全面塗り + ロゴを中心から 0.86 倍に縮める (マスクされても切れない安全領域に収める) */
const maskable = fullBleed.replace(GLYPH_OPEN, `<g transform="translate(64 64) scale(0.86) translate(-64 -64)">${GLYPH_OPEN}`).replace(/<\/g>\n<\/svg>\s*$/, '</g></g>\n</svg>\n');

const targets = [
  { file: 'icon-192.png', size: 192, svg, transparent: true },
  { file: 'icon-512.png', size: 512, svg, transparent: true },
  { file: 'icon-maskable-512.png', size: 512, svg: maskable, transparent: false },
  { file: 'apple-touch-icon.png', size: 180, svg: fullBleed, transparent: false },
];

const browser = await puppeteer.launch({ args: [...chromium.args, '--no-sandbox'], executablePath: await chromium.executablePath(), headless: 'shell' });
try {
  for (const t of targets) {
    const page = await browser.newPage();
    await page.setViewport({ width: t.size, height: t.size, deviceScaleFactor: 1 });
    await page.setContent(`<!doctype html><meta charset="utf-8"><style>html,body{margin:0;padding:0;background:transparent}svg{display:block;width:${t.size}px;height:${t.size}px}</style>${t.svg}`);
    const buf = await page.screenshot({ type: 'png', omitBackground: t.transparent, clip: { x: 0, y: 0, width: t.size, height: t.size } });
    fs.writeFileSync(path.join(pub, t.file), buf);
    console.log(`${t.file}  ${t.size}x${t.size}  ${buf.length} bytes`);
    await page.close();
  }
} finally {
  await browser.close();
}
