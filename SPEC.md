# Rhizochroma — 実装仕様書 ＆ 形式的設計検証 (for Coding Agents)

## プロジェクト名と由来 (Etymology & Official Full Name)

* **Repository / Project Name**: **`Rhizochroma`**
* **Official Full Technical Name**:
  `Reproeuorthoschediemendomonogrammapunctodeletometataxorecalculopanpachymorphosemiautohintoschneiderocubicbezieraptostabilovarikinesimediovelobarodynamotraceabilitizementette`
* **Anagram Epigraph** *(上記173文字の正式名称の完全アナグラムから生成)*:
  > *"Rhizochroma: velvet paradox in kaleidoscope mirage, as meteor echoes orbit a deep cobalt catacomb, to illuminate hushed ember, rococo tempo, bronze memory; comet halo and utopian intuition unite a serendipity."*

*(※ `README.md` や UI 内のブラシプリセット名 `Velvet` / `Meteor` / `Rococo` / `Cobalt` 等には、このアナグラム詩に由来する名称を採用する。)*

---

## 0. LLMコーディングエージェントへの指示（実装の基本方針）

あなたは **Rhizochroma**（手書きフォント制作を主軸とし、イラスト線画等にも流用できる、非破壊・速度連動型ベクター輪郭エンジンおよびWebスタジオ）をゼロから構築する。

### 遵守すべき絶対原則
1. **クリーンルーム独自実装**: 本仕様書に定義された数学・幾何アルゴリズム、標準的なCG技術、および存続期間満了済みの公知（特許切れ）技術のみを用いて、スクラッチからクリーンな TypeScript コードを書くこと。特定の商用製品の名称・内部データ形式・固有コードを模倣・流用してはならない。
2. **閉じたベクター輪郭（Closed Outline）を第一級出力とする**: Canvas のピクセル塗り重ねに頼らず、常に「1周ぐるっと閉じたベクターパス（`M ... Z`）」を生成できる構造をコアに据えること（フォント `.otf`/`.ttf` 化および SVG 出力の必須要件）。
3. **非破壊 ＆ 書き順保持**: すべてのストロークは「書いた順番（配列）」および「生の入力座標列（`rawPoints`）＋適用設定（`options`）」として保持し、過去の任意の1画だけの削除・順番変更・パラメータ後付け再計算（リビルド）を可能にすること。
4. **Unicode スカラ値・非BMP完全準拠**: 文字列処理・グリフ管理において UTF-16 のサロゲートペア分裂バグを絶対に起こさず、`U+10000`〜`U+10FFFF` までの全Unicode文字および `.notdef` を正しく扱えるようにすること。
5. **形式的検証の遵守**: 本書第6章の Lean 4（`v4.36.0` で全定理検証済み）で証明された不変条件（`M` 開始 `Z` 終了の閉パス保証、線幅の厳密正値・上限クランプ、ID一意性、非破壊削除、位置復元型Undoなど）を TypeScript 実装および単体テストでも厳密に守ること。

---

## 1. リポジトリ ＆ モノレポ構成

TypeScript + Vite をベースに、純粋計算コア（ブラウザ/Node非依存）とスタジオUIを分離する。

```text
Rhizochroma/
├── packages/
│   ├── core/                     # 依存ゼロの純粋ベクター輪郭計算エンジン
│   │   ├── src/
│   │   │   ├── types.ts          # Point, StrokeOptions, DynamicsParams, PathCommand 等
│   │   │   ├── options.ts        # 標準プリセットの確定係数・係数の範囲・正規化 (BUILTIN_DEFAULTS 等)
│   │   │   ├── scale.ts          # 入力 px 空間 → EM 空間の変換 (inputScale / screenWidthToEm)
│   │   │   ├── filter.ts         # 距離間引き & 可変ウィンドウ移動平均（手ブレ補正）
│   │   │   ├── dynamics.ts       # 速度・筆圧モデル (Velvet / Meteor / Rococo / Cobalt)
│   │   │   ├── spline.ts         # Catmull-Rom 補間 & 共線ガード
│   │   │   ├── outline.ts        # 法線オフセット閉パス生成 & 自己交差緩和
│   │   │   ├── fitting.ts        # Schneider (1990) 三次ベジェ自動フィッティング
│   │   │   ├── sketchEdit.ts     # [US6208355B1] スケッチベース部分修正
│   │   │   ├── weightMorph.ts    # [US5673371] 太さ一括展開 (Bold/Light) & 鋭角交差除去
│   │   │   └── hinting.ts        # [US5155805] 簡易オートグリッドフィッティング
│   ├── format/                   # 非破壊プロジェクトデータ・履歴管理モデル
│   │   ├── src/
│   │   │   ├── unicode.ts        # サロゲートペア対応コードポイント検証・キー生成
│   │   │   ├── schema.ts         # .rhizo.json スキーマ定義 & バリデーション
│   │   │   ├── strokeList.ts     # 書き順リストの純関数 (Lean 定理5〜8 の写し)
│   │   │   ├── store.ts          # 書き順保持配列・ピンポイント削除・Undo/Redo (位置復元)
│   │   │   ├── presets.ts        # ペンプリセット (標準4種の保護 + カスタム保存/上書き/削除)
│   │   │   ├── presetStorage.ts  # カスタムプリセットの永続化 (LocalStorage 互換)
│   │   │   └── serializer.ts     # JSON Export/Import & IndexedDB 自動保存
│   └── exporter/                 # 各形式への変換出力モジュール
│       ├── src/
│       │   ├── canvas2d.ts       # 2層キャンバス描画（Preview / Committed）
│       │   ├── svg.ts            # SVG <path> 文字列 & ファイル出力
│       │   ├── opentype.ts       # opentype.js 連携 (.otf / .ttf ビルド & cmap format 12)
│       │   └── webglLoopBlinn.ts # [US7564459B2] Loop-Blinn GPU曲線シェーダー (拡張枠)
└── apps/
    └── studio/                   # フォント・線画制作 Web アプリ (Vite + TypeScript)
```

---

## 2. コア描画パイプライン仕様 (`packages/core`)

### 2.1 入力フィルタ ＆ 手ブレ補正 (`filter.ts`)
入力イベント（`PointerEvent` ＋ 可能なら `getCoalescedEvents()`）を正規化する。**距離・速度は「入力時の CSS ピクセル（px）」空間で評価する**（§2.2.1）。
1. **重複イベント除外**: 直前イベントと `(x, y, timestamp)` が完全一致する場合は破棄。
2. **最小移動距離間引き**: 直前採用点とのユークリッド距離 $\sqrt{\Delta x^2 + \Delta y^2} < d_{\min}$（**既定 `1.0px`**）の点を破棄。
3. **可変ウィンドウ移動平均**: パラメータ `smoothing`（$N \in [1, 20]$、**既定 3**）に基づき、直近最大 $N$ 点の $(x, y)$ 平均を算出する（手ブレ補正スライダーとして機能）。平滑化で終端が手前に引っ込まないよう、終点だけは採用した最後の生入力点へスナップする。

### 2.2 ダイナミクス（速度・筆圧）＆ トメ・入り抜きモデル (`dynamics.ts`)
各点の移動速度 $v = \Delta s / \Delta t$（**単位は px/秒**、$\Delta t \le 0$ 時は $v = 0$）および `pressure`（存在時）から、有効線幅 $w \in [w_{\min}, w_{\max}] = [0.5, 50]$ px（$w_{\min} > 0$ を保証）を算出する。**実機（Android）の描き心地テストで確定した係数**を以下に示す。

#### 2.2.1 入力スケール：px 空間で評価し、EM へ変換する（重要）
縮小表示された EM 空間（0..1000）のまま $\Delta s / \Delta t$ を取ると、モバイル画面では速度が数倍に誇張されて書きづらくなる。そこで:
* ストロークは `options.canvasPx`（描いた時点のキャンバス一辺の CSS px、既定 1000）を保持する。`inputScale = canvasPx / 1000`。
* 保存する `rawPoints` は従来どおり EM 座標。リビルド時に `px = EM × inputScale` へ変換し、**最小距離間引き・移動平均・速度・線幅のすべてを px 空間で評価**する。
* 評価後の中心線は `EM = px / inputScale`、線幅は `w_EM = w_px × 1000 / canvasPx`（`screenWidthToEm`）で EM へ戻してから輪郭を作る（Lean 定理15: 正の幅は消えない）。
* `canvasPx` はストロークごとに保存されるので、別端末・別画面幅で開いても同じ見た目で再構築できる。

#### 2.2.2 標準プリセット（アナグラム詩に基づく4プリセット）
共通: 係数 $r = \text{clamp}(v / \text{speedRef}, 0, 1)$。EWMA の初期値 $\alpha_0$ は初速 `initialSpeed`（$r_0 = \text{initialSpeed} / \text{speedRef}$）から求め、先頭点の幅は $\alpha_0$ のまま（先頭点は速度が未定義）。

* **`Velvet`（Brush・毛筆・手書き文字向け / 余弦 EWMA・自然な丸め抜き）**
  * $c = \text{clamp}(2r^3 - 5r^2 + 4r, 0, 1)$, $\alpha_i = \frac{6\alpha_{i-1} + c}{7}$
  * $w = \min(50,\ 0.5 + \text{baseWidth} \cdot (\text{minMult} + \text{swingMult} \cdot (0.5\cos(\alpha_i \pi) + 0.5)))$
  * 余計な強い始点・終点テーパーは掛けない。
  * 既定: `baseWidth 12`, `smoothing 3`, `speedRef 3000`, `minMult 0.30`, `swingMult 1.40`, `initialSpeed 750`（$\alpha_0 = c(0.25) \approx 0.719$）
* **`Rococo`（尖り抜き Brush）**
  * Velvet と同一の余弦 EWMA 幅 + **速度・加速度・躍度の力学モデルによる終端抜き**を適用する（→ §2.2.3）。
  * 既定: `baseWidth 12`, `smoothing 3`, `speedRef 3000`, `minMult 0.30`, `swingMult 1.40`, `initialSpeed 750`, `taperRatio 0.36`, `taperMaxPx 65`, `tipMinWidth 0.6`, `velWeight 0.60`, `accelWeight 0.55`, `jerkWeight 0.25`, `velRef 650`, `accelRef 4000`, `jerkRef 80000`, `liveRatio 0.35`
* **`Meteor`（Pen・G ペン・シャープな線画向け / 非対称べき乗 EWMA）**
  * $c = r^{\text{exponent}}$。減衰時 ($c < \alpha_{i-1}$): $\alpha_i = 0.5(\alpha_{i-1} + c)$ / 増加時: $\alpha_i = 0.2(4\alpha_{i-1} + c)$
  * $w = \max(0.5 + (1 + \text{baseWidth}) \cdot \text{gainMult} \cdot \alpha_i,\ 0.5 + \text{baseWidth} \cdot \text{floorRatio})$（$[0.5, 50]$ にクランプ）
  * 既定: `baseWidth 6`, `smoothing 3`, `speedRef 2500`, `exponent 1.50`, `gainMult 1.80`, `floorRatio 0.35`, `initialSpeed 0`
* **`Cobalt`（Pencil・製図・均等太さ）**
  * 速度に関わらず $w = \text{clamp}(\text{baseWidth}, 0.5, 50)$ 固定。
  * 既定: `baseWidth 6`, `smoothing 3`

#### 2.2.3 Rococo の終端抜き：速度・加速度・躍度の力学モデル
実機（Android）の確認で、単なる最高速度のしきい値ではなく、払いの**加速**とトメの**減速**を見分けるモデルに改めた。入力は §2.1 のフィルタを通した px 空間の点列。
1. **平滑化キネマティクス**（`smoothedKinematics`）: 速度 `v` から、`sv = MA3(v)`、`sa = MA3((sv_i − sv_{i−1}) / max(dt, 0.008))`、`sj = MA3((sa_i − sa_{i−1}) / max(dt, 0.008))`。`dt` は秒、`MA3` は直近最大 3 点の平均。`dt` の下限 0.008 秒で、時刻が近い・同じ点でも発散しない。
2. **抜きゲート**: 終端区間（終端から `min(全長 × taperRatio, taperMaxPx)`、最低でも末尾 3 点）の最大平滑化速度 `maxSV`、平均加速度 `avgSA`、最大の正の躍度 `maxPosSJ` から
   * `vScore = clamp(maxSV / velRef, 0, 1)`
   * `aScore = clamp(avgSA / accelRef, −1, 1)`　（加速ハライ > 0 で抜きを強め、減速トメ < 0 で抑えて丸く残す）
   * `jScore = clamp(maxPosSJ / jerkRef, 0, 1)`　（弾きの立ち上がりを後押し）
   * `gate = clamp(velWeight·vScore + accelWeight·aScore + jerkWeight·jScore, 0, 1)`
3. **補間**: 終端区間内の各点は、終端へ向かう進行度 `u`（0→1）に対し、強さ `gate · u^power` で元の幅 → `tipMinWidth` へブレンドする（`rococoTaperWidth`）。`power = clamp(0.85 − 0.25·max(0, aScore) − 0.15·jScore, 0.45, 1)`（加速・弾きが強いほど早く細り始める）。抜きで幅が太くなることはない。
4. **描画中プレビュー（`liveRatio`）**: 描画中も、その瞬間の末尾でゲートを評価し、`liveRatio`（既定 0.35）を掛けて弱めに細りを**先行**させ、確定時（係数 1）との見た目のギャップを抑える（`buildStrokeOutline(..., { final: false })`）。
5. 係数はすべて詳細設定モーダルで調整でき、プリセットとして保存できる。

