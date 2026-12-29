import { HINT_PPEM_CHOICES } from '@rhizochroma/exporter';
import { DEFAULT_WEIGHT_CLASS, LICENSE_PRESETS, WEIGHT_CLASSES } from '@rhizochroma/format';
import { DYNAMICS_RANGES, MODEL_PARAM_KEYS, type DynamicsParams } from '@rhizochroma/core';
import type { StudioController } from './controller';
import { clear, h } from './dom';
import { downloadBlob, pickTextFile } from './files';
import { checkFontInBrowser, loadFontFace, type LoadedFont } from './fontCheck';
import { MODEL_LABEL, PARAM_LABEL, PARAM_STEP, SAVE_ERROR_LABEL, formatNumber } from './labels';
import { iconButton, slider, switchRow, textButton, type SliderHandle } from './widgets';

export interface SettingsHelpers {
  toast(message: string): void;
  confirm(message: string): boolean;
  /** 操作ヘルプを開く (見出しのボタン。省略すると、ボタンは出ない) */
  openHelp?(): void;
}

export interface Settings {
  el: HTMLElement;
  open(): void;
  close(): void;
  readonly isOpen: boolean;
  update(reason: string): void;
}

const SAVE_LABEL: Record<string, string> = {
  idle: '変更はまだありません',
  pending: '保存待ちです',
  saving: '保存しています…',
  error: '自動保存に失敗しました。ブラウザの保存領域を確認してください',
};

