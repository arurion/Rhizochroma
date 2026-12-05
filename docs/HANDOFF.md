# 引き継ぎメモ (HANDOFF)

> 別セッションへ引き継ぐときは、まずこのファイルと `SPEC.md` を読むこと。
> **作業のたびに「現在の状態」「次にやること」「決定事項」を更新してコミットする。**

最終更新: Step 2 完了・マージ済み (PR #2)。次は Step 3

## 現在の状態

- **Step 1 完了・マージ済み** (PR #1): モノレポ土台、CI、README、`packages/core` の初版。
- **Step 2 完了・マージ済み** (PR #2、ブランチ `step2/format-and-core-tuning`)。
  - `packages/core` を実機テストで確定した仕様へ調整 (px 基準、4 モデルの確定式・係数、Rococo の終端抜き)
  - `packages/format` 新設: `unicode` / `strokeList` / `store` / `presets` / `presetStorage` / `schema` / `serializer`
  - `SPEC.md` 更新 (§2.1 / §2.2 / §3.2 / §3.4 新設 / §5.3 新設 / §6.2 追記 / 文字数 179→173 の訂正)
- テスト: `npm run check` (型チェック + vitest 111 件)。CI も同じコマンド。

## 次にやること (Step 3: `packages/exporter` + `core/fitting`)

1. `core/fitting.ts`: Schneider 三次ベジェフィッティング (SPEC §2.4)。`simplifyTolerance` は **EM 単位**。コーナー検出、Newton-Raphson 再パラメータ化。閉パス (M…Z) を保つこと。
2. `core/pipeline.ts` の末尾に fitting を接続 (最小点数化)。`cachedOutline` の形式は不変 (`M`/`L`/`C`/`Z`)。
3. `exporter/svg.ts`, `canvas2d.ts` (SPEC §4)。
4. `exporter/opentype.ts`:
   - **opentype.js は、非 BMP (U+10000 以降) の `cmap format 12` 出力が通るバージョンを選ぶこと (ユーザー指示)。**
   - **ビルド → 再読込の単体テストで検証すること**: 例えば `U+20BB7` (𠮷) を含むフォントを `toArrayBuffer()` で出力し、`opentype.parse()` で読み戻して `charToGlyph('𠮷')` が `.notdef` でないこと、cmap に format 12 サブテーブルがあること、`U+3042` (BMP) と共存することを確認する。複数バージョンを試して通るものを固定 (exact pin) し、選定結果と理由をここに追記する。
   - `.notdef` は未描画なら標準の矩形を自動生成、描画済みなら手書きを使う (SPEC §3.1)。
   - キャンバスの EM 座標は y 下向き。フォントは y 上向きなので反転に注意。
5. その後 Step 4 (studio)。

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
- パッケージ管理は npm workspaces。`packages/format` は DOM 型 (IndexedDB) のため `lib: ["ES2022", "DOM"]`。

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
