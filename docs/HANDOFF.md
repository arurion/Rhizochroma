# 引き継ぎメモ (HANDOFF)

> 別セッションへ引き継ぐときは、まずこのファイルと `SPEC.md` を読むこと。
> **作業のたびに「現在の状態」「次にやること」「決定事項」を更新してコミットする。**

最終更新: Step 3 完了・マージ済み (PR #3)。次は Step 4

## 現在の状態

- **Step 1 完了・マージ済み** (PR #1): モノレポ土台、CI、README、`packages/core` の初版。
- **Step 2 完了・マージ済み** (PR #2): `core` の実機確定調整 + `packages/format` (unicode / store / presets / schema / serializer)。
- **Step 3 完了・マージ済み** (PR #3、ブランチ `step3/exporter-and-fitting`)。
  - `core/fitting.ts`: Schneider 三次ベジェフィッティング (`fitClosedPolygon` / `simplifyOutline`)。`buildStrokeOutline(..., { simplify: true })` で接続。
  - `packages/exporter` 新設: `svg.ts` / `canvas2d.ts` / `opentype.ts`。
  - `ProjectStore` の `cachedOutline` は常に簡略化済み (`final: true, simplify: true`)。
- テスト: `npm run check` (型チェック + vitest 148 件)。CI も同じコマンド。`typecheck` は各 workspace の `typecheck` スクリプトを呼ぶ形に変更した (新パッケージを足したら package.json に `typecheck` を書くだけでよい)。

## 次にやること (Step 4: `apps/studio`)

詳細は SPEC §5。以下は実装順の提案。

1. **土台**: `apps/studio` を Vite + TypeScript で新設 (`package.json` に `typecheck` / `build` / `dev` を用意、`@rhizochroma/*` を依存に)。**GitHub Pages へのプレビュー公開ワークフローを最初に入れる** (`.github/workflows/pages.yml`、`actions/deploy-pages`)。ユーザーは Android 端末のみなので、**実機で触れることが最優先**。ビルドは CI で完結させる。Vite の `base` はリポジトリ名 (`/Rhizochroma/`) にする。
2. **描画ループ**: `LayeredCanvas` (exporter) で 2 層キャンバス。Pointer Events (`getCoalescedEvents`)、`touch-action: none`、`setPointerCapture`。描画中は `buildStrokeOutline(raw, options, { final: false })` を preview 層へ、離したら `store.addStroke` (確定、Rococo の終端抜きと簡略化が掛かる)。**`canvasPx` (キャンバス一辺の CSS px) を必ず `presetToStrokeOptions` に渡す**。`rawPoints` は EM 座標 (0..1000) へ変換して保存する。
3. **ペン設定 UI** (SPEC §5.3): 作業パネルは「プリセット選択 (標準 + マイプリセット)・太さ・手ブレ補正」のみ。詳細係数と「プリセット保存/上書き/削除」は設定モーダルへ (`MODEL_PARAM_KEYS` / `DYNAMICS_RANGES` でスライダーを生成)。永続化は `loadPresetLibrary(localStorage)` / `savePresetLibrary`。
4. **グリフ一覧・書き順リスト・Undo/Redo・自動保存** (`Autosaver` + `createIndexedDbBackend`)。IndexedDB は **Android Chrome 実機で要確認**。
5. **書き出し**: SVG / `.otf` (`buildFontBuffer`) のダウンロード。**ブラウザの `FontFace` API で `.otf` を読み戻して、非BMP文字が `.notdef` にならないことを実機で確認する** (SPEC §4。Node の単体テストでは opentype.js と fontTools での検証までしか済んでいない)。
6. デザインは `tinted-glass-ui-philosophy` スキルと SPEC §5.1 の調整弁に従う。Unicode 絵文字は使わない (インライン SVG)。
7. その後 Step 5 (`sketchEdit` / `weightMorph` / `hinting`、SPEC §3.3)。

## 設計上の決定・仮定

### core (確定仕様: ユーザーの実機テスト結果)
- **px 基準 (重要)**: 速度・最小距離間引き・移動平均・線幅はすべて**入力時の CSS px 空間**で評価する。`rawPoints` は EM 座標のまま保存し、`options.canvasPx` (描いた時点のキャンバス一辺 px、既定 1000) で `inputScale = canvasPx / 1000` を作って、リビルド時に px へ変換 → 評価 → 中心線を EM へ戻し、線幅は `w × 1000 / canvasPx` (`screenWidthToEm`) で EM へ変換する。**studio は描画時に必ず `canvasPx` を渡すこと** (未指定だと px = EM 扱いで速度が誇張される)。
- 線幅の範囲は **[0.5, 50] px** (Velvet 式の `min(50, …)` に合わせて全モデル共通。Lean 定理3/16 の lo, hi)。
- **Velvet / Rococo**: `w = min(50, 0.5 + base·(minMult + swingMult·(0.5cos(απ)+0.5)))`。α0 は初速 750px/s 相当 (`c(0.25) ≈ 0.719`)、先頭点の幅は α0 のまま (先頭点は速度未定義のため更新しない)。入り抜きテーパーは掛けない。
- **Rococo の終端抜き**: `taperLen = min(全長·taperRatio, taperMaxPx)`、末尾 3 点は最低でも対象。終端域の最大速度 ≥ `taperSpeedGate` のときだけ `u^0.8` の強さで `tipMinWidth` へ。抜きで太くはならない。**プレビュー (`final: false`) では掛けず、確定 (`final: true`、既定) で掛ける。** 保存される `cachedOutline` は常に確定版。
- **Meteor**: `w = max(0.5 + (1+base)·gainMult·α, 0.5 + base·floorRatio)`、`initialSpeed` 既定 0 (α0 = 0)。**Meteor の初速は仕様に指定がなかったので 0 にした。**
- **Cobalt**: 均等幅。筆圧も無視。
- 筆圧: 値が 2 点以上あり max − min ≥ 0.02 のときだけ効かせる (マウス・タッチの固定値では太さが変わらない)。係数 `lerp(1, 0.5+p, sensitivity)`、`pressureSensitivity` 既定 0.6 (任意フィールド)。
- `startTaper` / `endTaper` オプションは**廃止** (Velvet は強い入り抜きを掛けない確定仕様のため)。
- 共線ガード: C1 は (P0,P1,P2)、C2 は (P1,P2,P3) を独立に判定。ベジェ評価は de Casteljau。
- 自己交差緩和は急カーブの内側オフセットを制限する簡易版。完全な自己交差除去ではない (Step 3 以降の課題)。
- 出力座標は小数 3 桁に丸め。

### format
- **ストローク ID** はプロジェクト全体で単調増加 (`nextStrokeId`)。Undo でも再利用しない。削除の Undo は元の書き順位置 (index) へ挿入 (Lean 定理8)。
- **`options` は自己完結** (model + 全係数 + canvasPx)。ストロークの `preset` は由来表示用の名前だけ。プリセットを編集・削除しても過去のストロークは変わらない。
- **フォーマット版は `1.0.0` のまま** (未リリースのため `options` の形を SPEC 側で改訂した)。検証は `1.x.y` を受理。
- 検証 (`validateProject`) は、構造の誤りは errors、補正できるもの (`.notdef` 欠落、`nextStrokeId` 不足、閉じていない `cachedOutline`、`mode` の食い違い、`dynamics` の欠落/範囲外) は warnings で直して通す。
- **ペンプリセット**: 標準 4 種 = ID 1〜4 (Velvet, Rococo, Meteor, Cobalt)、カスタム ID ≥ 1000。名前は NFC 正規化・前後空白除去・1〜40 文字・大文字小文字無視で一意。保存キー `rhizochroma.penPresets.v1` (`{version:1, presets}`)、カスタムのみ保存。読み込みは例外を出さず標準 4 種にフォールバック。取り込み (`mergeImportedPresets`) は冪等 (同じ係数で同名、または自動改名された名前は追加しない)。
- 自動保存は `Autosaver` (debounce・直列化・失敗は `onError`) と `createIndexedDbBackend` (ブラウザ専用の薄い層、Node のテスト対象外)。**IndexedDB バックエンドは実機未検証** (Step 4 で Android Chrome 上で確認すること)。
- パッケージ管理は npm workspaces。`packages/format` は DOM 型 (IndexedDB) のため `lib: ["ES2022", "DOM"]`。`packages/exporter` も `format` のソースを型チェックするので同じく DOM を入れている。

### fitting / exporter (Step 3)
- **fitting**: 閉じた輪郭を折れ線へ展開 → 折れ角 55° 以上をコーナーとして区切る (0/1 個のときは滑らかな区切りを補う。始点と終点が一致する退化を避けるため) → 区間ごとに Schneider (最大 4 回の再パラメータ化、誤差は二乗距離で比較) → 制御点のずれが許容誤差の 10% 以下なら `L`。`simplifyTolerance` は EM 単位 (既定 0.8)。実測: コマンド数は約 16〜21% に減り、最大誤差 0.799 EM (許容 0.8 以内)。
- **simplify は確定時のみ**。`buildStrokeOutline` の既定は `simplify: false` (プレビュー用)。既存プロジェクトの `cachedOutline` を新方式へ更新するには `store.rebuildAllOutlines()`。
- **opentype.js は `2.0.0` を厳密固定**。選定: 2.0.0 と 1.3.4 の両方で cmap format 4 + format 12 (3,10) が出て `U+20BB7` を読み戻せた。2.0.0 を採用 (SPEC の v2.0+、最新、`console.log` ノイズなし)。型定義は同梱されないので `packages/exporter/src/opentype.js.d.ts` に使う範囲だけ宣言。CommonJS/ESM の取り出し差 (`default` の有無) は `opentype.ts` 冒頭で吸収。
- **非BMP の検証 (3 通り)**: ① opentype.js で読み戻して `charToGlyph` が `.notdef` にならない (U+3042, U+20BB7, U+1F600, U+FFFF, U+10000, U+10FFFF)、② **cmap のバイト列を自前でパースして format 12 の全グループを展開**し、opentype.js と同じグリフを指す、③ 一度だけ fontTools (Python) でも読んで同じ結果を確認 (リポジトリのテストには入れていない)。
- **座標変換** (SPEC §4-3): `x = x·upm/1000`, `y = ascender − y·upm/1000`。上下反転しても全ストロークが同じ向き (反時計回り) になり、nonzero で重なりが和集合になる (テストで符号を確認)。
- **`.notdef`**: インデックス 0。手書きストロークがあればそれを、無ければ標準の枠 (外側 + 内側の穴) を生成。
- **グリフ名**: 不正 (`/^[A-Za-z_][A-Za-z0-9_.]{0,62}$/` に合わない) または重複なら `uniXXXX` / `uXXXXX` に置換。**ストロークの無い文字は既定で含めない** (`includeEmpty` で空グリフとして含める)。非表示ストロークは含めない。文字は Unicode 昇順。
- フォントは CFF (`OTTO`) の `.otf`。`unitsPerEm` は 16..16384 の整数に丸める。出力座標は整数に丸められるため、幾何の比較テストは ±1.5 (フィッティング許容 0.8 + 丸め) で行っている。
- **SVG**: EM スクエアの `viewBox="0 0 1000 1000"`、ストロークごとに 1 つの `<path>`。色は `#hex` か英字の色名のみ通し、それ以外は黒 (属性への注入防止)。`cachedOutline` が無ければ確定モードで再構築。
- **Canvas2D** (`LayeredCanvas`): DOM 非依存の最小インターフェース (`CanvasLike` / `Ctx2DLike`) で、テストは記録型の偽コンテキストで行う。描画中は preview 層だけ、確定層はストローク/ホバー変更時だけ再描画。バッファ一辺は `computeBufferSize` で DPR 上限 3・最大面積 8,388,608 px² にクランプ (SPEC §5.2)。

### SPEC / Lean
- **「179文字」は誤記 → 173 文字に訂正済み** (アナグラム詩と文字構成が完全一致することを実測で確認)。
- ユーザー提供の追加 Lean (`RhizochromaAdditions`) を §6.2 にそのまま追記。**主定理は 6 つ (11〜16)** で、補題が 3 つ (`deletePreset_mem_subset`, `upsert_mem_id_exists`, `div1000_bounds_add`)。依頼文では「11〜15」とあったが、主定理を数えると 11〜16 になるので 16 まで番号を振った。**Lean は本環境では再実行していない** (ユーザー側で v4.36.0 警告ゼロ確認済みとのこと)。
- Lean の `rococoTaperWidth` の `gate` は ‰ のブレンド重み。TS では `strength ∈ [0,1]` (= gate/1000)。仕様上の `taperSpeedGate` (px/s の速度閾値) とは別物。

## 利用環境の制約 (ユーザー)

- **手元の端末は Android のスマートフォンとタブレットのみ** (PC なし)。
  - 検証は **GitHub Actions (CI) を主**にする。PR のチェック結果でテストの合否を確認できる。
  - Step 4 では **GitHub Pages へのプレビュー公開** (Actions 経由) を入れて、実機で試せるようにする。ビルドは CI 側で完結させる。
  - studio UI は Pointer Events (指・スタイラス)、`touch-action: none`、Android Chrome のスクロール・拡大の干渉対策、筆圧が固定値で来るデバイスへの配慮を最初から入れる。
  - ペン設定 UI の配置ルールは SPEC §5.3: 作業パネルは「プリセット選択・太さ・手ブレ補正」のみ。詳細係数スライダーと「現在の設定をプリセット保存」は設定画面/詳細設定モーダルへ。

## 作業環境のメモ (Claude 用)

- GitHub PAT はユーザーから期限付きで受け取り済み。**リポジトリにも `.git/config` にも保存しない**。clone / push 時のみ URL に使い、出力は `sed` でマスクする。PR 作成・マージは GitHub API (curl / urllib) で行う。ユーザーから **PR のマージは任意に行ってよい**と許可を得ている (CI 成功を確認してからマージする運用)。
- コンテナのネットワーク許可: github.com / api.github.com / registry.npmjs.org など (opentype.js の npm 取得は可)。
- シェルで日本語を `cut -c` / `head -c` で切らないこと (バイト単位で壊れる)。確認は Python で。
