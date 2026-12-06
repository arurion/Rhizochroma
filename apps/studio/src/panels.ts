import type { StudioController } from './controller';
import { clear, h } from './dom';
import { icon } from './icons';
import { MODEL_LABEL, formatNumber } from './labels';
import { iconButton, slider, switchRow, textButton } from './widgets';

export interface PaneHelpers {
  toast(message: string): void;
  openSettings(): void;
  toggleAnimation(): void;
  /** コンパクト表示でドロワーを閉じる (広い画面では何もしない) */
  closeDrawer(): void;
}

export interface Pane {
  el: HTMLElement;
  update(reason: string): void;
}

const head = (title: string, onClose: () => void) =>
  h('div', { class: 'pane-head' }, h('h2', { class: 'pane-title on-glass-text' }, title), iconButton('close', '閉じる', onClose, 'drawer-close'));

/** 左: 文字の追加と一覧 */
export function createLeftPane(ctrl: StudioController, helpers: PaneHelpers): Pane {
  const input = h('input', {
    class: 'text-input',
    type: 'text',
    placeholder: '追加する文字 (例: あ𠮷)',
    'aria-label': '追加する文字',
    autocomplete: 'off',
    autocapitalize: 'off',
    spellcheck: 'false',
  });
  const status = h('p', { class: 'hint on-glass-text', 'aria-live': 'polite' });
  const form = h('form', { class: 'add-row' }, input, h('button', { class: 'btn btn-primary', type: 'submit' }, icon('plus'), h('span', null, '追加')));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const r = ctrl.addGlyphs(input.value);
    const parts: string[] = [];
    if (r.added.length) parts.push(`${r.added.length} 文字を追加`);
    if (r.existing.length) parts.push(`${r.existing.length} 文字は追加済み`);
    if (r.invalid.length) parts.push(`${r.invalid.length} 個は文字として使えません`);
    status.textContent = parts.join(' / ');
    input.value = '';
    if (r.added.length + r.existing.length > 0) helpers.closeDrawer();
  });
  const rows = h('div', { class: 'rows', role: 'list' });
  const el = h('aside', { class: 'pane pane-left glass', 'aria-label': '文字' }, head('文字', helpers.closeDrawer), h('div', { class: 'pane-tools' }, form, status), h('div', { class: 'pane-body content' }, rows));

  const render = (): void => {
    clear(rows);
    for (const g of ctrl.glyphEntries()) {
      const selected = g.key === ctrl.currentKey;
      const row = h(
        'button',
        { class: `row glyph-row${selected ? ' is-selected' : ''}`, type: 'button', 'data-key': g.key, 'aria-current': selected ? 'true' : null, role: 'listitem' },
        h('span', { class: 'glyph-char' }, g.codePoint === null ? '∅' : g.label),
        h('span', { class: 'row-main' }, g.codePoint === null ? '.notdef (未定義)' : g.key),
        h('span', { class: 'row-sub' }, g.strokeCount > 0 ? `${g.strokeCount} 画` : ''),
      );
      row.addEventListener('click', () => {
        ctrl.selectGlyph(g.key);
        helpers.closeDrawer();
      });
      rows.append(row);
    }
  };
  render();
  return {
    el,
    update(reason) {
      if (reason === 'glyph' || reason === 'project' || reason.startsWith('store:')) render();
    },
  };
}