**筆圧**: 値が2点以上あり実際に変動している（max − min ≥ 0.02）ストロークにのみ、$w \leftarrow w \cdot \text{lerp}(1,\ 0.5 + p,\ \text{sensitivity})$（`pressureSensitivity` 既定 0.6）を掛ける。マウスやタッチの固定値では太さが変わらない。Cobalt は筆圧を無視する。

**詳細係数**（`DynamicsParams`）はすべての標準プリセットで同じ構造で保持し、UI で編集可能な範囲を `DYNAMICS_RANGES`、モデルごとに表示すべき項目を `MODEL_PARAM_KEYS` で定義する（`speedRef` 200–20000、`minMult` 0.02–3、`swingMult` 0–4、`exponent` 0.3–4、`gainMult` 0.1–6、`floorRatio` 0–1.5、`taperRatio` 0–1、`taperMaxPx` 0–300、`tipMinWidth` 0.5–50、`velWeight` / `accelWeight` / `jerkWeight` 0–2、`velRef` 50–5000、`accelRef` 200–50000、`jerkRef` 2000–1000000、`liveRatio` 0–1、`initialSpeed` 0–20000）。範囲外・非数は既定値/クランプに戻る。

### 2.3 中心線スプライン ＆ 閉パス輪郭ビルダー (`spline.ts`, `outline.ts`)
1. **Catmull-Rom スプライン（$t = 0.5$）と共線ガード**:
   * 連続する4点 $P_0, P_1, P_2, P_3$ からセグメント $P_1 \to P_2$ の三次ベジェ制御点 $C_1, C_2$ を算出する。
   * 3点の2次元外積 $(P_2 - P_0) \times (P_1 - P_0) \approx 0$ の場合、オーバーシュート防止のため $C_1 = P_1, C_2 = P_2$ とし直線化する。
2. **閉じた輪郭の構築（最重要）**:
   * 補間された中心線点列 $(p_0, \dots, p_{k-1})$ と幅 $(w_0, \dots, w_{k-1})$ から、各点での単位法線ベクトル $\vec{n}_i$ を求める。
   * 左側輪郭点 $L_i = p_i + \frac{w_i}{2}\vec{n}_i$ を順方向（$0 \to k-1$）に繋ぎ、終点キャップ（半円/丸め）を経由して、右側輪郭点 $R_i = p_i - \frac{w_i}{2}\vec{n}_i$ を逆方向（$k-1 \to 0$）に繋ぎ、始点キャップを経て **`Z` (ClosePath) で必ず閉じる**。
   * 単一点クリック（$k=1$）の場合も、円を近似する4本の三次ベジェ曲線による `M ... C C C C Z` の閉パスを返す。

### 2.4 パス簡略化：Schneider 三次ベジェフィッティング (`fitting.ts`)
* **出典**: Philip J. Schneider, *"An Algorithm for Automatically Fitting Digitized Curves"* (Graphics Gems, 1990 / Public Domain)
* 左右輪郭の細密なポリゴン点列に対し、コーナー（折れ目・トメ角）を検出しつつ、最小二乗法と Newton-Raphson 反復によるコード長パラメータ化を用いて、誤差許容値 `simplifyTolerance` 内に収まる**最小点数の三次ベジェ曲線列（`M`, `C`, `L`, `Z`）**へ自動変換する。
* **実装メモ**: 閉じた輪郭を折れ線に展開 → 折れ角 55° 以上をコーナーとして区切る（コーナーが 0/1 個なら滑らかな区切りを補う）→ 区間ごとに Schneider 法 → 直線に近い区間（制御点のずれが許容誤差の 10% 以下）は `L` にする。`simplifyTolerance` は **EM 単位**。
* **適用タイミング**: 確定ストロークの `cachedOutline` にのみ適用する（`buildStrokeOutline(..., { simplify: true })`。`ProjectStore` は常にこれで構築する）。描画中プレビューには適用しない。実測でコマンド数は約 80% 減り、最大誤差は許容値以内（全4モデルのランダム入力）。

---

## 3. 非破壊保存形式・Unicode管理・特許切れ編集技術 (`packages/format` & `core`)

### 3.1 Unicode・グリフ管理規則 (`unicode.ts`)
1. **スカラ値（Code Point）ベースの一意管理**:
   * 通常グリフは **Unicode スカラ値（`0x0000`〜`0x10FFFF`）** をキー（例: `"U+3042"`, `"U+20BB7"`）として管理する。
   * 文字列の分解・コードポイント抽出には必ず **`Array.from(str)`** / **`for (const ch of str)`** / **`ch.codePointAt(0)`** / **`String.fromCodePoint(cp)`** を使用すること。`charCodeAt(0)` や `str[0]` の使用はサロゲートペアが破壊されるため厳禁。
   * 単独サロゲート領域（`0xD800 <= cp && cp <= 0xDFFF`）は Unicode スカラ値ではないため登録を拒否する。
2. **`.notdef` グリフの独立編集**:
   * OpenType/TTF 仕様上インデックス 0 に必須となる `.notdef`（未定義文字）を、独立したキャンバスキー `".notdef"`（`unicode: null`）として編集・描画可能にする。手書きの「グリフなし」「？」や独自デザインを描画でき、未描画時のみ標準のフォールバック矩形を書き出し時に自動生成する。
3. **将来拡張用メタデータ**:
   * `unicode: number | null`、`glyphName: string`、`feature?: string`（例: 縦書き用 `vert` 等）をオプショナル保持し、将来の代替グリフ拡張へ後方互換を保つ。

### 3.2 プロジェクト保存フォーマット仕様 (`.rhizo.json`)
```jsonc
{
  "formatVersion": "1.4.0", // 現行。1.1.0 案 / 1.2.0 合字 / 1.3.0 フォントの設定 / 1.4.0 異体字 (いずれも追加のみ。古い版は読み込み時に自動で繰り上がる)
  "projectType": "font", // "font" | "illustration"
  // 次に割り当てるストローク ID (プロジェクト全体で単調増加。Undo でも ID は再利用されない)
  "nextStrokeId": 2,
  // 次に割り当てる案 (候補) ID (プロジェクト全体で単調増加)
  "nextVariantId": 3,
  // 持ち運び用のカスタムペンプリセット (任意。標準4種は含めない。§3.4)
  "penPresets": [],
  "metadata": {
    "title": "Untitled Font",
    "createdAt": "2026-12-04T00:00:00Z",
    "updatedAt": "2026-12-04T00:00:00Z",
    "unitsPerEm": 1000,
    "ascender": 800,
    "descender": -200
  },
  "canvases": {
    ".notdef": {
      "glyphName": ".notdef",
      "unicode": null,
      "label": "未定義 (.notdef)",
      "advanceWidth": 1000,
      "deletedAt": null, // .notdef は削除不可なので常に null
      "activeVariantId": 1,
      "variants": [{ "id": 1, "name": "案1", "deletedAt": null, "strokes": [] }]
    },
    "U+20BB7": {
      "glyphName": "u20BB7",
      "unicode": 134071, // 0x20BB7 (非BMP・サロゲートペア表現文字)
      "label": "𠮷",
      "advanceWidth": 1000,
      "deletedAt": null, // 文字ごとゴミ箱に入れた時刻 (ms)。null = 有効 (§3.5)
      "activeVariantId": 2, // 採用中の案。書き出されるのはこの案だけ。常にゴミ箱でない案を指す
      "variants": [{ "id": 2, "name": "案1", "deletedAt": null,
      // ★ strokes 配列の並び順がそのまま「書き順（描画順）」となる
      "strokes": [
        {
          "id": 1,
          "createdAt": 1733300000000,
          "visible": true,
          "color": "#000000",
          "preset": "Velvet", // 描いたときに選んだプリセット名 (由来の表示用)
          // options は自己完結: 後からプリセットを編集・削除しても、このストロークの見た目は変わらない
          "options": {
            "mode": "brush", // モデルから決まる (brush | pen | uniform)
            "model": "Velvet", // Velvet | Rococo | Meteor | Cobalt
            "baseWidth": 12, // px
            "smoothing": 3,
            "minDist": 1.0, // px
            "canvasPx": 360, // 描いた時点のキャンバス一辺の CSS px (§2.2.1)
            "simplifyTolerance": 0.8, // EM 単位 (Step 3 のフィッティングで使用)
            "dynamics": {
              "speedRef": 3000, "initialSpeed": 750, "minMult": 0.3, "swingMult": 1.4,
              "exponent": 1.5, "gainMult": 1.8, "floorRatio": 0.35,
              "taperRatio": 0.36, "taperMaxPx": 65, "tipMinWidth": 0.6,
              "velWeight": 0.6, "accelWeight": 0.55, "jerkWeight": 0.25,
              "velRef": 650, "accelRef": 4000, "jerkRef": 80000, "liveRatio": 0.35
            }
          },
          // 非破壊の源泉データ：EMスクエア論理座標 (0..1000) の生入力列
          "rawPoints": [
            { "x": 220.0, "y": 310.0, "t": 0, "p": 0.5 }
          ],
          // 表示高速化・書き出し用キャッシュ（options変更時にrawPointsから再構築可能）
          "cachedOutline": [
            { "type": "M", "x": 220, "y": 292 },
            { "type": "C", "cp1x": 240, "cp1y": 292, "cp2x": 280, "cp2y": 295, "x": 300, "y": 295 },
            { "type": "Z" }
          ]
        }
      ] }]
    }
  }
}
```

### 3.3 組み込み特許切れ技術一覧（すべて存続期間満了済み）

各特許の**国別の満了・消滅の経緯**と、今後の機能追加で**距離を保つ設計境界**は、[`docs/PATENTS.md`](./docs/PATENTS.md) に整理している（AI による調査の整理であり、法的助言・非侵害保証ではない）。以下の日付は、その「SPEC.md 特許切れ日付の書き分け」と一致させる。

#### A. スケッチベースの曲線部分修正 (`sketchEdit.ts`)
* **技術根拠**: 旧Adobe特許 `US6208355B1`（1998年出願 / 米国は **2018年4月 満了**。EP 対応 `EP1612735B1`・JP 対応 `JP4312295B2` も **2019年に満了**）
* **機能仕様**:
  * 既存のストローク $S_{\text{old}}$ の一部（例：3画目の「ハライ」）の近くを新しい軌跡 $P_{\text{patch}}$ で上書きトレースする。
  * $P_{\text{patch}}$ の始点・終点に最も近い $S_{\text{old}}$ 上の弧長パラメータ区間 $[s_{\text{start}}, s_{\text{end}}]$ を特定し、その区間の中心線座標のみを $P_{\text{patch}}$ に差し替える。
  * **太さエンベロープのリパラメータ化**: 元の区間が持っていた太さ分布 $w_{\text{old}}(u)$ ($u \in [0, 1]$) を、新しい区間弧長比に合わせて線形補間し直して維持する（これにより形状だけを直しつつ、元の筆の強弱を損なわない）。

* **実装メモ (Step 5 / PR F)**: `sketchEdit`（`packages/core/src/sketchEdit.ts`）と、`RawPoint.w`（固定幅 [px]）。全点に `w` があるとき `computeWidths` は力学モデル・終端抜きを使わず `w + weightDelta` を使う。修正は、新しい軌跡の始点・終点に最も近い既存ストローク上の弧長区間を置き換え、新しい点の時刻と幅は元の区間から弧長比で補間する。`updateStroke` が `rawPoints` を受け取り Undo/Redo に載る。UI は画の行の「部分修正」ボタン（次に描いた 1 本が修正になる）。 軌跡の始点・終点が元の線から離れすぎている（入力 px で `max(48, baseWidth × 2.5)` 超）／同じ場所に対応する（6 px 未満）ときは拒否し、結合後は重複点を除いて時刻を厳密に単調増加にする。

#### B. 文字輪郭のウェイト一括変形 ＆ 自己交差除去 (`weightMorph.ts`)
* **技術根拠**: 旧Océ社特許 `US5673371`（米国は **2005年に維持費未納で失効**。EP 対応 `EP0605048B1`（指定国 DE/FR/GB/IT/NL、1999年登録）は **2013年12月 満了**。JP 対応は 特願平05-348338 → 特開平7-334144 → `JP3333297B2` で **年金関係により消滅**。現在は全て消滅）
* **機能仕様**:
  * 完成した文字輪郭（または全ストロークの幅パラメータ $\Delta f$）に対して一括オフセットを適用し、**Bold（$\Delta f > 0$） / Light（$\Delta f < 0$）バリエーションを自動生成**する。
  * **自己交差除去**: 細字化・太字化のオフセット時に鋭角部や小ループで輪郭セグメントが交差（裏返り）した場合、曲線分割と交点探索によって余分な内部ループを除去する。細字化でも幅が最小値 $w_{\min} > 0$ を下回らないようクランプ保護する。

