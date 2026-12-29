import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FORMAT_VERSION, MAX_ADVANCE_WIDTH } from '@rhizochroma/format';

/**
 * ドキュメントと実装・ドキュメント同士の食い違いを、CI で検出する (v1.0 仕上げ 3/3)。
 * 古い経緯メモが「現行の値」と誤読されたり、完了した項目のチェックが漏れたりするのを防ぐ。
 */
const read = (f: string): string => readFileSync(new URL(`../../../${f}`, import.meta.url), 'utf-8');
const readme = read('README.md');
const handoff = read('docs/HANDOFF.md');
const spec = read('SPEC.md');
const pagesWorkflow = read('.github/workflows/pages.yml');

interface Item {
  line: number;
  checked: boolean;
  indent: number;
  text: string;
}
/** Markdown のチェックボックス行 (`- [ ]` / `- [x]`) を、字下げつきで取り出す */
function checkboxes(md: string): Item[] {
  const out: Item[] = [];
  md.split('\n').forEach((l, i) => {
    const m = /^(\s*)- \[([ xX])\] (.*)$/.exec(l);
    if (m) out.push({ line: i + 1, checked: m[2] !== ' ', indent: m[1]!.length, text: m[3]! });
  });
  return out;
}
/** 子 (直後の、より深い字下げのチェックボックス) がすべて完了しているのに、親が未完了のもの */
function uncheckedParentsWithAllChildrenDone(items: Item[]): Item[] {
  const bad: Item[] = [];
  items.forEach((p, i) => {
    if (p.checked) return;
    const kids: Item[] = [];
    for (let j = i + 1; j < items.length && items[j]!.indent > p.indent; j++) if (items[j]!.indent === items[i + 1]!.indent) kids.push(items[j]!);
    if (kids.length > 0 && kids.every((k) => k.checked)) bad.push(p);
  });
  return bad;
}

describe('HANDOFF: チェックボックスの整合', () => {
  it('子の項目がすべて完了しているのに、親が未完了のままのものが無い (例: 6-5 異体字)', () => {
    const bad = uncheckedParentsWithAllChildrenDone(checkboxes(handoff));
    expect(bad.map((b) => `${b.line}: ${b.text.slice(0, 40)}`)).toEqual([]);
  });

  it('検査の仕組み自体: 子がすべて完了で親が未完了なら見つけ、子に未完了があれば見逃さず・誤検出しない', () => {
    const md = (parent: string, kids: string[]) => [`- [${parent}] 親`, ...kids.map((k) => `  - [${k}] 子`)].join('\n');
    expect(uncheckedParentsWithAllChildrenDone(checkboxes(md(' ', ['x', 'x', 'x'])))).toHaveLength(1);
    expect(uncheckedParentsWithAllChildrenDone(checkboxes(md(' ', ['x', ' ', 'x'])))).toHaveLength(0); // 子に未完了がある
    expect(uncheckedParentsWithAllChildrenDone(checkboxes(md('x', ['x', 'x'])))).toHaveLength(0); // 親も完了
    expect(uncheckedParentsWithAllChildrenDone(checkboxes('- [ ] 親だけ'))).toHaveLength(0); // 子が無い
    // 孫は数えない (子だけを見る)
    expect(uncheckedParentsWithAllChildrenDone(checkboxes('- [ ] 親\n  - [x] 子\n    - [ ] 孫'))).toHaveLength(1);
    // 次の兄弟の子を、取り違えない
    expect(uncheckedParentsWithAllChildrenDone(checkboxes('- [ ] 親 1\n- [x] 親 2\n  - [x] 子'))).toHaveLength(0);
  });

  it('v1.0 仕上げの 3 つは、すべて完了になっている', () => {
    for (const key of ['1/3 公式ロゴと PWA アイコン', '2/3 ヘルプ', '3/3 ドキュメントの整理']) {
      const it = checkboxes(handoff).find((c) => c.text.includes(key));
      expect(it, key).toBeDefined();
      expect(it!.checked, key).toBe(true);
    }
  });
});

