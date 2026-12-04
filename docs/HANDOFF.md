# 引き継ぎメモ (HANDOFF)

> 別セッションへ引き継ぐときは、まずこのファイルと `SPEC.md` を読むこと。
> **作業のたびに「現在の状態」「次にやること」「決定事項」を更新してコミットする。**

最終更新: Step 1 実装完了 (PR レビュー待ち)

## 現在の状態

- 作業ブランチ: `step1/core-foundation` (PR → `main`)
- **Step 1 完了**: モノレポ土台、CI、`README.md`、`packages/core` (types / math / filter / dynamics / spline / outline / pipeline)
- テスト: `npm run check` (型チェック + vitest 33 件) が通る。CI も同じコマンド。

## 次にやること (Step 2: `packages/format`)

1. `unicode.ts`: コードポイント検証 (U+0000–U+10FFFF、サロゲート範囲 U+D800–U+DFFF は不可)、`Array.from` / `codePointAt` ベースのキー生成 (`U+XXXX` / 5〜6桁)、`.notdef`
2. `schema.ts`: `.rhizo.json` の型・バリデーション (SPEC §3.2)
3. `store.ts`: 書き順保持配列、ID 一意、ピンポイント削除、パラメータ更新、位置復元 Undo/Redo
   - Lean 定理 5〜8 (`deleteStrokeById` / `updateOptionsById` / `removeAt`→`insertAt`) に対応するテストを必ず書く
4. `serializer.ts`: JSON Export/Import。IndexedDB 自動保存はブラウザ API なので薄い層に分離し、純粋部分だけテストする

その後 Step 3 (exporter + `core/fitting`)。**opentype.js は非BMP の cmap format 12 が通るバージョンを選び、ビルド→再読込テストで検証すること** (ユーザー指示)。

## 設計上の決定・仮定 (SPEC に数式がなく、実装側で選んだもの)

- **座標・速度**: 座標は EM 論理単位 (0..1000)、`t` は ms。速度 `v = Δs/Δt × 1000` [EM単位/秒]。Δt ≤ 0 のとき v = 0。先頭点も v = 0。
- **Rococo は Lean の `DynamicsMode` に存在しない**ため、保存形式の `mode` は `brush` 扱い (`PRESET_MODE`)。Velvet=brush, Rococo=brush, Meteor=pen, Cobalt=uniform。
- **Velvet**: SPEC §2.2 の式どおり (r = clamp(v/3000), c = 2r³−5r²+4r, α は EWMA(6,1)/7, w = base·(0.3+1.4·(0.5cos(απ)+0.5)))。テーパー先端係数 0.6。
- **Meteor**: r = clamp(v/2500), c = r^1.5, 非対称 EWMA。**幅の写像 `w = base·(0.5 + α)` は実装側の選択。**
- **Rococo**: **SPEC に式なし。** 停止溜め α = EWMA(1 − clamp(v/1200)), `w = base·(0.8+0.6α)·taper` (先端係数 0.2) は実装側の選択。
- **テーパー**は brush 系 (Velvet / Rococo) のみに適用。Meteor / Cobalt では `startTaper` / `endTaper` を無視。
- **幅の境界**: `minWidth = max(1, 0.1·base)`, `maxWidth = max(minWidth, 2.5·base)`。`baseWidth` が 0 / 負 / NaN のときは既定 36 を使う (Lean 定理3の「0 < lo ≤ hi」を保証)。
- **筆圧**: 値が 2 点以上あり、max − min ≥ 0.02 のときだけ効かせる (`hasUsablePressure`)。マウスやタッチの固定値で太さが変わらないため。係数は `lerp(1, 0.5+p, sensitivity)`、`pressureSensitivity` は `StrokeOptions` の**任意**フィールド (既定 0.6)。Cobalt は筆圧を無視。
- **共線ガード**: C1 は (P0,P1,P2)、C2 は (P1,P2,P3) をそれぞれ独立に判定 (SPEC の文面は「C1=P1, C2=P2」を同時に倒す書き方だが、対称に各制御点を守る方を採用)。判定は浮動小数向けに「外積 / (辺長の積) ≤ 1e-6」。
- **ベジェ評価は de Casteljau 法**。ベルンシュタイン形式だと直線入力で `7.000000000000001` のような誤差が出て、共線ガードの意味が薄れるため。
- **自己交差緩和**: 急カーブの内側のオフセットだけを `0.5·min(隣接区間長)/tan(φ/2)` に制限。外側は幅を保つ。完全な自己交差除去ではない (Step 3 以降の課題)。
- **移動平均の終端**: 平滑化で終端が手前に引っ込まないよう、終点は最後の生入力点にスナップ。
- **出力座標**は小数 3 桁に丸める。
- `simplifyTolerance` は `StrokeOptions` にあるが、使うのは Step 3 の `fitting.ts` から。

## SPEC.md の気づき (未修正・要確認)

- 「179文字の正式名称」は実測 **173文字**。アナグラム詩 (173文字) とは文字構成が完全一致している。README は 173 で記載。SPEC の 179 は誤記と思われる。**SPEC.md 自体はまだ変更していない。**

## 利用環境の制約 (ユーザー)

- **手元の端末は Android のスマートフォンとタブレットのみ** (PC なし)。
  - 検証は **GitHub Actions (CI) を主**にする。PR のチェック結果でテストの合否を確認できるようにしてある。
  - Step 4 では、実機で試せるよう **GitHub Pages へのプレビュー公開** (Actions 経由) を入れる。ビルドはすべて CI 側で完結させ、ローカルの CLI 操作を前提にしない。
  - スタジオ UI はモバイル/タブレットを一級市民に: Pointer Events (指・スタイラス)、`touch-action: none`、Android Chrome でのスクロール・拡大の干渉対策、筆圧が固定値で来るデバイスへの配慮 (上記の筆圧ヒューリスティック)。
  - 仕様書 §5 のとおりモバイルはドロワー UI、PC は 3 ペイン。まず実機で使えるのはモバイル/タブレット側になる。

## 作業環境のメモ (Claude 用)

- GitHub PAT はユーザーから期限付きで受け取り済み。**リポジトリにも `.git/config` にも保存しない** (clone 時のみ URL に使い、`git remote set-url` で外す)。push は `git push https://x-access-token:<TOKEN>@github.com/arurion/Rhizochroma.git <branch>` の形で一回限りで行う。
- コンテナのネットワーク許可: github.com / api.github.com / registry.npmjs.org など (opentype.js の npm 取得は可)。
- パッケージ管理は **npm workspaces** (pnpm は未導入のため。SPEC は pnpm を指定していない)。