* **実装メモ (Step 5 / PR D)**: Bold / Light は、全ストロークの幅へ一括オフセット `weightDelta`（px、`StrokeOptions` の任意項目）を足す形で実装した（`morphWeightOptions`）。`rawPoints` は変えない非破壊の変形で、**元の案を複製した新しい採用候補**として生成する。幅は `[0.5, 50] px` にクランプされ、Light でも `w_min > 0`。自己交差除去 (`removeInvertedLoops`) は、輪郭を折れ線に展開して交点を探し、**全体と逆向きで小さい（面積が全体の 10% 以下）ループ**を切り落とす（大きな逆向きの塊は、細い首での本物の交差なので残す）。簡略化（§2.4）の前に適用する。完成した輪郭そのものへの一括オフセットは未実装（幅パラメータ方式のみ）。

#### C. 簡易自動グリッドフィッティング / ヒンティング (`hinting.ts`)
* **技術根拠**: 旧Apple TrueType 特許 `US5155805` ほか（米国は **2009年10月13日 満了**。2010年5月は外国対応を含む全世界クリアランス時期）
* **機能仕様**:
  * フォント書き出し時のオプションとして、水平・垂直のステム（直線骨格）およびベースライン付近の極値点をフォントの仮想ピクセルグリッドへスナップさせ、極小サイズ表示時の滲み・太さムラを抑制する。

* **実装メモ (Step 5 / PR E)**: `hintCommands`（純関数）と `buildFont` の任意オプション `hinting`。**既定オフ**（手書きの造形を優先）。格子は `round(unitsPerEm / ppem)` の整数（ppem は 16 / 24 / 32 / 48、既定 32）。直線の辺（連続する共線の `L`）のうち、同じ輪郭内で向かい合う 2 辺をステム（幅 ≤ 0.15 em）として格子へ寄せ、ほかの点は補間する。**ステム幅の変化が ±30% を超えるときは幅を丸めない**（位置だけ寄せる）。ベースライン付近の y 極小点は 0 へ。点の数・コマンドの並びは変えない。

#### D. GPU シェーダーによる解像度非依存曲線描画 (`webglLoopBlinn.ts` — 拡張フェーズ)
* **決定 (実機確認後)**: **見送り（スキップ確定）**。Android などモバイル端末の負荷・互換性を優先し、描画は Canvas2D のまま進める。実装しない（以下は将来の参考として残す）。
* **技術根拠**: 旧Microsoft特許 `US7564459B2`（2005年出願 / **2026年3月25日 満了**。本作では未実装（見送り確定）。将来 GPU 曲線描画を実装する場合は、後発特許の再調査が必要）
* **機能仕様**:
  * 三次ベジェ曲線を Loop-Blinn 法で陰関数（$k^3 - lm \le 0$）に変換し、WebGL2 フラグメントシェーダーで直接ラスタライズする。無限拡大プレビュー時でもポリゴン分割なしに完全に滑らかなエッジを描画できる。

### 3.3.1 Step 5 の追加編集機能（`sketchEdit.ts` と `RawPoint.w` を共有）
Step 5 の `sketchEdit`（A）と同じ「`RawPoint.w` による太さ固定」の仕組みの上に、次の 2 つの非破壊編集を載せる。いずれも `rawPoints`（EM 座標）の書き換えとして履歴（Undo/Redo）に載る。
* **パスの平行移動**: 選択中のストロークの `rawPoints` 全体を `(dx, dy)` だけ動かす（ドラッグ。PC は矢印キーで微調整）。時刻・筆圧・太さ（`w`）・`options` は変えない。
* **中心線の頂点移動（針金曲げ・ソフト追従）**: 編集モードで中心線の代表点を動かすと、1 点だけがトゲにならないよう、前後の点も距離に応じた滑らかな重み減衰で一緒に追従する。移動で速度が変わって線幅が狂わないよう、**編集前の太さ配列を `RawPoint.w` に固定**してから閉パスを再生成する。

* **実装メモ (Step 5 / PR G)**: `packages/core/src/pathEdit.ts`（`translateRaw` / `bendRaw` ほか）。頂点移動の追従は、弧長距離に対する raised-cosine の重み（半径 = 全長の 30%、最小 60 EM、**ただし全長の 45% を上限**とする。全長が約 133 EM 未満の短い線では、最小半径が線全体を覆って「片端を曲げたのに反対の端まで動く・中央を曲げたのに両端が動く」ため。上限が 0.5 未満なので、端を動かせば反対の端は動かず、中央を動かせば両端は動かない）。移動の前に `pinWidths` で太さを `RawPoint.w` に固定する。操作は 1 回のドラッグ＝1 回の Undo。矢印キーでの微調整は、連続したものを 1 回の Undo にまとめる。

### 3.3.2 Step 6（計画）: リガチャー（OpenType `liga` / GSUB LookupType 4）作成機能
Step 5 と §3.3.1 の完了後の拡張フェーズ。複数文字の並びを 1 つのグリフへ置き換える合字を、スタジオ上で描いてフォントへ書き出せるようにする。
* **書き出し**: `opentype.js` の `font.substitution.add('liga', { sub: [...glyphIndexes], by: glyphIndex })`（GSUB LookupType 4）を使う。`liga` 機能は `DFLT` / `latn` / `kana` / `hani` などのスクリプトで有効化する。
* **構成文字の下絵ガイド**: 合字グリフの編集キャンバスに、構成する各文字（既存グリフ）を淡い下絵として並べて表示し、その上に描ける。下絵は書き出しに含めない。
* **`advanceWidth` 調整**: グリフごとに送り幅（`advanceWidth`）を持たせ、合字では構成文字の送り幅の合計を既定値とし、手動で調整できる。
* **最長一致の順序**: 同じ先頭文字から始まる合字が複数あるとき、**構成文字の数が多い順（最長一致）** に Lookup 内で並べる（短い合字が長い合字を隠さない）。
* **既存 Unicode グリフへの置換**: 合字の出力先は、専用の私用領域グリフのほか、既存の Unicode 文字のグリフ（例: `ゟ` `U+309F` = より）にも指定できる。この場合は、その文字を直接入力したときの表示と、構成文字列を入力して `liga` で置換されたときの表示が同じグリフになる。
* **データ形式 (フォーマット 1.2.0, 実装済み)**: 専用の合字グリフは、キャンバスのキーが `liga:U+0066+U+0069`（構成文字の正規キーを `+` でつなぐ。2〜24 個）、`unicode: null`。`Project.ligatures` の各要素は `{ sequence: number[]; target: string }`（target は専用グリフのキー、または `U+309F` のような既存の Unicode グリフのキー）。旧 1.0 / 1.1 は自動で 1.2.0 へ移行する。
* **検証**: `.otf` を読み戻して GSUB の `liga` が存在すること、最長一致の順序、非 BMP を構成文字に含む場合も壊れないこと、を単体テストで確認する。保存形式（`.rhizo.json`）への追加は、フォーマット版を上げて旧データを自動移行する（案・ゴミ箱の移行と同じ方針）。

* **ゼロ幅・不可視の文字（ZWJ など）**: U+200B/200C/**200D**/2060/FEFF/FE0E/FE0F は、既定の送り幅 0。合字の構成要素として参照されていれば、描画が無くても送り幅 0・空の輪郭のグリフとして**自動で書き出す**（ZWJ で連結する絵文字列などのオリジナル絵文字のため）。構成文字の数が多く合字のグリフ名が 63 文字を超えるときは、キーから決まる短い名前 `liga_XXXXXXXX` にする。

### 3.3.3 Step 6 後半（計画）: 異体字 (Unicode 異体字シーケンス: IVS / SVS)
基底文字 + 異体字選択子の並びに、専用のグリフを割り当てる。`cmap` の **Format 14**（Unicode Variation Sequences）で書き出す。リガチャーと同じフェーズ（Step 6 の後半の PR）で扱う。
* **選択子**: SVS = `U+FE00..U+FE0F`（VS1〜VS16）、IVS = `U+E0100..U+E01EF`（VS17〜VS256）。基底文字は Unicode スカラ値で、選択子自身ではない。標準化された組（`StandardizedVariants.txt`・Adobe-Japan1 等の IVS コレクション）に**限定しない**（フォントとしては任意の組を持てる）。
* **データ形式（フォーマット 1.4.0、追加のみ。1.3.0 は「フォントの設定」で使用済み）**: 専用のキャンバスのキー `vs:U+8FBB+U+E0101`（基底 + 選択子の正規キー）、`unicode: null`、グリフ名 `uni8FBB_uE0101`、ラベルは基底文字 + 選択子。**キーそのものが対応を表す**ので、合字のような別の規則の配列は持たない。1.2.x からの移行は版の繰り上げのみ。不正なキー（選択子でないものを選択子にした・サロゲート・個数違い）は拒否。
* **UI**: 合字と同じ開閉セクション形式（「異体字」）。基底文字と選択子（`U+E0101` 表記、または VS 番号 `1〜256`）を入力して追加する（選択子は文字として打てないので、`parseGlyphInput` のコードポイント表記が使える）。**下絵ガイド**: 基底文字の描画（採用中の案）を、1 スロット（横に縮めない）で薄く表示する。送り幅の既定は基底文字の送り幅。
* **書き出し**: `opentype.js`（2.0.0）は Format 14 を**読めるが書けない**。`buildFont` が異体字のグリフ（`unicode` なし、cmap には入れない）と `(基底, 選択子, グリフ番号)` の一覧を返し、`font.toArrayBuffer()` の**結果のバッファを後処理**して `cmap` に Format 14 のサブテーブル（Platform 0, Encoding 5）を追記する。
  1. sfnt のテーブルディレクトリを読み、`cmap` を取り出す。
  2. `cmap` のヘッダーに、新しいエンコーディングレコード `(0, 5, offset)` を (platformID, encodingID) の昇順の位置へ差し込む。**ヘッダーが 8 バイト伸びるので、既存のレコードの offset を +8 する**。
  3. Format 14 のサブテーブル（format = 14, length, numVarSelectorRecords、選択子ごとのレコード `varSelector (uint24)` / `defaultUVSOffset = 0` / `nonDefaultUVSOffset`、Non-Default UVS テーブル = `numUVSMappings` + `(unicodeValue uint24, glyphID uint16)` を基底文字の昇順）を `cmap` の末尾に置く。選択子の昇順。4 バイトにパディング。
  4. `cmap` の長さが変わるので、**ファイルを組み直す**（ディレクトリの offset / length、後続のテーブルの offset、`cmap` のチェックサム、`head.checkSumAdjustment` = 0xB1B0AFBA − 全体の和）。
  5. **検証**: `opentype.js` で読み戻し、`font.tables.cmap.varSelectorList[選択子].nonDefaultUVS.uvsMappings[基底].glyphID` が異体字のグリフであること、`stringToGlyphs(基底 + 選択子)` が異体字のグリフを返すこと（`opentype.js` のシェーパーは異体字シーケンスに対応している）、独立した小さなリーダーでも同じ内容を読めること、チェックサムが検証を通ること（全体の和 = 0xB1B0AFBA）、既存の cmap サブテーブル（Format 4 / 12）が壊れていないこと、非 BMP・合字との併用。
  - `buildFont().font.toArrayBuffer()` は後処理の前のバッファなので、書き出しの入口は後処理つきの `BuiltFont.toArrayBuffer()` にそろえる（スタジオの `exportOtf` と「読み戻して確認」も同じ入口を使う）。
* **範囲外**: Default UVS テーブル（基底の既定のグリフをそのまま使う組）は作らない（すべて Non-Default で、異体字ごとに専用のグリフを持つ）。

### 3.3.4 プロジェクト・フォント設定（フォーマット 1.3.0, 実装済み）
作業用のプロジェクト名（`metadata.title`）とは別に、書き出すフォントの名前とメタデータを `metadata.font` に持つ（ファミリー名・PostScript 名・スタイル名・ウェイト値・バージョン・ベンダー ID・作者・著作権・ライセンス（本文と URL）・出力ファイル名。すべて任意）。UI は詳細設定モーダルの「フォントの設定」。
* **名前は必ず ASCII に整えて書き出す**: PostScript 名（CFF の Name INDEX にも入る）は印字可能な ASCII（`[](){}<>/%` と空白を除く、63 文字まで、英数字を 1 つ以上含む）。英語名も ASCII（英字を 1 つ以上含む）。有効な文字が残らなければ既定（`RhizochromaFont` / `Rhizochroma Font`）。日本語などのファミリー名は `name` テーブルの日本語レコードに残す。日本語のまま CFF に入れると、Chrome の OTS が拒否する（実機の不具合）。
* 既定: ウェイト 400、スタイル Regular、バージョン `Version 0.1`、ファイル名 = PostScript 名。

### 3.4 ペンプリセット管理 (`presets.ts`, `presetStorage.ts`)
* **標準4プリセット**（Velvet / Rococo / Meteor / Cobalt、ID 1〜4）は**削除・上書き不可**で保護する。ID を直接指定しても消えない・置換されない（Lean 定理11・13）。
* **カスタムペンプリセット**: ユーザーが詳細係数を編集し、**名前を付けて保存・上書き・削除・呼び出し**できる。
  * データ: `{ id (≥1000), name, model, baseWidth, smoothing, dynamics(全係数) }`。`model` は4つの計算モデルのどれかを土台にする。
  * 名前は前後空白除去・NFC 正規化、1〜40文字。標準名（大文字小文字無視）と既存カスタム名は重複不可。上書きは `overwritePreset`（自分の名前のままなら可）。
  * ID 一意性は削除・保存のどの操作でも保たれる（Lean 定理12・14）。
