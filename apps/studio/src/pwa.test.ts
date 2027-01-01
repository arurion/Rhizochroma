import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * 公式ロゴ・PWA アイコン・manifest の整合 (SPEC §5.4 / HANDOFF「公式ロゴと PWA アイコン」)。
 * GitHub Pages では `/Rhizochroma/` のサブパス下で配信される。絶対パス (`/icon.svg`) の参照は、そこで 404 になって壊れるので、
 * 参照はすべて相対パスにする。ロゴを変えたら `scripts/generate-icons.mjs` で PNG を作り直す (寸法・透過の有無をここで検査する)。
 */
const pub = (f: string): URL => new URL(`../public/${f}`, import.meta.url);
const read = (f: string): string => readFileSync(pub(f), 'utf-8');
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf-8');
const readme = readFileSync(new URL('../../../README.md', import.meta.url), 'utf-8');

interface Png {
  width: number;
  height: number;
  colorType: number;
}
/** PNG の IHDR を読む (署名 8 バイト + IHDR: 幅・高さ・ビット深度・カラータイプ)。壊れていれば例外 */
function png(f: string): Png {
  const b = readFileSync(pub(f));
  expect(b.subarray(0, 8).toString('hex'), `${f}: PNG の署名`).toBe('89504e470d0a1a0a');
  expect(b.subarray(12, 16).toString('ascii'), `${f}: 最初のチャンクは IHDR`).toBe('IHDR');
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20), colorType: b[25]! };
}
const RGB = 2;
const RGBA = 6;

interface ManifestIcon {
  src: string;
  sizes: string;
  type: string;
  purpose?: string;
}
const manifest = JSON.parse(read('manifest.webmanifest')) as {
  name: string;
  short_name: string;
  lang: string;
  start_url: string;
  scope: string;
  display: string;
  theme_color: string;
  background_color: string;
  icons: ManifestIcon[];
};

const attr = (tag: RegExp, name: string): string | null => {
  const m = tag.exec(html);
  return m ? (new RegExp(`${name}="([^"]*)"`).exec(m[0])?.[1] ?? null) : null;
};