/** 右: 道具 (プリセット・太さ・手ブレ補正)・表示・書き順。詳細係数と保存は設定モーダルへ (SPEC §5.3)。 */
export function createRightPane(ctrl: StudioController, helpers: PaneHelpers): Pane & { setPlaying(on: boolean): void } {
  const presetRows = h('div', { class: 'rows', role: 'list' });
  const width = slider({
    label: '太さ',
    min: 0.5,
    max: 50,
    step: 0.5,
    value: ctrl.pen.baseWidth,
    format: (v) => `${formatNumber(v)} px`,
    onInput: (v) => ctrl.setBaseWidth(v),
  });
  const smoothing = slider({
    label: '手ブレ補正',
    min: 1,
    max: 20,
    step: 1,
    value: ctrl.pen.smoothing,
    format: (v) => String(Math.round(v)),
    onInput: (v) => ctrl.setSmoothing(v),
  });
  const reset = textButton('プリセットの値に戻す', () => ctrl.resetPen(), { icon: 'reset' });
  reset.classList.add('reset-btn');

  const guidesOn = switchRow('ガイド', (on) => {
    ctrl.setPrefs(
      on
        ? { guideEm: true, guideBaseline: true }
        : { guideEm: false, guideFace: false, guideBaseline: false, guideCenter: false },
    );
  });
  const xray = switchRow('X-Ray (輪郭と制御点)', (on) => ctrl.setPrefs({ xray: on }));
  const stylus = switchRow('スタイラス優先 (指では描かない)', (on) => ctrl.setPrefs({ stylusOnly: on }));

  const strokeTitle = h('h3', { class: 'group-title' }, '書き順');
  const playBtn = iconButton('play', '書き順を再生', () => helpers.toggleAnimation(), 'play-btn');
  const strokeRows = h('div', { class: 'rows', role: 'list' });

  const el = h(
    'aside',
    { class: 'pane pane-right glass', 'aria-label': '道具と画数' },
    head('道具と画数', helpers.closeDrawer),
    h(
      'div',
      { class: 'pane-body content' },
      h('section', { class: 'group' }, h('h3', { class: 'group-title' }, 'ペン'), presetRows, width.el, smoothing.el, reset),
      h('section', { class: 'group' }, h('h3', { class: 'group-title' }, '表示'), guidesOn.el, xray.el, stylus.el),
      h('section', { class: 'group' }, h('div', { class: 'group-head' }, strokeTitle, playBtn), strokeRows),
      h('div', { class: 'pane-foot' }, textButton('詳細設定', () => helpers.openSettings(), { icon: 'gear' })),
    ),
  );

  const renderPresets = (): void => {
    clear(presetRows);
    for (const p of ctrl.library) {
      const selected = p.id === ctrl.pen.presetId;
      const tag = selected && ctrl.penDirty ? h('span', { class: 'tag' }, '変更あり') : null;
      const row = h(
        'button',
        { class: `row preset-row${selected ? ' is-selected' : ''}`, type: 'button', 'aria-pressed': selected ? 'true' : 'false', role: 'listitem' },
        h('span', { class: 'row-main' }, p.name),
        tag,
        h('span', { class: 'row-sub' }, p.isBuiltin ? MODEL_LABEL[p.model] : `${MODEL_LABEL[p.model]} · 保存済み`),
      );
      row.addEventListener('click', () => ctrl.selectPreset(p.id));
      presetRows.append(row);
    }
    reset.hidden = !ctrl.penDirty;
  };

  const syncStrokeClasses = (): void => {
    for (const row of strokeRows.querySelectorAll<HTMLElement>('.stroke-row')) {
      const id = Number(row.dataset.id);
      row.classList.toggle('is-selected', id === ctrl.selectedStrokeId);
      row.classList.toggle('is-hover', id === ctrl.hoverStrokeId);
    }
  };

  const renderStrokes = (): void => {
    clear(strokeRows);
    const strokes = ctrl.currentCanvas.strokes;
    strokeTitle.textContent = strokes.length > 0 ? `書き順 (${strokes.length} 画)` : '書き順';
    playBtn.disabled = strokes.length === 0;
    strokes.forEach((s, i) => {
      const row = h(
        'div',
        { class: `row stroke-row${s.visible ? '' : ' is-hidden'}`, 'data-id': s.id, role: 'listitem' },
        h('button', { class: 'row-hit', type: 'button' }, h('span', { class: 'row-main' }, `${i + 1} 画目`), h('span', { class: 'row-sub' }, s.preset)),
        h(
          'span',
          { class: 'row-actions' },
          iconButton('up', '書き順を 1 つ前へ', () => ctrl.moveStroke(s.id, -1), 'only-selected'),
          iconButton('down', '書き順を 1 つ後ろへ', () => ctrl.moveStroke(s.id, 1), 'only-selected'),
          iconButton('check', '今のペンをこの画に適用', () => {
            ctrl.applyPenToStroke(s.id);
            helpers.toast('今のペンを適用しました');
          }, 'only-selected'),
          iconButton(s.visible ? 'eye' : 'eyeOff', s.visible ? 'この画を隠す' : 'この画を表示', () => ctrl.toggleVisible(s.id)),
          iconButton('trash', 'この画を削除', () => ctrl.deleteStroke(s.id)),
        ),
      );
      row.querySelector('.row-hit')!.addEventListener('click', () => ctrl.selectStroke(s.id));
      row.addEventListener('pointerenter', () => ctrl.setHoverStroke(s.id));
      row.addEventListener('pointerleave', () => ctrl.setHoverStroke(null));
      strokeRows.append(row);
    });
    syncStrokeClasses();
  };

  const syncPrefs = (): void => {
    const p = ctrl.prefs;
    guidesOn.set(p.guideEm || p.guideFace || p.guideBaseline || p.guideCenter);
    xray.set(p.xray);
    stylus.set(p.stylusOnly);
  };

  renderPresets();
  renderStrokes();
  syncPrefs();

  return {
    el,
    setPlaying(on) {
      playBtn.replaceChildren(icon(on ? 'stop' : 'play'));
      playBtn.setAttribute('aria-label', on ? '再生を止める' : '書き順を再生');
      playBtn.title = on ? '再生を止める' : '書き順を再生';
    },
    update(reason) {
      if (reason === 'pen' || reason === 'presets' || reason === 'project') {
        renderPresets();
        width.set(ctrl.pen.baseWidth);
        smoothing.set(ctrl.pen.smoothing);
      }
      if (reason === 'glyph' || reason === 'project' || reason.startsWith('store:')) renderStrokes();
      if (reason === 'selection' || reason === 'hover' || reason === 'stroke') syncStrokeClasses();
      if (reason === 'prefs' || reason === 'project') syncPrefs();
    },
  };
}
