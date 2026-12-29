import { readFileSync } from 'node:fs';
import { LOUPE_PX } from './view';
import { describe, expect, it } from 'vitest';

/**
 * 実ブラウザを使わない環境でも壊れに気づけるよう、実機で報告されたレイアウトの不具合
 * (ダイアログが件数で縮む / ゴミ箱の左余白が無い) の「直し方」を CSS の契約として固定する。
 */
const css = readFileSync(new URL('./styles.css', import.meta.url), 'utf-8');

/** セレクタ (行頭から) に対応する宣言ブロックの本文を返す。メディアクエリ内は対象外。 */
function rule(selector: string): string {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = new RegExp(`(?:^|\\n)${esc}\\s*\\{([^}]*)\\}`).exec(css);
  if (!m) throw new Error(`rule not found: ${selector}`);
  return m[1]!;
}

describe('styles.css: ダイアログは件数に依存せず基準サイズを保つ', () => {
  it('.modal は列・行を minmax(0, 1fr) で明示する (auto だと % 幅が中身で縮む)', () => {
    const body = rule('.modal');
    expect(body).toMatch(/grid-template-columns:\s*minmax\(0,\s*1fr\)/);
    expect(body).toMatch(/grid-template-rows:\s*minmax\(0,\s*1fr\)/);
  });

  it('.sheet は幅と高さをトークンで固定する (min/max-height による成り行きの伸び縮みを持たない)', () => {
    const body = rule('.sheet');
    expect(body).toMatch(/width:\s*min\(var\(--sheet-w\),\s*100%\)/);
    expect(body).toMatch(/height:\s*min\(var\(--sheet-h\),\s*100%\)/);
    expect(body).not.toMatch(/min-height|max-height/);
    expect(css).not.toMatch(/--sheet-min-h/);
    expect(css).not.toMatch(/\.sheet\s*\{[^}]*max-height/); // モバイル用の上書きにも無い
    expect(rule('.sheet-body')).toMatch(/overflow:\s*auto/); // 溢れた分は内部スクロール
    expect(rule('.sheet-body')).toMatch(/min-height:\s*0/);
  });

  it('PC / タブレット / モバイルで固定の幅と高さが定義されている (vh を土台に、dvh が使えれば置き換える)', () => {
    expect(css).toMatch(/:root\s*\{[^}]*--sheet-w:\s*560px[^}]*--sheet-h:\s*min\(560px,\s*78vh\)/); // タブレット (既定)
    expect(css).toMatch(/@media \(min-width: 1025px\)\s*\{\s*:root\s*\{[^}]*--sheet-w:\s*640px;\s*--sheet-h:\s*min\(580px,\s*78vh\)/); // PC
    expect(css).toMatch(/@media \(max-width: 640px\)\s*\{\s*:root\s*\{\s*--sheet-h:\s*min\(520px,\s*74vh\)/); // モバイル
    const supports = /@supports \(height: 1dvh\)\s*\{([\s\S]*?)\n\}/.exec(css);
    expect(supports).not.toBeNull();
    expect(supports![1]).toMatch(/--sheet-h:\s*min\(560px,\s*78dvh\)/);
    expect(supports![1]).toMatch(/min-width: 1025px[^}]*--sheet-h:\s*min\(580px,\s*78dvh\)/);
    expect(supports![1]).toMatch(/max-width: 640px[^}]*--sheet-h:\s*min\(520px,\s*74dvh\)/);
    // dvh の置き換えは vh の宣言より後ろにある (後勝ちで上書きされる)
    expect(css.indexOf('@supports (height: 1dvh)')).toBeGreaterThan(css.indexOf('max-width: 640px) {\n  :root { --sheet-h'));
  });
});

