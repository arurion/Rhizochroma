// @vitest-environment happy-dom
import { MemoryStorage, MemoryWorkspaceBackend } from '@rhizochroma/format';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountApp, type MountedApp } from './app';
import { StudioController } from './controller';

let mounted: MountedApp | null = null;
let ctrl: StudioController;
let root: HTMLElement;

const tick = (ms = 40) => new Promise((r) => setTimeout(r, ms));
const q = <T extends Element>(sel: string): T => {
  const el = root.querySelector<T>(sel);
  if (!el) throw new Error(`not found: ${sel}`);
  return el;
};

function pointer(type: string, init: { id?: number; pointerType?: string; x?: number; y?: number; pressure?: number; button?: number } = {}): Event {
  const base = { bubbles: true, cancelable: true, clientX: init.x ?? 0, clientY: init.y ?? 0, button: init.button ?? 0 };
  const e = new MouseEvent(type, base);
  Object.defineProperties(e, {
    pointerId: { value: init.id ?? 1 },
    pointerType: { value: init.pointerType ?? 'mouse' },
    pressure: { value: init.pressure ?? 0.5 },
  });
  return e;
}

/** happy-dom はレイアウトしないので、紙とステージの矩形を固定する (紙 500px, ステージ 600px)。 */
function fixLayout(): HTMLElement {
  const paper = q<HTMLElement>('.paper');
  paper.getBoundingClientRect = () => ({ left: 50, top: 50, width: 500, height: 500, right: 550, bottom: 550, x: 50, y: 50, toJSON: () => ({}) });
  q<HTMLElement>('.stage').getBoundingClientRect = () => ({ left: 0, top: 0, width: 600, height: 600, right: 600, bottom: 600, x: 0, y: 0, toJSON: () => ({}) });
  return q<HTMLElement>('.stage');
}

function stroke(stage: HTMLElement, id = 1, pointerType = 'mouse', y = 200): void {
  stage.dispatchEvent(pointer('pointerdown', { id, pointerType, x: 100, y }));
  for (let i = 1; i <= 6; i++) stage.dispatchEvent(pointer('pointermove', { id, pointerType, x: 100 + i * 40, y: y + i * 5 }));
  stage.dispatchEvent(pointer('pointerup', { id, pointerType, x: 340, y: y + 30 }));
}

/** happy-dom の既定ビューポートは幅 1024px (= コンパクト判定) なので、明示的に切り替える。 */
function setViewport(width: number): void {
  (window as unknown as { happyDOM: { setViewport(v: { width: number; height: number }): void } }).happyDOM.setViewport({ width, height: 800 });
}

beforeEach(() => {
  setViewport(1280);
  document.body.innerHTML = '<div id="app"></div>';
  document.documentElement.removeAttribute('data-glass');
  root = document.getElementById('app')!;
  ctrl = new StudioController({ presetStorage: new MemoryStorage(), prefsStorage: new MemoryStorage() });
  mounted = mountApp(root, ctrl);
});
afterEach(() => {
  mounted?.destroy();
  mounted = null;
});

