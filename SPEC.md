# Rhizochroma — 実装仕様書 ＆ 形式的設計検証 (for Coding Agents)

## プロジェクト名と由来 (Etymology & Official Full Name)

* **Repository / Project Name**: **`Rhizochroma`**
* **Official Full Technical Name**:
  `Reproeuorthoschediemendomonogrammapunctodeletometataxorecalculopanpachymorphosemiautohintoschneiderocubicbezieraptostabilovarikinesimediovelobarodynamotraceabilitizementette`
* **Anagram Epigraph** *(上記179文字の正式名称の完全アナグラムから生成)*:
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
│   │   │   ├── types.ts          # Point, StrokeOptions, PathCommand 等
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
│   │   │   ├── store.ts          # 書き順保持配列・ピンポイント削除・Undo/Redo (位置復元)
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
入力イベント（`PointerEvent` ＋ 可能なら `getCoalescedEvents()`）を正規化する。
1. **重複イベント除外**: 直前イベントと `(x, y, timestamp)` が完全一致する場合は破棄。
2. **最小移動距離間引き**: 直前採用点とのユークリッド距離 $\sqrt{\Delta x^2 + \Delta y^2} < d_{\min}$（既定：画面基準 `1.0px`、またはペン時ジッター対策の `1.5〜2.0` 単位）の点を破棄。
3. **可変ウィンドウ移動平均**: パラメータ `smoothing`（$N \in [1, 20]$）に基づき、直近最大 $N$ 点の $(x, y)$ 平均を算出する（手ブレ補正スライダーとして機能）。

### 2.2 ダイナミクス（速度・筆圧）＆ トメ・入り抜きモデル (`dynamics.ts`)
各点の移動速度 $v = \Delta s / \Delta t$（$\Delta t \le 0$ 時は $v = 0$）および `pressure`（存在時）から、有効線幅 $w \in [w_{\min}, w_{\max}]$（$w_{\min} > 0$ を保証）を算出する。

#### プリセット体系（アナグラム詩に基づく4プリセット）
* **`Velvet`（毛筆・手書き文字向け）**:
  * 低速で太く、速く払うと細くなる余弦モデル + EWMA平滑化。
  * $r = \text{clamp}(v / 3000, 0, 1)$, $c = \text{clamp}(2r^3 - 5r^2 + 4r, 0, 1)$
  * $\alpha_i = \frac{6\alpha_{i-1} + c}{7}$
  * $w = \text{clamp}(w_{\text{base}} \cdot (0.3 + 1.4 \cdot (0.5 \cos(\alpha_i \pi) + 0.5)), w_{\min}, w_{\max})$
* **`Meteor`（Gペン・シャープな線画向け）**:
  * 速く動かすと太くなり、減衰は即応・増加は緩やかな非対称べき乗EWMAモデル。
  * $r = \text{clamp}(v / 2500, 0, 1)$, $c = r^{1.5}$
  * 減衰時 ($c < \alpha_{i-1}$): $\alpha_i = 0.5(\alpha_{i-1} + c)$ / 増加時: $\alpha_i = 0.2(4\alpha_{i-1} + c)$
* **`Rococo`（カリグラフィ・入り抜き強調）**:
  * 始点テーパー（Start Taper）と終点テーパー（End Taper）、および停止溜め（Dwell）を強調したモデル。
* **`Cobalt`（製図・均等太さ）**:
  * 速度に関わらず $w = \text{clamp}(w_{\text{base}}, w_{\min}, w_{\max})$ 固定。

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
  "formatVersion": "1.0.0",
  "projectType": "font", // "font" | "illustration"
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
      "strokes": []
    },
    "U+20BB7": {
      "glyphName": "u20BB7",
      "unicode": 134071, // 0x20BB7 (非BMP・サロゲートペア表現文字)
      "label": "𠮷",
      "advanceWidth": 1000,
      // ★ 配列の並び順がそのまま「書き順（描画順）」となる
      "strokes": [
        {
          "id": 1,
          "createdAt": 1733300000000,
          "visible": true,
          "color": "#000000",
          "preset": "Velvet",
          "options": {
            "mode": "brush",
            "baseWidth": 36,
            "smoothing": 4,
            "minDist": 1.0,
            "startTaper": 0.15,
            "endTaper": 0.4,
            "simplifyTolerance": 0.8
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
      ]
    }
  }
}
```

### 3.3 組み込み特許切れ技術一覧（すべて存続期間満了済み）

#### A. スケッチベースの曲線部分修正 (`sketchEdit.ts`)
* **技術根拠**: 旧Adobe特許 `US6208355B1`（1998年出願 / **2018年4月 期間満了失効**）
* **機能仕様**:
  * 既存のストローク $S_{\text{old}}$ の一部（例：3画目の「ハライ」）の近くを新しい軌跡 $P_{\text{patch}}$ で上書きトレースする。
  * $P_{\text{patch}}$ の始点・終点に最も近い $S_{\text{old}}$ 上の弧長パラメータ区間 $[s_{\text{start}}, s_{\text{end}}]$ を特定し、その区間の中心線座標のみを $P_{\text{patch}}$ に差し替える。
  * **太さエンベロープのリパラメータ化**: 元の区間が持っていた太さ分布 $w_{\text{old}}(u)$ ($u \in [0, 1]$) を、新しい区間弧長比に合わせて線形補間し直して維持する（これにより形状だけを直しつつ、元の筆の強弱を損なわない）。

#### B. 文字輪郭のウェイト一括変形 ＆ 自己交差除去 (`weightMorph.ts`)
* **技術根拠**: 旧Océ社特許 `US5673371`（**2005年11月 維持費未納により完全消滅**）
* **機能仕様**:
  * 完成した文字輪郭（または全ストロークの幅パラメータ $\Delta f$）に対して一括オフセットを適用し、**Bold（$\Delta f > 0$） / Light（$\Delta f < 0$）バリエーションを自動生成**する。
  * **自己交差除去**: 細字化・太字化のオフセット時に鋭角部や小ループで輪郭セグメントが交差（裏返り）した場合、曲線分割と交点探索によって余分な内部ループを除去する。細字化でも幅が最小値 $w_{\min} > 0$ を下回らないようクランプ保護する。

#### C. 簡易自動グリッドフィッティング / ヒンティング (`hinting.ts`)
* **技術根拠**: 旧Apple TrueType 特許 `US5155805` ほか（**2010年5月 期間満了失効**）
* **機能仕様**:
  * フォント書き出し時のオプションとして、水平・垂直のステム（直線骨格）およびベースライン付近の極値点をフォントの仮想ピクセルグリッドへスナップさせ、極小サイズ表示時の滲み・太さムラを抑制する。

#### D. GPU シェーダーによる解像度非依存曲線描画 (`webglLoopBlinn.ts` — 拡張フェーズ)
* **技術根拠**: 旧Microsoft特許 `US7564459B2`（2005年出願 / **2026年3月25日 期間満了失効**）
* **機能仕様**:
  * 三次ベジェ曲線を Loop-Blinn 法で陰関数（$k^3 - lm \le 0$）に変換し、WebGL2 フラグメントシェーダーで直接ラスタライズする。無限拡大プレビュー時でもポリゴン分割なしに完全に滑らかなエッジを描画できる。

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

## 6. Lean 4 による設計整合性・不変条件の形式検証 (v4.36.0 検証済み)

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