describe('styles.css: 行の左余白をそろえる', () => {
  it('--row-pad-x は 14px 以上で、行・行内ボタンに使われる', () => {
    const m = /--row-pad-x:\s*(\d+)px/.exec(css);
    expect(m).not.toBeNull();
    expect(Number(m![1])).toBeGreaterThanOrEqual(14);
    expect(rule('.row')).toMatch(/padding:\s*0\s+var\(--row-pad-x\)/);
    expect(rule('.row-hit')).toMatch(/padding:\s*0\s+var\(--row-pad-x\)/);
  });

  it('ゴミ箱の行 (.has-actions の 0 左パディングを上書き) に左パディングと要素間の余白がある', () => {
    const body = rule('.has-actions.trash-row');
    expect(body).toMatch(/padding-left:\s*var\(--row-pad-x\)/);
    expect(body).toMatch(/gap:\s*\d+px/);
  });

  it('左ペインは safe-area-inset-left を自分の padding に持つ (行側で足して二重にしない)', () => {
    expect(rule('.pane-left')).toMatch(/padding-left:\s*env\(safe-area-inset-left\)/);
  });
});

describe('styles.css: 補助文 (.hint) の左端をそろえる', () => {
  it('.hint は左右に --row-pad-x の余白と補助文の色を持つ (他の入力欄・.summary と左端がそろう)', () => {
    const body = rule('.hint');
    expect(body).toMatch(/margin:\s*6px\s+var\(--row-pad-x\)\s+0/);
    expect(body).toMatch(/color:\s*var\(--text-sub\)/);
    expect(rule('.summary')).toMatch(/margin:\s*4px\s+var\(--row-pad-x\)/); // そろえる相手
    expect(rule('.field')).toMatch(/margin:\s*8px\s+var\(--row-pad-x\)/);
  });

  it('すでに左右の余白を持つ入れ物 (.pane-tools) の中の .hint は、余白を付けない (二重にしない)', () => {
    expect(rule('.pane-tools')).toMatch(/padding:\s*0\s+var\(--row-pad-x\)/);
    expect(rule('.pane-tools .hint')).toMatch(/margin-inline:\s*0/);
  });
});

describe('styles.css: .glyph-char (1 文字用の欄) の崩れ止め', () => {
  it('.glyph-char は幅 32px の 1 文字用で、極端に横長な文字 (﷽) がはみ出して隣に被らないよう切る', () => {
    const body = rule('.glyph-char');
    expect(body).toMatch(/width:\s*32px/);
    expect(body).toMatch(/overflow:\s*hidden/);
    expect(body).toMatch(/white-space:\s*nowrap/);
    expect(rule('.row-main')).toMatch(/min-width:\s*0/); // 隣の .row-main は縮んで省略表示になる
    expect(rule('.row-main')).toMatch(/text-overflow:\s*ellipsis/);
  });

  it('試し打ちの解析行 (.check-row) では、幅を内容に合わせて伸ばす (長い合字・ZWJ の絵文字列。最小 32px、伸びすぎない)', () => {
    const body = rule('.check-row .glyph-char');
    expect(body).toMatch(/width:\s*auto/);
    expect(body).toMatch(/min-width:\s*32px/);
    expect(body).toMatch(/max-width:\s*\d+%/);
  });
});

describe('styles.css: 紙はステージの中心に置く (ステージより大きい紙でも行方不明にならない)', () => {
  it('.stage は place-content: center を持つ。place-items だけだと、広い紙でトラックが紙の幅まで広がって左端基準になり、紙が画面の右外へ逃げる', () => {
    const body = rule('.stage');
    expect(body).toMatch(/display:\s*grid/);
    expect(body).toMatch(/place-items:\s*center/);
    expect(body).toMatch(/place-content:\s*center/); // 送り幅を広げたときの「紙が見つからない」不具合の直し方 (実ブラウザで確認済み)
    expect(body).toMatch(/overflow:\s*hidden/); // はみ出した分は切る (スクロールさせない)
  });

  it('.paper は紙の中心を基準に拡大縮小し、位置を margin・left/top・個別の translate でずらさない (中心はステージの中心のまま)', () => {
    const body = rule('.paper');
    expect(body).toMatch(/transform-origin:\s*50%\s+50%/);
    expect(body).not.toMatch(/(?:^|[;\s])(?:margin[\w-]*|left|top|right|bottom|inset[\w-]*|translate)\s*:/);
    expect(body).not.toMatch(/position:\s*absolute/);
  });

  it('.fit-btn などステージ内の重ねる部品は絶対配置 (グリッドの項目にならず、紙の配置に影響しない)', () => {
    expect(rule('.fit-btn')).toMatch(/position:\s*absolute/);
  });
});