* **永続化**: LocalStorage（キー `rhizochroma.penPresets.v1`、`{ version: 1, presets: [...] }`）。**カスタムのみ保存**し、標準は常にコードから再生成する。保存データが無い・壊れている・版違いでも例外にせず標準4種を返す。容量超過等の保存失敗は `false` を返す。
* **プロジェクトとの互換**:
  * ストロークは `options` を自己完結で持つので、プリセットの変更・削除は過去のストロークに影響しない。
  * `.rhizo.json` のトップレベル `penPresets` へカスタムプリセットを同梱でき（持ち運び用）、取り込み時は同一内容（同じ係数で同名、または衝突回避で自動改名された名前）なら追加せず、ID 衝突は振り直し、名前衝突は「名前 (2)」にする。標準プリセットには触れない。

### 3.5 採用候補 (Variants) とゴミ箱 (2 段階削除) (`variants` / `trash.ts` / `store.ts`)
* **採用候補**: 1 つの文字（`.notdef` を含む）に複数の描画案 `variants: [{ id, name, deletedAt, strokes }]` を持てる。`activeVariantId` が現在**採用中**の案で、**フォント (.otf)・SVG に書き出されるのは採用中の案だけ**。ストロークの追加・削除・並べ替え・Undo はすべて採用中の案に対して行う。「新しい案」「いまの案を複製」（ストロークを新しい ID でコピー）「採用切替」ができる。案 ID・ストローク ID はプロジェクト全体で単調増加し、Undo でも再利用しない。
* **2 段階削除**:
  1. **ゴミ箱（ソフトデリート）**: 文字・案を `deletedAt`（ms）の設定だけで移す。**ストロークは消さない**。ゴミ箱の文字は `.otf` 出力から除外する（Lean 定理21）。ゴミ箱の文字を再び追加すると、削除前の内容ごと復元する。
  2. **完全削除（物理削除）**: ゴミ箱から実行する。**確認ダイアログを必ず出す**（元に戻せない）。ゴミ箱でない案は完全削除できない。
* **`.notdef` は削除不可**: ゴミ箱にも完全削除にも入らない（Lean 定理19・20）。
* **常に有効な案が 1 つ以上**: 最後の有効な案をゴミ箱へ移すと、空の新しい案を補充して採用する。採用中の案を移したときは、残った最初の有効な案へ切り替える（Lean 定理25）。
* **非衝突復元**: ゴミ箱から案を復元しても、いま採用中の案は上書きせず**共存**させる（Lean 定理26）。
* **移行**: 旧形式（`formatVersion` 1.0.x。文字ごとの `strokes`）を読み込むと、単一の案へ自動移行する（案 ID を割り当てる）。保存時は現行の版（1.4.0）になる（案は 1.1.0 で導入された）。壊れた `activeVariantId`（ゴミ箱の案・存在しない ID）は最初の有効な案へ直す。
* **Undo/Redo**: **文字 × 採用中の案ごとに独立**した履歴を持つ。ある文字・案の Undo は他へ影響しない（Lean 定理23）。履歴が空でも、採用中の案に保存済みのストロークがあれば、Undo で**最後の 1 画を取り消せる**（リロード後・過去データを開いた直後のフォールバック Undo。Lean 定理22）。取り消した画は Redo で戻る。
  * **履歴の永続化**: Undo/Redo の履歴自体も、プロジェクトとは別のレコード `history:<projectId>`（`workspace` ストア内。§3.6）に自動保存し、起動時・プロジェクト切替時に復元する。履歴は**保存したプロジェクト本文のハッシュ**（`textHash`）を持ち、読み込んだ本文と一致するときだけ使う（本文と履歴は別々の書き込みなので、片方だけが保存された状態や、別のタブ・端末で本文が書き換わった状態を、不一致として検出して捨てる）。形が不正・版違い・存在しない文字や案を指す、のいずれかがあれば**丸ごと捨てる**（その場合は上記のフォールバック Undo が働く）。保存する量は、(文字, 案) ごとに Undo / Redo それぞれ直近 100 件、全体で約 2MB まで。超えるときは、**最近触った文字から、新しい操作から順に**詰め、収まらない古い分（古く触った文字・古い操作）を捨てる。履歴の保存失敗は本文の保存状態に影響しない（付随データ）。

### 3.6 アプリ内マルチプロジェクト (`workspace.ts`, `workspaceStorage.ts`, `idb.ts`)
* `.rhizo.json` の入出力を経由せず、**ブラウザの IndexedDB に複数のプロジェクトを保存**し、UI のプロジェクト切り替えメニューから「**新規作成・切り替え・名前変更・複製・削除**」ができる。
* **保存構造**（DB `rhizochroma` version 2）: ストア `projects`（キー = プロジェクト ID、値 = プロジェクト JSON 文字列）、`workspace`（キー `index`、値 = 索引）、`kv`（version 1 の単一プロジェクト自動保存 `autosave`。**消さずに残す**）。索引 `WorkspaceIndex = { projects: [{ id, name, createdAt, updatedAt }], activeId, nextId }`。Undo/Redo の履歴は `workspace` ストアのキー `history:<プロジェクト ID>`（JSON 文字列。DB のバージョンは上げない）に置き、プロジェクトを削除すると一緒に消す（§3.5）。プロジェクト ID は単調増加し、削除しても再利用しない。
* **移行**: 初回起動（索引が無い）のとき、version 1 の `kv/autosave` があれば**最初のプロジェクトとして保存し、そのまま開く**。DB のバージョンアップは足りないストアを追加するだけで、既存データは触らない。
* **削除の安全（Lean 定理24）**: アクティブなプロジェクトや最後の 1 件を削除しても、残った先頭、または空の新しい既定プロジェクトへ切り替わり、**常に有効なアクティブが存在する**。確認ダイアログを必ず出す（最後の 1 件なら、その旨も伝える）。
* **名前**: 前後空白除去・NFC 正規化・60 文字以内。他と重複すれば「名前 (2)」。索引の名前が正で、プロジェクトの `metadata.title`（フォントのファミリー名）にも反映する。複製は「〜のコピー」で、開いているプロジェクトは**未保存の最新の状態**を複製する。複製は開かない。
* 切り替えるとき・複製するときは、まず開いているプロジェクトを確実に保存（flush）してから行う。自動保存は常に「いま開いているプロジェクト」へ書き込み、索引の更新時刻も更新する。
* ファイルの取り込みは、**いまのプロジェクトを置き換えず、新しいプロジェクトとして追加して開く**。書き出し（JSON / SVG / .otf）は従来どおり可能。
* ペンプリセット（LocalStorage）と表示設定は、プロジェクトをまたいで共通。

---

## 4. エクスポーター仕様 (`packages/exporter`)

1. **`canvas2d.ts`**:
   * 描画中バッファ（Preview）と確定バッファ（Committed）の2層 `<canvas>` を管理し、高フレームレート描画を実現。
   * ホバー選択された特定ストローク（例：「3画目」）の輪郭ハイライト表示に対応。
2. **`svg.ts`**:
   * `PathCommand[]` を標準 SVG `<path d="..." />` へシリアライズ。EMスクエア（`viewBox="0 0 1000 1000"`）で出力。
3. **`opentype.js` フォントビルダー (`opentype.ts`)**:
   * インデックス 0 に必ず `.notdef` グリフを配置する（未描画時は安全なデフォルト四角を生成、手書き済みなら手書きグリフを採用）。
   * EMスクエア座標 $(x, y) \in [0, 1000]^2$ をフォント座標系（Y上向き、ベースライン基準）へ変換：
     $$x_{\text{font}} = x \cdot \frac{\text{unitsPerEm}}{1000}, \quad y_{\text{font}} = \text{ascender} - y \cdot \frac{\text{unitsPerEm}}{1000}$$
   * **非BMP文字（`unicode > 0xFFFF`）対応（`cmap format 12` 保証）**:
     * **採用版: `opentype.js` 2.0.0（厳密固定、MIT、依存なし）**。2.0.0 と 1.3.4 の両方で、BMP 用 format 4 と非 BMP 用 format 12（platform 3 / encoding 10）が出力され `U+20BB7` を読み戻せることを実測した。2.0.0 を選んだ理由は、SPEC の「v2.0+」に合致、現行の最新版、実行時の余計なログ出力がない、ため（1.3.4 は変換のたびに `console.log` する）。型定義は同梱されないため、使う範囲だけを `opentype.js.d.ts` で宣言している。
     * `opentype.js`（v2.0+ 等、`cmap format 12` 対応版）を使用し、非BMP文字が含まれる場合に 32-bit `cmap` サブテーブルが正しく構築され、ブラウザの `FontFace` API 等で再読込して `.notdef` にフォールバックしないことをテストで検証する。

---

## 5. Web スタジオ UI 要件 (`apps/studio`)

### 5.1 デザイン方針（控えめ `Tinted Glass` × 引き算の清潔感）
別途提供されるデザイン哲学スキル（`tinted-glass-ui-philosophy`）の優先順位（**使えること > 読めること > 構造の最小化 > 質感**）を適用する。ただし本作は**文字や曲線の黒味・輪郭を精査する制作ツール**であるため、以下の調整弁を遵守すること：

1. **作業キャンバス本体は静かで正確な白面**: 光沢・反射・ブラー・背景透かしをキャンバス上に載せない。
2. **視覚ノイズ系ガラス演出の意図的除外**: 反射縞（`repeating-linear-gradient`）・SVG屈折フィルター（`feDisplacementMap`）・霜ノイズ・ポインタ追いかけ発光は採用しない。
3. **控えめなティントガラス枠**: 上端ヘッダーや端ドッキング枠のみに、ライトテーマ基調の淡いサックスブルーガラス（`--glass-tint: 64 156 255`, `blur(4px) saturate(140%)`、alpha 階層 `0.16 / 0.42 / 0.68`）を用い、`color-mix()` による不透明縮退切り替え（設定トグル・環境設定追従）を実装する。
4. **脱 Bento Grid ＆ ゼロ・レイアウトシフト**:
   * 書き順リストや文字リストをカード箱や罫線で小部屋化しない。余白とホバー発光・左端アクセント線で区分した整然たる「行（Row）」で構成する。
   * 境界線は極力省き、左上単一光源（`--highlight-self` と `--drop` を合成し `box-shadow` を上書き破壊しない）で階層を表現する。
   * スライダーは入力済み側（左側）をサックスブルーで塗り分け、常時ハローを禁止する。
   * Unicode絵文字の使用は禁止（線幅 `1.5px` 前後の端正なインライン SVG を使用）。

### 5.2 全主要端末対応（PC / タブレット / モバイル）
* **PC / ワイド画面（`> 1024px`）**:
  * ビューポート端へ隙間なくドッキングする3ペイン構成（上：スリム操作ヘッダー、左：Unicodeグリフ一覧・追加、中央：EMキャンバス、右：ブラシ設定＆書き順リスト）。左右ペインは折りたたみ可能。
* **タブレット・モバイル（`<= 1024px`）**:
  * キャンバスを画面最大面積に広げ、左の「文字」ボタン押下で左端から文字ドロワー、右の「道具/画数」ボタン押下で右端から設定ドロワーをスライド展開する（トリガーと出現方向の一致）。
  * 全インタラクティブ要素はタップ領域 `44×44px` 以上、`minmax(0, 1fr)` による横スクロール抑止、`env(safe-area-inset-*)` 対応、角丸は固定 `4px` とする。
* **全端末ポインター制御ガード**:
  * キャンバス上に `touch-action: none`、`body` へ `overscroll-behavior: none` および `ctrlKey` 付き `wheel` の `preventDefault()`（トラックパッドピンチでのブラウザ全体拡大抑止）。
  * 端末能力に応じた DPR / 最大バッファ面積の安全クランプ。
  * **スタイラス優先モード（Palm Rejection）**: ON 時は `pointerType === 'pen'` のみ描画し、指タッチはキャンバスパン・ズーム・2本指タップUndoへ逃がす。
  * **X-Ray（輪郭＆制御点透視）モード**、**EM/字面/ベースラインガイド**、**書き順アニメーション再生**を備える。

---

### 5.3 ペン設定 UI の配置ルール
* **通常作業時のパネル**には「**プリセット選択**（標準4種 + 保存済みマイプリセット）」「**太さ**」「**手ブレ補正**」のみをシンプルに並べる。
* **詳細な係数スライダー**（`speedRef`, `minMult`, `swingMult`, `exponent`, `gainMult`, `floorRatio`, `taperRatio`, `taperMaxPx`, `tipMinWidth`, `velWeight`, `accelWeight`, `jerkWeight`, `velRef`, `accelRef`, `jerkRef`, `liveRatio`, `initialSpeed` 等。表示項目は `MODEL_PARAM_KEYS`）と「**現在の設定をプリセットとして保存**」「上書き」「削除」の UI は、**設定画面／詳細設定モーダル側**に置き、作業画面をすっきり保つ。標準プリセットには「削除」「上書き」を出さない。
* 作業パネルの「太さ」「手ブレ補正」はプリセットの値を一時的に上書きするだけで、プリセット自体は変更しない（保存は詳細設定側から明示的に行う）。

