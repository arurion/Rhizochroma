import { MAX_ADVANCE_WIDTH } from '@rhizochroma/format';
import { VARIANT_NAME_MAX, type StudioController } from './controller';
import { clear, h } from './dom';
import { icon } from './icons';
import { MODEL_LABEL, formatNumber } from './labels';
import { iconButton, slider, switchRow, textButton } from './widgets';

export interface PaneHelpers {
  toast(message: string): void;
  /** 取り返しのつかない操作 (完全削除) の確認 */
  confirm(message: string): boolean;
  openSettings(): void;
  toggleAnimation(): void;
  openProjects(): void;
  /** コンパクト表示でドロワーを閉じる (広い画面では何もしない) */
  closeDrawer(): void;
}

export interface Pane {
  el: HTMLElement;
  update(reason: string): void;
}

const head = (title: string, onClose: () => void) =>
  h('div', { class: 'pane-head' }, h('h2', { class: 'pane-title on-glass-text' }, title), iconButton('close', '閉じる', onClose, 'drawer-close'));

/** 左: 文字の追加と一覧、ゴミ箱 */
export function createLeftPane(ctrl: StudioController, helpers: PaneHelpers): Pane {
  const input = h('input', {
    class: 'text-input',
    type: 'text',
    placeholder: '追加する文字 (例: あ𠮷 / U+3042 / 0x20BB7 / U+3041..U+3043)',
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
    if (r.restored.length) parts.push(`${r.restored.length} 文字をゴミ箱から復元`);
    if (r.existing.length) parts.push(`${r.existing.length} 文字は追加済み`);
    if (r.invalid.length) parts.push(`${r.invalid.length} 個は文字として使えません`);
    status.textContent = parts.join(' / ');
    input.value = '';
    if (r.added.length + r.existing.length + r.restored.length > 0) helpers.closeDrawer();
  });

  const projectName = h('span', { class: 'row-main' });
  const projectBtn = h('button', { class: 'row project-btn', type: 'button', 'aria-label': 'プロジェクトを切り替える' }, icon('folder'), projectName, h('span', { class: 'row-sub' }, '切替'));
  projectBtn.addEventListener('click', () => helpers.openProjects());
  const syncProject = (): void => {
    projectBtn.hidden = !ctrl.hasWorkspace;
    projectName.textContent = ctrl.activeProject?.name ?? '';
  };
  const rows = h('div', { class: 'rows', role: 'list' });
  const trashCount = h('span', { class: 'row-sub' });
  const trashToggle = h('button', { class: 'row trash-toggle', type: 'button', 'aria-expanded': 'false' }, icon('trash'), h('span', { class: 'row-main' }, 'ゴミ箱'), trashCount);
  const trashRows = h('div', { class: 'rows', role: 'list', hidden: true });
  trashToggle.addEventListener('click', () => {
    const open = trashRows.hidden;
    trashRows.hidden = !open;
    trashToggle.setAttribute('aria-expanded', String(open));
  });
  // ---- 合字 (OpenType liga): ゴミ箱と同じ開閉セクション。2〜24 文字の並びを 1 つのグリフにする ----
  const ligaCount = h('span', { class: 'row-sub' });
  const ligaToggle = h('button', { class: 'row liga-toggle', type: 'button', 'aria-expanded': 'false' }, icon('liga'), h('span', { class: 'row-main' }, '合字'), ligaCount);
  const seqInput = h('input', { class: 'text-input', type: 'text', placeholder: '構成する文字 (2〜24 文字。例: より / U+1F468 U+200D U+1F469)', 'aria-label': '合字の構成文字', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
  const targetInput = h('input', { class: 'text-input', type: 'text', placeholder: '置換先の既存の文字 (省略可。例: ゟ)', 'aria-label': '合字の置換先の文字', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
  const ligaStatus = h('p', { class: 'hint', 'aria-live': 'polite' });
  const ligaForm = h('form', { class: 'liga-form' }, seqInput, targetInput, h('button', { class: 'btn btn-primary', type: 'submit' }, icon('plus'), h('span', null, '合字を追加')));
  const ligaRows = h('div', { class: 'rows', role: 'list' });
  const ligaBody = h('div', { class: 'liga-body', hidden: true }, ligaForm, ligaStatus, ligaRows);
  ligaToggle.addEventListener('click', () => {
    const open = ligaBody.hidden;
    ligaBody.hidden = !open;
    ligaToggle.setAttribute('aria-expanded', String(open));
  });
  ligaForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const r = ctrl.addLigature(seqInput.value, targetInput.value);
    if (r.ok) {
      helpers.toast(r.created ? `合字「${seqInput.value.trim()}」を追加しました。キャンバスに描いてください` : `合字「${seqInput.value.trim()}」を追加しました (既存の文字を置換先にしました)`);
      seqInput.value = '';
      targetInput.value = '';
      ligaStatus.textContent = '';
      helpers.closeDrawer();
    } else {
      ligaStatus.textContent =
        r.reason === 'exists' ? '同じ並びの合字は追加済みです (開きました)' : r.reason === 'bad-target' ? '置換先は 1 文字で入力してください' : '構成する文字は 2〜24 文字で入力してください';
      if (r.reason === 'exists') helpers.closeDrawer();
    }
  });
  const renderLigatures = (): void => {
    clear(ligaRows);
    const list = ctrl.ligatureEntries();
    ligaCount.textContent = String(list.length);
    for (const l of list) {
      const row = h(
        'div',
        { class: 'row has-actions liga-row', role: 'listitem', 'data-target': l.target },
        h(
          'button',
          { class: 'row-hit', type: 'button' },
          h('span', { class: 'row-main' }, l.label),
          h('span', { class: 'row-sub' }, `→ ${l.targetLabel}${l.strokeCount > 0 ? ` · ${l.strokeCount} 画` : ''}${l.trashed ? ' · ゴミ箱' : ''}`),
        ),
        iconButton('trash', `合字「${l.label}」を外す`, () => {
          if (ctrl.removeLigature(l.sequence)) helpers.toast(l.own ? `合字「${l.label}」を外しました (描いた内容はゴミ箱にあります)` : `合字「${l.label}」を外しました`);
        }),
      );
      row.querySelector('.row-hit')!.addEventListener('click', () => {
        ctrl.selectGlyph(l.target);
        helpers.closeDrawer();
      });
      ligaRows.append(row);
    }
    if (list.length === 0) ligaRows.append(h('p', { class: 'summary' }, 'まだありません。2 文字以上の並びを、1 つのグリフにできます'));
  };

  // ---- 異体字 (Unicode 異体字シーケンス: 基底文字 + 異体字選択子): 合字と同じ開閉セクション ----
  const vsCount = h('span', { class: 'row-sub' });
  const vsToggle = h('button', { class: 'row liga-toggle', type: 'button', 'aria-expanded': 'false' }, icon('variant'), h('span', { class: 'row-main' }, '異体字'), vsCount);
  const vsBase = h('input', { class: 'text-input', type: 'text', placeholder: '基底の文字 (1 文字。例: 辻)', 'aria-label': '異体字の基底文字', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
  const vsSelector = h('input', { class: 'text-input', type: 'text', placeholder: '選択子 (VS 番号 1〜256 か、U+E0101)', 'aria-label': '異体字の選択子', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
  const vsStatus = h('p', { class: 'hint', 'aria-live': 'polite' });
  const vsForm = h('form', { class: 'liga-form' }, vsBase, vsSelector, h('button', { class: 'btn btn-primary', type: 'submit' }, icon('plus'), h('span', null, '異体字を追加')));
  const vsRows = h('div', { class: 'rows', role: 'list' });
  const vsBody = h('div', { class: 'liga-body', hidden: true }, vsForm, vsStatus, vsRows);
  vsToggle.addEventListener('click', () => {
    const open = vsBody.hidden;
    vsBody.hidden = !open;
    vsToggle.setAttribute('aria-expanded', String(open));
  });
  vsForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const r = ctrl.addVariation(vsBase.value, vsSelector.value);
    if (r.ok) {
      helpers.toast('異体字を追加しました。キャンバスに描いてください (基底の文字が下絵に出ます)');
      vsBase.value = '';
      vsSelector.value = '';
      vsStatus.textContent = '';
      helpers.closeDrawer();
    } else {
      vsStatus.textContent =
        r.reason === 'exists'
          ? 'その組の異体字は追加済みです (開きました)'
          : r.reason === 'bad-base'
            ? '基底の文字は 1 文字で入力してください'
            : r.reason === 'bad-selector'
              ? '選択子は VS 番号 (1〜256) か U+E0100〜U+E01EF / U+FE00〜U+FE0F で入力してください'
              : '基底の文字に、異体字選択子そのものは使えません';
      if (r.reason === 'exists') helpers.closeDrawer();
    }
  });
  const renderVariations = (): void => {
    clear(vsRows);
    const list = ctrl.variationEntries();
    vsCount.textContent = String(list.length);
    for (const v of list) {
      const row = h(
        'div',
        { class: 'row has-actions liga-row', role: 'listitem', 'data-key': v.key },
        h('button', { class: 'row-hit', type: 'button' }, h('span', { class: 'row-main' }, v.label), h('span', { class: 'row-sub' }, `${v.kind} · ${v.selectorLabel}${v.strokeCount > 0 ? ` · ${v.strokeCount} 画` : ''}`)),
        iconButton('trash', `異体字「${v.label}」を外す`, () => {
          if (ctrl.removeVariation(v.base, v.selector)) helpers.toast(`異体字「${v.label}」を外しました (描いた内容はゴミ箱にあります)`);
        }),
      );
      row.querySelector('.row-hit')!.addEventListener('click', () => {
        ctrl.selectGlyph(v.key);
        helpers.closeDrawer();
      });
      vsRows.append(row);
    }
    if (list.length === 0) vsRows.append(h('p', { class: 'summary' }, 'まだありません。基底の文字に、異体字選択子を組み合わせた字形を作れます'));
  };

  const el = h(
    'aside',
    { class: 'pane pane-left glass', 'aria-label': '文字' },
    head('文字', helpers.closeDrawer),
    h('div', { class: 'pane-tools' }, projectBtn, form, status),
    h('div', { class: 'pane-body content' }, rows, h('div', { class: 'liga' }, ligaToggle, ligaBody), h('div', { class: 'liga' }, vsToggle, vsBody), h('div', { class: 'trash' }, trashToggle, trashRows)),
  );

  const renderGlyphs = (): void => {
    clear(rows);
    for (const g of ctrl.glyphEntries()) {
      const selected = g.key === ctrl.currentKey;
      const isNotdef = g.kind === 'notdef';
      const row = h(
        'div',
        { class: `row has-actions glyph-row${selected ? ' is-selected' : ''}`, 'data-key': g.key, 'aria-current': selected ? 'true' : null, role: 'listitem' },
        h(
          'button',
          { class: 'row-hit', type: 'button' },
          g.mark === null ? null : h('span', { class: 'glyph-char' }, g.mark),
          h('span', { class: 'row-main', title: g.label }, g.main),
          h('span', { class: 'row-sub' }, `${g.strokeCount > 0 ? `${g.strokeCount} 画` : ''}${g.variantCount > 1 ? ` · ${g.variantCount} 案` : ''}`),
        ),
        // .notdef は削除できない
        isNotdef
          ? null
          : iconButton('trash', `${g.label} をゴミ箱へ`, () => {
              if (ctrl.trashGlyph(g.key)) helpers.toast(`${g.label} をゴミ箱に移しました`);
            }),
      );
      row.querySelector('.icon-btn')?.addEventListener('click', (e) => e.stopPropagation());
      row.addEventListener('click', () => {
        ctrl.selectGlyph(g.key);
        helpers.closeDrawer();
      });
      rows.append(row);
    }
  };

  const trashRow = (title: string, sub: string, mark: string | null, onRestore: () => void, onPurge: () => void): HTMLElement =>
    h(
      'div',
      { class: 'row has-actions trash-row', role: 'listitem' },
      mark === null ? null : h('span', { class: 'glyph-char' }, mark),
      h('span', { class: 'row-main', title }, title),
      h('span', { class: 'row-sub' }, sub),
      iconButton('reset', `${title} を復元`, onRestore),
      iconButton('trash', `${title} を完全に削除…`, onPurge, 'danger-btn'),
    );

  const renderTrash = (): void => {
    clear(trashRows);
    const glyphs = ctrl.trashedGlyphs();
    const variants = ctrl.currentTrashedVariants;
    trashCount.textContent = String(glyphs.length + variants.length);
    for (const g of glyphs) {
      trashRows.append(
        trashRow(
          g.label,
          `${g.key}${g.strokeCount > 0 ? ` · ${g.strokeCount} 画` : ''}`,
          g.mark, // 異体字は基底の 1 文字だけ (全体の名前は title / ボタンの名前に出る)。合字は null (複数文字は入らない)
          () => {
            if (ctrl.restoreGlyph(g.key)) helpers.toast(`${g.label} を復元しました`);
          },
          () => {
            if (helpers.confirm(`「${g.label}」を完全に削除しますか?\n描いた内容はすべて失われ、元に戻せません。`) && ctrl.purgeGlyph(g.key)) helpers.toast(`${g.label} を完全に削除しました`);
          },
        ),
      );
    }
    for (const v of variants) {
      trashRows.append(
        trashRow(
          v.name,
          `この文字の案${v.strokes.length > 0 ? ` · ${v.strokes.length} 画` : ''}`,
          null,
          () => {
            // いま採用中の案は上書きせず、共存させる
            if (ctrl.restoreVariant(v.id)) helpers.toast(`${v.name} を復元しました (採用中の案はそのままです)`);
          },
          () => {
            if (helpers.confirm(`「${v.name}」を完全に削除しますか?\n描いた内容はすべて失われ、元に戻せません。`) && ctrl.purgeVariant(v.id)) helpers.toast(`${v.name} を完全に削除しました`);
          },
        ),
      );
    }
    if (glyphs.length + variants.length === 0) trashRows.append(h('p', { class: 'summary' }, 'ゴミ箱は空です'));
  };

  renderGlyphs();
  renderTrash();
  renderLigatures();
  renderVariations();
  syncProject();
  return {
    el,
    update(reason) {
      if (reason === 'project' || reason === 'workspace') syncProject();
      if (reason === 'glyph' || reason === 'project' || reason.startsWith('store:')) {
        renderGlyphs();
        renderTrash();
        renderLigatures();
        renderVariations();
      }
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
  const bleedSw = switchRow('枠の外にも描く (広い紙)', (on) => ctrl.setPrefs({ bleed: on }));
  const loupeSw = switchRow('形を整える中の拡大プレビュー', (on) => ctrl.setPrefs({ editLoupe: on }));

  const variantRows = h('div', { class: 'rows', role: 'list' });
  const newVariantBtn = iconButton('plus', '新しい案を作る', () => {
    ctrl.newVariant();
    helpers.toast('新しい案を作りました');
  });
  const dupVariantBtn = iconButton('copy', 'いまの案を複製して新しい案にする', () => {
    ctrl.duplicateVariant();
    helpers.toast('案を複製しました');
  });
  const boldBtn = textButton('太字の案を作る', () => {
    const v = ctrl.createWeightVariant('bold');
    helpers.toast(`「${v.name}」を作りました`);
  });
  const lightBtn = textButton('細字の案を作る', () => {
    const v = ctrl.createWeightVariant('light');
    helpers.toast(`「${v.name}」を作りました`);
  });
  // 送り幅: 文字ごとの横幅 (次の文字までの間隔)。合字では、構成文字の送り幅の合計に合わせるボタンも出す
  const advance = slider({
    label: '送り幅',
    min: 0,
    max: MAX_ADVANCE_WIDTH,
    step: 10,
    value: ctrl.advanceWidth,
    format: (v) => `${formatNumber(v)}`,
    onInput: (v) => ctrl.setAdvanceWidth(v),
  });
  // 数値の直接入力 (スライダーは 0〜8000 と広いので、細かい値はこちら)。確定 (change) で反映する
  const advanceNum = h('input', { class: 'text-input', type: 'number', min: 0, max: MAX_ADVANCE_WIDTH, step: 1, inputmode: 'numeric', 'aria-label': '送り幅 (数値で指定)' });
  advanceNum.addEventListener('change', () => {
    const v = Number(advanceNum.value);
    if (advanceNum.value.trim() !== '' && Number.isFinite(v)) ctrl.setAdvanceWidth(v);
    advanceNum.value = String(ctrl.advanceWidth); // 丸め・範囲内への補正を戻す
  });
  const advanceSum = textButton('構成文字の合計に合わせる', () => {
    const w = ctrl.suggestedAdvance();
    if (w !== null && ctrl.setAdvanceWidth(w)) helpers.toast(`送り幅を ${w} にしました`);
  });
  const syncAdvance = (): void => {
    advance.set(ctrl.advanceWidth);
    advanceNum.value = String(ctrl.advanceWidth);
    const s = ctrl.suggestedAdvance();
    advanceSum.hidden = s === null;
    advanceSum.textContent = ctrl.currentKey.startsWith('vs:') ? '基底文字の送り幅に合わせる' : '構成文字の合計に合わせる';
    advanceSum.disabled = s === null || s === ctrl.advanceWidth;
  };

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
      h('section', { class: 'group' }, h('h3', { class: 'group-title' }, '表示'), guidesOn.el, xray.el, bleedSw.el, loupeSw.el, stylus.el),
      h('section', { class: 'group' }, h('h3', { class: 'group-title' }, '送り幅'), advance.el, h('label', { class: 'field' }, h('span', { class: 'field-label' }, '数値で指定 (最大 8000)'), advanceNum), h('div', { class: 'btn-row' }, advanceSum)),
      h('section', { class: 'group' }, h('div', { class: 'group-head' }, h('h3', { class: 'group-title' }, '案 (書き出されるのは採用中の案)'), h('span', { class: 'head-actions' }, newVariantBtn, dupVariantBtn)), variantRows, h('div', { class: 'btn-row' }, boldBtn, lightBtn)),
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
      const sketching = id === ctrl.sketchTargetId;
      row.classList.toggle('is-sketching', sketching);
      row.querySelector('button[aria-label^="部分修正"]')?.setAttribute('aria-pressed', String(sketching));
      const editing = id === ctrl.pathEditTargetId;
      row.classList.toggle('is-editing', editing);
      row.querySelector('button[aria-label^="形を整える"]')?.setAttribute('aria-pressed', String(editing));
    }
  };

  /** 部分修正: 押すと、次に描く 1 本でこの画の一部を描き直す。もう一度押すと解除。 */
  const sketchBtn = (id: number): HTMLButtonElement => {
    const b = iconButton('redraw', '部分修正: 次に描く線でこの画の一部を描き直す', () => {
      if (ctrl.toggleSketchEdit(id)) helpers.toast('直したい部分をなぞるように描いてください (両端が元の線の近くに来るように)');
    }, 'only-selected');
    b.setAttribute('aria-pressed', 'false');
    return b;
  };

  /** 形を整える: 入っている間、点をドラッグで曲げ、線をドラッグで動かす (PC は矢印キーで微調整)。もう一度押すと終わる。 */
  const editBtn = (id: number): HTMLButtonElement => {
    const b = iconButton('move', '形を整える: 点をドラッグで曲げ、線をドラッグで動かす (PC は矢印キーで微調整)', () => {
      if (ctrl.togglePathEdit(id)) helpers.toast('点をドラッグで曲げ、線をドラッグで動かせます (PC は矢印キーで微調整)');
    }, 'only-selected');
    b.setAttribute('aria-pressed', 'false');
    return b;
  };

  const renderStrokes = (): void => {
    clear(strokeRows);
    const strokes = ctrl.currentStrokes;
    strokeTitle.textContent = strokes.length > 0 ? `書き順 (${strokes.length} 画)` : '書き順';
    playBtn.disabled = strokes.length === 0;
    strokes.forEach((s, i) => {
      const row = h(
        'div',
        { class: `row has-actions stroke-row${s.visible ? '' : ' is-hidden'}`, 'data-id': s.id, role: 'listitem' },
        h('button', { class: 'row-hit', type: 'button' }, h('span', { class: 'row-main' }, `${i + 1} 画目`), h('span', { class: 'row-sub' }, s.preset)),
        h(
          'span',
          { class: 'row-actions' },
          iconButton('up', '書き順を 1 つ前へ', () => ctrl.moveStroke(s.id, -1), 'only-selected'),
          iconButton('down', '書き順を 1 つ後ろへ', () => ctrl.moveStroke(s.id, 1), 'only-selected'),
          sketchBtn(s.id),
          editBtn(s.id),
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

  // 案の名前変更 (その場の入力欄。プロジェクト一覧と同じ操作感)。Undo 履歴には載せない。
  let renamingVariantId: number | null = null;
  const renderVariants = (): void => {
    clear(variantRows);
    const active = ctrl.currentVariant.id;
    const variants = ctrl.currentVariants;
    if (renamingVariantId !== null && !variants.some((v) => v.id === renamingVariantId)) renamingVariantId = null;
    for (const v of variants) {
      if (renamingVariantId === v.id) {
        const input = h('input', { class: 'text-input', type: 'text', value: v.name, 'aria-label': '案の名前', maxlength: VARIANT_NAME_MAX, autocomplete: 'off' });
        const stop = (): void => {
          renamingVariantId = null;
          renderVariants();
        };
        const commit = (): void => {
          renamingVariantId = null;
          if (ctrl.renameVariant(v.id, input.value)) return; // 成功すると store 通知で再描画される
          helpers.toast('名前を入力してください');
          renamingVariantId = v.id; // 空のままなら入力を続けられるようにする
          renderVariants();
        };
        input.addEventListener('keydown', (e) => {
          if ((e as KeyboardEvent).key === 'Enter') commit();
          if ((e as KeyboardEvent).key === 'Escape') {
            e.stopPropagation();
            stop();
          }
        });
        variantRows.append(
          h('div', { class: 'row has-actions variant-row is-renaming', 'data-id': v.id, role: 'listitem' }, input, iconButton('check', '案の名前を決定', commit), iconButton('close', '名前の変更をやめる', stop)),
        );
        queueMicrotask(() => {
          input.focus();
          input.select();
        });
        continue;
      }
      const selected = v.id === active;
      const row = h(
        'div',
        { class: `row has-actions variant-row${selected ? ' is-selected' : ''}`, 'data-id': v.id, role: 'listitem', 'aria-current': selected ? 'true' : null },
        h('button', { class: 'row-hit', type: 'button' }, h('span', { class: 'row-main' }, v.name), h('span', { class: 'row-sub' }, `${v.strokes.length} 画${selected ? ' · 採用中' : ''}`)),
        iconButton('edit', `${v.name} の名前を変える`, () => {
          renamingVariantId = v.id;
          renderVariants();
        }),
        iconButton('trash', `${v.name} をゴミ箱へ`, () => {
          if (ctrl.trashVariant(v.id)) helpers.toast(`${v.name} をゴミ箱に移しました (左の「ゴミ箱」から戻せます)`);
        }),
      );
      row.querySelectorAll('.icon-btn').forEach((b) => b.addEventListener('click', (e) => e.stopPropagation()));
      row.addEventListener('click', () => ctrl.setVariant(v.id));
      variantRows.append(row);
    }
  };

  const syncPrefs = (): void => {
    const p = ctrl.prefs;
    guidesOn.set(p.guideEm || p.guideFace || p.guideBaseline || p.guideCenter);
    xray.set(p.xray);
    stylus.set(p.stylusOnly);
    bleedSw.set(p.bleed);
    loupeSw.set(p.editLoupe);
  };

  renderPresets();
  renderVariants();
  renderStrokes();
  syncPrefs();
  syncAdvance();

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
      if (reason === 'glyph' || reason === 'project' || reason.startsWith('store:')) {
        if (reason === 'glyph' || reason === 'project') renamingVariantId = null;
        renderVariants();
        renderStrokes();
        syncAdvance();
      }
      if (reason === 'selection' || reason === 'hover' || reason === 'stroke' || reason === 'sketch' || reason === 'pathedit') syncStrokeClasses();
      if (reason === 'prefs' || reason === 'project') syncPrefs();
    },
  };
}