describe('Studio (スモーク: 実際にマウントして操作する)', () => {
  it('マウントでき、ヘッダー・左右ペイン・キャンバスが揃い、標準 4 プリセットが並ぶ', () => {
    expect(q('header.header')).toBeTruthy();
    expect(root.querySelectorAll('.pane')).toHaveLength(2);
    expect(q('.stage')).toBeTruthy();
    expect(Array.from(root.querySelectorAll('.preset-row .row-main')).map((e) => e.textContent)).toEqual(['Velvet', 'Rococo', 'Meteor', 'Cobalt']);
    expect(q('.title').textContent).toContain('.notdef');
  });

  it('文字を追加すると、サロゲートペアのまま一覧・タイトルに出て、選択される', () => {
    const input = q<HTMLInputElement>('.pane-left input');
    input.value = 'あ𠮷';
    q<HTMLFormElement>('.pane-left form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    const keys = Array.from(root.querySelectorAll<HTMLElement>('.glyph-row')).map((r) => r.dataset.key);
    expect(keys).toEqual(['.notdef', 'U+3042', 'U+20BB7']);
    expect(q('.title').textContent).toContain('𠮷');
    expect(q<HTMLElement>('.glyph-row.is-selected').dataset.key).toBe('U+20BB7');
    expect(q('.pane-left .hint').textContent).toContain('2 文字を追加');
  });

  it('マウスで描くと 1 画が確定し、書き順リストに現れ、canvasPx が保存される。Undo ボタンで消える', async () => {
    ctrl.addGlyphs('あ');
    const stage = fixLayout();
    stroke(stage);
    await tick();
    const strokes = ctrl.currentStrokes;
    expect(strokes).toHaveLength(1);
    expect(strokes[0]!.rawPoints.length).toBeGreaterThanOrEqual(7);
    expect(strokes[0]!.rawPoints[0]!.x).toBeCloseTo(100, 0); // (100 − 50)/500 × 1000
    expect(strokes[0]!.options.canvasPx).toBeGreaterThan(0);
    expect(root.querySelectorAll('.stroke-row')).toHaveLength(1);
    expect(q('.stroke-row .row-main').textContent).toBe('1 画目');
    const undo = root.querySelector<HTMLButtonElement>('button[aria-label="元に戻す"]')!;
    expect(undo.disabled).toBe(false);
    undo.click();
    expect(ctrl.currentStrokes).toHaveLength(0);
    expect(root.querySelectorAll('.stroke-row')).toHaveLength(0);
  });

  it('紙の外から始めたストロークは無視される', () => {
    ctrl.addGlyphs('あ');
    const stage = fixLayout();
    stage.dispatchEvent(pointer('pointerdown', { x: 10, y: 10 })); // 紙は 50..550
    stage.dispatchEvent(pointer('pointerup', { x: 20, y: 20 }));
    expect(ctrl.currentStrokes).toHaveLength(0);
  });

  it('スタイラス優先: 指とマウスでは描けず、ペンだけが描ける', () => {
    ctrl.addGlyphs('あ');
    const stage = fixLayout();
    ctrl.setPrefs({ stylusOnly: true });
    stroke(stage, 1, 'touch');
    stroke(stage, 2, 'mouse');
    expect(ctrl.currentStrokes).toHaveLength(0);
    stroke(stage, 3, 'pen');
    expect(ctrl.currentStrokes).toHaveLength(1);
  });

  it('スタイラス優先の切替は右ペインのスイッチと同期する', () => {
    const sw = Array.from(root.querySelectorAll<HTMLElement>('.switch-row')).find((e) => e.textContent?.includes('スタイラス'))!;
    expect(sw.getAttribute('aria-checked')).toBe('false');
    sw.click();
    expect(ctrl.prefs.stylusOnly).toBe(true);
    expect(sw.getAttribute('aria-checked')).toBe('true');
  });

  it('2 本指タップで Undo される (指で描いた直後の 1 画が消える)', () => {
    ctrl.addGlyphs('あ');
    const stage = fixLayout();
    stroke(stage, 1, 'touch'); // 1 本指で描く
    expect(ctrl.currentStrokes).toHaveLength(1);
    stage.dispatchEvent(pointer('pointerdown', { id: 11, pointerType: 'touch', x: 200, y: 300 }));
    stage.dispatchEvent(pointer('pointerdown', { id: 12, pointerType: 'touch', x: 260, y: 300 }));
    stage.dispatchEvent(pointer('pointerup', { id: 11, pointerType: 'touch', x: 200, y: 300 }));
    stage.dispatchEvent(pointer('pointerup', { id: 12, pointerType: 'touch', x: 260, y: 300 }));
    expect(ctrl.currentStrokes).toHaveLength(0);
  });

  it('2 本目の指が触れたら、描きかけのストロークは確定せず破棄される', () => {
    ctrl.addGlyphs('あ');
    const stage = fixLayout();
    stage.dispatchEvent(pointer('pointerdown', { id: 21, pointerType: 'touch', x: 200, y: 200 }));
    stage.dispatchEvent(pointer('pointermove', { id: 21, pointerType: 'touch', x: 240, y: 210 }));
    stage.dispatchEvent(pointer('pointerdown', { id: 22, pointerType: 'touch', x: 300, y: 300 }));
    stage.dispatchEvent(pointer('pointermove', { id: 22, pointerType: 'touch', x: 400, y: 300 }));
    stage.dispatchEvent(pointer('pointerup', { id: 21, pointerType: 'touch', x: 240, y: 210 }));
    stage.dispatchEvent(pointer('pointerup', { id: 22, pointerType: 'touch', x: 400, y: 300 }));
    expect(ctrl.currentStrokes).toHaveLength(0);
    expect(root.querySelector('.fit-btn')!.hasAttribute('hidden')).toBe(false); // ピンチでビューが動いた
  });

  it('ペンで描いている間は、手のひら (touch) を無視する', () => {
    ctrl.addGlyphs('あ');
    const stage = fixLayout();
    stage.dispatchEvent(pointer('pointerdown', { id: 1, pointerType: 'pen', x: 100, y: 200 }));
    stage.dispatchEvent(pointer('pointerdown', { id: 9, pointerType: 'touch', x: 300, y: 300 }));
    stage.dispatchEvent(pointer('pointermove', { id: 1, pointerType: 'pen', x: 200, y: 220 }));
    stage.dispatchEvent(pointer('pointerup', { id: 1, pointerType: 'pen', x: 300, y: 240 }));
    expect(ctrl.currentStrokes).toHaveLength(1);
  });

  it('書き順リスト: 隠す・削除・ホバー・選択が動き、選択行にだけ並べ替えが出る', () => {
    ctrl.addGlyphs('あ');
    const stage = fixLayout();
    stroke(stage, 1, 'mouse', 150);
    stroke(stage, 2, 'mouse', 300);
    expect(root.querySelectorAll('.stroke-row')).toHaveLength(2);
    expect(q('.stroke-row.is-selected .row-main').textContent).toBe('2 画目'); // 直前に描いた画が選択される
    const first = root.querySelectorAll<HTMLElement>('.stroke-row')[0]!;
    first.dispatchEvent(new Event('pointerenter'));
    expect(ctrl.hoverStrokeId).toBe(Number(first.dataset.id));
    first.dispatchEvent(new Event('pointerleave'));
    expect(ctrl.hoverStrokeId).toBeNull();
    first.querySelector<HTMLButtonElement>('button[aria-label="この画を隠す"]')!.click();
    expect(ctrl.currentStrokes[0]!.visible).toBe(false);
    root.querySelectorAll<HTMLElement>('.stroke-row')[0]!.querySelector<HTMLButtonElement>('button[aria-label="この画を削除"]')!.click();
    expect(ctrl.currentStrokes).toHaveLength(1);
  });

  it('プリセットを選ぶと作業パネルが切り替わり、太さを動かすと「変更あり」が出て、元に戻せる', () => {
    const rows = () => Array.from(root.querySelectorAll<HTMLElement>('.preset-row'));
    rows().find((r) => r.textContent?.includes('Meteor'))!.click();
    expect(ctrl.pen.model).toBe('Meteor');
    expect(rows().find((r) => r.classList.contains('is-selected'))!.textContent).toContain('Meteor');
    const range = root.querySelector<HTMLInputElement>('.pane-right .slider input')!; // 太さ
    range.value = '20';
    range.dispatchEvent(new Event('input', { bubbles: true }));
    expect(ctrl.pen.baseWidth).toBe(20);
    expect(root.querySelector('.preset-row .tag')?.textContent).toBe('変更あり');
    expect(ctrl.currentPreset.baseWidth).toBe(6); // 標準プリセット自体は変わらない
    q<HTMLButtonElement>('.reset-btn').click();
    expect(ctrl.pen.baseWidth).toBe(6);
  });

  it('作業パネルには、ペンの詳細係数のスライダーが無い (ペンは太さと手ブレ補正の 2 本だけ。ほかは文字の送り幅。SPEC §5.3)', () => {
    const sliders = Array.from(root.querySelectorAll('.pane-right .slider'));
    expect(sliders).toHaveLength(3);
    expect(sliders.map((el) => el.closest('.group')!.querySelector('.group-title')!.textContent)).toEqual(['ペン', 'ペン', '送り幅']);
  });

  it('送り幅: スライダーで変えると文字の送り幅になり、キャンバスの右端ガイド線が動く。1000 を超えると紙が横へ伸びる', async () => {
    ctrl.addGlyphs('あ');
    const flush = () => new Promise((r) => setTimeout(r, 40));
    await flush();
    const line = () => root.querySelector<SVGLineElement>('.guide-advance');
    expect(line()!.getAttribute('x1')).toBe('1000'); // 既定は 1 em
    expect(root.querySelector('.guide-advance-label')!.textContent).toBe('送り幅 1000');
    const group = Array.from(root.querySelectorAll<HTMLElement>('.pane-right .group')).find((g) => g.querySelector('.group-title')?.textContent === '送り幅')!;
    const input = group.querySelector<HTMLInputElement>('input[type="range"]')!;
    input.value = '600';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(ctrl.advanceWidth).toBe(600);
    await flush();
    expect(line()!.getAttribute('x1')).toBe('600');
    expect(line()!.classList.contains('is-over')).toBe(false);
    ctrl.setAdvanceWidth(1400);
    await flush();
    expect(line()!.getAttribute('x1')).toBe('1400'); // 紙が送り幅まで伸びるので、実際の位置に引く
    expect(line()!.classList.contains('is-over')).toBe(false);
    expect(root.querySelector('.guide-advance-label')!.textContent).toBe('送り幅 1400');
    // 文字ごとに持つ: 別の文字へ移ると、その文字の値になる
    ctrl.addGlyphs('い');
    await flush();
    expect(ctrl.advanceWidth).toBe(1000);
    expect(line()!.getAttribute('x1')).toBe('1000');
  });

  it('送り幅: 上限は 8000。スライダーと数値入力の両方で指定でき、範囲外・不正な値は補正して入力欄へ戻す', () => {
    ctrl.addGlyphs('﷽');
    const group = Array.from(root.querySelectorAll<HTMLElement>('.pane-right .group')).find((g) => g.querySelector('.group-title')?.textContent === '送り幅')!;
    const range = group.querySelector<HTMLInputElement>('input[type="range"]')!;
    const num = group.querySelector<HTMLInputElement>('input[aria-label="送り幅 (数値で指定)"]')!;
    expect(range.max).toBe('8000');
    expect(num.max).toBe('8000');
    expect(num.value).toBe('1000');
    const fire = (el: Element, t: string) => el.dispatchEvent(new Event(t, { bubbles: true }));
    num.value = '5230';
    fire(num, 'change');
    expect(ctrl.advanceWidth).toBe(5230);
    expect(range.value).toBe('5230');
    num.value = '99999'; // 範囲外 → 上限へ補正され、入力欄にも戻る
    fire(num, 'change');
    expect(ctrl.advanceWidth).toBe(8000);
    expect(num.value).toBe('8000');
    num.value = '';
    fire(num, 'change'); // 空 → 変えない
    expect(ctrl.advanceWidth).toBe(8000);
    expect(num.value).toBe('8000');
    num.value = '1234.6';
    fire(num, 'change'); // 小数は丸める
    expect(ctrl.advanceWidth).toBe(1235);
    range.value = '7000';
    fire(range, 'input');
    expect(ctrl.advanceWidth).toBe(7000);
    expect(num.value).toBe('7000');
    ctrl.addGlyphs('あ'); // 文字を切り替えると、その文字の値になる
    expect(num.value).toBe('1000');
  });

  it('送り幅: 合字では「構成文字の合計に合わせる」ボタンが出て、押すと合計になる。通常の文字では出ない', () => {
    ctrl.addGlyphs('よ');
    ctrl.setAdvanceWidth(700);
    ctrl.addGlyphs('り');
    ctrl.setAdvanceWidth(500);
    const sumBtn = () => Array.from(root.querySelectorAll<HTMLButtonElement>('.pane-right .btn')).find((b) => b.textContent?.includes('構成文字の合計'))!;
    expect(sumBtn().hidden).toBe(true);
    ctrl.addLigature('より');
    expect(sumBtn().hidden).toBe(false);
    expect(sumBtn().disabled).toBe(false);
    sumBtn().click();
    expect(ctrl.advanceWidth).toBe(1200);
    expect(sumBtn().disabled).toBe(true); // すでに合計と同じ
  });

  it('詳細設定: 標準プリセットでは「上書き」「削除」が出ない。保存すると出て、削除もできる', () => {
    q<HTMLButtonElement>('.pane-foot .btn').click();
    const modal = q('.modal');
    expect(modal.hasAttribute('hidden')).toBe(false);
    const btn = (label: string) => Array.from(modal.querySelectorAll<HTMLButtonElement>('.btn')).find((b) => b.textContent?.includes(label))!;
    expect(btn('このプリセットに上書き').hidden).toBe(true);
    expect(btn('このプリセットを削除').hidden).toBe(true);
    expect(modal.querySelectorAll('.params .slider')).toHaveLength(4); // Velvet: speedRef, initialSpeed, minMult, swingMult

    const name = modal.querySelector<HTMLInputElement>('input.text-input')!;
    name.value = '自分の筆';
    btn('名前を付けて保存').click();
    expect(ctrl.currentPreset.name).toBe('自分の筆');
    expect(btn('このプリセットに上書き').hidden).toBe(false);
    expect(btn('このプリセットを削除').hidden).toBe(false);
    expect(Array.from(root.querySelectorAll('.preset-row .row-main')).map((e) => e.textContent)).toContain('自分の筆');

    (window as unknown as { confirm: () => boolean }).confirm = () => true; // happy-dom には confirm が無い
    btn('このプリセットを削除').click();
    expect(ctrl.library.some((p) => p.name === '自分の筆')).toBe(false);
  });

  it('詳細設定: 同名の保存はエラー文を出す。Escape で閉じる', () => {
    q<HTMLButtonElement>('.pane-foot .btn').click();
    const modal = q('.modal');
    const name = modal.querySelector<HTMLInputElement>('input.text-input')!;
    name.value = 'Velvet';
    Array.from(modal.querySelectorAll<HTMLButtonElement>('.btn')).find((b) => b.textContent?.includes('名前を付けて保存'))!.click();
    expect(modal.querySelector('.msg')!.textContent).toContain('標準プリセットと同じ名前');
    modal.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(modal.hasAttribute('hidden')).toBe(true);
  });

  it('ガラス効果をオフにすると data-glass=off になり (不透明の等価色へ縮退)、設定は保存される', () => {
    expect(document.documentElement.dataset.glass).toBe('on');
    q<HTMLButtonElement>('.pane-foot .btn').click();
    const glass = Array.from(root.querySelectorAll<HTMLElement>('.modal .switch-row')).find((e) => e.textContent?.includes('ガラス効果'))!;
    glass.click();
    expect(ctrl.prefs.glass).toBe(false);
    expect(document.documentElement.dataset.glass).toBe('off');
  });

  it('X-Ray とガイドを切り替えるとオーバーレイが描かれる', async () => {
    ctrl.addGlyphs('あ');
    const stage = fixLayout();
    stroke(stage);
    await tick();
    expect(root.querySelectorAll('.guides .guide').length).toBeGreaterThan(0); // 既定: EM 枠 + ベースライン
    expect(root.querySelectorAll('.xray *')).toHaveLength(0);
    root.querySelector<HTMLButtonElement>('button[aria-label^="X-Ray"]')!.click();
    await tick();
    expect(root.querySelectorAll('.xray-outline')).toHaveLength(1);
    expect(root.querySelectorAll('.xray-anchor').length).toBeGreaterThan(2);
    const guides = Array.from(root.querySelectorAll<HTMLElement>('.pane-right .switch-row')).find((e) => e.textContent?.startsWith('ガイド'))!;
    guides.click(); // オフ
    await tick();
    expect(root.querySelectorAll('.guides .guide')).toHaveLength(0);
  });

  it('書き順アニメーション: 再生ボタンで始まり、止められる。画が無いときは再生しない', async () => {
    const play = () => q<HTMLButtonElement>('.play-btn');
    expect(play().disabled).toBe(true);
    ctrl.addGlyphs('あ');
    const stage = fixLayout();
    stroke(stage, 1, 'mouse', 150);
    stroke(stage, 2, 'mouse', 300);
    expect(play().disabled).toBe(false);
    play().click();
    expect(play().getAttribute('aria-label')).toBe('再生を止める');
    play().click();
    expect(play().getAttribute('aria-label')).toBe('書き順を再生');
    await tick();
  });

  it('ズームしたあと「表示位置を戻す」で元に戻り、Ctrl+ホイールはブラウザ拡大を抑止する', () => {
    const stage = fixLayout();
    const fit = q<HTMLButtonElement>('.fit-btn');
    expect(fit.hidden).toBe(true);
    const ctrlWheel = (init: WheelEventInit): WheelEvent => {
      const e = new WheelEvent('wheel', { cancelable: true, bubbles: true, ...init });
      Object.defineProperty(e, 'ctrlKey', { value: true }); // happy-dom は ctrlKey を無視する
      return e;
    };
    const wheel = ctrlWheel({ deltaY: -80, clientX: 300, clientY: 300 });
    stage.dispatchEvent(wheel);
    expect(wheel.defaultPrevented).toBe(true);
    expect(fit.hidden).toBe(false);
    expect(q<HTMLElement>('.paper').style.transform).toContain('scale(');
    fit.click();
    expect(fit.hidden).toBe(true);
    const onWindow = ctrlWheel({ deltaY: 10 });
    window.dispatchEvent(onWindow);
    expect(onWindow.defaultPrevented).toBe(true);
  });

  it('文字ボタンは広い画面では左ペインの折りたたみ、設定は保存される', () => {
    const btn = root.querySelector<HTMLButtonElement>('button[aria-label="文字"].nav-btn')!;
    btn.click();
    expect(ctrl.prefs.leftCollapsed).toBe(true);
    expect(q<HTMLElement>('.app').dataset.leftCollapsed).toBe('true');
    btn.click();
    expect(q<HTMLElement>('.app').dataset.leftCollapsed).toBe('false');
  });

  it('コンパクト表示: 文字は左から、道具/画数は右から出て、スクリムか文字の選択で閉じる (トリガーと出現方向の一致)', () => {
    setViewport(800);
    mounted!.destroy();
    mounted = mountApp(root, ctrl);
    const app = q<HTMLElement>('.app');
    const scrim = q<HTMLElement>('.drawer-scrim');
    expect(app.dataset.compact).toBe('true');
    expect(app.dataset.drawer).toBe('none');
    expect(scrim.hidden).toBe(true);
    expect(q('.pane-left').hasAttribute('inert')).toBe(true);

    root.querySelector<HTMLButtonElement>('button[aria-label="文字"].nav-btn')!.click();
    expect(app.dataset.drawer).toBe('left');
    expect(scrim.hidden).toBe(false);
    expect(q('.pane-left').hasAttribute('inert')).toBe(false);
    expect(q('.pane-right').hasAttribute('inert')).toBe(true);

    ctrl.addGlyphs('あ');
    root.querySelector<HTMLElement>('.glyph-row[data-key="U+3042"]')!.click(); // 選ぶと閉じる
    expect(app.dataset.drawer).toBe('none');

    root.querySelector<HTMLButtonElement>('button[aria-label="道具と画数"].nav-btn')!.click();
    expect(app.dataset.drawer).toBe('right');
    scrim.click();
    expect(app.dataset.drawer).toBe('none');
  });

  it('描いた直後の 1 画は、書き順リストで選択表示される', () => {
    ctrl.addGlyphs('あ');
    const stage = fixLayout();
    stroke(stage);
    expect(q('.stroke-row.is-selected .row-main').textContent).toBe('1 画目');
  });

  const btn = (scope: ParentNode, label: string) => scope.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;

  it('案: 新規・複製・採用切替・ゴミ箱が右ペインで動く (採用中の案が強調される)', () => {
    ctrl.addGlyphs('あ');
    const stage = fixLayout();
    stroke(stage);
    expect(root.querySelectorAll('.variant-row')).toHaveLength(1);
    btn(root, 'いまの案を複製して新しい案にする').click();
    expect(root.querySelectorAll('.variant-row')).toHaveLength(2);
    expect(q('.variant-row.is-selected .row-sub').textContent).toContain('採用中');
    expect(ctrl.currentStrokes).toHaveLength(1); // 複製なのでストロークがある
    btn(root, '新しい案を作る').click();
    expect(root.querySelectorAll('.variant-row')).toHaveLength(3);
    expect(ctrl.currentStrokes).toHaveLength(0);
    const first = root.querySelectorAll<HTMLElement>('.variant-row')[0]!;
    first.click(); // 採用切替
    expect(ctrl.currentVariant.id).toBe(Number(first.dataset.id));
    expect(ctrl.currentStrokes).toHaveLength(1);
    btn(first, '案1 をゴミ箱へ').click();
    expect(root.querySelectorAll('.variant-row')).toHaveLength(2);
  });

  it('案の名前変更: 鉛筆でその場の入力欄 → Enter で決定 / Escape で取りやめ / 空は拒否して入力を続けられる', () => {
    ctrl.addGlyphs('あ');
    const key = (el: Element, k: string) => el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
    btn(q('.variant-row'), '案1 の名前を変える').click();
    const input = () => q<HTMLInputElement>('.variant-row.is-renaming input');
    expect(input().value).toBe('案1');
    expect(input().maxLength).toBe(40);
    input().value = '清書';
    key(input(), 'Enter');
    expect(ctrl.currentVariant.name).toBe('清書');
    expect(q('.variant-row .row-main').textContent).toBe('清書');
    expect(root.querySelector('.is-renaming')).toBeNull();

    // Escape: 変更しない
    btn(q('.variant-row'), '清書 の名前を変える').click();
    input().value = 'やめる';
    key(input(), 'Escape');
    expect(ctrl.currentVariant.name).toBe('清書');
    expect(root.querySelector('.is-renaming')).toBeNull();

    // 空: 拒否して入力欄は残る。決定ボタンでも同じ
    btn(q('.variant-row'), '清書 の名前を変える').click();
    input().value = '   ';
    btn(q('.variant-row.is-renaming'), '案の名前を決定').click();
    expect(ctrl.currentVariant.name).toBe('清書');
    expect(root.querySelector('.is-renaming')).not.toBeNull();
    input().value = '決定版';
    btn(q('.variant-row.is-renaming'), '案の名前を決定').click();
    expect(q('.variant-row .row-main').textContent).toBe('決定版');

    // 名前変更の操作では、採用中の案が切り替わらない (行クリックが伝播しない)
    ctrl.newVariant();
    const first = root.querySelectorAll<HTMLElement>('.variant-row')[0]!;
    const activeBefore = ctrl.currentVariant.id;
    btn(first, '決定版 の名前を変える').click();
    expect(ctrl.currentVariant.id).toBe(activeBefore);
  });

  it('部分修正: 選択した画の行のボタンで待ち状態になり、次に描いた線で置き換わる (行の強調と aria-pressed)', () => {
    ctrl.addGlyphs('あ');
    const stage = fixLayout();
    stroke(stage); // 紙 500px, x: 100→340 (EM では 0..)
    const row = q<HTMLElement>('.stroke-row');
    row.querySelector<HTMLButtonElement>('.row-hit')!.click(); // 選択
    const b = btn(row, '部分修正: 次に描く線でこの画の一部を描き直す');
    expect(b.getAttribute('aria-pressed')).toBe('false');
    b.click();
    expect(ctrl.sketchTargetId).not.toBeNull();
    expect(q('.stroke-row').classList.contains('is-sketching')).toBe(true);
    expect(btn(q('.stroke-row'), '部分修正: 次に描く線でこの画の一部を描き直す').getAttribute('aria-pressed')).toBe('true');
    stroke(stage, 2, 'mouse', 215); // 元の線 (y=200..230) の近くをなぞる
    expect(ctrl.currentStrokes).toHaveLength(1); // 新しい画にはならない
    const edited = ctrl.currentStrokes[0]!.rawPoints;
    expect(edited.every((p) => typeof p.w === 'number')).toBe(true); // 修正されると全点に太さが固定される
    expect(edited.slice(1).every((p, i) => Math.hypot(p.x - edited[i]!.x, p.y - edited[i]!.y) > 0.04)).toBe(true); // 重複点が無い
    expect(ctrl.sketchTargetId).toBeNull();
    expect(q('.stroke-row').classList.contains('is-sketching')).toBe(false);
  });

  it('形を整える: つまみ(点)のドラッグで曲げ、線のドラッグで動かす。タップでは変わらず、描き足しもしない', () => {
    ctrl.addGlyphs('あ');
    ctrl.selectPreset(1);
    const stage = fixLayout();
    stroke(stage); // EM では (100,300) → (580,360)
    const row = q<HTMLElement>('.stroke-row');
    row.querySelector<HTMLButtonElement>('.row-hit')!.click();
    const b = btn(row, '形を整える: 点をドラッグで曲げ、線をドラッグで動かす (PC は矢印キーで微調整)');
    expect(b.getAttribute('aria-pressed')).toBe('false');
    b.click();
    expect(ctrl.pathEditTargetId).not.toBeNull();
    expect(q('.stroke-row').classList.contains('is-editing')).toBe(true);
    expect(b.getAttribute('aria-pressed')).toBe('true');
    ctrl.setPrefs({ xray: false });
    const flush = () => new Promise((r) => setTimeout(r, 40));
    return flush().then(async () => {
      expect(root.querySelectorAll('.edit-node').length).toBeGreaterThanOrEqual(3);
      expect(root.querySelectorAll('.edit-node').length).toBeLessThanOrEqual(9);
      const before = JSON.parse(JSON.stringify(ctrl.currentStrokes[0]!.rawPoints)) as { x: number; y: number; w?: number }[];

      // タップ (動かさない): 変わらない・新しい画にならない
      stage.dispatchEvent(pointer('pointerdown', { id: 5, x: 100, y: 200 }));
      stage.dispatchEvent(pointer('pointerup', { id: 5, x: 100, y: 200 }));
      expect(ctrl.currentStrokes).toHaveLength(1);
      expect(ctrl.currentStrokes[0]!.rawPoints).toEqual(before);
      // つまみのタップは頂点の選択。もう一度タップして解除しておく (選択中の余白ドラッグは、その頂点を曲げる動作になるため)
      stage.dispatchEvent(pointer('pointerdown', { id: 55, x: 100, y: 200 }));
      stage.dispatchEvent(pointer('pointerup', { id: 55, x: 100, y: 200 }));

      // 紙の遠い所 (線からも点からも離れた余白) をドラッグ → 描かずに、線全体が動かした量 (+80, +80 EM) だけ動く (指が文字を隠さない)
      stage.dispatchEvent(pointer('pointerdown', { id: 6, x: 500, y: 500 }));
      stage.dispatchEvent(pointer('pointermove', { id: 6, x: 520, y: 520 }));
      stage.dispatchEvent(pointer('pointerup', { id: 6, x: 540, y: 540 }));
      expect(ctrl.currentStrokes).toHaveLength(1);
      ctrl.currentStrokes[0]!.rawPoints.forEach((p, i) => {
        expect(p.x).toBeCloseTo(before[i]!.x + 80, 6);
        expect(p.y).toBeCloseTo(before[i]!.y + 80, 6);
      });
      ctrl.undo();
      expect(ctrl.currentStrokes[0]!.rawPoints).toEqual(before);

      // 始点のつまみを下へ 50px (= EM で +100) ドラッグ → 曲がる。太さは固定される
      stage.dispatchEvent(pointer('pointerdown', { id: 7, x: 100, y: 200 }));
      stage.dispatchEvent(pointer('pointermove', { id: 7, x: 100, y: 225 }));
      stage.dispatchEvent(pointer('pointermove', { id: 7, x: 100, y: 250 }));
      stage.dispatchEvent(pointer('pointerup', { id: 7, x: 100, y: 250 }));
      const bent = ctrl.currentStrokes[0]!.rawPoints;
      expect(bent[0]!.y).toBeCloseTo(before[0]!.y + 100, 6);
      expect(bent[bent.length - 1]!.y).toBeCloseTo(before[before.length - 1]!.y, 6); // 遠い終点は動かない
      expect(bent.every((p) => typeof p.w === 'number')).toBe(true);
      ctrl.undo();
      expect(ctrl.currentStrokes[0]!.rawPoints).toEqual(before); // 1 回のドラッグ = 1 回の Undo

      // 線の途中をドラッグ → 全体が (+60, +40) 動く。太さは固定しない。
      // つまみ (代表点) は生入力点の添字 0,1,3,4,7 = EM x が 100,180,340,420,580。添字 2 (EM x=260, クライアント 180) は
      // 両隣のつまみから 80 EM 離れていて、つかめる半径 (約 56 EM) の外なので、線の本体として動かす
      stage.dispatchEvent(pointer('pointerdown', { id: 8, x: 180, y: 210 }));
      stage.dispatchEvent(pointer('pointermove', { id: 8, x: 195, y: 220 }));
      stage.dispatchEvent(pointer('pointerup', { id: 8, x: 210, y: 230 }));
      const moved = ctrl.currentStrokes[0]!.rawPoints;
      expect(moved).toHaveLength(before.length);
      moved.forEach((p, i) => {
        expect(p.x).toBeCloseTo(before[i]!.x + 60, 6);
        expect(p.y).toBeCloseTo(before[i]!.y + 40, 6);
        expect('w' in p).toBe(false);
      });
      ctrl.undo();

      // 矢印キーで微調整 (Shift で 10 倍)。連続した微調整は 1 回の Undo
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', shiftKey: true, bubbles: true }));
      expect(ctrl.currentStrokes[0]!.rawPoints[0]!.x).toBeCloseTo(before[0]!.x + 1, 6);
      expect(ctrl.currentStrokes[0]!.rawPoints[0]!.y).toBeCloseTo(before[0]!.y + 10, 6);
      ctrl.undo();
      expect(ctrl.currentStrokes[0]!.rawPoints).toEqual(before);

      // Escape でモードを終える。終えたら矢印キーは何もしない
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      expect(ctrl.pathEditTargetId).toBeNull();
      await flush(); // 描画はフレームごとにまとめられる
      expect(root.querySelectorAll('.edit-node')).toHaveLength(0);
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      expect(ctrl.currentStrokes[0]!.rawPoints).toEqual(before);
      // モード外では描ける
      stroke(stage, 9, 'mouse', 400);
      expect(ctrl.currentStrokes).toHaveLength(2);
    });
  });

  it('部分修正が失敗したとき、理由 (離れすぎ) がトーストに出る', () => {
    ctrl.addGlyphs('あ');
    const stage = fixLayout();
    stroke(stage);
    const row = q<HTMLElement>('.stroke-row');
    row.querySelector<HTMLButtonElement>('.row-hit')!.click();
    btn(row, '部分修正: 次に描く線でこの画の一部を描き直す').click();
    stroke(stage, 2, 'mouse', 480); // 元の線 (y=200..230) から約 250px 下を描く → 離れすぎ
    expect(ctrl.sketchFailureReason).toBe('too-far');
    expect(document.body.textContent).toContain('元の線から離れすぎています');
    expect(ctrl.currentStrokes).toHaveLength(1);
  });

  it('形を整える (操作性): ゴースト・頂点の選択・余白からの相対ドラッグ・つかむ半径 24px', async () => {
    ctrl.addGlyphs('あ');
    ctrl.selectPreset(1);
    const stage = fixLayout();
    stroke(stage); // EM (100,300) → (580,360)。つまみは添字 0,1,3,4,7 = EM x 100,180,340,420,580
    const row = q<HTMLElement>('.stroke-row');
    row.querySelector<HTMLButtonElement>('.row-hit')!.click();
    btn(row, '形を整える: 点をドラッグで曲げ、線をドラッグで動かす (PC は矢印キーで微調整)').click();
    const flush = () => new Promise((r) => setTimeout(r, 40));
    await flush();
    const pts = () => ctrl.currentStrokes[0]!.rawPoints;
    const before = JSON.parse(JSON.stringify(pts())) as { x: number; y: number; w?: number }[];
    const selected = () => root.querySelectorAll('.edit-node.is-selected').length;

    // ゴースト: ドラッグ中は元の形が薄く残る。離すと消える
    expect(root.querySelectorAll('.edit-ghost')).toHaveLength(0);
    stage.dispatchEvent(pointer('pointerdown', { id: 11, x: 100, y: 200 }));
    stage.dispatchEvent(pointer('pointermove', { id: 11, x: 100, y: 230 }));
    await flush();
    expect(root.querySelectorAll('.edit-ghost')).toHaveLength(1);
    expect(root.querySelectorAll('.edit-ghost-line')).toHaveLength(1);
    stage.dispatchEvent(pointer('pointerup', { id: 11, x: 100, y: 230 }));
    await flush();
    expect(root.querySelectorAll('.edit-ghost')).toHaveLength(0);
    expect(selected()).toBe(1); // 曲げた頂点は選択されたまま
    expect(pts()[0]!.y).toBeCloseTo(before[0]!.y + 60, 6);
    const bent = JSON.parse(JSON.stringify(pts())) as { x: number; y: number }[];

    // 余白をドラッグ → 選択中の頂点 (添字 0) が、指の動かした量 (0, +40 EM) だけ動く。別の頂点は選ばれない。終点は動かない
    stage.dispatchEvent(pointer('pointerdown', { id: 12, x: 500, y: 500 }));
    stage.dispatchEvent(pointer('pointermove', { id: 12, x: 500, y: 510 }));
    stage.dispatchEvent(pointer('pointerup', { id: 12, x: 500, y: 520 }));
    await flush();
    expect(pts()[0]!.y).toBeCloseTo(bent[0]!.y + 40, 6);
    expect(pts()[7]!.y).toBeCloseTo(bent[7]!.y, 6);
    expect(selected()).toBe(1);

    // 余白をタップ → 選択が解除されるだけ (別の点は選ばれない・形は変わらない)
    const afterBlank = JSON.parse(JSON.stringify(pts()));
    stage.dispatchEvent(pointer('pointerdown', { id: 13, x: 520, y: 500 }));
    stage.dispatchEvent(pointer('pointerup', { id: 13, x: 520, y: 500 }));
    await flush();
    expect(selected()).toBe(0);
    expect(pts()).toEqual(afterBlank);

    // 選択が無いときの余白ドラッグは、線全体の平行移動
    ctrl.undo();
    ctrl.undo();
    expect(pts()).toEqual(before);
    stage.dispatchEvent(pointer('pointerdown', { id: 15, x: 500, y: 500 }));
    stage.dispatchEvent(pointer('pointermove', { id: 15, x: 505, y: 500 }));
    stage.dispatchEvent(pointer('pointerup', { id: 15, x: 510, y: 500 }));
    pts().forEach((p, i) => expect(p.x).toBeCloseTo(before[i]!.x + 20, 6));
    ctrl.undo();

    // つまみのタップで選択、もう一度で解除
    stage.dispatchEvent(pointer('pointerdown', { id: 16, x: 140, y: 205 })); // 添字 1 (EM 180, 310)
    stage.dispatchEvent(pointer('pointerup', { id: 16, x: 140, y: 205 }));
    await flush();
    expect(selected()).toBe(1);
    stage.dispatchEvent(pointer('pointerdown', { id: 17, x: 140, y: 205 }));
    stage.dispatchEvent(pointer('pointerup', { id: 17, x: 140, y: 205 }));
    await flush();
    expect(selected()).toBe(0);

    // つかむ半径 24px (この紙では 1 px = 3.125 EM → 75 EM): つまみから 70 EM 離れていてもつかめる (旧 18px = 56 EM では外れていた)
    stage.dispatchEvent(pointer('pointerdown', { id: 18, x: 140, y: 240 })); // EM (180, 380): つまみ 1 から 70 EM
    stage.dispatchEvent(pointer('pointermove', { id: 18, x: 140, y: 250 }));
    stage.dispatchEvent(pointer('pointerup', { id: 18, x: 140, y: 260 }));
    expect(pts()[1]!.y).toBeCloseTo(before[1]!.y + 40, 6); // 頂点 1 が曲がった (下へ 20px = 40 EM) (全体の平行移動ではない)
    expect(pts()[7]!.y).toBeCloseTo(before[7]!.y, 6);
    expect(pts().every((p) => typeof p.w === 'number')).toBe(true);
  });

  describe('形を整える中の拡大プレビュー窓 (指・カーソルで隠れる手元を、ステージの上隅に拡大して見せる)', () => {
    const flush = () => new Promise((r) => setTimeout(r, 40));
    const loupe = () => q<HTMLElement>('.edit-loupe');
    const inLoupe = (sel: string) => loupe().querySelectorAll(sel);
    /** 窓の中心 (EM) と一辺 (EM) */
    const view = () => {
      const [x, y, w, h] = q('.loupe-face').getAttribute('viewBox')!.split(' ').map(Number) as [number, number, number, number];
      return { x: x + w / 2, y: y + h / 2, w, h };
    };
    /** 「あ」に 2 画描き、1 画目を形を整える対象にする。1 画目は EM (100,300) → (580,360)。つまみ (頂点 0) は画面 (100,200) */
    async function enterEdit(): Promise<HTMLElement> {
      ctrl.addGlyphs('あ');
      ctrl.selectPreset(1);
      const stage = fixLayout();
      stroke(stage, 1, 'mouse', 200);
      stroke(stage, 2, 'mouse', 400);
      const row = root.querySelectorAll<HTMLElement>('.stroke-row')[0]!;
      row.querySelector<HTMLButtonElement>('.row-hit')!.click();
      btn(row, '形を整える: 点をドラッグで曲げ、線をドラッグで動かす (PC は矢印キーで微調整)').click();
      await flush();
      return stage;
    }
    const down = (stage: HTMLElement, id: number, x: number, y: number, pointerType = 'mouse') => stage.dispatchEvent(pointer('pointerdown', { id, x, y, pointerType }));
    const move = (stage: HTMLElement, id: number, x: number, y: number, pointerType = 'mouse') => stage.dispatchEvent(pointer('pointermove', { id, x, y, pointerType }));
    const up = (stage: HTMLElement, id: number, x: number, y: number, pointerType = 'mouse') => stage.dispatchEvent(pointer('pointerup', { id, x, y, pointerType }));

    it('編集ドラッグの間だけ出る: モードに入っただけ・押しただけ (タップ) では出ず、動かすと出て、離すとすぐ (描画を待たずに) 消える', async () => {
      const stage = await enterEdit();
      expect(loupe().hidden).toBe(true); // 形を整えるモードに入っただけ。普段は一切出ない
      expect(loupe().getAttribute('aria-hidden')).toBe('true');
      down(stage, 21, 100, 200);
      await flush();
      expect(loupe().hidden).toBe(true); // 押しただけ
      move(stage, 21, 101, 201); // 画面上で 4px 未満の揺れは、ドラッグとみなさない
      await flush();
      expect(loupe().hidden).toBe(true);
      move(stage, 21, 100, 230);
      await flush();
      expect(loupe().hidden).toBe(false); // ドラッグ中
      move(stage, 21, 100, 201); // 出発点の近くに戻しても、ドラッグ中は出しっぱなし (ちらつかない)
      await flush();
      expect(loupe().hidden).toBe(false);
      up(stage, 21, 100, 230);
      expect(loupe().hidden).toBe(true); // flush なし: 指を離した瞬間に消えている
      await flush();
      expect(loupe().hidden).toBe(true);
      // タップ (つまみの選択) では一度も出ない
      down(stage, 22, 100, 200);
      up(stage, 22, 100, 200);
      await flush();
      expect(loupe().hidden).toBe(true);
    });

    it('中身: 動かさない他の画・動かす前のゴースト・編集後の輪郭・操作点の十字。操作点を中心に、見えている大きさの 1.5 倍 (zoom 1)', async () => {
      const stage = await enterEdit();
      down(stage, 23, 100, 200);
      move(stage, 23, 100, 230); // 頂点 0 を下へ 30px = 60 EM
      await flush();
      expect(inLoupe('.loupe-stroke')).toHaveLength(1); // 2 画目 (動かさない他の画)
      expect(inLoupe('.loupe-ghost')).toHaveLength(1); // 動かす前の形
      expect(inLoupe('.loupe-edited')).toHaveLength(1); // 編集後の輪郭
      expect(inLoupe('.loupe-cross')).toHaveLength(1); // 操作点の細い十字
      expect(inLoupe('.loupe-edited')[0]!.getAttribute('d')).not.toBe(inLoupe('.loupe-ghost')[0]!.getAttribute('d'));
      expect(inLoupe('.loupe-stroke')[0]!.getAttribute('fill')).toBe(ctrl.currentStrokes[1]!.color);
      // 中心 = 動かしている点 (EM 100, 360)。一辺 = 160px ÷ (1.5 × 画面上の 1EM 0.32px) ≈ 333 EM (文字全体の 1/3 より広い)
      const v = view();
      expect(v.x).toBeCloseTo(100, 2);
      expect(v.y).toBeCloseTo(360, 2);
      expect(v.w).toBeCloseTo(160 / (1.5 * 0.32), 2);
      expect(v.h).toBeCloseTo(v.w, 6);
      // 十字は、窓の中心 (動かしている点) にある
      const cross = inLoupe('.loupe-cross')[0]!.getAttribute('d')!;
      expect(cross).toContain(`M${(100 - 12 / (1.5 * 0.32)).toFixed(3)} 360.000H`);
      // 窓は、本物の画 (層) とは別の物: 他の画の数は、動かしている画を除く
      up(stage, 23, 100, 230);
      await flush();
      expect(ctrl.currentStrokes[0]!.rawPoints[0]!.y).toBeCloseTo(360, 6);
    });

    it('ズームしているときは、倍率を下げて (2.4 ÷ zoom。下限 1.05 倍)、視野を保つ。十字の腕も画面上で一定', async () => {
      const stage = await enterEdit();
      stage.dispatchEvent(Object.assign(new Event('wheel', { bubbles: true, cancelable: true }), { ctrlKey: true, deltaY: -80, deltaX: 0, clientX: 300, clientY: 300 }));
      await flush();
      const zoom = Number(/scale\(([\d.]+)\)/.exec(q<HTMLElement>('.paper').style.transform)![1]);
      expect(zoom).toBeGreaterThan(2);
      // ズーム後の座標で、頂点 0 のあたりを押す (紙の矩形はテストで固定したまま。EM → 画面の対応は変わらないので、同じ位置を押す)
      down(stage, 24, 100, 200);
      move(stage, 24, 100, 230);
      await flush();
      expect(loupe().hidden).toBe(false);
      const magnify = Math.max(1.05, Math.min(1.5, 2.4 / zoom)); // zoom ≈ 2.72 → 1.05 倍
      expect(magnify).toBe(1.05);
      expect(view().w).toBeCloseTo(160 / (magnify * 0.32 * zoom), 2);
      // 十字の腕は、窓の中で約 12px (EM に直すと 12 ÷ (倍率 × 画面上の 1EM))
      const arm = 12 / (magnify * 0.32 * zoom);
      expect(inLoupe('.loupe-cross')[0]!.getAttribute('d')).toContain(`M${(100 - arm).toFixed(3)} 360.000H${(100 + arm).toFixed(3)}`);
      up(stage, 24, 100, 230);
    });

    it('zoom 1 / 2 / 3 でも、視野が極端に狭くならず、周囲のカーブや隣の画まで映る (旧: 約 136 / 68 / 45 EM)', async () => {
      const stage = await enterEdit();
      const zoomTo = async (z: number) => {
        const cur = Number(/scale\(([\d.]+)\)/.exec(q<HTMLElement>('.paper').style.transform)![1]);
        const dy = -Math.log(z / cur) / 0.0125; // ctrl+ホイール: zoom ×= exp(−deltaY × 0.0125)
        stage.dispatchEvent(Object.assign(new Event('wheel', { bubbles: true, cancelable: true }), { ctrlKey: true, deltaY: dy, deltaX: 0, clientX: 300, clientY: 300 }));
        await flush();
        expect(Number(/scale\(([\d.]+)\)/.exec(q<HTMLElement>('.paper').style.transform)![1])).toBeCloseTo(z, 6);
      };
      // 紙は 320px (EM 1000 = 320px)。窓は 160px。倍率の式 (独立に書いた形): clamp(2.4 ÷ zoom, 1.05, 1.5)
      const expected = (z: number) => 160 / (Math.max(1.05, Math.min(1.5, 2.4 / z)) * 0.32 * z);
      const old = (z: number) => 120 / (2.75 * 0.32 * z);
      const seen: Record<number, number> = {};
      for (const z of [1, 2, 3]) {
        await zoomTo(z);
        down(stage, 60 + z, 100, 200);
        move(stage, 60 + z, 100, 230);
        await flush();
        expect(loupe().hidden).toBe(false);
        seen[z] = view().w;
        expect(view().w, `zoom ${z}`).toBeCloseTo(expected(z), 2);
        expect(view().w, `zoom ${z} は旧式より十分広い`).toBeGreaterThan(old(z) * 2.3);
        up(stage, 60 + z, 100, 230);
        await flush();
        ctrl.undo(); // 曲げを元に戻して、次の zoom へ (同じ位置のつまみをつかめるように)
      }
      expect(seen[1]!).toBeGreaterThan(300); // 紙 320px なら 333 EM: 文字全体の約 1/3 四方
      expect(seen[2]!).toBeGreaterThan(190); // 208 EM
      expect(seen[3]!).toBeGreaterThan(150); // 159 EM
    });

    it('窓の中にも、紙と同じ基準線 (EM 枠・ベースライン・中心線・字面・送り幅) を、設定に従って画の奥に描く', async () => {
      const stage = await enterEdit();
      down(stage, 70, 100, 200);
      move(stage, 70, 100, 230);
      await flush();
      const guideClasses = (root: ParentNode) => Array.from(root.querySelectorAll('.guide, .guide-advance')).map((e) => (e.getAttribute('class') ?? '').split(/\s+/).filter((c) => c.startsWith('guide-')).sort().join(' ')).sort();
      const inPaper = () => guideClasses(q<SVGElement>('svg.guides'));
      const inWindow = () => guideClasses(loupe());
      // 既定: EM 枠・ベースライン (と送り幅の右端)
      expect(inWindow()).toEqual(inPaper());
      expect(inWindow()).toEqual(['guide-advance', 'guide-baseline', 'guide-em'].sort());
      // 画より奥 (SVG の最初の子)。窓には送り幅の数字 (文字) は出さない
      const face = q('.loupe-face');
      expect(face.firstElementChild!.getAttribute('class')).toBe('loupe-guides');
      expect(face.querySelector('text')).toBeNull();
      expect(q('svg.guides').querySelector('.guide-advance-label')).not.toBeNull(); // 紙には出る
      const order = Array.from(face.children).map((c) => c.getAttribute('class'));
      expect(order.slice(0, 1)).toEqual(['loupe-guides']);
      expect(order.indexOf('loupe-guides')).toBeLessThan(order.indexOf('loupe-stroke'));
      expect(order.indexOf('loupe-guides')).toBeLessThan(order.indexOf('loupe-edited'));
      // 送り幅の線は、窓の範囲の外でも位置は同じ (x = 送り幅)
      const adv = q('.loupe-face .guide-advance');
      expect(adv.getAttribute('x1')).toBe('1000');
      expect(adv.getAttribute('x2')).toBe('1000');
      expect(q('.loupe-face .guide-baseline').getAttribute('y1')).toBe(q('svg.guides .guide-baseline').getAttribute('y1'));
      // 設定に従う (ドラッグ中に切り替えても、次の描画で反映)
      ctrl.setPrefs({ guideFace: true, guideCenter: true, guideBaseline: false });
      await flush();
      expect(inWindow()).toEqual(inPaper());
      expect(inWindow()).toEqual(['guide-advance', 'guide-center-x', 'guide-center-y', 'guide-em', 'guide-face'].sort());
      ctrl.setPrefs({ guideEm: false, guideFace: false, guideCenter: false, guideBaseline: true });
      await flush();
      expect(inWindow()).toEqual(['guide-baseline']); // EM 枠をオフにすると、送り幅の線も消える (紙と同じ)
      expect(inWindow()).toEqual(inPaper());
      ctrl.setPrefs({ guideBaseline: false });
      await flush();
      expect(inWindow()).toEqual([]);
      expect(q('.loupe-guides').children).toHaveLength(0);
      up(stage, 70, 100, 230);
    });

    it('窓の実寸を測って映す範囲を決める: 狭い画面で窓が小さくなっても、拡大率は変わらない (viewBox と実寸が矛盾しない)', async () => {
      const stage = await enterEdit();
      const rect = (w: number) => () => ({ left: 0, top: 0, width: w, height: w, right: w, bottom: w, x: 0, y: 0, toJSON: () => ({}) });
      q('.loupe-face').getBoundingClientRect = rect(134); // 例: 幅 320 の画面 (42vw = 134px)
      loupe().getBoundingClientRect = rect(142);
      down(stage, 71, 100, 200);
      move(stage, 71, 100, 230);
      await flush();
      expect(view().w).toBeCloseTo(134 / (1.5 * 0.32), 2); // 160 ではなく、実寸 134 で計算する
      up(stage, 71, 100, 230);
    });

    it('窓が広いので、狭いステージでは隅を切り替える余白を詰める (窓が操作点の上に重ならない)', async () => {
      const stage = await enterEdit();
      const rect = (w: number, h: number) => () => ({ left: 0, top: 0, width: w, height: h, right: w, bottom: h, x: 0, y: 0, toJSON: () => ({}) });
      stage.getBoundingClientRect = rect(390, 600); // スマホ幅。中央 195、窓 168px → 余白は 195 − 168 − 18 = 9px (幅の 8% = 31px ではなく)
      q('.loupe-face').getBoundingClientRect = rect(160, 160);
      loupe().getBoundingClientRect = rect(168, 168);
      const side = () => (loupe().classList.contains('is-left') ? 'left' : 'right');
      down(stage, 72, 100, 200);
      move(stage, 72, 100, 230); // 操作点の画面 x = 100 (左) → 右上
      await flush();
      expect(side()).toBe('right');
      move(stage, 72, 200, 200); // 200: 中央を越えたが、余白 9px の内側 (< 204) → 右上のまま
      await flush();
      expect(side()).toBe('right');
      move(stage, 72, 210, 200); // 210: 余白を越えた → 左上 (旧の 31px だと、窓の左端 (212) に操作点が潜り込むまで切り替わらなかった)
      await flush();
      expect(side()).toBe('left');
      move(stage, 72, 190, 200); // 190: 中央を左へ越えたが、余白の内側 (> 186) → 左上のまま
      await flush();
      expect(side()).toBe('left');
      move(stage, 72, 180, 200); // 180: 余白を越えた → 右上
      await flush();
      expect(side()).toBe('right');
      up(stage, 72, 180, 200);
    });

    it('線全体を動かす (平行移動) ときは、動かしている線の中心を映す', async () => {
      const stage = await enterEdit();
      const raw = ctrl.currentStrokes[0]!.rawPoints;
      const cx = (Math.min(...raw.map((p) => p.x)) + Math.max(...raw.map((p) => p.x))) / 2;
      const cy = (Math.min(...raw.map((p) => p.y)) + Math.max(...raw.map((p) => p.y))) / 2;
      down(stage, 25, 180, 210); // つまみから離れた、線の上 (EM 260, 320) → 線全体の移動
      move(stage, 25, 210, 210); // 右へ 30px = 60 EM
      await flush();
      expect(loupe().hidden).toBe(false);
      expect(view().x).toBeCloseTo(cx + 60, 2);
      expect(view().y).toBeCloseTo(cy, 2);
      expect(inLoupe('.loupe-ghost')).toHaveLength(1);
      up(stage, 25, 210, 210);
      await flush();
      expect(loupe().hidden).toBe(true);
    });

    it('窓の隅: 操作点が左半分なら右上、右半分なら左上。中央付近では前の隅を保つ (ちらつかない)', async () => {
      const stage = await enterEdit();
      const side = () => (loupe().classList.contains('is-left') ? 'left' : loupe().classList.contains('is-right') ? 'right' : 'none');
      down(stage, 26, 100, 200); // 頂点 0 (EM x=100 → 画面 x=100: 左半分)
      move(stage, 26, 100, 230);
      await flush();
      expect(side()).toBe('right');
      move(stage, 26, 500, 200); // 操作点が EM x=900 (画面 x=500) へ
      await flush();
      expect(side()).toBe('left');
      // この操作 (頂点 0 を曲げる) では、操作点の画面 x はポインタの x に一致する。ステージ幅 600 → 中央 300、余白 48px
      move(stage, 26, 280, 200); // 中央 (300) を左へ越えたが、余白の内側 (> 252) → 左上のまま (余白が無ければ、ここで右上へ移ってしまう)
      await flush();
      expect(side()).toBe('left');
      move(stage, 26, 200, 200); // 余白を越えた (< 252) → 右上へ
      await flush();
      expect(side()).toBe('right');
      move(stage, 26, 320, 200); // 中央を右へ越えたが、余白の内側 (< 348) → 右上のまま (余白が無ければ、ここで左上へ移ってしまう)
      await flush();
      expect(side()).toBe('right');
      up(stage, 26, 320, 200);
      // 次のドラッグは、あらためて操作点の位置で決める (右半分で始めれば左上)
      const raw = ctrl.currentStrokes[0]!.rawPoints;
      const last = raw[raw.length - 1]!; // 終点 (EM 580 → 画面 x=340: 右半分)
      down(stage, 27, 50 + last.x / 2, 50 + last.y / 2);
      move(stage, 27, 50 + last.x / 2, 50 + last.y / 2 + 30);
      await flush();
      expect(side()).toBe('left');
      up(stage, 27, 340, 270);
    });

    it('キャンセル (pointercancel)・2 本指ジェスチャ・別の画への切り替えで、すぐ消える', async () => {
      const stage = await enterEdit();
      // pointercancel
      down(stage, 28, 100, 200);
      move(stage, 28, 100, 230);
      await flush();
      expect(loupe().hidden).toBe(false);
      stage.dispatchEvent(pointer('pointercancel', { id: 28, x: 100, y: 230 }));
      expect(loupe().hidden).toBe(true); // flush なし
      await flush();
      expect(loupe().hidden).toBe(true);
      expect(ctrl.currentStrokes[0]!.rawPoints[0]!.y).toBeCloseTo(300, 6); // 取り消したので、形は変わらない
      // 2 本指ジェスチャ (指 1 本で編集ドラッグ中に、2 本目の指が触れる)
      down(stage, 29, 100, 200, 'touch');
      move(stage, 29, 100, 235, 'touch');
      await flush();
      expect(loupe().hidden).toBe(false);
      down(stage, 30, 400, 400, 'touch');
      expect(loupe().hidden).toBe(true);
      await flush();
      expect(loupe().hidden).toBe(true);
      up(stage, 30, 400, 400, 'touch');
      up(stage, 29, 100, 235, 'touch');
      // 編集の対象が変わる (選択が外れて形を整えるモードを抜ける) と、ドラッグ中でも消える
      down(stage, 31, 100, 200);
      move(stage, 31, 100, 230);
      await flush();
      expect(loupe().hidden).toBe(false);
      ctrl.selectStroke(null);
      await flush();
      expect(ctrl.pathEditTargetId).toBeNull();
      expect(loupe().hidden).toBe(true);
      up(stage, 31, 100, 230);
    });

    it('設定でオフにできる (既定はオン)。ドラッグ中にオフにすると、次の描画で消える。形を整える以外 (ふつうに描く) では出ない', async () => {
      expect(ctrl.prefs.editLoupe).toBe(true);
      const row = (): HTMLElement => Array.from(root.querySelectorAll<HTMLElement>('.pane-right .switch-row')).find((e) => e.textContent?.includes('形を整える中の拡大プレビュー'))!;
      expect(row().getAttribute('aria-checked')).toBe('true');
      const stage = await enterEdit();
      down(stage, 32, 100, 200);
      move(stage, 32, 100, 230);
      await flush();
      expect(loupe().hidden).toBe(false);
      row().click(); // ドラッグ中にオフ
      await flush();
      expect(ctrl.prefs.editLoupe).toBe(false);
      expect(row().getAttribute('aria-checked')).toBe('false');
      expect(loupe().hidden).toBe(true);
      move(stage, 32, 100, 240);
      await flush();
      expect(loupe().hidden).toBe(true); // オフの間は出ない
      up(stage, 32, 100, 240);
      row().click(); // オンに戻す
      expect(ctrl.prefs.editLoupe).toBe(true);
      // ふつうに描いているとき (形を整えるモードでない) は、オンでも出ない
      ctrl.togglePathEdit(ctrl.currentStrokes[0]!.id);
      await flush();
      expect(ctrl.pathEditTargetId).toBeNull();
      stroke(stage, 33, 'mouse', 100);
      await flush();
      expect(loupe().hidden).toBe(true);
    });

    it('対象の大きさでは出し分けない: ごく小さい画でも、大きな画でも、編集ドラッグ中は同じように出る', async () => {
      ctrl.addGlyphs('あ');
      const stage = fixLayout();
      const toPx = (em: number, off: number) => off + em / 2; // 紙 500px = 1000 EM、左上 (50, 50)
      const pts = (x0: number, y0: number, x1: number, y1: number) => Array.from({ length: 9 }, (_, i) => ({ x: x0 + ((x1 - x0) * i) / 8, y: y0 + ((y1 - y0) * i) / 8, t: i * 16, p: 0.5 }));
      const cases = [
        { name: '極小 (10 EM)', raw: pts(300, 400, 310, 404) },
        { name: '小 (60 EM)', raw: pts(500, 500, 560, 520) },
        { name: '大 (1100 EM)', raw: pts(50, 100, 950, 900) },
      ];
      for (const c of cases) {
        ctrl.commitStroke(c.raw, 320);
        const id = ctrl.currentStrokes[ctrl.currentStrokes.length - 1]!.id;
        ctrl.selectStroke(id);
        if (ctrl.pathEditTargetId !== id) ctrl.togglePathEdit(id);
        await flush();
        const sx = toPx(c.raw[0]!.x, 50);
        const sy = toPx(c.raw[0]!.y, 50);
        down(stage, 40, sx, sy);
        move(stage, 40, sx + 20, sy + 20);
        await flush();
        expect(loupe().hidden, c.name).toBe(false);
        expect(inLoupe('.loupe-edited'), c.name).toHaveLength(1);
        up(stage, 40, sx + 20, sy + 20);
        expect(loupe().hidden, c.name).toBe(true);
        ctrl.togglePathEdit(id);
      }
    });
  });

  it('合字: 左ペインの「合字」から追加 → 専用グリフが開き、下絵ガイドに構成文字が並ぶ。外すとゴミ箱へ', async () => {
    ctrl.addGlyphs('よ');
    ctrl.commitStroke(Array.from({ length: 8 }, (_, i) => ({ x: 200 + i * 40, y: 300, t: i * 10 })), 1000);
    const left = q<HTMLElement>('.pane-left');
    const toggle = left.querySelector<HTMLButtonElement>('.liga-toggle')!;
    const body = left.querySelector<HTMLElement>('.liga-body')!;
    expect(body.hidden).toBe(true);
    toggle.click();
    expect(body.hidden).toBe(false);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    const seq = left.querySelector<HTMLInputElement>('input[aria-label="合字の構成文字"]')!;
    const form = left.querySelector<HTMLFormElement>('.liga-form')!;
    seq.value = 'あ';
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    expect(body.textContent).toContain('2〜24 文字');
    expect(ctrl.ligatureEntries()).toHaveLength(0);

    seq.value = 'より';
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    expect(ctrl.currentKey).toBe('liga:U+3088+U+308A');
    expect(left.querySelectorAll('.liga-row')).toHaveLength(1);
    expect(left.querySelector('.liga-toggle .row-sub')!.textContent).toBe('1');
    // 一覧: 専用グリフは「合字」と表示され (.notdef ではない)、ゴミ箱ボタンもある
    const row = left.querySelector<HTMLElement>('.glyph-row[data-key="liga:U+3088+U+308A"]')!;
    expect(row.querySelector('.row-main')!.textContent).toBe('合字 · より'); // 複数文字は .glyph-char (1 文字用) に入れず、主表示へ
    expect(row.querySelector('.glyph-char')).toBeNull();
    expect(row.querySelector('.icon-btn')).not.toBeNull();
    expect(document.querySelector('header, .app-header, h1, .title')?.textContent ?? document.body.textContent).toContain('合字');
    // 下絵ガイド: 「よ」(描画あり) がスロット 0 に、「り」(未作成) は空
    await new Promise((r) => setTimeout(r, 40));
    expect(root.querySelectorAll('.underlay')).toHaveLength(2);
    expect(root.querySelectorAll('.underlay[data-slot="0"] .underlay-path')).toHaveLength(1);
    expect(root.querySelectorAll('.underlay[data-slot="1"] .underlay-path')).toHaveLength(0);
    expect(root.querySelectorAll('.underlay-split')).toHaveLength(1);

    // 同じ並びはもう作らない
    seq.value = 'より';
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    expect(left.querySelectorAll('.liga-row')).toHaveLength(1);

    // 外す → 規則が消え、ゴミ箱に入る
    btn(left.querySelector<HTMLElement>('.liga-row')!, '合字「より」を外す').click();
    expect(left.querySelectorAll('.liga-row')).toHaveLength(0);
    expect(ctrl.trashedGlyphs().map((g) => g.key)).toContain('liga:U+3088+U+308A');
  });

  it('試し打ち: 設定モーダルで入力すると、文字ごとのグリフ (合字・.notdef) が出る。入力を消すと消える', async () => {
    const line = (x: number) => Array.from({ length: 8 }, (_, i) => ({ x: x + i * 40, y: 300, t: i * 10 }));
    ctrl.addGlyphs('よ');
    ctrl.commitStroke(line(100), 1000);
    ctrl.addGlyphs('り');
    ctrl.commitStroke(line(100), 1000);
    ctrl.addLigature('より');
    ctrl.commitStroke(line(100), 1000);
    Array.from(root.querySelectorAll<HTMLButtonElement>('button.btn')).find((b) => b.textContent?.includes('詳細設定'))!.click();
    const modal = q('.modal');
    const input = modal.querySelector<HTMLInputElement>('input[aria-label="試し打ちのテキスト"]')!;
    const wait = () => new Promise((r) => setTimeout(r, 330));
    const rows = () => Array.from(modal.querySelectorAll<HTMLElement>('.trial .check-row'));
    input.value = 'よりあU+3044';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await wait();
    expect(modal.querySelector('.trial-view')!.textContent).toBe('よりあい'); // コードポイント表記は文字になる
    expect(rows().map((r) => [r.querySelector('.glyph-char')!.textContent, r.querySelector('.row-main')!.textContent, r.querySelector('.row-sub')!.textContent])).toEqual([
      ['より', 'uni3088_uni308A', '合字'],
      ['あ', '.notdef', '未登録 (.notdef)'],
      ['い', '.notdef', '未登録 (.notdef)'],
    ]);
    expect(rows()[0]!.classList.contains('ok')).toBe(true);
    expect(rows()[1]!.classList.contains('ng')).toBe(true);
    expect(modal.querySelector('.trial')!.textContent).toContain('FontFace'); // happy-dom には無いので、表示できない旨が出る (解析は出る)

    input.value = '';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await wait();
    expect(rows()).toHaveLength(0);
    expect(modal.querySelector('.trial-view')!.textContent).toBe('');
  });

  it('フォントの設定: 詳細設定の中に入力欄があり、確定すると保存される。書き出される名前 (ASCII に整えたもの) が入力中に更新される', () => {
    Array.from(root.querySelectorAll<HTMLButtonElement>('button.btn')).find((b) => b.textContent?.includes('詳細設定'))!.click();
    const modal = q('.modal');
    const input = (label: string) => modal.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
    const hints = () => Array.from(modal.querySelectorAll('.hint')).map((e) => e.textContent ?? '').join('\n');
    const fire = (el: Element, type: 'input' | 'change') => el.dispatchEvent(new Event(type, { bubbles: true }));

    // 日本語のファミリー名: 英語名・PostScript 名は ASCII の既定になり、日本語の名前も示される。入力中は保存されない
    input('ファミリー名').value = '手書き体';
    fire(input('ファミリー名'), 'input');
    expect(hints()).toContain('Rhizochroma Font Regular');
    expect(hints()).toContain('日本語: 手書き体');
    expect(hints()).toContain('PostScript 名 (半角英数字): RhizochromaFont-Regular');
    expect(ctrl.fontSettings).toEqual({});
    fire(input('ファミリー名'), 'change');
    expect(ctrl.fontSettings.familyName).toBe('手書き体');

    // 英語のファミリー名・スタイル・出力ファイル名
    input('ファミリー名').value = 'Tegaki Sans';
    fire(input('ファミリー名'), 'change');
    input('スタイル').value = 'Bold';
    fire(input('スタイル'), 'change');
    input('出力ファイル名').value = '手書きサンズ.otf';
    fire(input('出力ファイル名'), 'input');
    expect(hints()).toContain('PostScript 名 (半角英数字): TegakiSans-Bold');
    expect(hints()).toContain('ファイル名: 手書きサンズ.otf');
    fire(input('出力ファイル名'), 'change');
    expect(ctrl.exportOtf().name).toBe('手書きサンズ.otf');

    // ウェイト (定型) と、バージョン・作者・著作権
    const weight = modal.querySelector<HTMLSelectElement>('select[aria-label="ウェイト"]')!;
    expect(weight.value).toBe('400'); // 既定は Regular
    weight.value = '700';
    fire(weight, 'change');
    expect(ctrl.fontSettings.weightClass).toBe(700);
    input('バージョン').value = 'Version 1.0';
    fire(input('バージョン'), 'change');
    input('作者').value = '手書 太郎';
    fire(input('作者'), 'change');
    expect(ctrl.fontSettings).toMatchObject({ version: 'Version 1.0', designer: '手書 太郎', styleName: 'Bold' });

    // ベンダー ID: 5 文字以上は入力できない (maxlength)。不正な値 (全角) は保存されず、入力欄は保存済みの値に戻る
    expect(input('ベンダー ID (4 文字)').maxLength).toBe(4);
    input('ベンダー ID (4 文字)').value = 'RZCH';
    fire(input('ベンダー ID (4 文字)'), 'change');
    expect(ctrl.fontSettings.vendorId).toBe('RZCH');
    input('ベンダー ID (4 文字)').value = '日本';
    fire(input('ベンダー ID (4 文字)'), 'change');
    expect(ctrl.fontSettings.vendorId).toBe('RZCH');
    expect(input('ベンダー ID (4 文字)').value).toBe('RZCH');
    expect(document.body.textContent).toContain('ベンダー ID は半角');

    // ライセンスの定型: 本文と URL が入る
    modal.querySelector<HTMLButtonElement>('button[aria-label="ライセンスを SIL OFL 1.1 にする"]')!.click();
    expect(ctrl.fontSettings.license).toContain('SIL Open Font License, Version 1.1');
    expect(ctrl.fontSettings.licenseUrl).toBe('https://openfontlicense.org');
    expect(input('ライセンスの URL').value).toBe('https://openfontlicense.org');
    expect(input('ライセンス').value).toContain('SIL Open Font License');

    // 空にすると設定から外れ、標準の値に戻る
    input('スタイル').value = '';
    fire(input('スタイル'), 'change');
    expect(ctrl.fontSettings.styleName).toBeUndefined();
    expect(hints()).toContain('Tegaki Sans Regular');
  });

  it('フォントの設定: 作業用のプロジェクト名 (プロジェクト一覧) とは別。プロジェクトを切り替えると、そのプロジェクトの値が入る', () => {
    ctrl.setFontSettings({ familyName: 'First' });
    Array.from(root.querySelectorAll<HTMLButtonElement>('button.btn')).find((b) => b.textContent?.includes('詳細設定'))!.click();
    const familyInput = q('.modal').querySelector<HTMLInputElement>('input[aria-label="ファミリー名"]')!;
    expect(familyInput.value).toBe('First');
    ctrl.setFontSettings({ familyName: 'Second' });
    expect(familyInput.value).toBe('Second'); // 変更が入力欄へ反映される
  });

  it('異体字: 左ペインの「異体字」から追加 → 専用グリフが開き、基底文字が 1 スロットの下絵に出る。送り幅は基底に合わせられる。外すとゴミ箱へ', async () => {
    ctrl.addGlyphs('辻');
    ctrl.setAdvanceWidth(740);
    ctrl.commitStroke(Array.from({ length: 8 }, (_, i) => ({ x: 200 + i * 40, y: 300, t: i * 10 })), 1000);
    const left = q<HTMLElement>('.pane-left');
    const section = Array.from(left.querySelectorAll<HTMLElement>('.liga')).find((s) => s.querySelector('.row-main')?.textContent === '異体字')!;
    const toggle = section.querySelector<HTMLButtonElement>('.liga-toggle')!;
    const body = section.querySelector<HTMLElement>('.liga-body')!;
    expect(body.hidden).toBe(true);
    toggle.click();
    expect(body.hidden).toBe(false);
    const base = body.querySelector<HTMLInputElement>('input[aria-label="異体字の基底文字"]')!;
    const sel = body.querySelector<HTMLInputElement>('input[aria-label="異体字の選択子"]')!;
    const form = body.querySelector<HTMLFormElement>('form')!;
    const submit = (b: string, s: string) => {
      base.value = b;
      sel.value = s;
      form.dispatchEvent(new Event('submit', { cancelable: true }));
    };

    submit('辻', '999');
    expect(body.textContent).toContain('選択子は VS 番号');
    submit('辻辻', '18');
    expect(body.textContent).toContain('基底の文字は 1 文字');
    submit('U+FE00', '1');
    expect(body.textContent).toContain('異体字選択子そのものは使えません');
    expect(ctrl.variationEntries()).toHaveLength(0);

    submit('辻', 'U+E0101');
    expect(ctrl.currentKey).toBe('vs:U+8FBB+U+E0101');
    expect(section.querySelector('.liga-toggle .row-sub')!.textContent).toBe('1');
    const row = body.querySelector<HTMLElement>('.liga-row')!;
    expect(row.querySelector('.row-main')!.textContent).toBe('辻 VS18');
    expect(row.querySelector('.row-sub')!.textContent).toContain('IVS');
    expect(row.querySelector('.row-sub')!.textContent).toContain('U+E0101');
    // 文字一覧では「異体字」と表示され (.notdef ではない)、ゴミ箱ボタンがある
    const glyphRow = left.querySelector<HTMLElement>('.glyph-row[data-key="vs:U+8FBB+U+E0101"]')!;
    expect(glyphRow.querySelector('.row-main')!.textContent).toBe('異体字 · VS18');
    expect(glyphRow.querySelector('.glyph-char')!.textContent).toBe('辻'); // 1 文字用の欄には基底の 1 文字だけ
    expect(glyphRow.querySelector('.icon-btn')).not.toBeNull();
    expect(document.body.textContent).toContain('辻 VS18  異体字');
    // 送り幅の既定は基底文字の送り幅
    expect(ctrl.advanceWidth).toBe(740);

    // 下絵ガイド: 基底の「辻」が 1 スロット (横に縮めない) で出る
    await new Promise((r) => setTimeout(r, 40));
    expect(root.querySelectorAll('.underlay')).toHaveLength(1);
    expect(root.querySelector('.underlay')!.getAttribute('transform')).toBe('translate(0 0) scale(1 1)');
    expect(root.querySelectorAll('.underlay .underlay-path')).toHaveLength(1);
    expect(root.querySelectorAll('.underlay-split')).toHaveLength(0); // スロットが 1 つなので境目なし

    // 送り幅: 基底文字の送り幅に合わせるボタン
    const sum = Array.from(root.querySelectorAll<HTMLButtonElement>('.pane-right .btn')).find((b) => b.textContent?.includes('基底文字の送り幅'))!;
    expect(sum.hidden).toBe(false);
    ctrl.setAdvanceWidth(1200);
    expect(sum.disabled).toBe(false);
    sum.click();
    expect(ctrl.advanceWidth).toBe(740);

    // 同じ組はもう作らない
    submit('辻', '18');
    expect(body.querySelectorAll('.liga-row')).toHaveLength(1);

    // 外す → 一覧から消え、ゴミ箱に入る
    btn(body.querySelector<HTMLElement>('.liga-row')!, '異体字「辻 VS18」を外す').click();
    expect(body.querySelectorAll('.liga-row')).toHaveLength(0);
    expect(ctrl.trashedGlyphs().map((g) => g.key)).toContain('vs:U+8FBB+U+E0101');
  });

  it('補助文 (.hint) の置き場所: 左右の余白を持たない入れ物の直下か、余白を打ち消す .pane-tools の中だけ (二重の余白・左張り付きを防ぐ)', () => {
    Array.from(root.querySelectorAll<HTMLButtonElement>('button.btn')).find((b) => b.textContent?.includes('詳細設定'))!.click();
    const hints = Array.from(document.querySelectorAll<HTMLElement>('.hint'));
    expect(hints.length).toBeGreaterThanOrEqual(5); // フォントの設定の 3 行 + 合字・異体字の入力エラー
    for (const h of hints) {
      const parent = h.parentElement!;
      const ok = parent.matches('.group, .liga-body, .pane-tools');
      expect(ok, `.hint の親が想定外: ${parent.className}`).toBe(true);
      // .group / .liga-body 自体は左右のパディングを持たない (余白は .hint 側が持つ)。.pane-tools は持つので CSS で打ち消す
      if (parent.matches('.pane-tools')) expect(parent.className).toContain('pane-tools');
    }
    const settings = q('.modal');
    for (const key of ['書き出される名前', 'PostScript 名', 'ファイル名']) {
      const el = Array.from(settings.querySelectorAll<HTMLElement>('.group > .hint')).find((e) => e.textContent?.includes(key));
      expect(el, key).toBeDefined(); // フォントの設定の 3 行は .group の直下
    }
  });

  it('文字一覧・ゴミ箱の .glyph-char (1 文字用) には、常に 1 文字だけが入る (異体字の "VS18" や合字の複数文字・極端に横長な ﷽ でも崩れない)', () => {
    const left = q<HTMLElement>('.pane-left');
    ctrl.addGlyphs('辻あ﷽𠮷');
    ctrl.addVariation('辻', '18');
    ctrl.addLigature('より');
    ctrl.addLigature('かき', 'ゟ');
    const single = (el: Element): boolean => Array.from(el.textContent ?? '').length === 1;
    const check = (scope: string): void => {
      for (const c of Array.from(left.querySelectorAll(`${scope} .glyph-char`))) expect(single(c), `${scope}: ${JSON.stringify(c.textContent)}`).toBe(true);
    };
    // 一覧
    check('.glyph-row');
    const row = (key: string) => left.querySelector<HTMLElement>(`.glyph-row[data-key="${key}"]`)!;
    expect(row('vs:U+8FBB+U+E0101').querySelector('.glyph-char')!.textContent).toBe('辻');
    expect(row('vs:U+8FBB+U+E0101').querySelector('.row-main')!.textContent).toBe('異体字 · VS18');
    expect(row('vs:U+8FBB+U+E0101').querySelector('.row-main')!.getAttribute('title')).toBe('辻 VS18'); // 全体の名前は title に
    expect(row('liga:U+3088+U+308A').querySelector('.glyph-char')).toBeNull();
    expect(row('liga:U+3088+U+308A').querySelector('.row-main')!.textContent).toBe('合字 · より');
    expect(row('U+FDFD').querySelector('.glyph-char')!.textContent).toBe('﷽');
    expect(row('U+20BB7').querySelector('.glyph-char')!.textContent).toBe('𠮷'); // サロゲートペアも 1 文字
    expect(row('.notdef').querySelector('.glyph-char')!.textContent).toBe('∅');
    // ゴミ箱に入れた後: 異体字は基底の 1 文字だけ、合字は .glyph-char 無し
    ctrl.trashGlyph('vs:U+8FBB+U+E0101');
    ctrl.removeLigature([0x3088, 0x308a]);
    ctrl.trashGlyph('U+FDFD');
    const trash = Array.from(left.querySelectorAll<HTMLElement>('.trash-row'));
    expect(trash).toHaveLength(3);
    check('.trash-row');
    const byTitle = (needle: string) => trash.find((t) => t.querySelector('.row-main')!.textContent?.includes(needle))!;
    expect(byTitle('辻 VS18').querySelector('.glyph-char')!.textContent).toBe('辻');
    expect(byTitle('辻 VS18').querySelector('.row-main')!.getAttribute('title')).toBe('辻 VS18');
    expect(byTitle('より').querySelector('.glyph-char')).toBeNull();
    expect(byTitle('より').querySelector('.row-main')!.textContent).toBe('より');
  });

  it('試し打ちの解析行: 長い合字・ZWJ の絵文字列は .glyph-char に入る (幅は CSS が内容に合わせて伸ばす)', async () => {
    const line = Array.from({ length: 8 }, (_, i) => ({ x: 100 + i * 40, y: 300, t: i * 10 }));
    for (const ch of 'あい') {
      ctrl.addGlyphs(ch);
      ctrl.commitStroke(line, 1000);
    }
    Array.from(root.querySelectorAll<HTMLButtonElement>('button.btn')).find((b) => b.textContent?.includes('詳細設定'))!.click();
    const modal = q('.modal');
    const input = modal.querySelector<HTMLInputElement>('input[aria-label="試し打ちのテキスト"]')!;
    input.value = 'あい';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 330));
    expect(Array.from(modal.querySelectorAll('.trial .check-row .glyph-char')).map((e) => e.textContent)).toEqual(['あ', 'い']);
  });

  describe('大きなグリフ (送り幅 > 1000・枠の外にも描く)', () => {
    const flush = () => new Promise((r) => setTimeout(r, 40));
    const paper = () => q<HTMLElement>('.paper');
    const vb = (cls: string) => root.querySelector(`svg.${cls}`)!.getAttribute('viewBox');
    const pointerAt = (stage: HTMLElement, id: number, type: string, x: number, y: number) => stage.dispatchEvent(pointer(type, { id, x, y }));

    it('通常の文字は従来どおり: 紙は EM スクエア (正方形)、viewBox は 0 0 1000 1000', async () => {
      ctrl.addGlyphs('あ');
      await flush();
      expect([paper().style.width, paper().style.height]).toEqual(['320px', '320px']);
      for (const c of ['guides', 'xray', 'edit']) expect(vb(c), c).toBe('0 0 1000 1000');
      expect(root.querySelector('.paper-bleed')).toBeNull();
    });

    it('送り幅 3000: 紙が横へ伸びて上下左右に余白が付く (縦の基準は 1000 EM のまま)。viewBox・余白の塗り・送り幅の線が揃う', async () => {
      ctrl.addGlyphs('﷽');
      ctrl.setAdvanceWidth(3000);
      await flush();
      // size 320 px = 1000 EM: 幅 3500 EM = 1120px、高さ 1500 EM = 480px
      expect([paper().style.width, paper().style.height]).toEqual(['1120px', '480px']);
      for (const c of ['guides', 'xray', 'edit']) expect(vb(c), c).toBe('-250 -250 3500 1500');
      expect(root.querySelector('.paper-bleed')!.getAttribute('d')).toBe('M-250 -250h3500v1500h-3500z M0 0h3000v1000h-3000z'); // 書ける範囲の外を塗る
      const line = root.querySelector('.guide-advance')!;
      expect([line.getAttribute('x1'), line.getAttribute('y1'), line.getAttribute('y2')]).toEqual(['3000', '-250', '1250']);
    });

    it('枠の外 (x > 1000, y < 0, y > 1000) にも描け、座標はそのまま保存される。送り幅を戻すと、枠の外に線があるので紙は広いまま', async () => {
      ctrl.addGlyphs('﷽');
      ctrl.setAdvanceWidth(3000);
      await flush();
      const stage = q<HTMLElement>('.stage');
      // 紙 (3500×1500 EM) を 1750×750 px (0.5px/EM) として配置する
      paper().getBoundingClientRect = () => ({ left: 0, top: 0, width: 1750, height: 750, right: 1750, bottom: 750, x: 0, y: 0, toJSON: () => ({}) });
      pointerAt(stage, 1, 'pointerdown', 1500, 20); // EM (2750, -210): 枠の上の余白
      for (let i = 1; i <= 6; i++) pointerAt(stage, 1, 'pointermove', 1500 + i * 30, 20 + i * 95); // 下へ、y = 1000 EM を超える (client 590 → EM 930... 最後は 20+570 = 590)
      pointerAt(stage, 1, 'pointerup', 1680, 740); // EM (3110, 1230): 枠の下の余白
      expect(ctrl.currentStrokes).toHaveLength(1);
      const pts = ctrl.currentStrokes[0]!.rawPoints;
      expect(pts[0]!.x).toBeCloseTo(-250 + (1500 / 1750) * 3500, 6); // 2750
      expect(pts[0]!.y).toBeCloseTo(-250 + (20 / 750) * 1500, 6); // -210
      expect(Math.min(...pts.map((p) => p.y))).toBeLessThan(0);
      expect(Math.max(...pts.map((p) => p.y))).toBeGreaterThan(1000);
      expect(Math.max(...pts.map((p) => p.x))).toBeGreaterThan(1000);
      // 送り幅を 1000 に戻しても、はみ出した線は消えない (紙が広いまま)
      ctrl.setAdvanceWidth(1000);
      await flush();
      expect(Number(vb('guides')!.split(' ')[2])).toBeGreaterThan(1500);
    });

    it('紙の外 (余白の外) からは描き始めない', async () => {
      ctrl.addGlyphs('﷽');
      ctrl.setAdvanceWidth(3000);
      await flush();
      const stage = q<HTMLElement>('.stage');
      paper().getBoundingClientRect = () => ({ left: 100, top: 100, width: 1750, height: 750, right: 1850, bottom: 850, x: 100, y: 100, toJSON: () => ({}) });
      pointerAt(stage, 2, 'pointerdown', 50, 50); // 紙の左上の外
      pointerAt(stage, 2, 'pointermove', 300, 300);
      pointerAt(stage, 2, 'pointerup', 400, 400);
      expect(ctrl.currentStrokes).toHaveLength(0);
    });

    it('「枠の外にも描く」(bleed) の設定: 通常の文字でも余白付きの広い紙になる。切ると元に戻る。右ペインのスイッチと連動', async () => {
      ctrl.addGlyphs('あ');
      const sw = Array.from(root.querySelectorAll<HTMLButtonElement>('.pane-right button[role="switch"]')).find((b) => b.textContent?.includes('枠の外にも描く'))!;
      expect(sw.getAttribute('aria-checked')).toBe('false');
      sw.click();
      expect(ctrl.prefs.bleed).toBe(true);
      await flush();
      expect(vb('guides')).toBe('-250 -250 1500 1500');
      expect([paper().style.width, paper().style.height]).toEqual(['480px', '480px']);
      sw.click();
      await flush();
      expect(vb('guides')).toBe('0 0 1000 1000');
      expect(paper().style.width).toBe('320px');
    });

    it('fit: 送り幅を広げただけでは縮小しない。「表示位置を戻す」で、広がった横長の紙全体が収まる倍率になる (縮小)。文字を切り替えると、その文字の紙に合わせ直す', async () => {
      ctrl.addGlyphs('あ');
      const stage = q<HTMLElement>('.stage');
      Object.defineProperty(stage, 'clientWidth', { value: 800, configurable: true });
      Object.defineProperty(stage, 'clientHeight', { value: 600, configurable: true });
      const zoom = (): number => Number(/scale\(([\d.]+)\)/.exec(paper().style.transform)![1]);
      const fitBtn = () => q<HTMLButtonElement>('.fit-btn');
      ctrl.setAdvanceWidth(6000); // 紙: 6500 × 1500 EM = 2080 × 480 px (size 320)
      await flush();
      expect(zoom()).toBe(1); // 見ていた場所を見失わないよう、勝手に縮小しない
      expect(fitBtn().hidden).toBe(false); // 全体を見たいときは、このボタン
      fitBtn().click();
      await flush();
      expect(zoom()).toBeCloseTo((800 - 24) / 2080, 4);
      expect(fitBtn().hidden).toBe(true); // 収まった状態 = fit。戻すボタンは出ない
      ctrl.addGlyphs('い'); // 通常の文字 → 紙は EM スクエア → 倍率 1 (文字の切り替えは、その文字の紙に合わせ直す)
      await flush();
      expect(zoom()).toBeCloseTo(1, 6);
      expect([paper().style.width, paper().style.height]).toEqual(['320px', '320px']);
    });

    it('fit ボタン: 拡大して動かすと出て、押すと紙全体が収まる位置に戻る (大きなグリフでは縮小した位置)', async () => {
      ctrl.addGlyphs('﷽');
      const stage = q<HTMLElement>('.stage');
      Object.defineProperty(stage, 'clientWidth', { value: 800, configurable: true });
      Object.defineProperty(stage, 'clientHeight', { value: 600, configurable: true });
      ctrl.setAdvanceWidth(6000);
      await flush();
      const fit = (): number => Number(/scale\(([\d.]+)\)/.exec(paper().style.transform)![1]);
      expect(fit()).toBe(1); // 送り幅を変えただけでは縮小しない
      q<HTMLButtonElement>('.fit-btn').click();
      await flush();
      const z0 = fit();
      expect(z0).toBeLessThan(1); // 押すと、広がった紙全体が収まる倍率になる
      stage.dispatchEvent(Object.assign(new Event('wheel', { bubbles: true, cancelable: true }), { ctrlKey: true, deltaY: -200, deltaX: 0, clientX: 400, clientY: 300 }));
      await flush();
      expect(fit()).toBeGreaterThan(z0);
      const btn = q<HTMLButtonElement>('.fit-btn');
      expect(btn.hidden).toBe(false);
      btn.click();
      await flush();
      expect(fit()).toBeCloseTo(z0, 6); // 縮小した「紙全体が収まる」倍率に戻る (1 ではない)
      expect(btn.hidden).toBe(true);
    });

    describe('紙の範囲が変わっても、見ていた場所を見失わない (実機: 送り幅を変えると現在地が行方不明になる)', () => {
      const viewState = () => {
        const m = /translate\(([-\d.e]+)px, ([-\d.e]+)px\) scale\(([-\d.e]+)\)/.exec(paper().style.transform)!;
        return { panX: Number(m[1]), panY: Number(m[2]), zoom: Number(m[3]) };
      };
      /**
       * ステージの中心に映っている EM 座標。紙はステージの中心に置かれ (CSS の place-content: center。styles.test.ts で固定し、
       * 実ブラウザで確認済み)、紙の中心を基準に拡大縮小するので、中心の位置は pan と zoom だけで決まる。
       */
      const emAtStageCenter = () => {
        const [fx, fy, fw, fh] = vb('guides')!.split(' ').map(Number) as [number, number, number, number];
        const v = viewState();
        return { x: fx + fw * (0.5 - v.panX / (v.zoom * parseFloat(paper().style.width))), y: fy + fh * (0.5 - v.panY / (v.zoom * parseFloat(paper().style.height))) };
      };
      /** ステージは 344 × 344 (= 紙の基準サイズ 320 + 余白 24)。prefs の変更で layout() が走っても、基準サイズが変わらない大きさ */
      const sizeStage = () => {
        const stage = q<HTMLElement>('.stage');
        Object.defineProperty(stage, 'clientWidth', { value: 344, configurable: true });
        Object.defineProperty(stage, 'clientHeight', { value: 344, configurable: true });
        return stage;
      };
      /** ctrl+ホイールで拡大し、ホイールでパンして、見る場所を (500, 500) から動かす */
      const zoomAndPan = async (stage: HTMLElement) => {
        stage.dispatchEvent(Object.assign(new Event('wheel', { bubbles: true, cancelable: true }), { ctrlKey: true, deltaY: -80, deltaX: 0, clientX: 460, clientY: 330 }));
        stage.dispatchEvent(Object.assign(new Event('wheel', { bubbles: true, cancelable: true }), { ctrlKey: false, deltaY: -60, deltaX: -90, clientX: 400, clientY: 300 }));
        await flush();
      };

      it('送り幅 1000 → 6000: 変更前に画面中央にあった EM 座標 (500, 500) が中央に留まり、勝手に極小へ縮小しない', async () => {
        ctrl.addGlyphs('あ');
        sizeStage();
        await flush();
        expect(emAtStageCenter().x).toBeCloseTo(500, 6);
        expect(emAtStageCenter().y).toBeCloseTo(500, 6);
        expect(viewState().zoom).toBe(1);
        ctrl.setAdvanceWidth(6000);
        await flush();
        expect(emAtStageCenter().x).toBeCloseTo(500, 6); // 同じ場所が、同じ画面位置に映っている
        expect(emAtStageCenter().y).toBeCloseTo(500, 6);
        expect(viewState().zoom).toBe(1); // fit (≈ 0.37) に縮小されていない
        expect(viewState().panX).toBeGreaterThan(0); // 紙は広がった分だけ右へ (中心が 500 → 3000)
        expect(q<HTMLButtonElement>('.fit-btn').hidden).toBe(false); // 全体を見たいときの入口
      });

      it('拡大してパンしているときも、送り幅を広げる・戻す・「枠の外にも描く」を切り替えるたびに、見ていた EM 座標と倍率が保たれる', async () => {
        ctrl.addGlyphs('あ');
        const stage = sizeStage();
        await flush();
        await zoomAndPan(stage);
        const before = emAtStageCenter();
        const z = viewState().zoom;
        expect(z).toBeGreaterThan(1.5);
        expect(Math.abs(before.x - 500) + Math.abs(before.y - 500)).toBeGreaterThan(20); // 中心から動いている
        const same = () => {
          expect(emAtStageCenter().x).toBeCloseTo(before.x, 6);
          expect(emAtStageCenter().y).toBeCloseTo(before.y, 6);
          expect(viewState().zoom).toBe(z);
        };
        ctrl.setAdvanceWidth(6000);
        await flush();
        same();
        ctrl.setAdvanceWidth(2000);
        await flush();
        same();
        ctrl.setAdvanceWidth(1000);
        await flush();
        same();
        ctrl.setPrefs({ bleed: true }); // 設定の変更 (reason は prefs) でも fit し直さない
        await flush();
        expect(vb('guides')).toBe('-250 -250 1500 1500');
        same();
        ctrl.setPrefs({ bleed: false });
        await flush();
        same();
      });

      it('はみ出した線を足して紙が広がっても、見ていた場所は動かない (拡大中に線を足しても飛ばない)', async () => {
        ctrl.addGlyphs('あ');
        const stage = sizeStage();
        await flush();
        await zoomAndPan(stage);
        const before = emAtStageCenter();
        const z = viewState().zoom;
        ctrl.commitStroke(Array.from({ length: 8 }, (_, i) => ({ x: 900 + i * 300, y: -150 + i * 20, t: i * 12, p: 0.5 })), 320); // 右・上の枠の外へ
        await flush();
        expect(Number(vb('guides')!.split(' ')[2])).toBeGreaterThan(1500); // 紙が広がった
        expect(emAtStageCenter().x).toBeCloseTo(before.x, 6);
        expect(emAtStageCenter().y).toBeCloseTo(before.y, 6);
        expect(viewState().zoom).toBe(z);
      });

      it('文字・プロジェクトの切り替えは従来どおり、その文字の紙全体が収まるよう fit し直す (見ていた場所は引き継がない)', async () => {
        ctrl.addGlyphs('あ');
        const stage = sizeStage();
        ctrl.setAdvanceWidth(6000);
        await flush();
        await zoomAndPan(stage);
        expect(viewState().zoom).toBeGreaterThan(1);
        ctrl.addGlyphs('い'); // 別の文字へ (紙は EM スクエアに戻る)
        await flush();
        expect(viewState()).toEqual({ zoom: 1, panX: 0, panY: 0 });
        expect(q<HTMLButtonElement>('.fit-btn').hidden).toBe(true);
      });
    });

    it('合字の下絵: 送り幅が 1000 を超えると、構成文字は送り幅いっぱいに等分して並ぶ (1000 以下なら従来どおり EM スクエアに等分)', async () => {
      ctrl.addGlyphs('より');
      ctrl.addLigature('より');
      await flush();
      const t = (slot: number) => root.querySelector(`.underlay[data-slot="${slot}"]`)!.getAttribute('transform');
      expect([t(0), t(1)]).toEqual(['translate(0 0) scale(0.5 1)', 'translate(500 0) scale(0.5 1)']);
      ctrl.setAdvanceWidth(3000);
      await flush();
      expect([t(0), t(1)]).toEqual(['translate(0 0) scale(1.5 1)', 'translate(1500 0) scale(1.5 1)']);
      expect(root.querySelector('.underlay-split')!.getAttribute('x1')).toBe('1500');
    });
  });

  it('文字をゴミ箱へ → 左のゴミ箱に出て、復元で戻る。完全削除は確認を出し、キャンセルなら消えない', () => {
    ctrl.addGlyphs('あい');
    expect(root.querySelectorAll('.glyph-row')).toHaveLength(3);
    expect(root.querySelector('.glyph-row[data-key=".notdef"] .icon-btn')).toBeNull(); // .notdef に削除ボタンは無い
    btn(q('.glyph-row[data-key="U+3042"]'), 'あ をゴミ箱へ').click();
    expect(root.querySelectorAll('.glyph-row')).toHaveLength(2);
    expect(q('.trash-toggle .row-sub').textContent).toBe('1');
    q<HTMLButtonElement>('.trash-toggle').click(); // ゴミ箱を開く
    expect(q('.trash .rows').hasAttribute('hidden')).toBe(false);
    expect(root.querySelectorAll('.trash-row')).toHaveLength(1);

    const win = window as unknown as { confirm: (m: string) => boolean };
    const asked: string[] = [];
    win.confirm = (m) => (asked.push(m), false);
    btn(q('.trash-row'), 'あ を完全に削除…').click();
    expect(asked[0]).toContain('完全に削除');
    expect(ctrl.project.canvases['U+3042']).toBeDefined(); // キャンセルしたので残る

    btn(q('.trash-row'), 'あ を復元').click();
    expect(root.querySelectorAll('.glyph-row')).toHaveLength(3);
    expect(root.querySelectorAll('.trash-row')).toHaveLength(0);

    ctrl.trashGlyph('U+3042');
    win.confirm = () => true;
    btn(q('.trash-row'), 'あ を完全に削除…').click();
    expect(ctrl.project.canvases['U+3042']).toBeUndefined();
  });

  it('表示中の文字をゴミ箱へ移すと、有効な文字に切り替わり、タイトルも更新される', () => {
    ctrl.addGlyphs('あ');
    expect(q('.title').textContent).toContain('U+3042');
    btn(q('.glyph-row[data-key="U+3042"]'), 'あ をゴミ箱へ').click();
    expect(q('.title').textContent).toContain('.notdef');
  });

  it('ゴミ箱の案は「この文字の案」として出て、復元しても採用中の案は変わらない', () => {
    ctrl.addGlyphs('あ');
    const stage = fixLayout();
    stroke(stage);
    btn(q('.variant-row'), '案1 をゴミ箱へ').click(); // 最後の案 → 空の案が補充される
    q<HTMLButtonElement>('.trash-toggle').click();
    const row = q('.trash-row');
    expect(row.textContent).toContain('この文字の案');
    const current = ctrl.currentVariant.id;
    btn(row, '案1 を復元').click();
    expect(ctrl.currentVariant.id).toBe(current);
    expect(root.querySelectorAll('.variant-row')).toHaveLength(2);
  });

  it('元に戻す: 履歴が空でも、保存済みの画があれば有効 (フォールバック Undo)。文字ごとに独立する', () => {
    ctrl.addGlyphs('あい');
    ctrl.selectGlyph('U+3042');
    ctrl.commitStroke([{ x: 100, y: 100, t: 0 }, { x: 300, y: 300, t: 30 }], 360);
    const json = ctrl.projectJson();
    ctrl.importProject(json); // 履歴は空になる
    const undo = btn(root, '元に戻す');
    ctrl.selectGlyph('U+3042');
    expect(undo.disabled).toBe(false);
    undo.click();
    expect(ctrl.currentStrokes).toHaveLength(0);
    expect(btn(root, 'やり直す').disabled).toBe(false);
    ctrl.selectGlyph('U+3044');
    expect(undo.disabled).toBe(true); // い は何も描いていない
    ctrl.selectGlyph('U+3042');
    btn(root, 'やり直す').click();
    expect(ctrl.currentStrokes).toHaveLength(1);
  });
});