---

### 5.4 実装メモ (Step 4)
* **描画の流れ**: Pointer Events（`getCoalescedEvents()` の合体イベントを全点採用）で `rawPoints`（EM 座標 + `timeStamp` + 筆圧）を集める。描画中は `buildStrokeOutline(..., { final: false })` を preview 層だけに毎フレーム描き（Rococo は `liveRatio` 倍の弱い抜きを先行させる）、指を離したら `store.addStroke` で確定する（確定時に Rococo の終端抜きが gate どおりに掛かり、Schneider 簡略化も行う）。
* **`canvasPx` の定義**: ズーム 100% 時の紙の一辺（CSS px）。ズームの影響を受けない。したがって拡大して描いても、太さ（px）と速度の評価が変わらず、字ごとの太さがそろう。ストロークごとに保存される。
* **スタイラス優先（Palm Rejection）**: ON のとき `pointerType === 'pen'` だけが描く（マウス・指は描かない）。指 1 本のドラッグはパン、2 本指はピンチズーム + パン、**2 本指タップ（300ms 以内・12px 以内の移動）で Undo**。OFF のときは指でも描くが、2 本目の指が触れたら描きかけは確定せず破棄してジェスチャへ移る。ペンで描いている間は他のポインタ（手のひら）を無視する。
* **形を整える中の拡大プレビュー窓**: 形を整えるモードで、点を曲げる・線を動かすドラッグをしている間だけ、ステージの上隅（操作点が左半分なら右上、右半分なら左上。中央付近は前の隅を保つ）に、操作点（線全体を動かすときは線の中心）の周りを映す 160×160 px（狭い画面では画面幅の 42% まで縮む）の窓（控えめなガラスの枠＋白面）を出す。**倍率は、画面に見えている大きさに対して `clamp(2.4 ÷ zoom, 1.05, 1.5)` 倍**（zoom 1 以下で 1.5 倍、zoom が上がるほど下げ、約 2.3 以上でほぼ等倍の 1.05 倍）。倍率を固定すると、ズームしたぶんさらに拡大されて映る範囲が zoom に反比例して狭まり、頂点の近くしか見えなくなるため（紙 360px で zoom 1/2/3 のとき、約 296/185/141 EM が映る）。中身は、紙と同じ基準線（EM 枠・字面・ベースライン・中心線・送り幅の右端。表示は設定のガイドに従い、送り幅の数字は出さない。画より奥）・動かさない他の画・動かす前のゴースト・編集後の輪郭・操作点の細い十字。ポインタは素通しし（`pointer-events: none`）、絶対配置なので出入りでレイアウトは動かず、指を離す・取り消す（キャンセル・2 本指ジェスチャ・対象の切り替え）とすぐ消える。ポインタが押した位置から画面上で 4px 動くまでは出さない（つまみのタップで一瞬ちらつかないため）。**出すかどうかは「編集ドラッグ中か」と設定（`editLoupe`、既定オン）だけで決め、対象の大きさでは出し分けない。**
* **パン・ズーム**: 紙全体の CSS transform（原点は紙の中心、ズーム 0.5〜8 倍）。ズーム確定後に、その倍率でバッファを作り直して滑らかさを保つ。`Ctrl` + ホイール（トラックパッドのピンチ）はズームに使い、ブラウザ全体の拡大は `preventDefault()` で抑止する。
  * **紙はステージの中心に置く**（`.stage` に `place-content: center`）。紙がステージより大きくなっても、紙の中心がステージの中心に一致する（`place-items` だけだと、グリッドのトラックが紙の幅まで広がって左端基準になり、紙が画面外へ逃げる）。
  * **紙の範囲（送り幅・「枠の外にも描く」・はみ出した線）が変わっても、見ていた場所を保つ**: 倍率は変えず、画面に映っていた EM 座標が同じ位置に留まるようパンを補正する（`pan += zoom · size / 1000 · (新しい紙の中心 − 古い紙の中心)`）。勝手に縮小しない。紙全体を見たいときは「表示位置を戻す」（fit）。fit し直すのは文字・プロジェクトを切り替えたときだけ。
* **ガイド**: EM の枠・字面（内側余白 4%）・ベースライン・中心線。ベースラインは §4-3 の座標変換から `y = ascender × 1000 / unitsPerEm`。**X-Ray** は輪郭と、アンカー・ハンドル（制御点）を重ねる（点の大きさは画面上で一定）。**書き順アニメーション**は、実際に書いた速さで画を順に再生する（途中の画は `rawPoints` の時刻で先頭から切り出して描く）。
* **ヘッダー**: 文字／元に戻す／やり直す／X-Ray／道具・画数。広い画面（> 1024px）では「文字」「道具/画数」は左右ペインの折りたたみ、狭い画面ではそれぞれ左・右の端から出るドロワーを開く。ペンの詳細係数・プリセット保存・表示の詳細・書き出しは「詳細設定」モーダルに置く。
* **プロジェクトの UI**: 左ペイン上部のプロジェクト名ボタンから切り替えダイアログを開く。一覧の行をタップで切り替え、行の操作で名前変更（その場の入力欄）・複製・削除。
* **ダイアログの基準サイズ**: プロジェクト・詳細設定のダイアログは、件数や項目数に依存せず画面区分ごとに**固定の幅と高さ**を持つ（PC `> 1024px`: 640px × `min(580px, 78dvh)`、タブレット `641–1024px`: 560px × `min(560px, 78dvh)`、モバイル `<= 640px`: 全幅ボトムシート × `min(520px, 74dvh)`。`dvh` が使えない環境は `vh`）。高さは `min-height` / `max-height` による成り行きの伸び縮みを持たず、溢れた分は内側（`.sheet-body`）がスクロールする。行・見出し・コントロールの左右余白は `--row-pad-x`（16px）でそろえる。
* **案・ゴミ箱の UI**: 右ペインの「案」で新規・複製・採用切替・ゴミ箱へ。左ペインの文字行にゴミ箱ボタン（`.notdef` には出さない）があり、左ペイン下部の「ゴミ箱」で、削除した文字と、表示中の文字の削除した案を、復元・完全削除（確認あり）できる。元に戻す／やり直すは、表示中の文字・採用中の案の履歴に対して働く。 案の行には名前変更（鉛筆アイコン → その場の入力欄、Enter で決定・Escape で取りやめ、40 文字まで）がある。
* **書き出しの確認**: 詳細設定の「書き出したフォントを読み戻して確認」は、`FontFace` API で `.otf` を読み込み、各文字が `.notdef`（他フォントへのフォールバック）にならず、フォント自身のグリフで描かれるかを端末上で確かめる。非 BMP（`U+10000` 以降）の最終確認に使う。

---
* **公式ロゴと PWA**: 公式ロゴ（案 D: Minimal-R）は `apps/studio/public/icon.svg`。ファビコン・`apple-touch-icon`・`manifest.webmanifest`（`name` = Rhizochroma、`display: standalone`、`theme_color` = `#EAF5FF`（アプリの基調色 `--surface-base` と同じ）、`background_color` = `#f6faff`）・192/512px の PNG・Android のマスクに耐える maskable の PNG を `public/` から配信する。GitHub Pages の `/Rhizochroma/` のようなサブパスでも壊れないよう、`index.html`・manifest の参照はすべて相対パスにする。Service Worker は持たない（オフライン動作はしない）。
* **操作ヘルプ**: 詳細設定のダイアログの見出しのボタン、または PC の `?` キーで開く、`.sheet` 規格（固定幅・固定高さ・内部スクロール・Escape で閉じる）のダイアログ。メイン画面にボタンは増やさない。番号つきの縦 1 列の目次と、6 つの章（基本の描き方・タッチ操作／4 つのペンと詳細設定／部分修正と形を整えるのコツ／文字追加・合字・異体字／案・ゴミ箱・プロジェクト管理／PC のショートカット）。絵文字は使わず、本文は実際の UI の文言と食い違わないよう、テストで検査する。

## 6. Lean 4 による設計整合性・不変条件の形式検証 (v4.36.0 検証済み)

### 6.1 基本モデル（定理1〜10）

以下は **Lean 4（純粋 `Init` のみ、外部ライブラリ依存なし、`v4.36.0` にてエラー・警告・`sorry` ゼロで全定理証明完了済み）** の設計検証モデルである。TypeScript 実装は、ここで証明された型契約と不変条件に違反してはならない。