describe('公式ロゴ (icon.svg)', () => {
  const svg = read('icon.svg');

  it('案 D (Minimal-R): 128 角の viewBox・角丸 28 の背景・ロゴ本体・青の払い・ピンクの終点・2 つのグラデーション', () => {
    expect(svg).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 128 128">/);
    expect(svg).toContain('<rect width="128" height="128" rx="28" fill="url(#rhizo-bg)"/>');
    expect(svg).toContain('id="rhizo-bg"');
    expect(svg).toContain('id="rhizo-ink"');
    expect(svg).toContain('<g transform="translate(-5.2 1)">');
    expect(svg).toContain('d="M36 96 C34 74 36 46 41 29'); // R の字形
    expect(svg).toContain('fill="#308AF2"'); // 青の払い
    expect(svg).toContain('<circle cx="101" cy="97.5" r="4.5" fill="#F472B6"/>'); // ピンクの終点
  });

  it('外部参照・スクリプトを含まない (どこに置いても、そのまま描ける。安全)', () => {
    expect(svg).not.toMatch(/<script|<image|href=|xlink:|@import|url\((?!#)/i);
    expect(svg.match(/url\(#[\w-]+\)/g)!.every((u) => svg.includes(`id="${u.slice(5, -1)}"`))).toBe(true); // url(#…) の参照先が全部ある
  });
});

describe('manifest.webmanifest', () => {
  it('アプリの基本情報: 名前・日本語・単独ウィンドウ・テーマ色と背景色 (指定どおり)', () => {
    expect(manifest.name).toBe('Rhizochroma');
    expect(manifest.short_name).toBe('Rhizochroma');
    expect(manifest.lang).toBe('ja');
    expect(manifest.display).toBe('standalone');
    expect(manifest.theme_color).toBe('#EAF5FF');
    expect(manifest.background_color).toBe('#f6faff');
  });

  it('theme_color は、アプリの基調色 (styles.css の --surface-base) と同じ色。ブラウザの上部バーとアプリの面が、ずれて見えない', () => {
    const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf-8');
    const m = /--surface-base:\s*(\d+)\s+(\d+)\s+(\d+);/.exec(css);
    expect(m, '--surface-base の定義').not.toBeNull();
    const hex = '#' + [m![1], m![2], m![3]].map((v) => Number(v).toString(16).toUpperCase().padStart(2, '0')).join('');
    expect(hex).toBe('#EAF5FF');
    expect(manifest.theme_color.toUpperCase()).toBe(hex);
    expect(attr(/<meta[^>]*name="theme-color"[^>]*>/, 'content')!.toUpperCase()).toBe(hex);
  });

  it('start_url と scope は相対パス (GitHub Pages の /Rhizochroma/ 下でも、そのページ自身を指す)', () => {
    expect(manifest.start_url).toBe('./');
    expect(manifest.scope).toBe('./');
  });

  it('アイコンは相対パスで、実在し、宣言した寸法と一致する。192 / 512 の「any」と 512 の「maskable」がそろっている', () => {
    for (const ic of manifest.icons) {
      expect(ic.src, `${ic.src}: 絶対パス・URL にしない`).not.toMatch(/^(?:\/|[a-z][a-z0-9+.-]*:)/i);
      expect(existsSync(pub(ic.src)), `${ic.src} が public/ に無い`).toBe(true);
      if (ic.type === 'image/png') {
        const p = png(ic.src);
        expect(`${p.width}x${p.height}`, `${ic.src} の寸法`).toBe(ic.sizes);
      } else {
        expect(ic.type).toBe('image/svg+xml');
        expect(ic.sizes).toBe('any');
      }
    }
    const has = (sizes: string, purpose: string) => manifest.icons.some((i) => i.type === 'image/png' && i.sizes === sizes && (i.purpose ?? 'any') === purpose);
    expect(has('192x192', 'any')).toBe(true);
    expect(has('512x512', 'any')).toBe(true);
    expect(has('512x512', 'maskable')).toBe(true);
  });

  it('透過の使い分け: 「any」は角丸の透過 (RGBA)、「maskable」は全面塗りの不透明 (RGB。Android がマスクで切るため、透過だと黒く出る)', () => {
    for (const ic of manifest.icons.filter((i) => i.type === 'image/png')) {
      expect(png(ic.src).colorType, ic.src).toBe(ic.purpose === 'maskable' ? RGB : RGBA);
    }
  });
});

describe('index.html のアイコン・manifest の参照', () => {
  it('ファビコンは icon.svg (相対パス)。以前の仮のデータ URI のアイコンは残さない', () => {
    expect(attr(/<link[^>]*rel="icon"[^>]*>/, 'href')).toBe('./icon.svg');
    expect(attr(/<link[^>]*rel="icon"[^>]*>/, 'type')).toBe('image/svg+xml');
    expect(html).not.toContain('data:image/svg+xml');
  });

  it('apple-touch-icon は 180×180 の不透明 PNG (iOS が角丸にする。透過だと黒く出る)', () => {
    expect(attr(/<link[^>]*rel="apple-touch-icon"[^>]*>/, 'href')).toBe('./apple-touch-icon.png');
    const p = png('apple-touch-icon.png');
    expect([p.width, p.height]).toEqual([180, 180]);
    expect(p.colorType).toBe(RGB);
  });

  it('manifest を相対パスでリンクし、theme-color は manifest と同じ', () => {
    expect(attr(/<link[^>]*rel="manifest"[^>]*>/, 'href')).toBe('./manifest.webmanifest');
    expect(existsSync(pub('manifest.webmanifest'))).toBe(true);
    expect(attr(/<meta[^>]*name="theme-color"[^>]*>/, 'content')).toBe(manifest.theme_color);
  });

  it('アイコン・manifest のリンクに、サブパスで壊れる絶対パス (/…) を使わない', () => {
    for (const rel of ['icon', 'apple-touch-icon', 'manifest']) {
      const href = attr(new RegExp(`<link[^>]*rel="${rel}"[^>]*>`), 'href');
      expect(href, rel).not.toBeNull();
      expect(href, rel).toMatch(/^\.\//);
    }
  });
});

describe('README のロゴ', () => {
  it('タイトルの近くに、公式ロゴ (icon.svg) を相対パスで添える。画像は実在する', () => {
    const m = /<img[^>]*src="([^"]*icon\.svg)"[^>]*>/.exec(readme);
    expect(m, 'README にロゴの <img> が無い').not.toBeNull();
    expect(m![1]).toBe('apps/studio/public/icon.svg');
    expect(existsSync(new URL(`../../../${m![1]}`, import.meta.url))).toBe(true);
    expect(readme.indexOf(m![0])).toBeLessThan(readme.indexOf('## 概要')); // タイトル付近 (概要より前)
    expect(/alt="[^"]+"/.test(m![0])).toBe(true); // 代替テキスト
  });
});