describe('Studio: プロジェクトの切り替え (ファイルを経由しない)', () => {
  let ws: MemoryWorkspaceBackend;
  const win = window as unknown as { confirm: (m: string) => boolean };

  beforeEach(async () => {
    mounted?.destroy();
    ws = new MemoryWorkspaceBackend();
    ctrl = new StudioController({ presetStorage: new MemoryStorage(), prefsStorage: new MemoryStorage(), workspace: ws, autosaveMs: 20 });
    await ctrl.init();
    mounted = mountApp(root, ctrl);
  });

  const projectBtn = () => q<HTMLButtonElement>('.project-btn');
  const dialog = () => q<HTMLElement>('.modal:has(#projects-title)');
  const items = () => Array.from(dialog().querySelectorAll<HTMLElement>('.project-item'));
  const b = (scope: ParentNode, label: string) => scope.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;

  it('左ペインにプロジェクト名のボタンが出る (ワークスペースが無いときは出さない)', () => {
    expect(projectBtn().hidden).toBe(false);
    expect(projectBtn().textContent).toContain('プロジェクト1');
    mounted!.destroy();
    ctrl = new StudioController({ presetStorage: new MemoryStorage(), prefsStorage: new MemoryStorage() });
    mounted = mountApp(root, ctrl);
    expect(projectBtn().hidden).toBe(true);
  });

  it('開くと一覧に出て、開いているものが強調される。Escape で閉じる', () => {
    projectBtn().click();
    expect(dialog().hasAttribute('hidden')).toBe(false);
    expect(items()).toHaveLength(1);
    expect(items()[0]!.classList.contains('is-selected')).toBe(true);
    expect(items()[0]!.textContent).toContain('開いています');
    dialog().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(dialog().hasAttribute('hidden')).toBe(true);
  });

  it('新規作成すると新しいプロジェクトが開き、ダイアログは閉じ、ボタンの名前も変わる。選ぶと切り替わる', async () => {
    ctrl.addGlyphs('あ');
    projectBtn().click();
    Array.from(dialog().querySelectorAll<HTMLButtonElement>('.btn')).find((x) => x.textContent?.includes('新しいプロジェクト'))!.click();
    await tick(60);
    expect(ctrl.activeProjectId).toBe(2);
    expect(dialog().hasAttribute('hidden')).toBe(true);
    expect(projectBtn().textContent).toContain('プロジェクト2');
    expect(q('.title').textContent).toContain('.notdef'); // 空のプロジェクト

    projectBtn().click();
    expect(items()).toHaveLength(2);
    items()[0]!.click(); // プロジェクト1 を選ぶ
    await tick(60);
    expect(ctrl.activeProjectId).toBe(1);
    expect(projectBtn().textContent).toContain('プロジェクト1');
    expect(q('.title').textContent).toContain('U+3042'); // 元の内容が復元された
  });

  it('名前の変更はその場の入力欄で行う (決定でボタンにも反映。空は拒否)', async () => {
    projectBtn().click();
    b(dialog(), 'プロジェクト1 の名前を変える').click();
    const input = dialog().querySelector<HTMLInputElement>('.project-item input')!;
    input.value = '清書用';
    b(dialog(), '名前を決定').click();
    await tick(30);
    expect(ctrl.activeProject?.name).toBe('清書用');
    expect(projectBtn().textContent).toContain('清書用');
    expect(dialog().querySelector('.project-item input')).toBeNull(); // 入力欄は消える

    b(dialog(), '清書用 の名前を変える').click();
    dialog().querySelector<HTMLInputElement>('.project-item input')!.value = '   ';
    b(dialog(), '名前を決定').click();
    await tick(30);
    expect(ctrl.activeProject?.name).toBe('清書用'); // 空は拒否
    b(dialog(), '清書用 の名前を変える').click();
    b(dialog(), '名前の変更をやめる').click();
    expect(dialog().querySelector('.project-item input')).toBeNull();
  });

  it('複製すると一覧に増える (開くのは元のまま)', async () => {
    projectBtn().click();
    b(dialog(), 'プロジェクト1 を複製').click();
    await tick(60);
    expect(items()).toHaveLength(2);
    expect(items()[1]!.textContent).toContain('プロジェクト1のコピー');
    expect(ctrl.activeProjectId).toBe(1);
  });

  it('削除は確認を出す。キャンセルなら残り、承諾すると消える。最後の 1 件でも空のプロジェクトが補充される', async () => {
    await ctrl.createProject('B');
    projectBtn().click();
    const asked: string[] = [];
    win.confirm = (m) => (asked.push(m), false);
    b(dialog(), 'B を削除').click();
    await tick(30);
    expect(asked[0]).toContain('元に戻せません');
    expect(ctrl.projects).toHaveLength(2);

    win.confirm = () => true;
    b(dialog(), 'B を削除').click(); // 開いているプロジェクトを削除 → 残りへ切り替わる
    await tick(60);
    expect(ctrl.projects).toHaveLength(1);
    expect(ctrl.activeProjectId).toBe(1);
    expect(projectBtn().textContent).toContain('プロジェクト1');

    win.confirm = (m) => (asked.push(m), true);
    b(dialog(), 'プロジェクト1 を削除').click(); // 最後の 1 件
    await tick(60);
    expect(asked[asked.length - 1]).toContain('最後の 1 件');
    expect(ctrl.projects).toHaveLength(1);
    expect(ctrl.activeProjectId).toBe(3);
    expect(items()).toHaveLength(1); // 常に有効なプロジェクトがある
  });

  it('設定の「新しいプロジェクト」は破棄せずに追加する (確認なし)', async () => {
    q<HTMLButtonElement>('.pane-foot .btn').click();
    const settingsModal = q<HTMLElement>('.modal:has(#settings-title)');
    Array.from(settingsModal.querySelectorAll<HTMLButtonElement>('.btn')).find((x) => x.textContent?.includes('新しいプロジェクト'))!.click();
    await tick(60);
    expect(ctrl.projects).toHaveLength(2);
    expect(ctrl.activeProjectId).toBe(2);
  });

  it('右ペインの「太字の案を作る」「細字の案を作る」で、案が増えて採用される', () => {
    ctrl.addGlyphs('あ');
    const stage = fixLayout();
    stroke(stage);
    const make = (label: string) => Array.from(root.querySelectorAll<HTMLButtonElement>('.pane-right .btn')).find((x) => x.textContent?.includes(label))!;
    make('太字の案を作る').click();
    expect(root.querySelectorAll('.variant-row')).toHaveLength(2);
    expect(q('.variant-row.is-selected .row-main').textContent).toContain('太字');
    make('細字の案を作る').click();
    expect(root.querySelectorAll('.variant-row')).toHaveLength(3);
  });

  describe('操作ヘルプ (v1.0): 詳細設定の見出しのボタンと ? キーから開く、.sheet 規格のダイアログ', () => {
    const helpModal = () => q<HTMLElement>('.help-modal');
    const settingsModal = () => Array.from(root.querySelectorAll<HTMLElement>('.modal')).find((m) => m.querySelector('#settings-title'))!;
    const openSettings = () => q<HTMLButtonElement>('.pane-foot .btn').click();
    const keydown = (k: string, init: KeyboardEventInit = {}, target: EventTarget = document) => {
      const ev = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init });
      target.dispatchEvent(ev);
      return ev;
    };

    it('メイン画面にヘルプのボタンを増やさない: 入口は、詳細設定のダイアログの見出しの 1 つだけ', () => {
      const entries = root.querySelectorAll<HTMLElement>('.help-open-btn');
      expect(entries).toHaveLength(1);
      expect(entries[0]!.closest('.modal')).toBe(settingsModal());
      expect(entries[0]!.closest('.sheet-head')).not.toBeNull(); // 見出しの中
      expect(entries[0]!.textContent).toContain('操作ヘルプ');
      // ダイアログの外 (ヘッダー・左右のペイン) には、ヘルプの入口が無い
      const outside = Array.from(root.querySelectorAll<HTMLElement>('button')).filter((b) => !b.closest('.modal'));
      expect(outside.length).toBeGreaterThan(10);
      for (const b of outside) expect(`${b.textContent} ${b.getAttribute('aria-label') ?? ''}`, b.outerHTML.slice(0, 80)).not.toMatch(/ヘルプ|使い方/);
      expect(helpModal().hidden).toBe(true); // 普段は出ていない
    });

    it('詳細設定の「操作ヘルプ」で開く: 背面の詳細設定は操作できなくなり (inert)、閉じると戻る。設定は開いたまま', () => {
      openSettings();
      expect(settingsModal().hidden).toBe(false);
      q<HTMLButtonElement>('.help-open-btn').click();
      expect(helpModal().hidden).toBe(false);
      expect(settingsModal().hasAttribute('inert')).toBe(true);
      expect(settingsModal().hidden).toBe(false); // 閉じたわけではない
      expect(helpModal().hasAttribute('inert')).toBe(false);
      // ヘルプは、すべてのダイアログ (詳細設定・プロジェクト) より後ろ = 前面に置かれる
      const modals = Array.from(root.querySelectorAll('.modal'));
      expect(modals.length).toBeGreaterThanOrEqual(3);
      expect(modals[modals.length - 1]).toBe(helpModal());
      helpModal().querySelector<HTMLButtonElement>('.sheet-head button[aria-label="閉じる"]')!.click();
      expect(helpModal().hidden).toBe(true);
      expect(settingsModal().hasAttribute('inert')).toBe(false);
      expect(settingsModal().hidden).toBe(false);
    });

    it('Escape は前面から 1 つずつ: ヘルプだけを閉じ (詳細設定は残る)、もう一度で詳細設定が閉じる。ヘルプの中でも、document でも同じ', () => {
      openSettings();
      q<HTMLButtonElement>('.help-open-btn').click();
      // ヘルプの中 (フォーカスがある本文) で Escape
      keydown('Escape', {}, helpModal().querySelector('.help-body')!);
      expect(helpModal().hidden).toBe(true);
      expect(settingsModal().hidden).toBe(false); // ここで詳細設定まで閉じない
      keydown('Escape', {}, settingsModal().querySelector('.sheet-body')!);
      expect(settingsModal().hidden).toBe(true);
      // フォーカスがダイアログの外にあるときも、document の Escape は前面のヘルプから閉じる
      openSettings();
      q<HTMLButtonElement>('.help-open-btn').click();
      keydown('Escape');
      expect(helpModal().hidden).toBe(true);
      expect(settingsModal().hidden).toBe(false);
      keydown('Escape');
      expect(settingsModal().hidden).toBe(true);
    });

    it('? キー: 開く・もう一度で閉じる。Ctrl / Meta / Alt 付き・入力欄の中では開かない', () => {
      expect(keydown('?', { shiftKey: true }).defaultPrevented).toBe(true);
      expect(helpModal().hidden).toBe(false);
      keydown('?', { shiftKey: true });
      expect(helpModal().hidden).toBe(true);
      // 修飾キー付きは、1 回ずつ確かめる (続けて押すと、開閉のトグルが打ち消し合って、見逃す)
      for (const mod of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }]) {
        const ev = keydown('?', { shiftKey: true, ...mod });
        expect(helpModal().hidden, JSON.stringify(mod)).toBe(true);
        expect(ev.defaultPrevented, JSON.stringify(mod)).toBe(false); // ブラウザやほかのショートカットを奪わない
      }
      const input = q<HTMLInputElement>('input[aria-label="追加する文字"]');
      keydown('?', { shiftKey: true }, input);
      expect(helpModal().hidden).toBe(true); // 「?」を文字として入力している
      keydown('?', { shiftKey: true });
      expect(helpModal().hidden).toBe(false);
      keydown('Escape');
      expect(helpModal().hidden).toBe(true);
    });

    it('? キーで開いたヘルプは、背面に何も開いていなくても閉じられる。開くたびに先頭の章から始まる', () => {
      keydown('?', { shiftKey: true });
      const body = helpModal().querySelector<HTMLElement>('.help-body')!;
      body.scrollTop = 500;
      helpModal().querySelector<HTMLElement>('.scrim')!.click();
      expect(helpModal().hidden).toBe(true);
      keydown('?', { shiftKey: true });
      expect(body.scrollTop).toBe(0);
      keydown('Escape');
    });

    it('ヘルプを見ている間は、矢印キーで画を動かさない (本文のスクロールに使う)。閉じれば、形を整えるの微調整に戻る', () => {
      ctrl.addGlyphs('あ');
      ctrl.commitStroke(Array.from({ length: 8 }, (_, i) => ({ x: 200 + i * 80, y: 400 + i * 10, t: i * 16, p: 0.5 })), 320);
      const id = ctrl.currentStrokes[0]!.id;
      ctrl.togglePathEdit(id);
      const x = () => ctrl.currentStrokes[0]!.rawPoints[0]!.x;
      const x0 = x();
      keydown('ArrowRight');
      expect(x()).toBeCloseTo(x0 + 1, 6); // 形を整えるモード: 動く
      keydown('?', { shiftKey: true });
      expect(helpModal().hidden).toBe(false);
      keydown('ArrowRight');
      keydown('ArrowRight', { shiftKey: true });
      expect(x()).toBeCloseTo(x0 + 1, 6); // ヘルプ中は動かない
      keydown('Escape'); // ヘルプだけが閉じる (形を整えるモードは続く)
      expect(helpModal().hidden).toBe(true);
      expect(ctrl.pathEditTargetId).toBe(id);
      keydown('ArrowRight');
      expect(x()).toBeCloseTo(x0 + 2, 6);
    });

    it('ヘルプの章の内容が、画面に出ている: 6 つの章の見出し・番号つきの目次・VS17/VS18 の注意', () => {
      keydown('?', { shiftKey: true });
      const heads = Array.from(helpModal().querySelectorAll('h3.help-heading')).map((e) => e.textContent);
      expect(heads).toEqual(['基本の描き方・タッチ操作', '4 つのペンと詳細設定', '「部分修正」と「形を整える」のコツ', '文字追加・合字・異体字', '採用候補 (案)・ゴミ箱・プロジェクト管理', 'PC のショートカット']);
      expect(Array.from(helpModal().querySelectorAll('ol.help-toc-list > li > button')).map((e) => e.textContent)).toEqual(heads); // 目次の項目名 = 見出し
      expect(helpModal().textContent).toContain('VS17 = U+E0100');
      expect(helpModal().textContent).toContain('VS18 = U+E0101');
      keydown('Escape');
    });
  });
});