```lean
/-
  Rhizochroma Formal Architecture & Invariant Verification
  Target: Pure Lean 4 (Init only, no external dependencies / zero warnings)
-/

namespace Rhizochroma

-- ============================================================================
-- 1. 基本データモデル（非破壊フォーマットの型構造）
-- ============================================================================

structure RawPoint where
  x : Int
  y : Int
  t : Nat
  p : Nat -- 0..1000 (0.000..1.000)
  deriving Repr, DecidableEq

inductive DynamicsMode where
  | brush
  | pen
  | uniform
  deriving Repr, DecidableEq

structure StrokeOptions where
  mode : DynamicsMode
  baseWidth : Nat
  smoothing : Nat
  minDist : Nat
  startTaper : Nat
  endTaper : Nat
  deriving Repr, DecidableEq

structure Stroke where
  id : Nat
  visible : Bool
  options : StrokeOptions
  rawPoints : List RawPoint
  deriving Repr, DecidableEq

-- ============================================================================
-- 2. ベクター輪郭の閉パス性保証 (M ... Z)
-- ============================================================================

inductive PathCmd where
  | moveTo (x y : Int)
  | lineTo (x y : Int)
  | cubicTo (cp1x cp1y cp2x cp2y x y : Int)
  | closePath
  deriving Repr, DecidableEq

def startsWithMoveTo : List PathCmd → Prop
  | PathCmd.moveTo _ _ :: _ => True
  | _ => False

def endsWithClosePath : List PathCmd → Prop
  | [] => False
  | x :: rest => match rest with
    | [] => x = PathCmd.closePath
    | y :: ys => endsWithClosePath (y :: ys)

def isClosedOutline (cmds : List PathCmd) : Prop :=
  startsWithMoveTo cmds ∧ endsWithClosePath cmds

theorem append_closePath_endsWith (xs : List PathCmd) :
    endsWithClosePath (xs ++ [PathCmd.closePath]) := by
  induction xs with
  | nil => simp [endsWithClosePath]
  | cons x rest ih =>
    cases rest with
    | nil => simp [endsWithClosePath]
    | cons r rs =>
      simp only [List.cons_append] at ih ⊢
      exact ih

structure OutlineSample where
  lx : Int
  ly : Int
  rx : Int
  ry : Int
  deriving Repr, DecidableEq

def samplesToCommands : List OutlineSample → List PathCmd
  | [] => []
  | s :: rest =>
    let leftCmds := rest.map (fun p => PathCmd.lineTo p.lx p.ly)
    let rightCmds := (s :: rest).reverse.map (fun p => PathCmd.lineTo p.rx p.ry)
    (PathCmd.moveTo s.lx s.ly :: leftCmds) ++ rightCmds ++ [PathCmd.closePath]

/--
  【定理1: 閉パス不変条件】
  少なくとも1点以上の輪郭サンプルが存在する限り、出力コマンド列は必ず
  MoveTo ('M') で開始し、ClosePath ('Z') で閉じる。
-/
theorem samplesToCommands_closed (s : OutlineSample) (rest : List OutlineSample) :
    isClosedOutline (samplesToCommands (s :: rest)) := by
  constructor
  · simp [samplesToCommands, startsWithMoveTo]
    try trivial
  · exact append_closePath_endsWith
      ((PathCmd.moveTo s.lx s.ly :: rest.map (fun p => PathCmd.lineTo p.lx p.ly)) ++
        (s :: rest).reverse.map (fun p => PathCmd.lineTo p.rx p.ry))

-- ============================================================================
-- 3. スプライン共線ガード（直線入力でのオーバーシュート禁止）
-- ============================================================================

def cross2D (ax ay bx by_ : Int) : Int := ax * by_ - ay * bx

def computeControlPoint1Scaled (p0x p0y p1x p1y p2x p2y : Int) : Int × Int :=
  if cross2D (p2x - p0x) (p2y - p0y) (p1x - p0x) (p1y - p0y) = 0 then
    (6 * p1x, 6 * p1y)
  else
    (6 * p1x + (p2x - p0x), 6 * p1y + (p2y - p0y))

/--
  【定理2: 共線オーバーシュート抑止】
  連続する3点が一直線上（外積=0）に並ぶとき、ベジェ制御点は端点自身に一致し、
  直線からの余計な膨らみ（リンギング）が発生しない。
-/
theorem collinear_no_overshoot (p0x p0y p1x p1y p2x p2y : Int)
    (hcol : cross2D (p2x - p0x) (p2y - p0y) (p1x - p0x) (p1y - p0y) = 0) :
    computeControlPoint1Scaled p0x p0y p1x p1y p2x p2y = (6 * p1x, 6 * p1y) := by
  unfold computeControlPoint1Scaled
  split
  · rfl
  · contradiction

-- ============================================================================
-- 4. ダイナミクス ＆ EWMA 平滑化の有界性保証（ゼロ除算・負幅防止）
-- ============================================================================

def clampNat (val lo hi : Nat) : Nat :=
  if val < lo then lo else if hi < val then hi else val

/--
  【定理3: 線幅クランプの厳密有界性】
  どのような入力幅であっても、最小幅 lo (> 0) 以上、最大幅 hi 以下に収まり、
  太さゼロによる消失や過剰膨張が起きない。
-/
theorem clampNat_bounds (val lo hi : Nat) (h : lo ≤ hi) :
    lo ≤ clampNat val lo hi ∧ clampNat val lo hi ≤ hi := by
  unfold clampNat
  constructor <;> (repeat' split) <;> omega

def ewmaBrush (prev curr : Nat) : Nat := (6 * prev + curr) / 7
def ewmaPenFall (prev curr : Nat) : Nat := (prev + curr) / 2
def ewmaPenRise (prev curr : Nat) : Nat := (4 * prev + curr) / 5

/--
  【定理4: EWMA ダイナミクスの正規化保存】
  Brush / Pen のどの平滑化計算式も、入力係数が [0, 1000] の範囲内であれば、
  更新後の係数も確実に [0, 1000] に留まる。
-/
theorem ewma_preserves_range (prev curr : Nat) (hp : prev ≤ 1000) (hc : curr ≤ 1000) :
    ewmaBrush prev curr ≤ 1000 ∧
    ewmaPenFall prev curr ≤ 1000 ∧
    ewmaPenRise prev curr ≤ 1000 := by
  unfold ewmaBrush ewmaPenFall ewmaPenRise
  omega

-- ============================================================================
-- 5. 非破壊削除・順序保持・パラメータリビルド・Undo可逆性の検証
-- ============================================================================

def uniqueIds : List Stroke → Prop
  | [] => True
  | s :: rest => (∀ r ∈ rest, r.id ≠ s.id) ∧ uniqueIds rest

def deleteStrokeById (targetId : Nat) : List Stroke → List Stroke
  | [] => []
  | s :: rest =>
    if s.id = targetId then deleteStrokeById targetId rest
    else s :: deleteStrokeById targetId rest

/--
  【定理5: 過去ストロークのピンポイント非破壊削除】
  特定 ID (tid) を削除したとき、tid 以外のすべての既存ストロークが
  rawPoints や設定を一切破壊されずに完全に保存され、tid のみが確実に除外される。
-/
theorem delete_preserves_mem (tid : Nat) (xs : List Stroke) (s : Stroke) :
    s ∈ deleteStrokeById tid xs ↔ s ∈ xs ∧ s.id ≠ tid := by
  induction xs with
  | nil => simp [deleteStrokeById]
  | cons x rest ih =>
    unfold deleteStrokeById
    split
    · rename_i h
      rw [ih]
      constructor
      · intro ⟨hm, hne⟩
        exact ⟨List.mem_cons.mpr (Or.inr hm), hne⟩
      · intro ⟨hm, hne⟩
        rcases List.mem_cons.mp hm with rfl | hm
        · exact absurd h hne
        · exact ⟨hm, hne⟩
    · rename_i h
      constructor
      · intro hm
        rcases List.mem_cons.mp hm with rfl | hm
        · exact ⟨List.mem_cons.mpr (Or.inl rfl), h⟩
        · have ⟨hmr, hne⟩ := ih.mp hm
          exact ⟨List.mem_cons.mpr (Or.inr hmr), hne⟩
      · intro ⟨hm, hne⟩
        rcases List.mem_cons.mp hm with rfl | hm
        · exact List.mem_cons.mpr (Or.inl rfl)
        · exact List.mem_cons.mpr (Or.inr (ih.mpr ⟨hm, hne⟩))

/--
  【定理6: 削除操作による ID 一意性の保存】
  削除前のストローク列に ID 重複がなければ、削除後も ID 重複は起きない。
-/
theorem delete_preserves_uniqueIds (tid : Nat) (xs : List Stroke) :
    uniqueIds xs → uniqueIds (deleteStrokeById tid xs) := by
  induction xs with
  | nil => intro h; exact h
  | cons x rest ih =>
    intro ⟨hforall, hrest⟩
    unfold deleteStrokeById
    split
    · exact ih hrest
    · dsimp [uniqueIds]
      constructor
      · intro r hr
        have hr' := (delete_preserves_mem tid rest r).mp hr
        exact hforall r hr'.1
      · exact ih hrest

def updateOptionsById (tid : Nat) (newOpts : StrokeOptions) : List Stroke → List Stroke
  | [] => []
  | s :: rest =>
    if s.id = tid then { s with options := newOpts } :: updateOptionsById tid newOpts rest
    else s :: updateOptionsById tid newOpts rest

/--
  【定理7: パラメータ変更リビルドによる書き順・ID順序の不変性】
  特定ストロークの太さや手ブレ補正を後から変更しても、全体の書き順と ID 列は不変である。
-/
theorem updateOptions_preserves_ids (tid : Nat) (newOpts : StrokeOptions) (xs : List Stroke) :
    (updateOptionsById tid newOpts xs).map Stroke.id = xs.map Stroke.id := by
  induction xs with
  | nil => rfl
  | cons x rest ih =>
    unfold updateOptionsById
    split <;> simp only [List.map_cons, ih]

def insertAt : Nat → α → List α → List α
  | 0, val, xs => val :: xs
  | _ + 1, val, [] => [val]
  | n + 1, val, x :: xs => x :: insertAt n val xs

def removeAt : Nat → List α → Option (α × List α)
  | _, [] => none
  | 0, x :: xs => some (x, xs)
  | n + 1, x :: xs =>
    match removeAt n xs with
    | none => none
    | some (removed, rest) => some (removed, x :: rest)

/--
  【定理8: 書き順位置を保持した Undo 可逆性】
  任意の過去のインデックス idx のストロークを削除しても、Undo 時に同じ idx へ
  挿入することで、元の配列順序と全データが完全に復元される。
-/
theorem removeAt_insertAt_inverse (idx : Nat) (xs : List α) (val : α) (rest : List α)
    (h : removeAt idx xs = some (val, rest)) :
    insertAt idx val rest = xs := by
  induction idx generalizing xs rest with
  | zero =>
    cases xs with
    | nil => simp [removeAt] at h
    | cons x xs' =>
      simp [removeAt] at h
      rcases h with ⟨rfl, rfl⟩
      rfl
  | succ n ih =>
    cases xs with
    | nil => simp [removeAt] at h
    | cons x xs' =>
      simp only [removeAt] at h
      cases hrec : removeAt n xs' with
      | none => rw [hrec] at h; contradiction
      | some pair =>
        rw [hrec] at h
        cases pair with
        | mk p1 p2 =>
          simp only [Option.some.injEq, Prod.mk.injEq] at h
          rcases h with ⟨rfl, rfl⟩
          simp only [insertAt]
          rw [ih xs' p2 hrec]

-- ============================================================================
-- 6. 特許切れアルゴリズム（部分修正・ウェイト一括展開）の数学的健全性
-- ============================================================================

theorem div1000_bounds (lo hi val : Nat)
    (hlow : lo * 1000 ≤ val) (hhigh : val ≤ hi * 1000) :
    lo ≤ val / 1000 ∧ val / 1000 ≤ hi := by
  omega

/--
  【定理9: [US6208355B1] 部分修正時の太さエンベロープ線形再写像の有界性】
  上書きトレースによって弧長が変化し、元の太さ w1, w2 を新曲線へ補間し直しても、
  補間結果の太さは必ず [lo, hi] に収まる（0 や範囲外に破綻しない）。
-/
theorem lerp1000_bounds (lo hi w1 w2 t : Nat)
    (hw1 : lo ≤ w1 ∧ w1 ≤ hi)
    (hw2 : lo ≤ w2 ∧ w2 ≤ hi)
    (ht : t ≤ 1000) :
    lo ≤ (w1 * (1000 - t) + w2 * t) / 1000 ∧
    (w1 * (1000 - t) + w2 * t) / 1000 ≤ hi := by
  have hlow : lo * 1000 ≤ w1 * (1000 - t) + w2 * t := by
    calc lo * 1000
      _ = lo * ((1000 - t) + t) := by congr 1; omega
      _ = lo * (1000 - t) + lo * t := Nat.mul_add lo (1000 - t) t
      _ ≤ w1 * (1000 - t) + w2 * t :=
          Nat.add_le_add (Nat.mul_le_mul_right _ hw1.1) (Nat.mul_le_mul_right _ hw2.1)
  have hhigh : w1 * (1000 - t) + w2 * t ≤ hi * 1000 := by
    calc w1 * (1000 - t) + w2 * t
      _ ≤ hi * (1000 - t) + hi * t :=
          Nat.add_le_add (Nat.mul_le_mul_right _ hw1.2) (Nat.mul_le_mul_right _ hw2.2)
      _ = hi * ((1000 - t) + t) := (Nat.mul_add hi (1000 - t) t).symm
      _ = hi * 1000 := by congr 1; omega
  exact div1000_bounds lo hi (w1 * (1000 - t) + w2 * t) hlow hhigh

def clampInt (val lo hi : Int) : Int :=
  if val < lo then lo else if hi < val then hi else val

def applyWeightDelta (baseWidth delta minW maxW : Int) : Int :=
  clampInt (baseWidth + delta) minW maxW

/--
  【定理10: [US5673371] ウェイト変形 (Bold/Light) の正幅保証と単調性】
  1) どれだけ極端な細字化 (delta < 0) をかけても minW を下回って輪郭が反転しない。
  2) d1 ≤ d2 ならば生成されるウェイトの太さも逆転せず単調性を保つ。
-/
theorem weightDelta_bounds (bw d minW maxW : Int) (h : minW ≤ maxW) :
    minW ≤ applyWeightDelta bw d minW maxW ∧
    applyWeightDelta bw d minW maxW ≤ maxW := by
  unfold applyWeightDelta clampInt
  constructor <;> (repeat' split) <;> omega

theorem weightDelta_monotone (bw d1 d2 minW maxW : Int) (hd : d1 ≤ d2) (h : minW ≤ maxW) :
    applyWeightDelta bw d1 minW maxW ≤ applyWeightDelta bw d2 minW maxW := by
  unfold applyWeightDelta clampInt
  (repeat' split) <;> omega

-- 実行テスト（Web Lean 上で結果確認用）
#eval samplesToCommands [
  { lx := 10, ly := 5, rx := 10, ry := 15 },
  { lx := 50, ly := 5, rx := 50, ry := 15 }
]
#eval applyWeightDelta 24 (-30) 2 100

end Rhizochroma
```

### 6.2 追加検証：ペンプリセット管理・入力スケール変換・Rococo 終端抜き（定理11〜16）

**Lean 4 `v4.36.0`・純粋 `Init` のみ・警告ゼロ・`sorry` ゼロで通過済み。** TypeScript 実装と単体テストはこれらを厳守すること。

| 定理 | 内容 | TypeScript 側の対応 |
| --- | --- | --- |
| 11 `deletePreset_preserves_builtin` | 任意 ID の削除で標準プリセットは残る | `deletePresetById` |
| 12 `deletePreset_preserves_uniqueIds` | 削除は ID 一意性を保存 | `deletePresetById` |
| 13 `upsert_preserves_builtin` | 保存・上書きで標準プリセットは不変 | `upsertCustomPreset` |
| 14 `upsert_preserves_uniqueIds` | 保存・上書きは ID 一意性を保存 | `upsertCustomPreset` |
| 15 `screenWidthToEm_pos` | px → EM 変換で 1px 以上の幅は 1 以上のまま（消えない） | `screenWidthToEm` / `screenWidthToEmInt` |
| 16 `rococoTaper_bounds` | 終端抜きブレンド後の幅は `[tipMin, maxW]` に収まる | `rococoTaperWidth`（`gate`‰ は TS の `strength × 1000`） |

補題: `deletePreset_mem_subset`, `upsert_mem_id_exists`, `div1000_bounds_add`。なお Lean 側の `PenPreset` は不変条件に必要な `id` / `isBuiltin` / `baseWidth` だけを持つ抽象モデルで、TypeScript の `PenPreset` はこれに `name` / `model` / `smoothing` / `dynamics` を加えた具体型である。

