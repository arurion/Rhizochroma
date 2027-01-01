import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MAX_WIDTH_PX, MIN_WIDTH_PX } from '@rhizochroma/core';
import { FORMAT_VERSION, MAX_ADVANCE_WIDTH } from '@rhizochroma/format';
import { loupeMagnify } from './view';

/**
 * ドキュメントと実装・ドキュメント同士の食い違いを、CI で検出する (v1.0 仕上げ 3/3)。
 * 古い経緯メモが「現行の値」と誤読されたり、完了した項目のチェックが漏れたりするのを防ぐ。
 */
const read = (f: string): string => readFileSync(new URL(`../../../${f}`, import.meta.url), 'utf-8');
const readme = read('README.md');
const handoff = read('docs/HANDOFF.md');
const spec = read('SPEC.md');
const pagesWorkflow = read('.github/workflows/pages.yml');
const patents = read('docs/PATENTS.md');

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

describe('docs/PATENTS.md: 特許まわりの設計境界', () => {
  /** `## 見出し` から次の `## ` までの節 */
  const section = (doc: string, head: string): string => {
    const i = doc.indexOf(`\n## ${head}`);
    expect(i, head).toBeGreaterThan(-1);
    const j = doc.indexOf('\n## ', i + 4);
    return doc.slice(i, j === -1 ? undefined : j);
  };

  it('確定版の構成: 表題・免責・4 つの節が、この順序で揃っている。草案・未適用の表記は無い', () => {
    expect(patents.startsWith('# Rhizochroma 特許まわりの設計境界\n')).toBe(true);
    // 免責 (法的助言・非侵害保証ではない) は、消さない
    expect(patents).toContain('AI による調査の整理であり、弁理士鑑定・法的助言・非侵害保証ではありません');
    expect(patents).toContain('要原簿確認');
    expect(patents).not.toMatch(/草案|未適用/);
    const heads = Array.from(patents.matchAll(/^## (.+)$/gm), (m) => m[1]);
    expect(heads).toEqual(['SPEC.md 特許切れ日付の書き分け', '距離を保つ設計境界（非目標）', '運用方針', '未確認残件（本格配布・商用化前にスポット確認）']);
  });

  it('距離を保つ設計境界は 14 項目で、1〜14 の連番。各項目は太字の見出しを持ち、特許に基づく項目は対象の特許 (番号または系) を挙げる', () => {
    const body = section(patents, '距離を保つ設計境界（非目標）');
    const items = body.split('\n').filter((l) => /^\d+\. /.test(l));
    expect(items.map((l) => Number(/^(\d+)\./.exec(l)![1]))).toEqual(Array.from({ length: 14 }, (_, i) => i + 1));
    for (const l of items) {
      expect(l, l.slice(0, 30)).toMatch(/^\d+\. \*\*[^*]+\*\*: /);
      // 項目 13 (パームリジェクション) は、特定の特許番号ではなく、特許に近い領域を自作しない、という方針
      if (!l.startsWith('13. ')) expect(l, l.slice(0, 30)).toMatch(/`[A-Z]{0,2}\d[\dA-Z]*`|特許第\d+号|`特開|WO\d+/); // 対象の特許番号
    }
    expect(body).toContain('事前に該当特許の独立請求項と再対比すること');
  });

  it('HANDOFF の冒頭 (SPEC.md を読む指示の近く) に、設計境界を先に確認する 1 行と、実在するファイルへのリンクがある', () => {
    const head = handoff.split('\n').slice(0, 8).join('\n');
    expect(head).toContain('SPEC.md');
    expect(head).toContain('**新機能を追加・変更する際は [`docs/PATENTS.md`](./PATENTS.md) の設計境界を先に確認すること。**');
    expect(readFileSync(new URL('../../../docs/PATENTS.md', import.meta.url), 'utf-8').length).toBeGreaterThan(1000);
  });

  // 日付の書き分け: SPEC §3.3 と PATENTS.md で、同じ事実を同じ語で書く (どちらかだけを直して食い違うのを防ぐ)
  const facts: { patent: string; tokens: string[] }[] = [
    { patent: 'US6208355B1', tokens: ['2018年4月', 'EP1612735B1', 'JP4312295B2', '2019年'] },
    { patent: 'US5673371', tokens: ['2005年', 'EP0605048B1', 'DE/FR/GB/IT/NL', '1999年', '2013年12月', 'JP3333297B2', '年金'] },
    { patent: 'US5155805', tokens: ['2009年10月13日', '2010年5月', '全世界クリアランス'] },
    { patent: 'US7564459B2', tokens: ['2026年3月25日', '見送り確定', '後発特許の再調査'] },
  ];
  const spec33 = (() => {
    const i = spec.indexOf('### 3.3 組み込み特許切れ技術一覧');
    return spec.slice(i, spec.indexOf('### 3.3.1', i));
  })();
  const datesSection = section(patents, 'SPEC.md 特許切れ日付の書き分け');

  for (const f of facts) {
    it(`${f.patent}: SPEC §3.3 と PATENTS.md の日付・対応特許・消滅の経緯が一致している`, () => {
      const inPatents = datesSection.split('\n').find((l) => l.includes(`**${f.patent}**`))!;
      expect(inPatents, 'PATENTS.md の該当行').toBeDefined();
      const inSpec = spec33.split('\n').find((l) => l.includes(`\`${f.patent}\``))!;
      expect(inSpec, 'SPEC §3.3 の該当行').toBeDefined();
      for (const t of f.tokens) {
        expect(inPatents, `PATENTS.md: ${t}`).toContain(t);
        expect(inSpec, `SPEC: ${t}`).toContain(t); // 同じ語が SPEC にもある
      }
    });
  }

  it('SPEC §3.3 に、旧い書き方 (「2005年11月」「2010年5月 期間満了失効」「すべての国で…」など、国別を区別しない断定) を残していない。PATENTS.md への案内がある', () => {
    expect(spec33).not.toContain('2005年11月');
    expect(spec33).not.toContain('**2010年5月 期間満了失効**');
    expect(spec33).not.toContain('**2018年4月 期間満了失効**');
    expect(spec33).not.toContain('**2026年3月25日 期間満了失効**');
    expect(spec33).toContain('[`docs/PATENTS.md`](./docs/PATENTS.md)');
    expect(spec33).toContain('法的助言・非侵害保証ではない');
  });

  it('設計境界が述べるコード上の事実が、実装と一致している (項目 7: 筆圧の変動判定と線幅クランプ)', () => {
    expect(patents).toContain('`max - min >= 0.02`');
    expect(patents).toContain('`[0.5, 50]`');
    expect(MIN_WIDTH_PX).toBe(0.5);
    expect(MAX_WIDTH_PX).toBe(50);
    expect(read('packages/core/src/dynamics.ts')).toContain('count >= 2 && max - min >= 0.02;');
  });

  it('設計境界が述べるコード上の事実が、実装と一致している (項目 14: editLoupe は対象のサイズに連動しない)', () => {
    // 倍率はキャンバスの zoom だけで決まる (引数は zoom 1 つ)。対象の大きさを受け取らない
    expect(loupeMagnify.length).toBe(1);
    // 窓の寸法は、画面幅の 42vw が上限
    expect(read('apps/studio/src/styles.css')).toContain('--loupe: min(160px, 42vw);');
    // 左右の隅は、操作点の反対側 + 中央のヒステリシス
    const view = read('apps/studio/src/canvasView.ts');
    expect(view).toContain('const LOUPE_SIDE_HYSTERESIS =');
    expect(view).toContain("side = screenX < mid ? 'right' : 'left'");
    // オン/オフの設定が分かれている (警告を受けたときに、この機能だけを無効にできる)
    expect(read('apps/studio/src/prefs.ts')).toMatch(/editLoupe: boolean;/);
    expect(read('apps/studio/src/prefs.ts')).toMatch(/editLoupe: true,/);
    expect(patents).toContain('`editLoupe` のオン/オフ設定分離');
  });

  it('設計境界が述べる他の事実も、実装と一致している (項目 8: Undo は文字 × 案ごと / 項目 13: pointerType のみ / 項目 5: 太さ変更は幅への一律加算)', () => {
    expect(read('packages/format/src/store.ts')).toContain('#hk(key: string, vid: number)'); // 履歴のキーは (文字, 案)
    expect(read('apps/studio/src/canvasView.ts')).toContain("e.pointerType === 'touch'"); // ブラウザ標準の pointerType
    expect(read('packages/core/src/weightMorph.ts')).toContain('weightDelta'); // 中心線幅への一律加算
  });
});
