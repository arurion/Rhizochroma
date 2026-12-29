import { h } from './dom';
import { iconButton } from './widgets';

/**
 * 操作ヘルプ (詳細な操作説明)。既存の `.sheet` 規格 (固定幅・固定高さ・内部スクロール・Escape で閉じる) のダイアログ。
 * メイン画面にボタンを増やさず、「詳細設定」の見出しのボタンか、PC の `?` キーから開く。絵文字は使わない。
 *
 * 本文は `HELP_SECTIONS` (データ)。文中の強調は小さな記法で、DOM で組み立てる (innerHTML は使わない):
 *   {{Ctrl}}  → キーの表記 (<kbd>)      `U+3042`  → コード・入力例 (<code>)
 * 書く内容は、実際の挙動と UI の文言に合わせる (SPEC §3・§5、HANDOFF)。挙動を変えたら、ここも直す。
 */
export interface HelpItem {
  /** 見出し語 (操作名・キー・ペンの名前など) */
  term: string;
  /** 説明 */
  body: string;
}
export interface HelpSection {
  id: string;
  title: string;
  /** その章の目的・全体像 (最初に見せる) */
  lead: string;
  items: readonly HelpItem[];
}

export const HELP_SECTIONS: readonly HelpSection[] = [
  {
    id: 'touch',
    title: '基本の描き方・タッチ操作',
    lead: '中央の白い紙に線を描きます。描いた線は、閉じた輪郭 (ベクター) として自動保存されます。',
    items: [
      { term: '描く', body: 'ペン・指・マウスで紙に描きます。線の太さは、選んだペンによって、描く速さに応じて変わります (鉛筆の `Cobalt` だけは一定です)。' },
      { term: 'スタイラス優先', body: '右ペインの「スタイラス優先 (指では描かない)」をオンにすると、ペン (スタイラス) だけが描きます。指やマウスでは描かなくなるので、指が当たっても線が引かれません。オフ (既定) のときは、指でも描けます。' },
      { term: '指 1 本のドラッグ', body: 'スタイラス優先がオンのとき、紙を動かします (パン)。オフのときは、描きます。' },
      { term: '2 本指のピンチ', body: '拡大・縮小 (0.5〜8 倍) しながら、そのまま動かして位置も変えられます。' },
      { term: '2 本指タップで元に戻す', body: '2 本の指で、すばやく (0.3 秒以内) 軽く触れると、元に戻します。指をあまり動かさないのがコツです。' },
      { term: '描いている途中に 2 本目の指が触れたら', body: 'スタイラス優先がオフのとき、描きかけの線は確定せずに破棄され、ピンチ・パンの操作に切り替わります。' },
      { term: '手のひらは無視', body: 'ペンで描いている間は、ほかの接触 (手のひら) を無視します。' },
      { term: '表示位置を戻す', body: 'ズームやパンで紙の一部だけが見えているとき、左下に出るボタンです。押すと、紙全体が収まる位置に戻ります。' },
      { term: '書き順を再生', body: '右ペインの「書き順」の再生ボタンで、実際に書いた速さのまま、画を順に再生します。' },
    ],
  },
  {
    id: 'pens',
    title: '4 つのペンと詳細設定',
    lead: '右ペインでペンを選びます。太さと手ブレ補正は、その場のスライダーで調整できます。',
    items: [
      { term: 'Velvet (毛筆)', body: 'ゆっくり描くと太く、速く描くと細くなる、筆ペンのような線です。始まりと終わりが自然に丸く抜けます。' },
      { term: 'Rococo (払い筆)', body: 'Velvet と同じ太さの変化に、速く払ったときだけ先が尖る抜きが加わります。抜きは、線を確定したときに掛かります。' },
      { term: 'Meteor (ペン)', body: '速く動かすほど太くなる、G ペンのような線です。' },
      { term: 'Cobalt (鉛筆)', body: '一定の太さの線です。太さはスライダーで決めます。' },
      { term: '手ブレ補正', body: '数値を上げるほど、手の細かい揺れが均されます。' },
      { term: '詳細設定', body: '右ペイン下の「詳細設定」で、ペンの係数 (動きに対する太さの出方) を細かく調整できます。変更すると「変更あり (未保存)」と出て、「プリセットの値に戻す」で戻せます。' },
      { term: 'マイプリセット', body: '調整したペンは「名前を付けて保存」で、自分のプリセットになります。保存したものは、「別名で保存」「このプリセットに上書き」「このプリセットを削除」ができます。標準の 4 つは、上書き・削除はできません。' },
      { term: '固定された太さ', body: '「部分修正」と、形を整えるでの「曲げる」操作をすると、その画の太さは、そのときの太さに固定されます (あとでペンやスライダーを変えても変わりません)。固定を外して、今のペンで計算し直すには、画の行の「今のペンをこの画に適用」(チェックのボタン) を押します。元に戻すで、固定した状態にも戻せます。' },
    ],
  },
  {
    id: 'edit',
    title: '「部分修正」と「形を整える」のコツ',
    lead: '右ペインの「書き順」で画を選ぶと、その画の行に、直すためのボタンが出ます。',
    items: [
      { term: '部分修正', body: '押してから、直したい区間の両端を通るように 1 本だけ描くと、その部分だけが描き直されます。始点と終点を、元の線の近くに置くのがコツです。離れすぎている・同じ場所・短すぎるときは、理由を表示して受け付けません。もう一度押すか {{Escape}} で、やめられます。' },
      { term: '形を整える', body: '押している間、画に丸いつまみが出ます。もう一度押すか {{Escape}} で終わります。' },
      { term: 'つまみで曲げる', body: 'つまみをドラッグすると、その周りの線がなだらかについてきて曲がります。ごく短い線でも、端のつまみを動かして、反対の端が動くことはありません。' },
      { term: '線で平行移動', body: 'つまみから離れた、線の上をドラッグすると、線全体が平行移動します。' },
      { term: '余白ドラッグ (相対移動)', body: 'つまみを 1 回タップして選んでから、線のない余白をドラッグすると、指を置いた場所に関係なく、選んだつまみがドラッグの分だけ動きます。指が操作点に被らないので、手元を隠さずに動かせます。つまみを選んでいなければ、線全体が動きます。' },
      { term: '拡大プレビュー窓', body: 'つまみや線をドラッグしている間だけ、画面の上隅に、操作点の周りを拡大した小さな窓が出ます。指の裏でも、他の画や基準線との位置関係を確認できます。指を離すと消えます。右ペインの「表示」の「形を整える中の拡大プレビュー」でオフにできます。' },
      { term: '矢印キーで微調整', body: 'PC では、矢印キーで線全体が 1 EM ずつ、{{Shift}} を押しながらだと 10 EM ずつ動きます。続けた微調整は、1 回の元に戻すにまとまります。' },
    ],
  },
  {
    id: 'chars',
    title: '文字追加・合字・異体字',
    lead: '左ペインで、フォントに入れる文字を増やします。',
    items: [
      { term: '文字を追加', body: '左ペインの入力欄に、文字そのもの (`あ𠮷`) を入れて追加します。コードポイントでも入力できます: `U+3042`、`0x20BB7`、範囲の `U+3041..U+3043`。複数は、空白や `,` `、` で区切ります。𠮷 (`U+20BB7`) のような BMP 外の文字も、1 文字として扱います。' },
      { term: '.notdef', body: 'フォントに無い文字を表示するときに使われる字形 (未定義) です。手書きの「？」などを描けます。描かなければ、書き出すときに標準の四角が自動で入ります。削除はできません。' },
      { term: '合字', body: '左ペインの「合字」で、2〜24 文字の並びを 1 つの字形にします (OpenType の `liga`)。例えば `より` を、1 文字のように描けます。`U+1F468 U+200D U+1F469` のように、`U+200D` (ZWJ) でつないだ絵文字シーケンスも登録できます。「置換先」に既存の文字を入れると、描かずに、その文字の字形を使います。' },
      { term: '異体字', body: '左ペインの「異体字」で、基底の文字 (1 文字。例: 辻) と、異体字選択子の組を、別の字形として作ります。選択子は、VS 番号 (1〜256) か、`U+E0101` のようなコードポイントで入力します。基底の文字そのものも、フォントに入れておいてください (無いと、書き出しのときに警告が出て、異体字は使われません)。' },
      { term: '選択子の番号の注意', body: '`VS1`〜`VS16` は `U+FE00`〜`U+FE0F`、`VS17`〜`VS256` は `U+E0100`〜`U+E01EF` です。つまり `VS17 = U+E0100`、`VS18 = U+E0101` で、`U+E0101` は VS18 です (VS1 ではありません)。' },
      { term: '送り幅', body: '右ペインの「送り幅」は、次の文字までの間隔です (既定 1000、最大 8000)。1000 を超えると、紙が横に伸びます。合字・異体字には、構成文字の合計・基底文字の送り幅に合わせるボタンが出ます。送り幅を変えても、見ていた場所は動かず、自動では縮小しません。' },
      { term: '広い紙 (枠の外にも描く)', body: '右ペインの「枠の外にも描く (広い紙)」をオンにすると、EM の枠の外にも描けます (枠の外は薄く塗って示されます)。広がった紙の全体は、「表示位置を戻す」で見られます。' },
      { term: '試し打ち', body: '詳細設定の「書き出しと保存」にある試し打ち欄に文字列を入れると、書き出したフォントでの表示と、文字ごとの対応 (対応・合字・異体字・未登録の `.notdef`) を確認できます。' },
    ],
  },
  {
    id: 'manage',
    title: '採用候補 (案)・ゴミ箱・プロジェクト管理',
    lead: '描いた内容は、この端末のブラウザに自動保存されます。',
    items: [
      { term: '案 (採用候補)', body: '1 つの文字に、複数の描画案を持てます (右ペインの「案」)。フォントに書き出されるのは、「採用中」の案だけです。案は、追加・複製・名前の変更ができ、いまの案から「太字の案」「細字の案」を自動で作ることもできます (元の案は変わりません)。' },
      { term: 'ゴミ箱は 2 段階', body: '文字や案を削除すると、まずゴミ箱に移ります。左ペインの「ゴミ箱」から戻せます。ゴミ箱での「完全に削除」だけが取り消せない操作で、そのときだけ確認の警告が出ます。1 画の削除は、元に戻すで戻せます。' },
      { term: 'プロジェクト', body: '左ペイン上部のプロジェクト名から、プロジェクトの切り替え・新規作成・複製・名前の変更・削除ができます。複数のプロジェクトが、ファイルを経由せずに、同じブラウザ内に保存されます。' },
      { term: 'プロジェクト名と .otf の設定', body: 'プロジェクト名は、作業用のラベルです。書き出す `.otf` のファミリー名・作者・ライセンスなどは、詳細設定の「フォントの設定」に、別に保存されます (空欄の項目は、プロジェクト名や標準の値になります)。' },
      { term: '自動保存と履歴', body: '描いた内容は自動で保存されます。「元に戻す」「やり直す」の履歴も保存されるので、ページを開き直したあとも、続きから戻せます (文字・案ごとに独立。保存するのは、新しい側の最大 100 件ずつです)。履歴が使えないときも、保存済みの画は 1 画ずつ取り消せます。' },
      { term: '書き出しとファイル', body: '詳細設定の「書き出しと保存」から、フォント (`.otf`)・SVG・プロジェクト (JSON) を書き出せます。JSON は「プロジェクトを読み込む」で、新しいプロジェクトとして取り込めます。' },
    ],
  },
  {
    id: 'keys',
    title: 'PC のショートカット',
    lead: 'Mac では {{Ctrl}} を {{Cmd}} に読み替えてください。入力欄に文字を打っているときは、働きません。',
    items: [
      { term: '{{Ctrl}} + {{Z}}', body: '元に戻す。' },
      { term: '{{Ctrl}} + {{Shift}} + {{Z}}', body: 'やり直す ({{Ctrl}} + {{Y}} でも)。' },
      { term: '矢印キー', body: '形を整えるモードで、線全体を 1 EM ずつ動かします。{{Shift}} を押しながらだと、10 EM ずつ。' },
      { term: '{{Escape}}', body: '前面にあるものから順に、1 つずつ閉じる・終えます (ヘルプなどのダイアログ → 書き順の再生 → 形を整える → 部分修正 → ドロワー)。' },
      { term: '{{Ctrl}} + ホイール', body: 'ズームします (トラックパッドのピンチも同じ)。ホイールだけなら、紙を動かします (パン)。' },
      { term: '{{?}}', body: 'この操作ヘルプを開きます。' },
    ],
  },
];