```lean
namespace RhizochromaAdditions

structure PenPreset where
  id : Nat
  isBuiltin : Bool
  baseWidth : Nat
  deriving Repr, DecidableEq

def presetUniqueIds : List PenPreset → Prop
  | [] => True
  | p :: rest => (∀ r ∈ rest, r.id ≠ p.id) ∧ presetUniqueIds rest

def deletePresetById (targetId : Nat) : List PenPreset → List PenPreset
  | [] => []
  | p :: rest =>
    if p.id = targetId ∧ p.isBuiltin = false then
      deletePresetById targetId rest
    else
      p :: deletePresetById targetId rest

theorem deletePreset_preserves_builtin (tid : Nat) (xs : List PenPreset) (p : PenPreset)
    (hin : p ∈ xs) (hbi : p.isBuiltin = true) :
    p ∈ deletePresetById tid xs := by
  induction xs with
  | nil => cases hin
  | cons x rest ih =>
    unfold deletePresetById
    rcases List.mem_cons.mp hin with rfl | hin_rest
    · split
      · rename_i hdel
        simp [hbi] at hdel
      · exact List.mem_cons.mpr (Or.inl rfl)
    · split
      · exact ih hin_rest
      · exact List.mem_cons.mpr (Or.inr (ih hin_rest))

theorem deletePreset_mem_subset (tid : Nat) (xs : List PenPreset) (p : PenPreset)
    (h : p ∈ deletePresetById tid xs) : p ∈ xs := by
  induction xs with
  | nil => simp [deletePresetById] at h
  | cons x rest ih =>
    unfold deletePresetById at h
    split at h
    · exact List.mem_cons.mpr (Or.inr (ih h))
    · rcases List.mem_cons.mp h with rfl | hrest
      · exact List.mem_cons.mpr (Or.inl rfl)
      · exact List.mem_cons.mpr (Or.inr (ih hrest))

theorem deletePreset_preserves_uniqueIds (tid : Nat) (xs : List PenPreset) :
    presetUniqueIds xs → presetUniqueIds (deletePresetById tid xs) := by
  induction xs with
  | nil => intro h; exact h
  | cons x rest ih =>
    intro ⟨hforall, hrest⟩
    unfold deletePresetById
    split
    · exact ih hrest
    · dsimp [presetUniqueIds]
      constructor
      · intro r hr
        exact hforall r (deletePreset_mem_subset tid rest r hr)
      · exact ih hrest

def upsertCustomPreset (newP : PenPreset) : List PenPreset → List PenPreset
  | [] => [{ newP with isBuiltin := false }]
  | p :: rest =>
    if p.id = newP.id then
      if p.isBuiltin = true then
        p :: rest
      else
        { newP with isBuiltin := false } :: rest
    else
      p :: upsertCustomPreset newP rest

theorem upsert_preserves_builtin (newP : PenPreset) (xs : List PenPreset) (p : PenPreset)
    (hin : p ∈ xs) (hbi : p.isBuiltin = true) :
    p ∈ upsertCustomPreset newP xs := by
  induction xs with
  | nil => cases hin
  | cons x rest ih =>
    unfold upsertCustomPreset
    rcases List.mem_cons.mp hin with rfl | hin_rest
    · split
      · exact List.mem_cons.mpr (Or.inl rfl)
      · exact List.mem_cons.mpr (Or.inl rfl)
    · split
      · split
        · exact List.mem_cons.mpr (Or.inr hin_rest)
        · exact List.mem_cons.mpr (Or.inr hin_rest)
      · exact List.mem_cons.mpr (Or.inr (ih hin_rest))

theorem upsert_mem_id_exists (newP : PenPreset) (xs : List PenPreset) (r : PenPreset)
    (hr : r ∈ upsertCustomPreset newP xs) :
    r.id = newP.id ∨ ∃ q ∈ xs, q.id = r.id := by
  induction xs with
  | nil =>
    simp [upsertCustomPreset] at hr
    subst hr
    exact Or.inl rfl
  | cons x rest ih =>
    unfold upsertCustomPreset at hr
    split at hr
    · split at hr
      · rcases List.mem_cons.mp hr with rfl | hr_rest
        · exact Or.inr ⟨r, List.mem_cons.mpr (Or.inl rfl), rfl⟩
        · exact Or.inr ⟨r, List.mem_cons.mpr (Or.inr hr_rest), rfl⟩
      · rcases List.mem_cons.mp hr with rfl | hr_rest
        · exact Or.inl rfl
        · exact Or.inr ⟨r, List.mem_cons.mpr (Or.inr hr_rest), rfl⟩
    · rcases List.mem_cons.mp hr with rfl | hr_rest
      · exact Or.inr ⟨r, List.mem_cons.mpr (Or.inl rfl), rfl⟩
      · rcases ih hr_rest with heq | ⟨q, hqin, hqid⟩
        · exact Or.inl heq
        · exact Or.inr ⟨q, List.mem_cons.mpr (Or.inr hqin), hqid⟩

theorem upsert_preserves_uniqueIds (newP : PenPreset) (xs : List PenPreset) :
    presetUniqueIds xs → presetUniqueIds (upsertCustomPreset newP xs) := by
  induction xs with
  | nil =>
    intro _
    simp [upsertCustomPreset, presetUniqueIds]
  | cons x rest ih =>
    intro ⟨hforall, hrest⟩
    unfold upsertCustomPreset
    split
    · rename_i heqid
      split
      · exact ⟨hforall, hrest⟩
      · dsimp [presetUniqueIds]
        constructor
        · intro r hr
          have hne := hforall r hr
          dsimp
          omega
        · exact hrest
    · rename_i hneid
      dsimp [presetUniqueIds]
      constructor
      · intro r hr
        rcases upsert_mem_id_exists newP rest r hr with hreq | ⟨q, hqin, hqid⟩
        · omega
        · have hne := hforall q hqin
          omega
      · exact ih hrest

def screenWidthToEm (w canvasPx : Nat) : Nat :=
  if canvasPx = 0 then w
  else (w * 1000 + canvasPx - 1) / canvasPx

theorem screenWidthToEm_pos (w canvasPx : Nat) (hw : 1 ≤ w) :
    1 ≤ screenWidthToEm w canvasPx := by
  unfold screenWidthToEm
  split
  · exact hw
  · rename_i hne
    have hpos : 0 < (w * 1000 + canvasPx - 1) / canvasPx :=
      Nat.div_pos (by omega) (by omega)
    omega

def rococoTaperWidth (origW targetW gate : Nat) : Nat :=
  let g := min gate 1000
  (origW * (1000 - g) + targetW * g) / 1000

theorem div1000_bounds_add (lo hi val : Nat)
    (hlow : lo * 1000 ≤ val) (hhigh : val ≤ hi * 1000) :
    lo ≤ val / 1000 ∧ val / 1000 ≤ hi := by
  omega

theorem rococoTaper_bounds (tipMin maxW origW targetW gate : Nat)
    (ho : tipMin ≤ origW ∧ origW ≤ maxW)
    (ht : tipMin ≤ targetW ∧ targetW ≤ maxW) :
    tipMin ≤ rococoTaperWidth origW targetW gate ∧
    rococoTaperWidth origW targetW gate ≤ maxW := by
  unfold rococoTaperWidth
  dsimp
  have hg : min gate 1000 ≤ 1000 := Nat.min_le_right gate 1000
  have hlow : tipMin * 1000 ≤ origW * (1000 - min gate 1000) + targetW * min gate 1000 := by
    calc tipMin * 1000
      _ = tipMin * ((1000 - min gate 1000) + min gate 1000) := by congr 1; omega
      _ = tipMin * (1000 - min gate 1000) + tipMin * min gate 1000 := Nat.mul_add tipMin _ _
      _ ≤ origW * (1000 - min gate 1000) + targetW * min gate 1000 :=
          Nat.add_le_add (Nat.mul_le_mul_right _ ho.1) (Nat.mul_le_mul_right _ ht.1)
  have hhigh : origW * (1000 - min gate 1000) + targetW * min gate 1000 ≤ maxW * 1000 := by
    calc origW * (1000 - min gate 1000) + targetW * min gate 1000
      _ ≤ maxW * (1000 - min gate 1000) + maxW * min gate 1000 :=
          Nat.add_le_add (Nat.mul_le_mul_right _ ho.2) (Nat.mul_le_mul_right _ ht.2)
      _ = maxW * ((1000 - min gate 1000) + min gate 1000) := (Nat.mul_add maxW _ _).symm
      _ = maxW * 1000 := by congr 1; omega
  exact div1000_bounds_add tipMin maxW _ hlow hhigh

end RhizochromaAdditions
```

### 6.3 追加検証：グリフ・案のゴミ箱、独立 Undo、マルチプロジェクト（定理17〜26）

**Lean 4 `v4.36.0`・純粋 `Init` のみ・警告ゼロ・`sorry` ゼロで通過済み。** TypeScript 実装（`packages/format/src/trash.ts` ほか）と単体テストはこれらを厳守すること。

| 定理 | 内容 | TypeScript 側の対応 |
| --- | --- | --- |
| 17 `softDelete_preserves_strokes` | ゴミ箱へ移してもストロークは変わらない | `softDeleteOne` / `ProjectStore.softDeleteGlyph` |
| 18 `softDelete_restore_inverse` | ゴミ箱へ移して復元すると元に戻る | `restoreOne` / `restoreGlyph` |
| 19 `notdef_protected_soft` | `.notdef` はゴミ箱に入らない | `softDeleteList` |
| 20 `notdef_protected_purge` | `.notdef` は完全削除されない | `purgeGlyph` |
| 21 `exportable_excludes_deleted` | 書き出し対象にゴミ箱の文字は含まれない | `exportableGlyphs` / `buildFont` |
| 22 `popLast_nonempty` / `popLast_append` | 空でなければ最後の 1 要素を取れ、`init ++ [last]` で元に戻る | フォールバック Undo (`popLast`) |
| 23 `undo_glyph_isolation` | ある文字の Undo は他の文字に影響しない | `ProjectStore.undo(key)` |
| 24 `deleteProjectSafe_valid` | プロジェクト削除後も、有効なアクティブプロジェクトが常にある | マルチプロジェクト（`workspace.ts`） |
| 25 `softDeleteVariantSafe_valid` | 案を削除しても、有効な採用中の案が常にある | `softDeleteVariantSafe` / `softDeleteVariant` |
| 26 `restoreVariant_preserves_valid` / `restoreVariant_preserves_other` | 案を復元しても他の案と採用中の案は保たれる（共存） | `restoreVariant` |

補題: `removeProj_preserves_other`, `firstActiveVariant?_some`, `softDeleteVariant_preserves_other`, `restoreVariantList_preserves_other`, `restoreVariantList_preserves_active`。Lean 側の `GlyphEntry` / `Variant` / `GlyphBox` は不変条件に必要な項目だけを持つ抽象モデルで、`deleted : Bool` は TypeScript では `deletedAt : number | null`（`null` = 有効）に対応する。

