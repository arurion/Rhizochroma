// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { HELP_SECTIONS, createHelp, inline } from './help';

/** 全文を 1 つの文字列にする (見出し・目的・項目の見出し語と説明) */
const allText = (): string => HELP_SECTIONS.flatMap((s) => [s.title, s.lead, ...s.items.flatMap((i) => [i.term, i.body])]).join('\n');
const sectionText = (id: string): string => {
  const s = HELP_SECTIONS.find((x) => x.id === id)!;
  return [s.title, s.lead, ...s.items.flatMap((i) => [i.term, i.body])].join('\n');
};
// happy-dom 環境では import.meta.url がファイルのパスにならないので、リポジトリのルート (vitest の cwd) から読む
const root = (f: string): string => readFileSync(resolve(process.cwd(), f), 'utf-8');
const src = (f: string): string => root(`apps/studio/src/${f}`);

describe('ヘルプの内容 (章立てと、依頼された項目が揃っていること)', () => {
  it('6 つの章が、決まった順序・id・見出しで並ぶ。各章に目的 (lead) と項目がある', () => {
    expect(HELP_SECTIONS.map((s) => s.id)).toEqual(['touch', 'pens', 'edit', 'chars', 'manage', 'keys']);
    expect(HELP_SECTIONS.map((s) => s.title)).toEqual([
      '基本の描き方・タッチ操作',
      '4 つのペンと詳細設定',
      '「部分修正」と「形を整える」のコツ',
      '文字追加・合字・異体字',
      '採用候補 (案)・ゴミ箱・プロジェクト管理',
      'PC のショートカット',
    ]);
    expect(new Set(HELP_SECTIONS.map((s) => s.title)).size).toBe(6); // 目次の項目名 (= 見出し) は重ならない
    for (const s of HELP_SECTIONS) {
      expect(s.lead.length, s.id).toBeGreaterThan(10);
      expect(s.items.length, s.id).toBeGreaterThanOrEqual(5);
      for (const it of s.items) {
        expect(it.term.trim(), s.id).not.toBe('');
        expect(it.body.trim().length, `${s.id}: ${it.term}`).toBeGreaterThan(3);
      }
    }
  });

  const must: Record<string, string[]> = {
    touch: ['スタイラス優先', '指 1 本', 'パン', '2 本指のピンチ', '0.5〜8 倍', '2 本指タップで元に戻す', '0.3 秒', '手のひら', '表示位置を戻す'],
    pens: ['Velvet', 'Rococo', 'Meteor', 'Cobalt', '詳細設定', 'マイプリセット', '名前を付けて保存', '別名で保存', 'このプリセットに上書き', 'このプリセットを削除', '標準の 4 つ', '部分修正', '固定', '今のペンをこの画に適用'],
    edit: ['部分修正', '両端', '元の線の近く', '形を整える', 'つまみ', '平行移動', '余白', '相対', '指', '拡大プレビュー窓', 'オフにできます', '矢印キー', '10 EM'],
    chars: ['U+3042', '0x20BB7', 'U+3041..U+3043', '合字', '`liga`', '`U+200D`', 'ZWJ', '異体字', 'VS17 = U+E0100', 'VS18 = U+E0101', '.notdef', '送り幅', '広い紙', '表示位置を戻す'],
    manage: ['採用中', 'ゴミ箱', '完全に削除', '確認の警告', 'プロジェクト名', '.otf', 'フォントの設定', '自動で保存', '履歴'],
    keys: ['{{Ctrl}}', '{{Z}}', '{{Shift}}', '矢印キー', '{{Escape}}', 'ホイール', '{{Cmd}}'],
  };
  for (const [id, words] of Object.entries(must)) {
    it(`「${HELP_SECTIONS.find((s) => s.id === id)!.title}」の章に、依頼された項目が載っている`, () => {
      const t = sectionText(id);
      for (const w of words) expect(t, `${id}: ${w}`).toContain(w);
    });
  }

  it('絵文字・ZWJ の文字そのものを使わない (コードポイントは U+… の文字列で書く)', () => {
    const t = allText();
    expect(t).not.toMatch(/\p{Extended_Pictographic}/u);
    expect(t).not.toContain('\u200d');
    expect(t).not.toContain('\ufe0f');
  });

  it('異体字選択子の番号の注意は、正しい対応で書かれている (VS1〜16 = U+FE00〜FE0F、VS17〜256 = U+E0100〜E01EF)', () => {
    const t = sectionText('chars');
    expect(t).toContain('`VS1`〜`VS16` は `U+FE00`〜`U+FE0F`');
    expect(t).toContain('`VS17`〜`VS256` は `U+E0100`〜`U+E01EF`');
    expect(t).toContain('`VS17 = U+E0100`、`VS18 = U+E0101`');
    expect(t).toContain('`U+E0101` は VS18 です');
  });

  it('本文の数値は、実際の仕様と同じ (送り幅の最大・履歴の件数・Undo の指の条件)', () => {
    const t = allText();
    const maxAdvance = /export const MAX_ADVANCE_WIDTH = (\d+)/.exec(root('packages/format/src/store.ts'));
    expect(maxAdvance, 'MAX_ADVANCE_WIDTH の定義').not.toBeNull();
    expect(t).toContain(`最大 ${maxAdvance![1]}`);
    expect(t).toContain('最大 100 件');
    expect(root('packages/format/src/history.ts')).toContain('perStack: 100');
    expect(src('gestures.ts')).toMatch(/300/); // 2 本指タップの時間 (0.3 秒)
  });
});