describe('HANDOFF / SPEC: 版・上限の記述が、現行のコードと一致する', () => {
  it('「現在の状態」に、現行のフォーマット版 (FORMAT_VERSION) と送り幅の上限 (MAX_ADVANCE_WIDTH) が書かれている', () => {
    expect(handoff).toContain(`**フォーマットは ${FORMAT_VERSION}**`);
    expect(handoff).toContain(`**${FORMAT_VERSION} (異体字。現行)**`);
    expect(handoff).toContain(`**${MAX_ADVANCE_WIDTH} (#32 から。現行)**`);
  });

  /** 経緯メモの本文の行 (旧い値を、そのまま書いている行)。「…と書いた」と引用して説明している行 (作業項目・整理の説明) は含めない */
  const historyLines = (re: RegExp): string[] => handoff.split('\n').filter((l) => re.test(l) && /^- (?:\*\*|\[x\] \*\*6-)/.test(l) && !/「[^」]*(?:1\.0\.0|4000)[^」]*」/.test(l.split('：')[0] ?? ''));

  it('現行でない版・上限 (1.0.0 / 1.1.0 / 4000) を、そのまま書いている経緯メモの行には、「時点の記述」と現行の値の注記が付いている', () => {
    const targets: [RegExp, string][] = [
      [/^- \*\*フォーマット版は `1\.0\.0` のまま\*\*/, `現行は \`${FORMAT_VERSION}\``],
      [/^- \*\*データモデル\*\*: .*`formatVersion` は \*\*1\.1\.0\*\*/, `現行は \`${FORMAT_VERSION}\``],
      [/^- \[x\] \*\*6-4a .*`MAX_ADVANCE_WIDTH` = 4000/, `現行は 8000`],
    ];
    for (const [re, current] of targets) {
      const hit = handoff.split('\n').filter((l) => re.test(l));
      expect(hit.length, String(re)).toBe(1);
      expect(hit[0], String(re)).toMatch(/時点/); // 「…の時点の記述」
      expect(hit[0], String(re)).toContain(current);
    }
    expect(MAX_ADVANCE_WIDTH).toBe(8000); // 上の「現行は 8000」と同じ値
  });

  it('旧い値 (「= 4000」「スライダー 0〜3000」) を書いた経緯メモの行は、必ず「当時・時点・だった」の注記を伴う', () => {
    const hit = historyLines(/= 4000|0〜3000/);
    expect(hit.length).toBeGreaterThanOrEqual(1);
    for (const l of hit) expect(l, l.slice(0, 60)).toMatch(/当時|時点|だった/);
  });

  it('SPEC の保存形式の例は現行の版。旧い版 (1.1.0) の例のまま残していない', () => {
    expect(spec).toMatch(new RegExp(`"formatVersion": "${FORMAT_VERSION.replace(/\./g, '\\.')}"`));
    expect(spec).not.toMatch(/"formatVersion": "1\.[0-3]\.0"/);
    expect(spec).toContain(`保存時は現行の版（${FORMAT_VERSION}）になる`);
  });
});

describe('README: 公開 URL と主要機能', () => {
  const PUBLIC_URL = 'https://arurion.github.io/Rhizochroma/';

  it('公開 URL が、タイトルのすぐ後 (概要より前) にある。末尾の / まで含む', () => {
    const at = readme.indexOf(PUBLIC_URL);
    expect(at).toBeGreaterThan(0);
    expect(at).toBeLessThan(readme.indexOf('## 概要'));
    expect(readme.indexOf('# Rhizochroma')).toBeLessThan(at);
    // 公開先は GitHub Pages の /<リポジトリ名>/ (ワークフローの base は、リポジトリ名から作る)。リポジトリ名は Rhizochroma
    expect(pagesWorkflow).toContain('VITE_BASE: /${{ github.event.repository.name }}/');
    expect(PUBLIC_URL).toBe('https://arurion.github.io/Rhizochroma/'); // ユーザー名 .github.io / リポジトリ名 /
  });

  it('README と HANDOFF が書く公開 URL は、すべて同じ (別の URL を混ぜない)', () => {
    for (const doc of [readme, handoff]) {
      const urls = Array.from(new Set(doc.match(/https:\/\/[a-z0-9-]+\.github\.io\/[A-Za-z0-9_\-/]*/g) ?? []));
      expect(urls, '公開 URL').toEqual([PUBLIC_URL]);
    }
  });

  it('「主要機能」の節に、描く・直す・文字・管理・書き出しの要点が簡潔に載っている', () => {
    const i = readme.indexOf('## 主要機能');
    const section = readme.slice(i, readme.indexOf('\n## ', i + 3));
    expect(readme.indexOf('## 概要')).toBeLessThan(i);
    expect(i).toBeLessThan(readme.indexOf('## 設計の特徴'));
    expect(section.split('\n').filter((l) => l.startsWith('- '))).toHaveLength(6); // 描く・直す・文字・管理・書き出し・使いやすさ
    for (const w of ['Velvet', 'Rococo', 'Meteor', 'Cobalt', '部分修正', '形を整える', '合字', '異体字', '案', 'ゴミ箱', 'プロジェクト', '`.otf`', 'SVG', '操作ヘルプ', 'PWA']) expect(section, w).toContain(w);
    expect(section).toContain('オフライン動作はしません'); // できないことも正直に
    expect(section).toContain('未対応'); // .ttf
    expect(section.length).toBeLessThan(2000); // 簡潔 (一覧は 1 画面ほど)
  });

  it('開発状況の表に、v1.0 の仕上げの行がある。Step 1〜6 はすべて完了', () => {
    const rows = readme.split('\n').filter((l) => /^\| (?:\d|仕上げ)/.test(l));
    expect(rows).toHaveLength(7);
    for (const r of rows) expect(r.trimEnd().endsWith('| 完了 |'), r.slice(0, 30)).toBe(true);
    expect(rows[6]).toContain('仕上げ (v1.0)');
  });
});