/** 文中の記法を DOM にする: {{キー}} → <kbd>、`コード` → <code>。それ以外は文字のまま (innerHTML は使わない) */
export function inline(text: string): (string | HTMLElement)[] {
  const out: (string | HTMLElement)[] = [];
  // split は、キャプチャした (= 記法に一致した) 部分を奇数番目に入れる。位置で判定する
  // (「{{ で始まる」で判定すると、閉じていない `{{Ctrl` のような、ただの文字を記法と取り違える)
  text.split(/(\{\{[^{}]+\}\}|`[^`]+`)/).forEach((part, i) => {
    if (part === '') return;
    if (i % 2 === 0) out.push(part);
    else if (part.startsWith('{{')) out.push(h('kbd', { class: 'help-key' }, part.slice(2, -2)));
    else out.push(h('code', { class: 'help-code' }, part.slice(1, -1)));
  });
  return out;
}

export interface HelpDialog {
  el: HTMLElement;
  open(): void;
  close(): void;
  readonly isOpen: boolean;
}

export interface HelpOptions {
  /** 開いた・閉じたときに呼ぶ (背面のダイアログを触れなくする、など) */
  onToggle?(open: boolean): void;
}

export function createHelp(options: HelpOptions = {}): HelpDialog {
  const body = h('div', { class: 'sheet-body content help-body', tabindex: 0 });
  const sections = new Map<string, HTMLElement>();
  body.append(h('p', { class: 'summary help-intro' }, '操作のしかたを、機能ごとにまとめています。読みたいところへは、下の目次から移れます。'));
  // 目次: Markdown の目次のように、番号つきの縦 1 列。項目名は章の見出しそのまま (幅の違うボタンを並べない)
  body.append(
    h(
      'nav',
      { class: 'help-toc', 'aria-label': '目次' },
      h(
        'ol',
        { class: 'help-toc-list' },
        ...HELP_SECTIONS.map((s) => {
          const link = h('button', { class: 'help-toc-link', type: 'button' }, s.title);
          link.addEventListener('click', () => {
            const t = sections.get(s.id);
            if (t && typeof t.scrollIntoView === 'function') t.scrollIntoView({ block: 'start' });
          });
          return h('li', { class: 'help-toc-item' }, link);
        }),
      ),
    ),
  );
  for (const s of HELP_SECTIONS) {
    const sec = h(
      'section',
      { class: 'group help-section', 'data-section': s.id, 'aria-labelledby': `help-${s.id}` },
      h('h3', { class: 'group-title help-heading', id: `help-${s.id}` }, s.title),
      h('p', { class: 'summary help-lead' }, ...inline(s.lead)),
      h(
        'dl',
        { class: 'help-list' },
        ...s.items.map((it) => h('div', { class: 'help-item' }, h('dt', { class: 'help-term' }, ...inline(it.term)), h('dd', { class: 'help-desc' }, ...inline(it.body)))),
      ),
    );
    sections.set(s.id, sec);
    body.append(sec);
  }

  const closeBtn = iconButton('close', '閉じる', () => api.close());
  const sheet = h(
    'section',
    { class: 'sheet glass is-active', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'help-title' },
    h('div', { class: 'sheet-head' }, h('h2', { id: 'help-title', class: 'pane-title on-glass-text' }, '操作ヘルプ'), closeBtn),
    body,
  );
  const scrim = h('div', { class: 'scrim' });
  scrim.addEventListener('click', () => api.close());
  const el = h('div', { class: 'modal help-modal', hidden: true }, scrim, sheet);
  el.addEventListener('keydown', (e) => {
    if ((e as KeyboardEvent).key === 'Escape') {
      // 背面の詳細設定まで一緒に閉じないよう、ここで止める (document の Escape 処理へ渡さない)
      e.stopPropagation();
      api.close();
    }
  });
  let previouslyFocused: Element | null = null;
  const api: HelpDialog = {
    el,
    get isOpen() {
      return !el.hidden;
    },
    open() {
      if (!el.hidden) return;
      previouslyFocused = document.activeElement;
      body.scrollTop = 0;
      el.hidden = false;
      options.onToggle?.(true);
      closeBtn.focus();
    },
    close() {
      if (el.hidden) return;
      el.hidden = true;
      options.onToggle?.(false);
      (previouslyFocused as HTMLElement | null)?.focus?.();
    },
  };
  return api;
}