```lean
namespace RhizochromaStateVerification

structure GlyphEntry where
  key : Nat
  isNotdef : Bool
  deleted : Bool
  strokeCount : Nat
  deriving Repr, DecidableEq

def softDeleteOne (tid : Nat) (g : GlyphEntry) : GlyphEntry :=
  if g.key = tid ∧ g.isNotdef = false then { g with deleted := true } else g

def restoreOne (tid : Nat) (g : GlyphEntry) : GlyphEntry :=
  if g.key = tid then { g with deleted := false } else g

def softDeleteList (tid : Nat) (xs : List GlyphEntry) : List GlyphEntry :=
  xs.map (softDeleteOne tid)

def purgeGlyph (tid : Nat) : List GlyphEntry → List GlyphEntry
  | [] => []
  | g :: rest =>
    if g.key = tid ∧ g.isNotdef = false then purgeGlyph tid rest
    else g :: purgeGlyph tid rest

def exportableGlyphs : List GlyphEntry → List GlyphEntry
  | [] => []
  | g :: rest =>
    if g.deleted = false then g :: exportableGlyphs rest
    else exportableGlyphs rest

theorem softDelete_preserves_strokes (tid : Nat) (g : GlyphEntry) :
    (softDeleteOne tid g).strokeCount = g.strokeCount := by
  unfold softDeleteOne
  split <;> rfl

theorem softDelete_restore_inverse (tid : Nat) (g : GlyphEntry) (hnd : g.deleted = false) :
    restoreOne tid (softDeleteOne tid g) = g := by
  cases g with
  | mk k nd del sc =>
    dsimp at hnd
    unfold softDeleteOne restoreOne
    split
    · rename_i h
      split
      · rw [hnd]
      · exact absurd h.1 (by assumption)
    · split
      · rw [hnd]
      · rfl

theorem notdef_protected_soft (tid : Nat) (xs : List GlyphEntry) (g : GlyphEntry)
    (hin : g ∈ xs) (hnd : g.isNotdef = true) :
    g ∈ softDeleteList tid xs := by
  induction xs with
  | nil => cases hin
  | cons x rest ih =>
    rcases List.mem_cons.mp hin with rfl | hin_rest
    · unfold softDeleteList
      rw [List.map_cons]
      apply List.mem_cons.mpr
      left
      unfold softDeleteOne
      split
      · rename_i h
        have hf : g.isNotdef = false := h.2
        rw [hnd] at hf
        contradiction
      · rfl
    · unfold softDeleteList
      rw [List.map_cons]
      exact List.mem_cons.mpr (Or.inr (ih hin_rest))

theorem notdef_protected_purge (tid : Nat) (xs : List GlyphEntry) (g : GlyphEntry)
    (hin : g ∈ xs) (hnd : g.isNotdef = true) :
    g ∈ purgeGlyph tid xs := by
  induction xs with
  | nil => cases hin
  | cons x rest ih =>
    unfold purgeGlyph
    rcases List.mem_cons.mp hin with rfl | hin_rest
    · split
      · rename_i h
        have hf : g.isNotdef = false := h.2
        rw [hnd] at hf
        contradiction
      · exact List.mem_cons.mpr (Or.inl rfl)
    · split
      · exact ih hin_rest
      · exact List.mem_cons.mpr (Or.inr (ih hin_rest))

theorem exportable_excludes_deleted (xs : List GlyphEntry) (g : GlyphEntry)
    (h : g ∈ exportableGlyphs xs) : g.deleted = false := by
  induction xs with
  | nil => simp [exportableGlyphs] at h
  | cons x rest ih =>
    unfold exportableGlyphs at h
    split at h
    · rename_i hnotdel
      rcases List.mem_cons.mp h with rfl | hrest
      · exact hnotdel
      · exact ih hrest
    · exact ih h

def popLast : List α → Option (List α × α)
  | [] => none
  | [x] => some ([], x)
  | x :: y :: rest =>
    match popLast (y :: rest) with
    | none => none
    | some (init, last) => some (x :: init, last)

theorem popLast_nonempty (x : α) (xs : List α) :
    ∃ init last, popLast (x :: xs) = some (init, last) := by
  induction xs generalizing x with
  | nil => exact ⟨[], x, rfl⟩
  | cons y ys ih =>
    rcases ih y with ⟨init, last, hrec⟩
    exact ⟨x :: init, last, by simp [popLast, hrec]⟩

theorem popLast_append (xs init : List α) (last : α)
    (h : popLast xs = some (init, last)) :
    init ++ [last] = xs := by
  induction xs generalizing init with
  | nil => simp [popLast] at h
  | cons x rest ih =>
    cases rest with
    | nil =>
      simp [popLast] at h
      rcases h with ⟨rfl, rfl⟩
      rfl
    | cons y ys =>
      simp only [popLast] at h
      cases hrec : popLast (y :: ys) with
      | none => rw [hrec] at h; contradiction
      | some pair =>
        rw [hrec] at h
        cases pair with
        | mk pInit pLast =>
          simp only [Option.some.injEq, Prod.mk.injEq] at h
          rcases h with ⟨rfl, rfl⟩
          simp only [List.cons_append]
          rw [ih pInit hrec]

structure GlyphState where
  key : Nat
  strokes : List Nat
  undoStack : List (List Nat)
  redoStack : List (List Nat)
  deriving Repr, DecidableEq

def undoGlyphState (gs : GlyphState) : GlyphState :=
  match gs.undoStack with
  | prev :: rest =>
    { gs with strokes := prev, undoStack := rest, redoStack := gs.strokes :: gs.redoStack }
  | [] =>
    match popLast gs.strokes with
    | some (init, _) =>
      { gs with strokes := init, redoStack := gs.strokes :: gs.redoStack }
    | none => gs

def applyUndoToKey (targetKey : Nat) (all : List GlyphState) : List GlyphState :=
  all.map (fun gs => if gs.key = targetKey then undoGlyphState gs else gs)

theorem undo_glyph_isolation (targetKey otherKey : Nat) (all : List GlyphState) (gs : GlyphState)
    (hne : otherKey ≠ targetKey) (hin : gs ∈ all) (hkey : gs.key = otherKey) :
    gs ∈ applyUndoToKey targetKey all := by
  induction all with
  | nil => cases hin
  | cons x rest ih =>
    rcases List.mem_cons.mp hin with rfl | hin_rest
    · unfold applyUndoToKey
      rw [List.map_cons]
      apply List.mem_cons.mpr
      left
      split
      · rename_i heq
        rw [hkey] at heq
        exact absurd heq hne
      · rfl
    · unfold applyUndoToKey
      rw [List.map_cons]
      exact List.mem_cons.mpr (Or.inr (ih hin_rest))

structure ProjectMeta where
  id : Nat
  deriving Repr, DecidableEq

structure WorkspaceState where
  projects : List ProjectMeta
  activeId : Nat
  deriving Repr, DecidableEq

def hasValidActive (ws : WorkspaceState) : Prop :=
  ∃ p ∈ ws.projects, p.id = ws.activeId

def removeProjById (tid : Nat) : List ProjectMeta → List ProjectMeta
  | [] => []
  | p :: rest => if p.id = tid then removeProjById tid rest else p :: removeProjById tid rest

def deleteProjectSafe (tid : Nat) (fallback : ProjectMeta) (ws : WorkspaceState) : WorkspaceState :=
  match removeProjById tid ws.projects with
  | [] => { projects := [fallback], activeId := fallback.id }
  | head :: tail =>
    { projects := head :: tail
    , activeId := if ws.activeId = tid then head.id else ws.activeId }

theorem removeProj_preserves_other (tid aid : Nat) (xs : List ProjectMeta) (p : ProjectMeta)
    (hin : p ∈ xs) (hid : p.id = aid) (hne : aid ≠ tid) :
    p ∈ removeProjById tid xs := by
  induction xs with
  | nil => cases hin
  | cons x rest ih =>
    unfold removeProjById
    rcases List.mem_cons.mp hin with rfl | hin_rest
    · split
      · rename_i heq
        rw [hid] at heq
        exact absurd heq hne
      · exact List.mem_cons.mpr (Or.inl rfl)
    · split
      · exact ih hin_rest
      · exact List.mem_cons.mpr (Or.inr (ih hin_rest))

theorem deleteProjectSafe_valid (tid : Nat) (fallback : ProjectMeta) (ws : WorkspaceState)
    (hvalid : hasValidActive ws) :
    hasValidActive (deleteProjectSafe tid fallback ws) := by
  unfold deleteProjectSafe
  cases hrem : removeProjById tid ws.projects with
  | nil =>
    try dsimp only
    unfold hasValidActive
    exact ⟨fallback, List.mem_cons.mpr (Or.inl rfl), rfl⟩
  | cons head tail =>
    try dsimp only
    unfold hasValidActive
    try dsimp only
    split
    · exact ⟨head, List.mem_cons.mpr (Or.inl rfl), rfl⟩
    · rename_i hneActive
      rcases hvalid with ⟨p, hpin, hpaid⟩
      have hp_rem : p ∈ removeProjById tid ws.projects :=
        removeProj_preserves_other tid ws.activeId ws.projects p hpin hpaid hneActive
      rw [hrem] at hp_rem
      exact ⟨p, hp_rem, hpaid⟩

structure Variant where
  id : Nat
  deleted : Bool
  strokeCount : Nat
  deriving Repr, DecidableEq

structure GlyphBox where
  key : Nat
  isNotdef : Bool
  deleted : Bool
  activeVariantId : Nat
  variants : List Variant
  deriving Repr, DecidableEq

def validActiveVariant (gb : GlyphBox) : Prop :=
  ∃ v ∈ gb.variants, v.id = gb.activeVariantId ∧ v.deleted = false

def softDeleteVariantList (vid : Nat) : List Variant → List Variant
  | [] => []
  | v :: rest =>
    if v.id = vid then { v with deleted := true } :: softDeleteVariantList vid rest
    else v :: softDeleteVariantList vid rest

def firstActiveVariant? : List Variant → Option Variant
  | [] => none
  | v :: rest => if v.deleted = false then some v else firstActiveVariant? rest

def softDeleteVariantSafe (vid : Nat) (fallback : Variant) (gb : GlyphBox) : GlyphBox :=
  match firstActiveVariant? (softDeleteVariantList vid gb.variants) with
  | none =>
    { gb with
      variants := { fallback with deleted := false } :: softDeleteVariantList vid gb.variants
    , activeVariantId := fallback.id }
  | some head =>
    if gb.activeVariantId = vid then
      { gb with variants := softDeleteVariantList vid gb.variants, activeVariantId := head.id }
    else
      { gb with variants := softDeleteVariantList vid gb.variants }

theorem firstActiveVariant?_some (xs : List Variant) (v : Variant)
    (h : firstActiveVariant? xs = some v) :
    v ∈ xs ∧ v.deleted = false := by
  induction xs with
  | nil => simp [firstActiveVariant?] at h
  | cons x rest ih =>
    unfold firstActiveVariant? at h
    split at h
    · rename_i hnd
      simp only [Option.some.injEq] at h
      subst h
      exact ⟨List.mem_cons.mpr (Or.inl rfl), hnd⟩
    · rcases ih h with ⟨hm, hd⟩
      exact ⟨List.mem_cons.mpr (Or.inr hm), hd⟩

theorem softDeleteVariant_preserves_other (vid : Nat) (xs : List Variant) (v : Variant)
    (hin : v ∈ xs) (hne : v.id ≠ vid) :
    v ∈ softDeleteVariantList vid xs := by
  induction xs with
  | nil => cases hin
  | cons x rest ih =>
    unfold softDeleteVariantList
    rcases List.mem_cons.mp hin with rfl | hin_rest
    · split
      · rename_i heq
        exact absurd heq hne
      · exact List.mem_cons.mpr (Or.inl rfl)
    · split
      · exact List.mem_cons.mpr (Or.inr (ih hin_rest))
      · exact List.mem_cons.mpr (Or.inr (ih hin_rest))

theorem softDeleteVariantSafe_valid (vid : Nat) (fallback : Variant) (gb : GlyphBox)
    (hvalid : validActiveVariant gb) :
    validActiveVariant (softDeleteVariantSafe vid fallback gb) := by
  unfold softDeleteVariantSafe
  cases hfirst : firstActiveVariant? (softDeleteVariantList vid gb.variants) with
  | none =>
    try dsimp only
    unfold validActiveVariant
    exact ⟨{ fallback with deleted := false }, List.mem_cons.mpr (Or.inl rfl), rfl, rfl⟩
  | some head =>
    try dsimp only
    rcases firstActiveVariant?_some _ head hfirst with ⟨hmem, hnotdel⟩
    unfold validActiveVariant
    try dsimp only
    split
    · exact ⟨head, hmem, rfl, hnotdel⟩
    · rename_i hneActive
      rcases hvalid with ⟨a, hain, haid, hadel⟩
      have hane : a.id ≠ vid := by
        intro heq
        rw [haid] at heq
        exact hneActive heq
      have ha_upd : a ∈ softDeleteVariantList vid gb.variants :=
        softDeleteVariant_preserves_other vid gb.variants a hain hane
      exact ⟨a, ha_upd, haid, hadel⟩

def restoreVariantList (vid : Nat) : List Variant → List Variant
  | [] => []
  | v :: rest =>
    if v.id = vid then { v with deleted := false } :: restoreVariantList vid rest
    else v :: restoreVariantList vid rest

def restoreVariant (vid : Nat) (gb : GlyphBox) : GlyphBox :=
  { gb with variants := restoreVariantList vid gb.variants }

theorem restoreVariantList_preserves_other (vid : Nat) (xs : List Variant) (v : Variant)
    (hin : v ∈ xs) (hne : v.id ≠ vid) :
    v ∈ restoreVariantList vid xs := by
  induction xs with
  | nil => cases hin
  | cons x rest ih =>
    unfold restoreVariantList
    rcases List.mem_cons.mp hin with rfl | hin_rest
    · split
      · rename_i heq
        exact absurd heq hne
      · exact List.mem_cons.mpr (Or.inl rfl)
    · split
      · exact List.mem_cons.mpr (Or.inr (ih hin_rest))
      · exact List.mem_cons.mpr (Or.inr (ih hin_rest))

theorem restoreVariantList_preserves_active (vid : Nat) (xs : List Variant) (v : Variant)
    (hin : v ∈ xs) (hnd : v.deleted = false) :
    ∃ v' ∈ restoreVariantList vid xs, v'.id = v.id ∧ v'.deleted = false := by
  induction xs with
  | nil => cases hin
  | cons x rest ih =>
    unfold restoreVariantList
    rcases List.mem_cons.mp hin with rfl | hin_rest
    · split
      · exact ⟨{ v with deleted := false }, List.mem_cons.mpr (Or.inl rfl), rfl, rfl⟩
      · exact ⟨v, List.mem_cons.mpr (Or.inl rfl), rfl, hnd⟩
    · split
      · rcases ih hin_rest with ⟨v', hv'in, hv'id, hv'nd⟩
        exact ⟨v', List.mem_cons.mpr (Or.inr hv'in), hv'id, hv'nd⟩
      · rcases ih hin_rest with ⟨v', hv'in, hv'id, hv'nd⟩
        exact ⟨v', List.mem_cons.mpr (Or.inr hv'in), hv'id, hv'nd⟩

theorem restoreVariant_preserves_other (vid : Nat) (gb : GlyphBox) (v : Variant)
    (hin : v ∈ gb.variants) (hne : v.id ≠ vid) :
    v ∈ (restoreVariant vid gb).variants :=
  restoreVariantList_preserves_other vid gb.variants v hin hne

theorem restoreVariant_preserves_valid (vid : Nat) (gb : GlyphBox)
    (hvalid : validActiveVariant gb) :
    validActiveVariant (restoreVariant vid gb) := by
  rcases hvalid with ⟨v, hvin, hvid, hvnd⟩
  rcases restoreVariantList_preserves_active vid gb.variants v hvin hvnd with
    ⟨v', hv'in, hv'id, hv'nd⟩
  exact ⟨v', hv'in, by dsimp [restoreVariant]; rw [hv'id, hvid], hv'nd⟩

end RhizochromaStateVerification
```