/** 詳細設定: ペンの詳細係数とプリセット保存 (SPEC §5.3)・表示・書き出し。作業画面をすっきり保つため、ここに集約する。 */
export function createSettings(ctrl: StudioController, helpers: SettingsHelpers): Settings {
  // ---- ペンの詳細 ----
  const summary = h('p', { class: 'summary' });
  const paramsBox = h('div', { class: 'params' });
  const handles = new Map<keyof DynamicsParams, SliderHandle>();
  let builtFor = '';
  const resetBtn = textButton('プリセットの値に戻す', () => ctrl.resetPen(), { icon: 'reset' });
  const nameInput = h('input', { class: 'text-input', type: 'text', placeholder: 'プリセット名', 'aria-label': 'プリセット名', maxlength: 80, autocomplete: 'off' });
  const msg = h('p', { class: 'msg', 'aria-live': 'polite' });
  const reportSave = (r: { ok: boolean; reason?: string }, okText: string): void => {
    msg.textContent = r.ok ? '' : (SAVE_ERROR_LABEL[r.reason ?? ''] ?? '保存できませんでした');
    if (r.ok) helpers.toast(okText);
  };
  const saveAs = textButton('名前を付けて保存', () => {
    const r = ctrl.savePresetAs(nameInput.value);
    reportSave(r, 'プリセットを保存しました');
    if (r.ok) nameInput.value = '';
  }, { primary: true, icon: 'check' });
  const overwrite = textButton('このプリセットに上書き', () => {
    reportSave(ctrl.overwriteCurrentPreset(nameInput.value.trim() === '' ? undefined : nameInput.value), '上書きしました');
  }, { icon: 'check' });
  const del = textButton('このプリセットを削除', () => {
    if (!helpers.confirm(`「${ctrl.currentPreset.name}」を削除しますか?`)) return;
    if (ctrl.deleteCurrentPreset()) helpers.toast('削除しました');
  }, { icon: 'trash', danger: true });

  // ---- 表示 ----
  const sw = {
    glass: switchRow('ガラス効果 (透け・ぼかし)', (on) => ctrl.setPrefs({ glass: on })),
    guideEm: switchRow('EM の枠', (on) => ctrl.setPrefs({ guideEm: on })),
    guideFace: switchRow('字面の枠', (on) => ctrl.setPrefs({ guideFace: on })),
    guideBaseline: switchRow('ベースライン', (on) => ctrl.setPrefs({ guideBaseline: on })),
    guideCenter: switchRow('中心線', (on) => ctrl.setPrefs({ guideCenter: on })),
  };

  // ---- 太字・細字の案 ----
  const weightStep = slider({
    label: '太字・細字の変化量',
    min: 0.5,
    max: 20,
    step: 0.5,
    value: ctrl.prefs.weightStep,
    format: (v) => `${formatNumber(v)} px`,
    onInput: (v) => ctrl.setPrefs({ weightStep: v }),
  });

  // ---- 書き出しのヒンティング (既定オフ。オフの間は ppem を無効にして、配置を動かさない) ----
  const hintSw = switchRow('書き出し時にグリッドへ合わせる (ヒンティング)', (on) => ctrl.setPrefs({ hinting: on }));
  const ppemBtns = HINT_PPEM_CHOICES.map((p) => {
    const b = h('button', { class: 'btn', type: 'button', 'aria-pressed': 'false', 'aria-label': `格子 ${p} ppem` }, `${p} ppem`);
    b.addEventListener('click', () => ctrl.setPrefs({ hintingPpem: p }));
    return b;
  });

  // ---- データ ----
  const saveStatus = h('p', { class: 'summary', 'aria-live': 'polite' });
  const checkOut = h('div', { class: 'check-list', 'aria-live': 'polite' });
  const checkBtn = textButton('書き出したフォントを読み戻して確認', async () => {
    const cps = ctrl.fontCodePoints();
    if (cps.length === 0) return helpers.toast('ストロークのある文字がありません');
    checkBtn.disabled = true;
    clear(checkOut);
    checkOut.append(h('p', { class: 'summary' }, `${cps.length} 文字を確認しています…`));
    const exported = ctrl.exportOtf();
    const r = await checkFontInBrowser(exported.buffer, cps);
    clear(checkOut);
    for (const w of exported.warnings) checkOut.append(h('p', { class: 'msg' }, w)); // 書き出せなかった合字など
    if (r.error) checkOut.append(h('p', { class: 'msg' }, r.error));
    const ng = r.results.filter((x) => !x.ok).length;
    if (r.results.length > 0) {
      checkOut.append(h('p', { class: 'summary' }, ng === 0 ? `すべての文字 (${r.results.length}) が読み戻せました` : `${ng} 文字が読み戻せませんでした`));
      for (const x of r.results) {
        checkOut.append(
          h('div', { class: `check-row ${x.ok ? 'ok' : 'ng'}` }, h('span', { class: 'glyph-char' }, String.fromCodePoint(x.codePoint)), h('span', { class: 'row-main' }, `U+${x.codePoint.toString(16).toUpperCase().padStart(4, '0')}`), h('span', { class: 'row-sub' }, x.ok ? '対応' : '未対応 (.notdef)')),
        );
      }
    }
    checkBtn.disabled = false;
  }, { icon: 'check' });

  // ---- フォントの設定: 書き出す .otf の名前・メタデータ。作業用のプロジェクト名 (プロジェクト一覧) とは別に持つ ----
  type FontKey = 'familyName' | 'postScriptName' | 'styleName' | 'version' | 'vendorId' | 'designer' | 'copyright' | 'license' | 'licenseUrl' | 'fileName';
  const fontInputs = {} as Record<FontKey, HTMLInputElement>;
  const hintFamily = h('p', { class: 'hint' });
  const hintPs = h('p', { class: 'hint' });
  const hintFile = h('p', { class: 'hint' });
  /** 入力途中の値で、書き出される名前 (英語名・PostScript 名・ファイル名) を示す。日本語の名前は ASCII に整えられる */
  const renderFontHint = (): void => {
    const v = (k: FontKey): string => fontInputs[k]?.value.trim() ?? '';
    const r = ctrl.resolveFont({ familyName: v('familyName'), styleName: v('styleName'), postScriptName: v('postScriptName'), fileName: v('fileName') });
    hintFamily.textContent = `書き出される名前 (英語): ${r.names.familyEn} ${r.names.styleName}${r.names.familyLocal ? `　日本語: ${r.names.familyLocal}` : ''}`;
    hintPs.textContent = `PostScript 名 (半角英数字): ${r.names.postScriptName}`;
    hintFile.textContent = `ファイル名: ${r.fileName}`;
  };
  const fontField = (key: FontKey, label: string, placeholder: string, maxlength?: number): HTMLElement => {
    const input = h('input', { class: 'text-input', type: 'text', 'aria-label': label, placeholder, autocomplete: 'off', spellcheck: 'false', ...(maxlength ? { maxlength } : {}) });
    fontInputs[key] = input;
    input.addEventListener('input', renderFontHint);
    input.addEventListener('change', () => {
      const changed = ctrl.setFontSettings({ [key]: input.value });
      if (!changed && key === 'vendorId' && input.value.trim() !== (ctrl.fontSettings.vendorId ?? '')) helpers.toast('ベンダー ID は半角英数字・記号 1〜4 文字で入力してください');
      syncFont(); // 整えられた値 (前後の空白の除去など) を入力欄へ戻す
    });
    return h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), input);
  };
  const weightSel = h('select', { class: 'text-input', 'aria-label': 'ウェイト' }, ...WEIGHT_CLASSES.map((w) => h('option', { value: String(w.value) }, `${w.value}  ${w.label}`)));
  weightSel.addEventListener('change', () => ctrl.setFontSettings({ weightClass: Number(weightSel.value) }));
  const licenseBtns = LICENSE_PRESETS.map((l) => {
    const b = h('button', { class: 'btn', type: 'button', 'aria-label': `ライセンスを ${l.label} にする` }, l.label);
    b.addEventListener('click', () => {
      ctrl.setFontSettings({ license: l.text, licenseUrl: l.url });
      helpers.toast(`ライセンスを ${l.label} にしました`);
    });
    return b;
  });
  const fontGroup = h(
    'section',
    { class: 'group' },
    h('h3', { class: 'group-title' }, 'フォントの設定'),
    h('p', { class: 'summary' }, '書き出す .otf の名前と情報です。作業用のプロジェクト名 (プロジェクト一覧) とは別に保存されます。空欄の項目は、プロジェクト名や標準の値になります。'),
    fontField('familyName', 'ファミリー名', 'プロジェクト名を使う'),
    fontField('styleName', 'スタイル', 'Regular'),
    h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'ウェイト'), weightSel),
    fontField('postScriptName', 'PostScript 名', '自動 (ファミリー名-スタイル)'),
    hintFamily,
    hintPs,
    fontField('fileName', '出力ファイル名', '自動 (PostScript 名)'),
    hintFile,
    fontField('version', 'バージョン', 'Version 0.1'),
    fontField('vendorId', 'ベンダー ID (4 文字)', '例: RZCH', 4),
    fontField('designer', '作者', ''),
    fontField('copyright', '著作権', '例: © 2026 名前'),
    fontField('license', 'ライセンス', ''),
    h('div', { class: 'btn-row', role: 'group', 'aria-label': 'ライセンスの定型' }, ...licenseBtns),
    fontField('licenseUrl', 'ライセンスの URL', 'https://'),
  );
  const syncFont = (): void => {
    const f = ctrl.fontSettings;
    for (const k of Object.keys(fontInputs) as FontKey[]) fontInputs[k].value = f[k] ?? '';
    const w = String(f.weightClass ?? DEFAULT_WEIGHT_CLASS);
    if (!Array.from(weightSel.options).some((o) => o.value === w)) weightSel.append(h('option', { value: w }, w)); // 読み込んだデータの定型外のウェイト
    weightSel.value = w;
    renderFontHint();
  };

  // ---- 試し打ち: 任意のテキストを、書き出したフォントで表示し、文字ごとのグリフ (合字・.notdef) を解析して示す ----
  const trialInput = h('input', { class: 'text-input', type: 'text', placeholder: '試し打ち (例: より あ𠮷ん / U+3042 U+3088)', 'aria-label': '試し打ちのテキスト', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
  const trialView = h('div', { class: 'trial-view', 'aria-label': '試し打ちの表示' });
  const trialTrace = h('div', { class: 'check-list', 'aria-live': 'polite' });
  let trialFont: LoadedFont | null = null;
  let trialSeq = 0;
  let trialTimer: ReturnType<typeof setTimeout> | undefined;
  const KIND_LABEL = { char: '対応', ligature: '合字', variation: '異体字', notdef: '未登録 (.notdef)' } as const;
  const runTrial = async (): Promise<void> => {
    const my = ++trialSeq;
    clear(trialTrace);
    const input = trialInput.value;
    if (input.trim() === '') {
      trialView.textContent = '';
      trialFont?.dispose();
      trialFont = null;
      return;
    }
    if (ctrl.fontCodePoints().length === 0) {
      trialView.textContent = '';
      trialTrace.append(h('p', { class: 'summary' }, 'ストロークのある文字がありません'));
      return;
    }
    const r = ctrl.trialText(input);
    trialView.textContent = r.text;
    for (const w of r.warnings) trialTrace.append(h('p', { class: 'msg' }, w));
    if (r.invalid.length > 0) trialTrace.append(h('p', { class: 'msg' }, `無効な値は無視しました: ${r.invalid.join(' ')}`));
    const shown = r.items.slice(0, 80);
    for (const x of shown) {
      trialTrace.append(h('div', { class: `check-row ${x.kind === 'notdef' ? 'ng' : 'ok'}` }, h('span', { class: 'glyph-char' }, x.text), h('span', { class: 'row-main' }, x.glyphName), h('span', { class: 'row-sub' }, KIND_LABEL[x.kind])));
    }
    if (r.items.length > shown.length) trialTrace.append(h('p', { class: 'summary' }, `ほか ${r.items.length - shown.length} 件`));
    const loaded = await loadFontFace(r.buffer);
    if (my !== trialSeq) return loaded.font?.dispose(); // より新しい入力が来ていたら捨てる
    trialFont?.dispose();
    trialFont = loaded.font;
    if (loaded.font) trialView.style.fontFamily = `"${loaded.font.family}"`;
    else if (loaded.error) trialTrace.append(h('p', { class: 'msg' }, `表示できません: ${loaded.error}`));
  };
  trialInput.addEventListener('input', () => {
    clearTimeout(trialTimer);
    trialTimer = setTimeout(() => void runTrial(), 250);
  });

  const data = h(
    'div',
    { class: 'btn-row' },
    textButton('この文字を SVG で保存', () => {
      const f = ctrl.exportSvg();
      downloadBlob(f.name, f.text, 'image/svg+xml');
      helpers.toast(`${f.name} を保存しました`);
    }, { icon: 'download' }),
    textButton('フォント (.otf) を書き出す', () => {
      if (ctrl.fontCodePoints().length === 0) helpers.toast('ストロークのある文字がありません (.notdef のみ)');
      const f = ctrl.exportOtf();
      downloadBlob(f.name, f.buffer, 'font/otf');
      const lig = [f.ligatureCount > 0 ? `合字 ${f.ligatureCount} 件` : '', f.variationCount > 0 ? `異体字 ${f.variationCount} 件` : ''].filter(Boolean).join('・');
      const extra = lig ? ` (${lig})` : '';
      helpers.toast(f.warnings.length > 0 ? `${f.name} を書き出しました${extra}。${f.warnings.length} 件は書き出せませんでした: ${f.warnings[0]}` : `${f.name} を書き出しました${extra}`);
    }, { icon: 'download', primary: true }),
    textButton('プロジェクトを保存 (JSON)', () => {
      downloadBlob('rhizochroma.rhizo.json', ctrl.projectJson(true), 'application/json');
      helpers.toast('プロジェクトを保存しました');
    }, { icon: 'download' }),
    textButton('プロジェクトを読み込む', async () => {
      const text = await pickTextFile('.json,application/json');
      if (text === null) return;
      if (ctrl.hasWorkspace) {
        // いまのプロジェクトは置き換えず、新しいプロジェクトとして追加して開く
        const r = await ctrl.importAsNewProject(text);
        helpers.toast(r.ok ? `新しいプロジェクト「${r.meta.name}」として読み込みました` : `読み込めませんでした: ${r.errors[0] ?? ''}`);
        if (r.ok) api.close();
        return;
      }
      if (!helpers.confirm('今のプロジェクトは読み込んだ内容に置き換わります。続けますか?')) return;
      const r = ctrl.importProject(text);
      helpers.toast(r.ok ? `読み込みました${r.addedPresets > 0 ? ` (プリセット ${r.addedPresets} 件を追加)` : ''}` : `読み込めませんでした: ${r.errors[0] ?? ''}`);
    }, { icon: 'upload' }),
    textButton('新しいプロジェクト', async () => {
      if (ctrl.hasWorkspace) {
        const m = await ctrl.createProject('');
        if (m) {
          helpers.toast(`「${m.name}」を作りました`);
          api.close();
        }
        return;
      }
      if (helpers.confirm('今のプロジェクトを破棄して新しく始めますか? (自動保存も置き換わります)')) ctrl.newProject();
    }, { icon: 'plus' }),
  );

  const closeBtn = iconButton('close', '閉じる', () => api.close());
  // 操作ヘルプへの入口: メイン画面にボタンを増やさず、この見出しの 1 つだけ (PC は ? キーでも開く)
  const helpBtn = helpers.openHelp ? textButton('操作ヘルプ', () => helpers.openHelp?.(), { icon: 'help' }) : null;
  helpBtn?.classList.add('help-open-btn');
  const sheet = h(
    'section',
    { class: 'sheet glass is-active', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'settings-title' },
    h('div', { class: 'sheet-head' }, h('h2', { id: 'settings-title', class: 'pane-title on-glass-text' }, '詳細設定'), h('span', { class: 'head-actions' }, ...(helpBtn ? [helpBtn] : []), closeBtn)),
    h(
      'div',
      { class: 'sheet-body content' },
      h('section', { class: 'group' }, h('h3', { class: 'group-title' }, 'ペンの詳細'), summary, paramsBox, h('div', { class: 'btn-row' }, resetBtn), h('div', { class: 'field-row' }, nameInput, saveAs), h('div', { class: 'btn-row' }, overwrite, del), msg),
      h('section', { class: 'group' }, h('h3', { class: 'group-title' }, '表示'), sw.glass.el, sw.guideEm.el, sw.guideFace.el, sw.guideBaseline.el, sw.guideCenter.el),
      h('section', { class: 'group' }, h('h3', { class: 'group-title' }, '太字・細字の案'), h('p', { class: 'summary' }, '右ペインの「案」から、いまの案を元に太字・細字の案を自動で作れます。全ストロークの幅へ、ここで決めた分を足し引きします (元の案は変わりません)。'), weightStep.el),
      fontGroup,
      h('section', { class: 'group' }, h('h3', { class: 'group-title' }, '書き出しと保存'), hintSw.el, h('div', { class: 'btn-row ppem-row', role: 'group', 'aria-label': '格子の細かさ' }, ...ppemBtns), h('p', { class: 'summary' }, '小さな文字の太さムラを抑えます。線が少し動くので、既定ではオフです。ppem が小さいほど格子が粗く、動きが大きくなります。'), saveStatus, data, h('div', { class: 'btn-row' }, checkBtn), checkOut, h('div', { class: 'trial' }, trialInput, trialView, trialTrace)),
    ),
  );
  const scrim = h('div', { class: 'scrim' });
  scrim.addEventListener('click', () => api.close());
  const el = h('div', { class: 'modal', hidden: true }, scrim, sheet);
  el.addEventListener('keydown', (e) => {
    if ((e as KeyboardEvent).key === 'Escape') api.close();
  });

  const buildParams = (): void => {
    const key = `${ctrl.pen.presetId}:${ctrl.pen.model}`;
    if (key === builtFor) return;
    builtFor = key;
    clear(paramsBox);
    handles.clear();
    const keys = MODEL_PARAM_KEYS[ctrl.pen.model];
    if (keys.length === 0) paramsBox.append(h('p', { class: 'summary' }, '鉛筆は一定の太さです。太さは作業パネルで調整します。'));
    for (const k of keys) {
      const r = DYNAMICS_RANGES[k];
      const hd = slider({
        label: PARAM_LABEL[k],
        min: r.min,
        max: r.max,
        step: PARAM_STEP[k],
        value: ctrl.pen.dynamics[k],
        format: formatNumber,
        onInput: (v) => ctrl.setDynamic(k, v),
      });
      handles.set(k, hd);
      paramsBox.append(hd.el);
    }
  };

  const syncPen = (): void => {
    const p = ctrl.currentPreset;
    summary.textContent = `${p.name} (${MODEL_LABEL[p.model]})${ctrl.penDirty ? ' · 変更あり (未保存)' : ''}`;
    buildParams();
    for (const [k, hd] of handles) hd.set(ctrl.pen.dynamics[k]);
    resetBtn.hidden = !ctrl.penDirty;
    // 標準プリセットには「上書き」「削除」を出さない (SPEC §5.3)
    overwrite.hidden = p.isBuiltin;
    del.hidden = p.isBuiltin;
    saveAs.querySelector('span')!.textContent = p.isBuiltin ? '名前を付けて保存' : '別名で保存';
  };
  const syncPrefs = (): void => {
    const p = ctrl.prefs;
    sw.glass.set(p.glass);
    sw.guideEm.set(p.guideEm);
    sw.guideFace.set(p.guideFace);
    sw.guideBaseline.set(p.guideBaseline);
    sw.guideCenter.set(p.guideCenter);
    weightStep.set(p.weightStep);
    hintSw.set(p.hinting);
    ppemBtns.forEach((b, i) => {
      b.setAttribute('aria-pressed', String(HINT_PPEM_CHOICES[i] === p.hintingPpem));
      b.disabled = !p.hinting;
    });
  };
  const syncSave = (): void => {
    const s = ctrl.saveState;
    const t = ctrl.savedAt;
    saveStatus.textContent =
      s === 'saved' && t !== null
        ? `自動保存済み (${new Date(t).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' })})`
        : (SAVE_LABEL[s] ?? '');
  };

  let previouslyFocused: Element | null = null;
  const api: Settings = {
    el,
    get isOpen() {
      return !el.hidden;
    },
    open() {
      previouslyFocused = document.activeElement;
      syncPen();
      syncPrefs();
      syncFont();
      syncSave();
      msg.textContent = '';
      el.hidden = false;
      closeBtn.focus();
    },
    close() {
      el.hidden = true;
      (previouslyFocused as HTMLElement | null)?.focus?.();
    },
    update(reason) {
      if (el.hidden) return;
      if (reason === 'pen' || reason === 'presets' || reason === 'project') syncPen();
      if (reason === 'prefs' || reason === 'project') syncPrefs();
      if (reason === 'project' || reason === 'store:setFontSettings' || reason === 'store:setTitle') syncFont();
      if (reason === 'save' || reason.startsWith('store:')) syncSave();
    },
  };
  return api;
}