describe('styles.css: 形を整える中の拡大プレビュー窓 (.edit-loupe)', () => {
  it('絶対配置の上隅・ポインタ素通し (ステージの操作を邪魔しない・出入りでレイアウトが動かない)', () => {
    const body = rule('.edit-loupe');
    expect(body).toMatch(/position:\s*absolute/);
    expect(body).toMatch(/pointer-events:\s*none/);
    expect(body).toMatch(/top:\s*10px/);
    expect(rule('.edit-loupe.is-left')).toMatch(/left:\s*10px/);
    expect(rule('.edit-loupe.is-right')).toMatch(/right:\s*10px/);
    expect(body).not.toMatch(/(?:^|[;\s])(?:transition|animation)\s*:/); // 出入りは即時 (隠すときに遅れない)
  });

  it('一時的に浮く層: 控えめなガラスの枠 (固定の小さな角丸・1 段高い影) に、160px の白面。狭い画面では画面幅の 42% まで縮む', () => {
    const body = rule('.edit-loupe');
    expect(body).toMatch(/border-radius:\s*var\(--radius\)/); // 4px の固定値 (大きさに比例させない)
    expect(body).toMatch(/--drop:\s*var\(--shadow-2\)/);
    // 窓の中身の一辺 (--loupe) は、既定 160px。狭い画面では 42vw まで。枠はその外側に 4px の縁 (ガラス) を足した大きさ
    expect(body).toMatch(/--loupe:\s*min\(160px,\s*42vw\)/);
    expect(body).toMatch(/width:\s*calc\(var\(--loupe\)\s*\+\s*8px\)/);
    expect(body).toMatch(/height:\s*calc\(var\(--loupe\)\s*\+\s*8px\)/);
    expect(body).toMatch(/padding:\s*4px/);
    const face = rule('.loupe-face');
    expect(face).toMatch(/width:\s*var\(--loupe\)/);
    expect(face).toMatch(/height:\s*var\(--loupe\)/);
    expect(face).toMatch(/background:\s*#fff/); // 本体は白面 (光沢・ぼかしを載せない)
    expect(face).not.toMatch(/backdrop-filter|filter:/);
    expect(face).toMatch(/overflow:\s*hidden/);
  });

  it('窓の既定の大きさ (CSS の 160px) と、視野の計算 (view.ts の LOUPE_PX) が同じ値', () => {
    expect(LOUPE_PX).toBe(160);
    expect(rule('.edit-loupe')).toContain(`min(${LOUPE_PX}px,`);
  });

  it('画の色は SVG の fill 属性で決まる: CSS で .loupe-stroke / .loupe-edited の fill を上書きしない (CSS は属性より強い)', () => {
    expect(css).not.toMatch(/\.loupe-stroke\s*\{/);
    expect(rule('.loupe-edited')).not.toMatch(/(?:^|[;\s])fill\s*:/);
    expect(rule('.loupe-cross')).toMatch(/fill:\s*none/);
    expect(rule('.loupe-cross-halo')).toMatch(/fill:\s*none/);
    for (const sel of ['.loupe-ghost', '.loupe-edited', '.loupe-cross', '.loupe-cross-halo']) expect(rule(sel), sel).toMatch(/vector-effect:\s*non-scaling-stroke/); // 拡大しても線の太さは画面上で一定
  });
});

describe('styles.css: 操作ヘルプ (.help-modal) は .sheet 規格のまま', () => {
  it('寸法は .sheet の --sheet-w / --sheet-h に従う: ヘルプ専用の幅・高さを定義しない。本文は .sheet-body の内部スクロール', () => {
    expect(css).not.toMatch(/\.help-modal[^{}]*\{[^}]*(?:^|[;\s{])(?:width|height|max-width|max-height|min-width|min-height)\s*:/m);
    for (const sel of ['.help-body', '.help-section', '.help-list', '.help-item']) {
      expect(rule(sel), sel).not.toMatch(/(?:^|[;\s])(?:height|max-height|overflow(?:-y)?)\s*:/); // 独自のスクロール領域を作らない
    }
    expect(rule('.sheet')).toMatch(/width:\s*min\(var\(--sheet-w\),\s*100%\)/); // 画面より大きくならない
    expect(rule('.sheet')).toMatch(/height:\s*min\(var\(--sheet-h\),\s*100%\)/);
    expect(rule('.sheet')).toMatch(/overflow:\s*hidden/); // はみ出しは本文 (.sheet-body) の内部スクロールが受ける
  });

  it('背面のダイアログ (inert) は見えなくする: ヘルプをガラスの上に重ねても、背後の影が本文に透けない', () => {
    expect(rule('.modal[inert]')).toMatch(/visibility:\s*hidden/);
  });

  it('目次は、Markdown の目次のような番号つきの縦 1 列: 項目は幅いっぱい・同じ最小の高さ・左寄せ。枠のあるボタンや横並び (btn-row / inline-block / flex) にしない', () => {
    const link = rule('.help-toc-link');
    expect(link).toMatch(/display:\s*block/);
    expect(link).toMatch(/width:\s*100%/);
    expect(link).toMatch(/min-height:\s*\d+px/);
    expect(link).toMatch(/text-align:\s*left/);
    expect(link).toMatch(/background:\s*transparent/);
    expect(link).toMatch(/border:\s*0/);
    for (const sel of ['.help-toc', '.help-toc-list', '.help-toc-item']) {
      expect(rule(sel), sel).not.toMatch(/display:\s*(?:flex|inline|grid|inline-block)/);
      expect(rule(sel), sel).not.toMatch(/(?:^|[;\s])(?:float|column-count|columns)\s*:/);
    }
    expect(rule('.help-toc-list')).not.toMatch(/list-style\s*:\s*none/); // 番号を消さない (ol の番号)
  });

  it('区切りは線でなく余白: 章・項目に border を使わない。キー表記は面と影、コードは淡い色面', () => {
    for (const sel of ['.help-section', '.help-heading', '.help-lead', '.help-item', '.help-term', '.help-desc']) {
      expect(rule(sel), sel).not.toMatch(/(?:^|[;\s])border(?:-[a-z]+)?\s*:/);
    }
    const key = rule('.help-key');
    expect(key).toMatch(/background:/);
    expect(key).toMatch(/box-shadow:/);
    expect(key).toMatch(/border-radius:\s*4px/); // 小さな固定の角丸
    expect(key).not.toMatch(/(?:^|[;\s])border\s*:/);
    expect(rule('.help-code')).toMatch(/border-radius:\s*3px/);
  });

  it('見出しの階層: 章の見出し (15px・太字) は、項目の見出し語 (13px) より強い。説明は読みやすい行間', () => {
    const px = (sel: string, prop: string) => Number(new RegExp(`${prop}:\\s*(\\d+(?:\\.\\d+)?)px`).exec(rule(sel))![1]);
    expect(px('.help-heading', 'font-size')).toBeGreaterThan(px('.help-term', 'font-size'));
    expect(rule('.help-heading')).toMatch(/font-weight:\s*700/);
    expect(Number(/line-height:\s*([\d.]+)/.exec(rule('.help-desc'))![1])).toBeGreaterThanOrEqual(1.6);
    expect(rule('.help-desc')).toMatch(/overflow-wrap:\s*anywhere/); // コードポイントの長い並びでも、はみ出さない
  });
});
