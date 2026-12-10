import { readFileSync } from 'node:fs';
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

  it('.sheet は幅と最小高さをトークンで固定し、はみ出しは内部スクロールに回す', () => {
    const body = rule('.sheet');
    expect(body).toMatch(/width:\s*min\(var\(--sheet-w\),\s*100%\)/);
    expect(body).toMatch(/min-height:\s*min\(var\(--sheet-min-h\),\s*100%\)/);
    expect(body).toMatch(/max-height:/);
    expect(rule('.sheet-body')).toMatch(/overflow:\s*auto/);
    expect(rule('.sheet-body')).toMatch(/min-height:\s*0/);
  });

  it('PC / タブレット / モバイルで基準サイズが定義されている', () => {
    expect(css).toMatch(/:root\s*\{[^}]*--sheet-w:\s*560px/); // タブレット (既定)
    expect(css).toMatch(/@media \(min-width: 1025px\)\s*\{\s*:root\s*\{[^}]*--sheet-w:\s*640px/); // PC
    expect(css).toMatch(/@media \(max-width: 640px\)\s*\{\s*:root\s*\{[^}]*--sheet-min-h:/); // モバイル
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