describe('ヘルプの文言は、実際の UI の文言と食い違わない', () => {
  /** 本文中の「…」で引用した語 (UI のボタン名・見出し・スイッチ名など)。ソースのどこかに実在すること */
  const quoted = (): string[] => Array.from(new Set(Array.from(allText().matchAll(/「([^」]+)」/g), (m) => m[1]!)));
  // UI の文言ではなく、概念や記号を括弧で括っただけのもの
  const notUi = new Set(['？', '曲げる']);
  const uiSources = ['panels.ts', 'settings.ts', 'canvasView.ts', 'controller.ts', 'projects.ts', 'app.ts', 'help.ts'].map(src).join('\n');

  it('引用した UI の文言が、ソースに実在する (ボタン名を変えたら、ヘルプも直す)', () => {
    const q = quoted();
    expect(q.length).toBeGreaterThan(30);
    const missing = q.filter((w) => !notUi.has(w) && !uiSources.includes(w));
    expect(missing).toEqual([]);
  });

  it('ヘルプの入口の文言 (「操作ヘルプ」) も、設定の見出しのボタンと同じ', () => {
    expect(src('settings.ts')).toContain("textButton('操作ヘルプ'");
    expect(src('help.ts')).toContain("'操作ヘルプ'");
    expect(HELP_SECTIONS.find((s) => s.id === 'keys')!.items.some((i) => i.term === '{{?}}')).toBe(true);
  });
});

