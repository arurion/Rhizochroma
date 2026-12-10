// @vitest-environment happy-dom
import { MemoryStorage } from '@rhizochroma/format';
import { parseFontBuffer } from '@rhizochroma/exporter';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountApp, type MountedApp } from './app';
import { StudioController } from './controller';
import { DEFAULT_PREFS, sanitizePrefs } from './prefs';

const raw = Array.from({ length: 21 }, (_, i) => ({ x: 200 + i * 20, y: 250, t: i * 10, p: 0.5 }));

describe('prefs: hinting', () => {
  it('既定はオフ・ppem 32。ppem は選択肢以外なら既定へ戻す', () => {
    expect(DEFAULT_PREFS.hinting).toBe(false);
    expect(DEFAULT_PREFS.hintingPpem).toBe(32);
    expect(sanitizePrefs({ hinting: true, hintingPpem: 24 })).toMatchObject({ hinting: true, hintingPpem: 24 });
    expect(sanitizePrefs({ hintingPpem: 20 }).hintingPpem).toBe(32);
    expect(sanitizePrefs({ hinting: 'yes' }).hinting).toBe(false);
  });
});

describe('書き出し: ヒンティングの配線', () => {
  const make = () => {
    const c = new StudioController({ presetStorage: new MemoryStorage(), prefsStorage: new MemoryStorage() });
    c.addGlyphs('あ');
    c.selectPreset(4); // Cobalt (均等幅)
    c.setBaseWidth(40); // canvasPx 1000 なので EM で厚さ 40。ppem 24 の格子 (42) へは +5% で上限内
    c.commitStroke(raw, 1000);
    return c;
  };
  const ys = (c: StudioController) => {
    const cmds = parseFontBuffer(c.exportOtf().buffer).charToGlyph('あ').path.commands as { type: string; y?: number }[];
    return [...new Set(cmds.flatMap((x) => (x.type === 'L' ? [x.y!] : [])))].sort((a, b) => a - b);
  };
  it('オフなら元の太さ、オン + ppem 24 なら格子 (42) の整数倍の太さになる', () => {
    const c = make();
    const plain = ys(c);
    expect(plain.length).toBeGreaterThanOrEqual(2);
    c.setPrefs({ hinting: true, hintingPpem: 24 });
    const h = ys(c);
    expect(h[0]! % 42).toBe(0);
    expect((h[h.length - 1]! - h[0]!) % 42).toBe(0);
  });
});

describe('設定UI: ヒンティング', () => {
  let mounted: MountedApp | null = null;
  let root: HTMLElement;
  let ctrl: StudioController;
  beforeEach(() => {
    document.body.innerHTML = '<div id="app"></div>';
    root = document.getElementById('app')!;
    ctrl = new StudioController({ presetStorage: new MemoryStorage(), prefsStorage: new MemoryStorage() });
    mounted = mountApp(root, ctrl);
  });
  afterEach(() => {
    mounted?.destroy();
    mounted = null;
  });
  const modal = () => root.querySelector<HTMLElement>('.modal:has(#settings-title)')!;
  const ppemBtn = (p: number) => modal().querySelector<HTMLButtonElement>(`button[aria-label="格子 ${p} ppem"]`)!;

  it('オフの間は ppem が無効 (配置は動かさない)。オンで選べて、押した値が保存される', () => {
    Array.from(root.querySelectorAll<HTMLButtonElement>('button.btn')).find((b) => b.textContent?.includes('詳細設定'))!.click(); // 開くと状態が同期される
    const sw = Array.from(modal().querySelectorAll<HTMLButtonElement>('button[role="switch"]')).find((b) => b.textContent?.includes('ヒンティング'))!;
    expect(sw.getAttribute('aria-checked')).toBe('false');
    expect(ppemBtn(32).disabled).toBe(true);
    expect(ppemBtn(32).getAttribute('aria-pressed')).toBe('true');
    sw.click();
    expect(ctrl.prefs.hinting).toBe(true);
    expect(ppemBtn(32).disabled).toBe(false);
    ppemBtn(48).click();
    expect(ctrl.prefs.hintingPpem).toBe(48);
    expect(ppemBtn(48).getAttribute('aria-pressed')).toBe('true');
    expect(ppemBtn(32).getAttribute('aria-pressed')).toBe('false');
  });
});
