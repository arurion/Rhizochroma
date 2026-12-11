# 引き継ぎメモ (HANDOFF)

> 別セッションへ引き継ぐときは、まずこのファイルと `SPEC.md` を読むこと。
> **作業のたびに「現在の状態」「次にやること」「決定事項」を更新してコミットする。**

最終更新: PR G (平行移動・頂点移動) 完了。**Step 5 と追加編集機能は一通り完了。次は Step 6 (リガチャー)**

## 現在の状態

- **Step 1〜4 完了・マージ済み**: core / format / exporter / studio (GitHub Pages 公開済み: https://arurion.github.io/Rhizochroma/)。
- **実機確認を受けた追加対応 (すべてマージ済み)**: PR #5 Rococo の力学モデル / PR #6 筆アイコン修正 / PR #7 採用候補・ゴミ箱・独立 Undo / PR #8 アプリ内マルチプロジェクト / PR #9 (PR D) ウェイト変形。
- **Step 5 の進捗**:
  - [x] `weightMorph` (PR D): 右ペイン「案」の「太字の案を作る」「細字の案を作る」。変化量は設定の「太字・細字の案」で調整 (既定 3px)。
  - [x] UI 修正 (実機確認): ゴミ箱の左余白 / ダイアログの基準サイズ / 案の名前変更 UI。**実機 (Android) での見え方の最終確認はユーザーに依頼** (CSS はこの環境に実ブラウザが無く、構造を `styles.test.ts` の契約テストで固定している)。
  - [x] `hinting` (PR E): 完了。**既定オフ**。詳細設定の「書き出しと保存」にスイッチと ppem (16 / 24 / 32 / 48、既定 32)。ステム幅の変化が ±30% を超えるときは幅を丸めない。
  - [x] `sketchEdit` (PR F): 完了。`RawPoint.w` (固定幅) を導入。右ペインの画の行の「部分修正」ボタン → 次に描いた 1 本で一部を描き直す。
  - [x] 追加編集機能 (PR G): パスの平行移動・中心線の頂点移動 (針金曲げ・ソフト追従)。`sketchEdit` と `RawPoint.w` を共有。
  - [x] `webglLoopBlinn` (SPEC §3.3-D): **見送り確定 (実装しない)**。モバイルの負荷・互換性を優先し Canvas2D のまま進める。
- **Step 6 (計画)**: リガチャー (OpenType `liga` / GSUB LookupType 4) 作成機能。詳細は SPEC §3.3.2。

## 次にやること

### A. Android 実機 (Pages 公開版) での確認結果と決定 (ユーザーから受領済み)

- **決定**: `webglLoopBlinn` は見送り (上記)。
- **UI の修正点** (優先して直す):
  - [x] ゴミ箱の左側余白が詰まって見える → 他のリスト行と揃えて左パディング 14〜16px 以上 + `safe-area-inset-left`、要素間の余白も確保。
  - [x] ダイアログ (プロジェクト一覧など) が件数依存で縮む → 画面サイズ (PC / タブレット / モバイル) ごとの安定した基準サイズ (固定幅・最小高さ) にし、中身が多いときだけ内部スクロール。
  - [x] 案の名前変更 UI (ストアの `renameVariant` を UI から操作できるようにする)。
- **まだ未確認の項目** (引き続き実機で見てもらう): 描き心地 (Velvet / Rococo / Meteor / Cobalt)、スタイラス優先と手のひら、自動保存の復元 (IndexedDB)、フォントの読み戻し (非 BMP)、ドロワーの safe-area、ガラス効果オン/オフ。不具合の報告は優先して直す。

### Step 5 の残り (SPEC §3.3 を先に読むこと)

**PR E: `exporter/hinting.ts` (完了, SPEC §3.3-C)**
- 実装: フォント座標の輪郭を純関数 `hintCommands(cmds, unitsPerEm, opts)` で格子へ寄せる。`buildFont(project, { hinting: true | HintOptions })` の任意オプション (未指定なら出力は変わらない)。
- 格子 = `round(unitsPerEm / ppem)` (**整数**。スナップ後の座標が書き出しの丸めでずれない)。例: 1000 / 16 → 63、1000 / 32 → 31。
- 辺の検出: 連続する共線の `L` の鎖を 1 本の辺にまとめる (傾き 2° 以内、長さ 0.05em 以上)。実データの輪郭は「丸い端 (C) + 共線に並んだ複数の L」で、1 本の L ではない。
- ステム: **同じ輪郭の中で**向かい合う 2 辺 (反時計回りの輪郭の「内側」の向きで判定、幅 0.15em 以下、重なり 50% 以上)。近い側の辺を格子へ、もう一方は「幅を格子の整数倍に丸めた位置」へ。
- **太さ変化の上限ガード (`maxStemChange`、既定 0.3)**: 丸めた幅が元の ±30% を超えるとき (半格子未満の細線、1 格子へ丸めると太りすぎる線) は幅を丸めず、位置だけ寄せる。手書きの造形を守るための安全策。
- 辺に乗らない点・制御点は、輪郭に沿って隣り合う動いた点の移動量で補間 (IUP 相当。動いた点が 1 つだけなら輪郭ごと平行移動)。ベースライン付近 (±半格子) の y 極小点は y = 0 へ。
- **UI**: 詳細設定「書き出しと保存」にスイッチ「書き出し時にグリッドへ合わせる (ヒンティング)」と ppem の 4 択。オフの間は ppem を `disabled` にする (非表示にしない: レイアウトを動かさない)。prefs `hinting` (既定 false) / `hintingPpem` (既定 32、選択肢以外は 32 に戻す)。
- 効果は直線ストロークの縁に限られる (曲線ばかりの文字はほぼ変わらない)。advanceWidth は丸めない。

**PR F: `core/sketchEdit.ts` (完了, SPEC §3.3-A)**
- **`RawPoint.w` (固定幅 [px])**: 入力時の CSS px 基準で、`weightDelta` を**含めない**。**全点に有限の w があるときだけ** `computeWidths` は力学モデルも Rococo の終端抜きも使わず `w + weightDelta` をクランプして返す (一部の点にだけあるときは無視)。太字・細字の案は固定幅にも効く。`hasPinnedWidths()` で判定。スキーマは任意の `w` を受け付け、数値でなければ拒否 (旧データは `w` 無しなのでそのまま読める。フォーマット版は据え置き)。
- **`pinWidths(raw, options)`**: いまのペンで計算した幅 (間引き・平滑化後の点列に対するもの) を、弧長の比で各生入力点へ割り当てて固定する。平滑化・間引きが無ければ輪郭は固定前と完全に一致する (テスト済み)。冪等。
- **`sketchEdit(raw, options, patch)`**: ① 幅を固定 → ② 新しい軌跡の始点・終点に最も近い既存ストローク上の弧長 [s0, s1] を求める (向きが逆なら軌跡を反転) → ③ 区間内の元の点を新しい軌跡で置き換え。新しい点の**時刻は元区間の時間幅を弧長比で**、**幅は元区間の w_old(u) を弧長比で線形補間**して与える (筆の強弱が保たれる)。時間幅が 0 の区間は 1 ms/点を下限にして後続をずらす。修正できない (点が足りない・始点と終点が同じ位置に対応する・非有限) ときは null。入力は変更しない。
- **履歴**: `store.updateStroke(key, id, { rawPoints })` を追加 (複製して保持、輪郭を再構築、Undo/Redo は rawPoints も戻す)。
- **UI/コントローラ**: 画の行の「部分修正」ボタン (`redraw` アイコン、`aria-pressed`、対象の行は左に pop 色の帯) → `ctrl.toggleSketchEdit(id)`。**次に描いた 1 本だけ**が修正として使われる (成功・失敗どちらでも解除)。選択を変える・文字を切り替えると解除。失敗したら何も変えず `sketchFailed` → トースト。
- **今のペンを適用 (`applyPenToStroke`)** は固定幅を外す (新しいペンの強弱で計算し直す。Undo で固定幅つきに戻せる)。
- 限界: 修正は 1 区間だけ。区間の外側の形は変わらない (新しい軌跡の両端と元の線の間に小さな段差が出ることがある)。Rococo は固定時に終端抜きが確定済みの形で固定される。

**追加編集機能 (PR G, SPEC §3.3.1): パスの平行移動と中心線の頂点移動 (完了)**
- **core `pathEdit.ts`** (純関数): `translateRaw` (全点を動かす。`t` / `p` / `w` はそのまま。形も速さも同じなので太さ・抜きも変わらず、固定幅は不要)、`pickHandleIndices` (始点・終点を含め弧長でほぼ等間隔に最大 9 個)、`bendFalloff` (raised cosine: 0 と半径で傾き 0、折れ目を作らない)、`bendRaw` (**編集前に `pinWidths` で太さを `w` に固定**してから、動かす点は (dx, dy)、前後の点は弧長距離 × 重みで追従。半径 = 全長 × 0.3、最小 60 EM)、`distanceToPolyline` (線をつかむ判定)。
- **コントローラ**: `togglePathEdit(id)` (形を整えるモード。**選択中のストロークと一致している間だけ有効**で、選択を変える・文字を切り替えると解除。部分修正の待ちとは排他)、`translateStroke` / `bendStroke` (`updateStroke({ rawPoints })` 経由で **1 回のドラッグ = 1 回の Undo**)、`nudgeStroke` (矢印キー用。**直前も同じ画の微調整で、間に他の変更が無く 800ms 以内なら Undo して合計量で打ち直し、1 回の Undo にまとめる**。他の変更の有無は `store.project` の参照の同一性で判定)。
- **UI**: 画の行の「形を整える」ボタン (`move` アイコン、`aria-pressed`、行の左に pop 色の帯)。モード中、キャンバスに対象の中心線 (点線) と代表点を重ね (`#edit` の SVG 層)、**点をドラッグで曲げ、線 (点から離れた所) をドラッグで平行移動**。つかめる半径は画面上で一定 (約 18px)。ドラッグ中は元のストロークを隠して編集後の輪郭をプレビュー。ただのタップは何も変えない。モード中は新しい画を描かない。PC は矢印キーで微調整 (1 EM、Shift で 10 EM)、Escape でモードを終える (部分修正の待ちも Escape で解除)。
- **限界 (割り切り)**: 代表点は生入力点の位置 (平滑化前) に出るので、平滑化が強いと見た目の線との間に少しずれが出ることがある。拡大・回転・複数ストロークの同時移動はない。編集 UI の見た目 (点の大きさ・色) は実機で未確認。

**Step 6 (計画)**: リガチャー (OpenType `liga` / GSUB LookupType 4) 作成機能。詳細は SPEC §3.3.2。

## 次にやること

### A. Android 実機 (Pages 公開版) での確認結果と決定 (ユーザーから受領済み)

- **決定**: `webglLoopBlinn` は見送り (上記)。
- **UI の修正点** (優先して直す):
  - [x] ゴミ箱の左側余白が詰まって見える → 他のリスト行と揃えて左パディング 14〜16px 以上 + `safe-area-inset-left`、要素間の余白も確保。
  - [x] ダイアログ (プロジェクト一覧など) が件数依存で縮む → 画面サイズ (PC / タブレット / モバイル) ごとの安定した基準サイズ (固定幅・最小高さ) にし、中身が多いときだけ内部スクロール。
  - [x] 案の名前変更 UI (ストアの `renameVariant` を UI から操作できるようにする)。
- **まだ未確認の項目** (引き続き実機で見てもらう): 描き心地 (Velvet / Rococo / Meteor / Cobalt)、スタイラス優先と手のひら、自動保存の復元 (IndexedDB)、フォントの読み戻し (非 BMP)、ドロワーの safe-area、ガラス効果オン/オフ。不具合の報告は優先して直す。

### Step 5 の残り (SPEC §3.3 を先に読むこと)

**PR E: `exporter/hinting.ts` (完了, SPEC §3.3-C)**
- 実装: フォント座標の輪郭を純関数 `hintCommands(cmds, unitsPerEm, opts)` で格子へ寄せる。`buildFont(project, { hinting: true | HintOptions })` の任意オプション (未指定なら出力は変わらない)。
- 格子 = `round(unitsPerEm / ppem)` (**整数**。スナップ後の座標が書き出しの丸めでずれない)。例: 1000 / 16 → 63、1000 / 32 → 31。
- 辺の検出: 連続する共線の `L` の鎖を 1 本の辺にまとめる (傾き 2° 以内、長さ 0.05em 以上)。実データの輪郭は「丸い端 (C) + 共線に並んだ複数の L」で、1 本の L ではない。
- ステム: **同じ輪郭の中で**向かい合う 2 辺 (反時計回りの輪郭の「内側」の向きで判定、幅 0.15em 以下、重なり 50% 以上)。近い側の辺を格子へ、もう一方は「幅を格子の整数倍に丸めた位置」へ。
- **太さ変化の上限ガード (`maxStemChange`、既定 0.3)**: 丸めた幅が元の ±30% を超えるとき (半格子未満の細線、1 格子へ丸めると太りすぎる線) は幅を丸めず、位置だけ寄せる。手書きの造形を守るための安全策。
- 辺に乗らない点・制御点は、輪郭に沿って隣り合う動いた点の移動量で補間 (IUP 相当。動いた点が 1 つだけなら輪郭ごと平行移動)。ベースライン付近 (±半格子) の y 極小点は y = 0 へ。
- **UI**: 詳細設定「書き出しと保存」にスイッチ「書き出し時にグリッドへ合わせる (ヒンティング)」と ppem の 4 択。オフの間は ppem を `disabled` にする (非表示にしない: レイアウトを動かさない)。prefs `hinting` (既定 false) / `hintingPpem` (既定 32、選択肢以外は 32 に戻す)。
- 効果は直線ストロークの縁に限られる (曲線ばかりの文字はほぼ変わらない)。advanceWidth は丸めない。

**PR F: `core/sketchEdit.ts` (完了, SPEC §3.3-A)**
- **`RawPoint.w` (固定幅 [px])**: 入力時の CSS px 基準で、`weightDelta` を**含めない**。**全点に有限の w があるときだけ** `computeWidths` は力学モデルも Rococo の終端抜きも使わず `w + weightDelta` をクランプして返す (一部の点にだけあるときは無視)。太字・細字の案は固定幅にも効く。`hasPinnedWidths()` で判定。スキーマは任意の `w` を受け付け、数値でなければ拒否 (旧データは `w` 無しなのでそのまま読める。フォーマット版は据え置き)。
- **`pinWidths(raw, options)`**: いまのペンで計算した幅 (間引き・平滑化後の点列に対するもの) を、弧長の比で各生入力点へ割り当てて固定する。平滑化・間引きが無ければ輪郭は固定前と完全に一致する (テスト済み)。冪等。
- **`sketchEdit(raw, options, patch)`**: ① 幅を固定 → ② 新しい軌跡の始点・終点に最も近い既存ストローク上の弧長 [s0, s1] を求める (向きが逆なら軌跡を反転) → ③ 区間内の元の点を新しい軌跡で置き換え。新しい点の**時刻は元区間の時間幅を弧長比で**、**幅は元区間の w_old(u) を弧長比で線形補間**して与える (筆の強弱が保たれる)。時間幅が 0 の区間は 1 ms/点を下限にして後続をずらす。修正できない (点が足りない・始点と終点が同じ位置に対応する・非有限) ときは null。入力は変更しない。
- **履歴**: `store.updateStroke(key, id, { rawPoints })` を追加 (複製して保持、輪郭を再構築、Undo/Redo は rawPoints も戻す)。
- **UI/コントローラ**: 画の行の「部分修正」ボタン (`redraw` アイコン、`aria-pressed`、対象の行は左に pop 色の帯) → `ctrl.toggleSketchEdit(id)`。**次に描いた 1 本だけ**が修正として使われる (成功・失敗どちらでも解除)。選択を変える・文字を切り替えると解除。失敗したら何も変えず `sketchFailed` → トースト。
- **今のペンを適用 (`applyPenToStroke`)** は固定幅を外す (新しいペンの強弱で計算し直す。Undo で固定幅つきに戻せる)。
- 限界: 修正は 1 区間だけ。区間の外側の形は変わらない (新しい軌跡の両端と元の線の間に小さな段差が出ることがある)。Rococo は固定時に終端抜きが確定済みの形で固定される。

**追加編集機能 (PR G, SPEC §3.3.1): パスの平行移動と中心線の頂点移動** (`sketchEdit` の `RawPoint.w` を共有。PR F の後)
- **平行移動**: 選択中のストロークの `rawPoints` 全体を `(dx, dy)` だけドラッグで動かす (PC は矢印キーで微調整)。時刻・筆圧・`w`・`options` は変えない。1 回のドラッグ = 1 回の Undo。
- **頂点移動 (針金曲げ・ソフト追従)**: 編集モードで中心線の代表点を動かす。1 点だけがトゲにならないよう、前後の点も距離 (弧長) に応じた滑らかな重み減衰 (例: raised cosine) で追従させる。編集前の太さ配列 (`computeWidths` の結果) を `RawPoint.w` に固定してから閉パスを再生成する (移動で速度が変わって線幅が狂うのを防ぐ)。
- UI は `tinted-glass-ui-philosophy` に従い、過剰な箱やパネルを増やさず、既存の操作導線 (書き順リストの選択行・キャンバス上の操作) の中に収める。

**Step 6 (計画): リガチャー作成機能** — SPEC §3.3.2 を参照。Step 5 と追加編集機能が一通り終わってから着手する。

### 既知の限界・未実装 (PR D 時点)
- **自己交差除去は「小さな逆向きループ」だけが対象**。極端な太字 (+30px 以上) をランダムに揺れる線へ適用すると、Schneider フィッティングが鋭角部の近くで新たな小ループを作り、一部が残る (実測: 面積比で最大 8% 程度)。フィッティング後の再チェック・再フィットも試したが、輪郭を許容誤差 (0.8 EM) 以上に動かす (2 EM) ことがあったので外した。やるなら、フィット前後で逆ループの面積が小さいときだけ再フィットする、あるいはフィットを区間ごとに制限する。現実的な変化量 (±10px) では問題なし。
- 完成した輪郭そのものへの一括オフセットは未実装 (幅パラメータ方式のみ)。
- Undo/Redo スタックの IndexedDB 保持、プロジェクトの並べ替え、別タブ同時編集の競合検出も未実装。

## 設計上の決定・仮定

### core (確定仕様: ユーザーの実機テスト結果)
- **px 基準 (重要)**: 速度・最小距離間引き・移動平均・線幅はすべて**入力時の CSS px 空間**で評価する。`rawPoints` は EM 座標のまま保存し、`options.canvasPx` (描いた時点のキャンバス一辺 px、既定 1000) で `inputScale = canvasPx / 1000` を作って、リビルド時に px へ変換 → 評価 → 中心線を EM へ戻し、線幅は `w × 1000 / canvasPx` (`screenWidthToEm`) で EM へ変換する。**studio は描画時に必ず `canvasPx` を渡すこと** (未指定だと px = EM 扱いで速度が誇張される)。
- 線幅の範囲は **[0.5, 50] px** (Velvet 式の `min(50, …)` に合わせて全モデル共通。Lean 定理3/16 の lo, hi)。
- **Velvet / Rococo**: `w = min(50, 0.5 + base·(minMult + swingMult·(0.5cos(απ)+0.5)))`。α0 は初速 750px/s 相当 (`c(0.25) ≈ 0.719`)、先頭点の幅は α0 のまま (先頭点は速度未定義のため更新しない)。入り抜きテーパーは掛けない。
- **Rococo の終端抜き (PR A で力学モデルに更新)**: 平滑化キネマティクス (sv/sa/sj = MA3、dt 下限 8ms) → 終端域の maxSV・avgSA・maxPosSJ から `gate` → 強さ `gate·u^power` で `tipMinWidth` へ (SPEC §2.2.3)。`taperSpeedGate` は廃止 (古いデータの同名キーは読み込み時に無視される)。**プレビュー (`final: false`) は gate に `liveRatio` を掛けて弱く先行させ、確定 (`final: true`) で gate どおり**。保存される `cachedOutline` は常に確定版。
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
- パッケージ管理は npm workspaces (`apps/*` と `packages/*`)。`npm run typecheck` / `npm run build` は各 workspace のスクリプトを呼ぶ。`packages/format` は DOM 型 (IndexedDB) のため `lib: ["ES2022", "DOM"]`。`packages/exporter` も `format` のソースを型チェックするので同じく DOM を入れている。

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

### マルチプロジェクト (PR C)
- **保存**: DB `rhizochroma` を **version 2** に上げ、`projects` / `workspace` ストアを追加 (`idb.ts` の `openRhizoDb`)。version 1 の `kv/autosave` は**読み取り専用で残す** (消さない。ロールバックの余地)。旧 API `createIndexedDbBackend` も同じ DB で動く (`fake-indexeddb` で v1 → v2 の移行を検証)。**接続は操作ごとに開いて閉じる**ので、古いタブが残っていても upgrade がブロックされにくい。
- **純関数**: `workspace.ts` (`deleteProjectSafe` が Lean 定理24の写し、`addProject` / `renameProject` / `duplicateProject` / `sanitizeWorkspace` ほか)。IndexedDB を触る層は `workspaceStorage.ts` (メモリ版 `MemoryWorkspaceBackend` はテストと非対応環境用)。
- **コントローラ**: `ControllerDeps.workspace` を渡すと有効。起動時は `await ctrl.init()` (索引の読み込み → 無ければ初回起動として作る/旧自動保存を移行 → アクティブを復元)。`createProject` / `switchProject` / `renameProject` / `duplicateProject` / `deleteProject` / `importAsNewProject` は非同期で、切替・複製・削除の前に `flush()` で保存を確定する。自動保存の書き込み先は常に「いま開いているプロジェクト」。
- **名前の正は索引**。開くたびに `metadata.title` を索引の名前へそろえる (フォントのファミリー名に使われる)。
- **ID は再利用しない** (`nextId` は補充プロジェクトを実際に作ったときだけ進む)。
- ファイルの取り込みは、置き換えずに**新しいプロジェクトとして追加**。`ctrl.importProject` (置き換え) は非ワークスペース環境用に残してある。
- **未実装**: プロジェクトの並べ替え、プロジェクトごとの書き出しの一括 ZIP、別タブ同時編集の競合検出 (同じプロジェクトを 2 タブで開くと後勝ち)。

### 採用候補・ゴミ箱・Undo (PR B)
- **データモデル**: `Canvas = { …, deletedAt, activeVariantId, variants: Variant[] }`、`Variant = { id, name, deletedAt, strokes }`。`Project.nextVariantId` を追加。`formatVersion` は **1.1.0** (旧 1.0.x は読み込み時に単一の案へ自動移行し、案 ID を割り当てる)。コードからは `activeStrokes(canvas)` / `activeVariant(canvas)` を使う (canvas.strokes は無い)。
- **ストア API**: ストローク操作は「その文字の採用中の案」に対して行う。`undo(key)` / `redo(key)` / `canUndo(key)` / `canRedo(key)` は文字キーを取る。履歴は `文字キー#案ID` ごとに独立 (Lean 定理23)。案の作成・複製・切替・名前変更・ゴミ箱・復元・完全削除、文字のゴミ箱・復元・完全削除は **Undo 履歴に載せない** (ゴミ箱自体が安全網)。
- **フォールバック Undo**: 履歴が空でも、採用中の案に保存済みのストロークがあれば `canUndo` は真で、最後の 1 画を取り消して Redo に積む (Lean 定理22)。副作用として、履歴上限 (`maxHistory`) を超えて古くなった画も、フォールバックで取り消せる。
- **`.notdef`**: ゴミ箱にも完全削除にも入らない (ストアで拒否)。検証 (`validateProject`) でも `deletedAt` を `null` に直す。
- **最後の有効な案**: ゴミ箱へ移すと空の案を補充して採用 (`trash.ts` の `softDeleteVariantSafe`、Lean 定理25)。復元は採用中の案を変えない (定理26)。ゴミ箱の文字を `ensureGlyph` で再追加すると復元される (UI では「ゴミ箱から復元」と表示)。
- **書き出し**: SVG と .otf は**採用中の案だけ**。ゴミ箱の文字は .otf から除外 (`skipped` に `trashed`)。採用中の案が空の文字は既定で含めない。
- **UI**: 右ペインに「案」セクション (新規・複製・採用切替・ゴミ箱へ)、左ペインに文字行のゴミ箱ボタンと下部の「ゴミ箱」(復元・完全削除、完全削除は `confirm`)。表示中の文字がゴミ箱・完全削除になったら、コントローラが有効な文字へ切り替えてから通知する。
- **未実装 (要望にあった「可能なら」)**: Undo/Redo スタック自体の IndexedDB 保持。履歴は同一セッション内のみで、リロード後はフォールバック Undo (保存済みの画を後ろから 1 画ずつ) が代わりになる。やるなら、履歴は strokes の複製を含むため、プロジェクトとは別のレコード (`history:<projectId>`) にするのがよい。
- **案の名前変更 (UI)**: 右ペインの案の行の鉛筆アイコン → その場の入力欄 (Enter / チェックで決定、Escape / ×で取りやめ、空は拒否して入力を続けられる、40 文字まで=コードポイント単位)。Undo 履歴には載せない。

### Rococo の力学モデル (PR A)
- `smoothedKinematics` (sv/sa/sj = MA3、dt 下限 0.008s) → 終端域 (min(全長×taperRatio, taperMaxPx)、最低末尾 3 点) の maxSV・avgSA・maxPosSJ → `gate` → 強さ `gate·u^power`。`liveRatio` はプレビュー時にゲートへ掛ける。係数は詳細設定の 14 本のスライダーで調整・保存できる (`taperSpeedGate` は廃止)。
- 減速して止めたトメでも、終端域に速い点が混じると gate が微小な正 (≈0.05) になりうる。気になるなら `accelWeight` を上げる。

### studio (Step 4)
- **フレームワーク無し** (Vite + TypeScript + 小さな `h()` ヘルパ)。依存は vite / happy-dom (devDependencies) のみ。UI の状態は `StudioController` に集約し、DOM から独立してテストできる。
- **作業コピーのペン**: プリセットを選ぶと、そのプリセットの値で「作業コピー」(`PenState`) が作られる。作業パネルの太さ・手ブレ補正、詳細設定の係数は作業コピーだけを変え、プリセット自体は変えない。保存は詳細設定から明示的に。選択行に「変更あり」が出る。ストロークの `options` は描いた時点の作業コピーで自己完結。
- **標準プリセットの保護**: 詳細設定では、標準プリセット選択中は「上書き」「削除」を出さない (SPEC §5.3)。コントローラ側でも `builtin-protected` で拒否する。
- **`canvasPx` = ズーム 100% 時の紙の一辺 (CSS px)** (ズームに依存しない。理由: 拡大して描いても太さと速度の評価が変わらないようにするため)。変えたくなったら `canvasView.ts` の `penOptions(this.#size)` と `commitStroke(raw, this.#size)`。
- **今のペンを既存の 1 画へ適用** (`applyPenToStroke`): 描いた時点の `canvasPx` のまま `options` だけ差し替える。Undo 可。書き順リストの選択行のチェックボタン。
- **入力ガード**: スタイラス優先 ON は `pointerType === 'pen'` のみ描画 (マウスも描かない: SPEC 通り)。指 1 本パン、2 本指ピンチ、2 本指タップ Undo は `gestures.ts` (`TouchNavigator`、DOM 非依存で単体テスト済み)。OFF のとき 2 本目の指が触れたら描きかけは破棄 (確定しない)。ペンで描画中は他のポインタを無視。
- **筆圧**: ペンは `pressure > 0` のとき、指は 0.5 / 1 以外の値のときだけ `p` として保存する (固定値は無視される)。
- **ハイライト**: キャンバス上で強調されるのは、書き順リストでホバー (マウス) / 押下中 (指) の画だけ。確定直後の画を強調し続けることはしない。
- **再解像度化**: ズーム確定後 180ms でバッファを `dpr × zoom` (最大 6、面積上限 8,388,608 px²) で作り直す。ジェスチャ中は CSS 拡大のまま。
- **自動保存**: `StudioController` が `Autosaver` (1.2 秒デバウンス) を持ち、保存状態 (`pending / saving / saved / error`) を通知する。ページを隠す/離れるとき (`visibilitychange` / `pagehide`) に `flush`。起動時は `backend.load()` → `restore()`。プリセットは `localStorage`、表示設定 (`prefs`) も `localStorage`。`localStorage` が使えない環境はメモリに退避。
- **レイアウト**: 広い画面 (> 1024px) は 3 ペイン (左右は折りたたみ可、設定は保存)。狭い画面はドロワー (`inert` で閉じている間のフォーカスを防ぐ)。ガラス効果は `<html data-glass="on|off">` で切替 (CSS は縮退条件 3 通りを同じ規則で持つ)。反射縞・屈折・霜・ポインタ発光は採用しない (SPEC §5.1)。
- **既知の制約・割り切り**: ① 文字 (グリフ) の削除はゴミ箱 (PR B) で実装済み。並べ替えは未実装 (SPEC に要件なし)。② ストロークのドラッグ並べ替えは無く、上下ボタンで 1 つずつ動かす。③ 描画中のプレビューは毎フレーム全点から再構築する (数百点までは軽い。長大なストロークでは重くなりうる)。④ `getCoalescedEvents` が無いブラウザでは通常のイベントのみ。⑤ 印刷用 CSS は未対応。
- **テスト方針**: DOM を使う部分は happy-dom。happy-dom はレイアウトしないので、紙とステージの矩形をテスト内で固定している。`WheelEvent` が `ctrlKey` を無視する、`window.confirm` が無い、既定ビューポートが幅 1024px (= コンパクト判定) などの環境差はテスト側で吸収している。

### UI 修正の設計メモ (実機確認の反映)
- **ゴミ箱の左余白**: 原因は `.trash-row` が `.has-actions` (`padding: 0 2px 0 0`) を持ちつつ、他の行のように内側の `.row-hit` (左パディング付き) を持たないため、左パディングが実質 0 だったこと。`.has-actions.trash-row` に `padding-left: var(--row-pad-x)` と `gap: 12px` を付けた。`--row-pad-x` (16px) を行・見出し・スライダー・ボタン列の左右余白に共通で使い、左端をそろえた。`safe-area-inset-left` は左ペイン自身の `padding-left` に既にあるので、行側では足さない (二重にしない)。
- **ダイアログの基準サイズ**: 原因は `.modal` (`display: grid`) の列・行が `auto` で、`.sheet` の `width: min(560px, 100%)` の `100%` が「中身で決まるトラック」に対して解決され、件数が少ないと幅も高さも縮んでいたこと。`.modal` に `grid-template-columns/rows: minmax(0, 1fr)` を明示し、`.sheet` は幅 `--sheet-w`・**高さ `--sheet-h` を画面区分で完全に固定**し (PC > 1024px: 640px × `min(580px, 78dvh)`、タブレット 641–1024px: 560px × `min(560px, 78dvh)`、モバイル ≤ 640px: 全幅ボトムシート × `min(520px, 74dvh)`)、`min-height` / `max-height` による成り行きの伸び縮みは持たない (件数が増えても画面の 9 割まで巨大化しない)。溢れた分は `.sheet-body` が内部スクロール。高さは `vh` を土台に `@supports (height: 1dvh)` で `dvh` へ置き換える (Android Chrome のアドレスバーの出入りに追従)。
- **案の名前変更**: `panels.ts` の `renameVariant` UI。プロジェクトの名前変更と同じ `.row.is-renaming` の見た目。

### SPEC / Lean
- **「179文字」は誤記 → 173 文字に訂正済み** (アナグラム詩と文字構成が完全一致することを実測で確認)。
- ユーザー提供の追加 Lean (`RhizochromaAdditions`) を §6.2 にそのまま追記。**主定理は 6 つ (11〜16)** で、補題が 3 つ (`deletePreset_mem_subset`, `upsert_mem_id_exists`, `div1000_bounds_add`)。依頼文では「11〜15」とあったが、主定理を数えると 11〜16 になるので 16 まで番号を振った。**Lean は本環境では再実行していない** (ユーザー側で v4.36.0 警告ゼロ確認済みとのこと)。
- Lean の `rococoTaperWidth` の `gate` は ‰ のブレンド重み。TS では `strength ∈ [0,1]` (= gate/1000)。仕様上の `taperSpeedGate` (px/s の速度閾値) とは別物。

## 利用環境の制約 (ユーザー)

- **手元の端末は Android のスマートフォンとタブレットのみ** (PC なし)。
  - 検証は **GitHub Actions (CI) を主**にする。PR のチェック結果でテストの合否を確認できる。
  - **GitHub Pages で公開済み** (Step 4)。URL: https://arurion.github.io/Rhizochroma/ 。ビルドは CI 側で完結。
  - studio UI は Pointer Events (指・スタイラス)、`touch-action: none`、Android Chrome のスクロール・拡大の干渉対策、筆圧が固定値で来るデバイスへの配慮を最初から入れる。
  - ペン設定 UI の配置ルールは SPEC §5.3: 作業パネルは「プリセット選択・太さ・手ブレ補正」のみ。詳細係数スライダーと「現在の設定をプリセット保存」は設定画面/詳細設定モーダルへ。

## 作業環境のメモ (Claude 用)

- GitHub PAT はユーザーから期限付きで受け取り済み。**リポジトリにも `.git/config` にも保存しない**。clone / push 時のみ URL に使い、出力は `sed` でマスクする。PR 作成・マージは GitHub API (curl / urllib) で行う。ユーザーから **PR のマージは任意に行ってよい**と許可を得ている (CI 成功を確認してからマージする運用)。
- コンテナのネットワーク許可: github.com / api.github.com / registry.npmjs.org など (opentype.js の npm 取得は可)。
- シェルで日本語を `cut -c` / `head -c` で切らないこと (バイト単位で壊れる)。確認は Python で。