describe('inline: 文中の記法を DOM にする (innerHTML は使わない)', () => {
  it('{{キー}} は kbd、`コード` は code、それ以外は文字のまま', () => {
    const nodes = inline('{{Ctrl}} + {{Z}} で `U+3042` を戻す');
    expect(nodes.map((n) => (typeof n === 'string' ? n : `${n.tagName.toLowerCase()}:${n.textContent}`))).toEqual(['kbd:Ctrl', ' + ', 'kbd:Z', ' で ', 'code:U+3042', ' を戻す']);
    expect((nodes[0] as HTMLElement).className).toBe('help-key');
    expect((nodes[4] as HTMLElement).className).toBe('help-code');
  });

  it('HTML は解釈しない (タグはただの文字。要素にならない)', () => {
    const nodes = inline('<b>太字</b> と <img src=x onerror=alert(1)> と `<i>` と {{<u>}}');
    for (const n of nodes) {
      if (typeof n !== 'string') expect(n.children.length).toBe(0); // kbd / code の中も文字だけ
    }
    const host = document.createElement('div');
    host.append(...nodes);
    expect(host.querySelector('b, img, i, u')).toBeNull();
    expect(host.textContent).toContain('<b>太字</b>');
  });

  it('閉じていない記法・空の入力は、そのまま文字として残す。空文字は出さない', () => {
    expect(inline('')).toEqual([]);
    expect(inline('{{Ctrl')).toEqual(['{{Ctrl']);
    expect(inline('`code')).toEqual(['`code']);
    expect(inline('{{}}')).toEqual(['{{}}']);
    expect(inline('a``b')).toEqual(['a``b']);
    // 閉じていない記法のあとに、閉じた記法が続いても、後ろだけが記法になる
    const mixed = inline('{{Ctrl と {{Z}}');
    expect(mixed.map((n) => (typeof n === 'string' ? n : `${n.tagName.toLowerCase()}:${n.textContent}`))).toEqual(['{{Ctrl と ', 'kbd:Z']);
  });

  it('ヘルプの本文に、書きかけの記法 ({{ や `) が残っていない (すべて kbd / code になる)', () => {
    for (const s of HELP_SECTIONS) {
      for (const text of [s.lead, ...s.items.flatMap((i) => [i.term, i.body])]) {
        const rest = inline(text).filter((n): n is string => typeof n === 'string').join('');
        expect(rest, text).not.toMatch(/\{\{|\}\}|`/);
      }
    }
  });
});

describe('createHelp: .sheet 規格のダイアログ', () => {
  const make = (onToggle?: (open: boolean) => void) => {
    const help = createHelp({ onToggle });
    document.body.append(help.el);
    return help;
  };
  const key = (target: Element, k: string) => {
    const ev = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true });
    const spy = vi.fn();
    document.addEventListener('keydown', spy, { once: true });
    target.dispatchEvent(ev);
    document.removeEventListener('keydown', spy);
    return { defaultPrevented: ev.defaultPrevented, reachedDocument: spy.mock.calls.length > 0 };
  };

  it('.sheet 規格の構造: モーダル・ガラスのシート・見出し・閉じるボタン・内部スクロールの本文。初期は閉じている', () => {
    const help = make();
    expect(help.isOpen).toBe(false);
    expect(help.el.hidden).toBe(true);
    expect(help.el.classList.contains('modal')).toBe(true);
    const sheet = help.el.querySelector('.sheet')!;
    expect(sheet.classList.contains('glass')).toBe(true);
    expect(sheet.getAttribute('role')).toBe('dialog');
    expect(sheet.getAttribute('aria-modal')).toBe('true');
    const title = help.el.querySelector(`#${sheet.getAttribute('aria-labelledby')}`)!;
    expect(title.textContent).toBe('操作ヘルプ');
    expect(help.el.querySelector('.sheet-head button[aria-label="閉じる"]')).not.toBeNull();
    expect(help.el.querySelector('.sheet-body.content')).not.toBeNull();
    expect(help.el.querySelector('.scrim')).not.toBeNull();
    // 独自の寸法は持たない (.sheet の --sheet-w / --sheet-h に従う)
    expect((sheet as HTMLElement).style.width).toBe('');
    expect((sheet as HTMLElement).style.height).toBe('');
    help.el.remove();
  });

  it('本文: 6 つの章・各章の見出し (h3)・目的・項目 (dl)・目次のボタン 6 つ。キーとコードは kbd / code', () => {
    const help = make();
    expect(help.el.querySelectorAll('section.help-section')).toHaveLength(6);
    expect(Array.from(help.el.querySelectorAll('h3.help-heading')).map((e) => e.textContent)).toEqual(HELP_SECTIONS.map((s) => s.title));
    expect(help.el.querySelectorAll('.help-item')).toHaveLength(HELP_SECTIONS.reduce((n, s) => n + s.items.length, 0));
    for (const item of Array.from(help.el.querySelectorAll('.help-item'))) {
      expect(item.querySelector('dt')).not.toBeNull();
      expect(item.querySelector('dd')).not.toBeNull();
    }
    // 目次: 番号つきの縦 1 列のリスト (Markdown の目次のように)。項目名は章の見出しそのまま。ボタン (btn-row) を横に並べない
    const toc = help.el.querySelector('nav.help-toc')!;
    expect(toc.getAttribute('aria-label')).toBe('目次');
    expect(toc.querySelectorAll('ol.help-toc-list')).toHaveLength(1);
    expect(toc.querySelectorAll('ol > li.help-toc-item')).toHaveLength(6);
    expect(toc.querySelector('.btn-row, .btn')).toBeNull();
    expect(Array.from(toc.querySelectorAll('li > button.help-toc-link')).map((b) => b.textContent)).toEqual(HELP_SECTIONS.map((s) => s.title));
    for (const b of Array.from(toc.querySelectorAll('button'))) expect(b.getAttribute('type')).toBe('button');
    expect(help.el.querySelectorAll('kbd.help-key').length).toBeGreaterThan(10);
    expect(help.el.querySelectorAll('code.help-code').length).toBeGreaterThan(10);
    expect(help.el.querySelector('section[data-section="chars"]')!.textContent).toContain('VS17 = U+E0100');
    expect(help.el.innerHTML).not.toMatch(/\{\{|\}\}/);
    help.el.remove();
  });

  it('開く・閉じる: onToggle を 1 回ずつ呼び、二重に開いても閉じても重ねて呼ばない。開くたびに先頭へ戻り、閉じたら前のフォーカスへ戻る', () => {
    const calls: boolean[] = [];
    const help = make((o) => calls.push(o));
    const opener = document.createElement('button');
    document.body.append(opener);
    opener.focus();
    help.open();
    help.open();
    expect(help.isOpen).toBe(true);
    expect(calls).toEqual([true]);
    expect(document.activeElement).toBe(help.el.querySelector('.sheet-head button'));
    const body = help.el.querySelector<HTMLElement>('.help-body')!;
    body.scrollTop = 300;
    help.close();
    help.close();
    expect(help.isOpen).toBe(false);
    expect(calls).toEqual([true, false]);
    expect(document.activeElement).toBe(opener);
    help.open();
    expect(body.scrollTop).toBe(0);
    help.close();
    opener.remove();
    help.el.remove();
  });

  it('Escape: ヘルプだけを閉じ、document まで伝えない (背面の詳細設定を一緒に閉じない)。他のキーは伝わる', () => {
    const help = make();
    help.open();
    const r = key(help.el.querySelector('.help-body')!, 'Escape');
    expect(help.isOpen).toBe(false);
    expect(r.reachedDocument).toBe(false);
    help.open();
    const r2 = key(help.el.querySelector('.help-body')!, 'ArrowDown');
    expect(help.isOpen).toBe(true);
    expect(r2.reachedDocument).toBe(true);
    help.close();
    help.el.remove();
  });

  it('スクリム (外側) と閉じるボタンで閉じる', () => {
    const help = make();
    help.open();
    help.el.querySelector<HTMLElement>('.scrim')!.click();
    expect(help.isOpen).toBe(false);
    help.open();
    help.el.querySelector<HTMLElement>('.sheet-head button')!.click();
    expect(help.isOpen).toBe(false);
    help.el.remove();
  });

  it('目次のボタンは、その章の見出しの位置へ移る (内部スクロールの中で)。移る先は 6 つとも別の章', () => {
    const help = make();
    help.open();
    const spies = HELP_SECTIONS.map((s) => {
      const sec = help.el.querySelector<HTMLElement>(`section[data-section="${s.id}"]`)!;
      const spy = vi.fn();
      sec.scrollIntoView = spy;
      return spy;
    });
    const buttons = Array.from(help.el.querySelectorAll<HTMLElement>('.help-toc button'));
    buttons.forEach((b, i) => {
      b.click();
      spies.forEach((spy, j) => expect(spy.mock.calls.length, `ボタン ${i} → 章 ${j}`).toBe(j === i ? 1 : j < i ? 1 : 0));
    });
    for (const spy of spies) expect(spy).toHaveBeenCalledWith({ block: 'start' });
    help.close();
    help.el.remove();
  });
});
