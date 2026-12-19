# 引き継ぎメモ (HANDOFF)

> 別セッションへ引き継ぐときは、まずこのファイルと `SPEC.md` を読むこと。
> **作業のたびに「現在の状態」「次にやること」「決定事項」を更新してコミットする。**

最終更新: **Undo/Redo 履歴の IndexedDB 永続化** (`feat/persist-history`) を追加。**Step 1〜6 はすべて完了**。残りは実機での確認と余力枠 (下の「次にやること」)。型チェック・テスト・本番ビルドは成功。

## 現在の状態

- **Step 1〜4**: core / format / exporter / studio (GitHub Pages 公開: https://arurion.github.io/Rhizochroma/)。実機フィードバックによる追加対応: PR #5 Rococo の力学モデル / #6 筆アイコン / #7 採用候補・ゴミ箱・独立 Undo / #8 マルチプロジェクト / #11・#13 UI 修正 (ゴミ箱の余白・ダイアログの固定サイズ・案の名前変更)。
- **Step 5 (完了)**: `weightMorph` (#9)、`hinting` (#12。既定オフ)、`sketchEdit` + `RawPoint.w` 固定幅 (#14)、平行移動・中心線の頂点移動 (#15)、その操作性改善 (#17)。`webglLoopBlinn` は**見送り確定 (実装しない)**。
- **Step 6 (完了)**: リガチャー (#18 フォーマット 1.2.0 / #19 `liga` 書き出し / #20 UI と下絵)、送り幅 UI (#22)、試し打ち (#23)、異体字 IVS/SVS (#26 フォーマット 1.4.0 / #27 UI / #28 cmap Format 14)、ゼロ幅文字 (ZWJ など) を含む合字 (#31)、大きなグリフ (#32 送り幅 8000・紙の範囲 / #33 キャンバス)。
- **実機の不具合の修正 (マージ済み)**: #16 Schneider の制御点暴走・部分修正のワープ / #21 囲み文字の後半が消える (`removeInvertedLoops`) / #24 日本語名で OTS が拒否 (CFF Name INDEX) / #29 `.hint` の左端 / #30 `.glyph-char` の崩れ。
- **Undo/Redo 履歴の永続化 (余力枠)**: 履歴を `history:<projectId>` に保存し、再読み込み・プロジェクト切替のあとも Undo/Redo を続けられる (下の実装メモ「Undo/Redo 履歴の永続化」)。
- **プロジェクト・フォント設定 (#25)**: 作業用のプロジェクト名とは別に、書き出すフォントの名前・メタデータを持つ。
- **フォーマットは 1.4.0** (1.0〜1.3 は読み込み時に自動で繰り上がる)。**書き出しの入口は `buildFontBuffer` / `BuiltFont.toArrayBuffer()`** (`built.font.toArrayBuffer()` は異体字の cmap Format 14 を含まない)。書き出しを変えたら**実物の OTS で検証する** (手順は下の「日本語のプロジェクト名で …」節)。

## 次にやること

### 実機 (Android・Pages 公開版) で未確認の項目 (ユーザーに依頼。不具合の報告は優先して直す)
- 描き心地 (Velvet / Rococo / Meteor / Cobalt)、スタイラス優先と手のひら。
- 自動保存の復元 (IndexedDB)。フォントの読み戻し (非 BMP)。
- ドロワーの safe-area、ガラス効果のオン/オフ。
- **Undo/Redo 履歴の復元** (描く → 元に戻す → タブを閉じる/再読み込み → 「やり直す」で戻る、プロジェクトを切り替えて戻っても履歴が続く)。
- 「形を整える」の操作感 (つかむ半径 24px・余白からの相対ドラッグ)、大きなグリフ (﷽ など) の描画と fit、合字・異体字の見た目、ZWJ の絵文字列の表示 (ブラウザの絵文字フォントが優先される場合がある)。

### 未実装 (余力枠)
- プロジェクトの並べ替え。
- 別タブでの同時編集の競合検出。
- 完成した輪郭そのものへの一括オフセット (幅パラメータ方式のみ)。

### 開発上の注意
- **重いテスト** (`fitting.test.ts`・`knotRegression.test.ts`・試し打ちの UI テストなど) は、手元では最大 1.3 秒程度だが、遅い VM では既定の 5 秒を超えうる。`vitest.config.ts` で `testTimeout` を 30 秒にしている (断言の失敗ではなく実行時間の問題だったため)。
- UI の CSS はこの環境に実ブラウザが無く目視できない。構造を `styles.test.ts` の契約テストで固定している。見た目の確認は実機に頼る。

## 実装メモ (完了した作業の詳細)

### Undo/Redo 履歴の永続化 (`format/src/history.ts`, 余力枠)
- **保存先**: `workspace` ストアのキー `history:<projectId>` (JSON 文字列)。**DB のバージョンは上げない** (version 2 のまま。古いタブの upgrade をブロックしない)。索引は `index` キーなので同居しても衝突しない。`WorkspaceBackend` に `loadHistory(id)` / `saveHistory(id, text | null)` を追加 (null = 古いレコードを消す)。`deleteProject` は履歴も消す。
- **整合性 (最重要)**: 本文 (プロジェクト JSON) と履歴は**別々の書き込み**なので、片方だけが保存された状態がありうる。履歴レコードは `{ version, projectHash, entries }` で、`projectHash` = **保存した本文の文字列の `textHash`** (cyrb53 + 長さ。暗号用ではない)。読み込み時にいま読んだ本文のハッシュと一致するときだけ使う。保存の順序は本文 → 履歴。履歴が古い・新しいのどちらでも不一致で捨てるので、書き込みの順序や途中での中断に依存しない。
- **検証**: `parseHistory(text, projectText, project)`。版違い・不正な JSON・動作の形の誤り・`project` に無い文字や案・entry と食い違う key/vid・重複 entry のいずれかがあれば**丸ごと捨てる** (一部だけ使うと書き順の整合が崩れうる)。ストローク・`options`・`rawPoints`・`cachedOutline` は `schema.ts` の検証 (`parseStroke` ほか。今回、内部関数を切り出して公開) をそのまま通す。
- **量の上限と詰め方**: (文字, 案) ごとに Undo / Redo それぞれ**直近 100 件** (`DEFAULT_HISTORY_LIMITS.perStack`)、全体で JSON **約 2,000,000 文字** (`maxChars`)。`serializeHistory` は**最近触った (文字, 案) から、新しい操作から順に**予算が尽きるまで詰める (各操作の JSON 化は 1 回だけ。処理量は上限程度)。1 つの (文字, 案) の中では、新しい側から**連続した範囲だけ**を残す (途中を飛ばさない)。ある文字の最新の操作が残りの予算に入らなければ、その文字は飛ばして、より古い (入る) 文字を試す。1 つも入らなければ null (= フォールバック Undo)。最初は「予算を超えたら全体の件数を半分ずつ減らす」方式だったが、実測 (本文 53MB・300 文字) で、全部が捨てられ、しかも 2.5 秒かかったため、この方式にした (同じ条件で 12/300 文字分・約 0.35 秒)。
- **ストア**: `ProjectStore.exportHistory()` (**最後に触った順**: `#h` が、触れた履歴を Map の末尾へ移す。`canUndo` / `canRedo` の参照は順を変えない。空の履歴と、存在しない文字・案の履歴は含めない) / `importHistory(entries)` (置き換え。通知しない。各スタックを `maxHistory` 件に収め、存在しない文字・案は無視)。型 (`HistoryAction` / `RebuildState` / `HistoryEntry`) は `history.ts` へ移した。
- **コントローラ**: 保存 (`tracked.save`) の**先頭 (最初の `await` の前) で履歴を取り出す** (`Autosaver` は `getText()` と `save(text)` を同じ tick で呼ぶので、本文と同じ時点の履歴になる)。本文の保存のあとに履歴を保存し、**履歴の保存失敗は握りつぶす** (本文の保存状態は `saved` のまま)。`#open` (起動・切替・削除後の再オープン) が、本文を読んだ後に `loadHistory` → `parseHistory` → `importHistory`。履歴の読み込み失敗も握りつぶす。
- **テスト**: `history.test.ts` (ハッシュ・保存と復元で Undo/Redo が 1 手ずつ元のストアと一致・各種の不正データ・最近触った順と予算での詰め方・処理量の上限)、`workspaceStorage.test.ts` (Memory / IndexedDB・連動削除・DB バージョン据え置き)、`controller.test.ts` (再起動後の Undo が「更新」だけを取り消す (フォールバックなら 2 画目が消える)・Redo の復元・本文不一致/壊れた履歴/読み込み失敗/保存失敗・プロジェクトごとの履歴)。実装を壊す変異 (ハッシュ照合を外す・保存しない・復元しない・上限を無視・古い側を残すなど) でテストが落ちることを確認済み。
- **割り切り**: ① 本文と履歴は毎回の自動保存で同時に書くので、通常は一致する。一致しなくなるのは、本文だけが別の経路で書き換わったとき (別タブでの同時編集、保存の途中でタブが閉じた) で、その場合は履歴を捨てる (本文は無傷)。② 古い 100 件を超えた操作や、予算に入らない古く触った文字の履歴は保存されない (フォールバック Undo で保存済みの画は取り消せる)。③ 保存のたびに本文全体のハッシュ (`textHash`) を計算する (本文 53MB の極端なケースで約 0.08 秒。本文の JSON 化の約 0.4 秒に比べて小さい)。④ 実機 (Android Chrome の IndexedDB) では未検証。

### Android 実機の確認結果と決定 (経緯)

- **決定**: `webglLoopBlinn` は見送り (上記)。
- **UI の修正点** (優先して直す):
  - [x] ゴミ箱の左側余白が詰まって見える → 他のリスト行と揃えて左パディング 14〜16px 以上 + `safe-area-inset-left`、要素間の余白も確保。
  - [x] ダイアログ (プロジェクト一覧など) が件数依存で縮む → 画面サイズ (PC / タブレット / モバイル) ごとの安定した基準サイズ (固定幅・最小高さ) にし、中身が多いときだけ内部スクロール。
  - [x] 案の名前変更 UI (ストアの `renameVariant` を UI から操作できるようにする)。
- **まだ未確認の項目** (引き続き実機で見てもらう): 描き心地 (Velvet / Rococo / Meteor / Cobalt)、スタイラス優先と手のひら、自動保存の復元 (IndexedDB)、フォントの読み戻し (非 BMP)、ドロワーの safe-area、ガラス効果オン/オフ。不具合の報告は優先して直す。

### Step 5 の実装メモ (すべて完了。SPEC §3.3 を参照)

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
- **操作性の改善 (実機フィードバック)**: ① **ゴースト**: ドラッグ中は元の輪郭 (破線・薄い塗り) と元の中心線を残し、変化量を見比べられる。② **余白からの相対ドラッグ**: 点にも線にも触れていない余白のドラッグは、押した位置ではなく**動かした量だけ**、選択中の頂点 (無ければ線全体) を動かす (指が文字を隠さない)。**頂点の選択はつまみのタップ/ドラッグでのみ**行い (もう一度タップで解除)、余白では別の点が勝手に選ばれない。余白のタップは選択の解除だけ。ポップアップのルーペは意図的に入れない (特許 US8358281B2 回避)。③ **つかむ半径**を約 24px (画面上一定) に拡大。④ 代表点の位置 (添字) はストロークごとにキャッシュし、編集で弧長が変わってもつまみが入れ替わらない。2 本指になったらドラッグを破棄。
- **限界 (割り切り)**: 代表点は生入力点の位置 (平滑化前) に出るので、平滑化が強いと見た目の線との間に少しずれが出ることがある。拡大・回転・複数ストロークの同時移動はない。編集 UI の見た目 (点の大きさ・色) は実機で未確認。

**Step 6 (計画)**: リガチャー (OpenType `liga` / GSUB LookupType 4) 作成機能。詳細は SPEC §3.3.2。

### 既知の限界・未実装 (Step 5 の時点のメモ)
- **自己交差除去は「小さな逆向きループ」だけが対象**。極端な太字 (+30px 以上) をランダムに揺れる線へ適用すると、Schneider フィッティングが鋭角部の近くで新たな小ループを作り、一部が残る (実測: 面積比で最大 8% 程度)。フィッティング後の再チェック・再フィットも試したが、輪郭を許容誤差 (0.8 EM) 以上に動かす (2 EM) ことがあったので外した。やるなら、フィット前後で逆ループの面積が小さいときだけ再フィットする、あるいはフィットを区間ごとに制限する。現実的な変化量 (±10px) では問題なし。
- 完成した輪郭そのものへの一括オフセットは未実装 (幅パラメータ方式のみ)。
- プロジェクトの並べ替え、別タブ同時編集の競合検出も未実装 (Undo/Redo の保持は実装済み)。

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
- **Undo/Redo スタックの IndexedDB 保持 (実装済み。下の「Undo/Redo 履歴の永続化」)**: 当初は同一セッション内のみで、リロード後はフォールバック Undo (保存済みの画を後ろから 1 画ずつ) が代わりだった。いまも、履歴が使えない (本文と不一致・壊れている・無い) ときはフォールバック Undo になる。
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

### 大きなグリフ (﷽・楔形文字・大型の合字) への対応 (完了: 3a 送り幅・紙の範囲、3b キャンバス)
- **送り幅の上限 8000** (`MAX_ADVANCE_WIDTH`)。右ペインの送り幅に、スライダー (0〜8000) と**数値の直接入力** (確定で反映、範囲外は上限へ補正して入力欄へ戻し、空は変えない)。
- **紙の範囲 (frame, `exporter/src/frame.ts`)**: `paperFrame(advanceWidth, strokes, bleed)` = 作業キャンバスの EM 座標の範囲 `{x, y, w, h}`。通常は EM スクエア `0 0 1000 1000` (従来どおり)。**(a) 設定「枠の外にも描く (広い紙)」(`prefs.bleed`、右ペインの表示グループのスイッチ、既定オフ) (b) 送り幅 > 1000 (c) すでに描いた線が枠の外にはみ出している (見えなくならないように)** のいずれかで、**横は送り幅まで伸ばし、上下左右に余白 `BLEED_EM` = 250 EM を足す**。描かれた線は常に含める (+20 EM)。一辺の上限 `MAX_FRAME_EM` = 20000。**縦の基準は 1000 EM = `size` px のまま**なので、線の太さ (px → EM、`canvasPx`) は他の文字と同じ。`contentFrame` = SVG 書き出し用 (余白なし。広げる必要が無ければ EM スクエアのまま)。
- **キャンバス (`canvasView`)**: 紙の CSS サイズは `size × frame.w / 1000` × `size × frame.h / 1000`。guides / xray / edit の SVG の `viewBox` は frame。**入力座標 `toEm` は frame に対応** (紙の内側 = 余白を含む範囲なら描き始められる。枠の外 `y < 0`・`y > 1000`・送り幅の外も描ける。座標はそのまま保存される)。**送り幅のガイド線は、紙が送り幅まで伸びるので、1000 を超えても実際の位置**に引く (以前の「枠の端に寄せて `is-over`」は廃止)。書ける範囲 `[0, 送り幅] × [0, 1000]` の外側 (余白) を薄く塗る (`.paper-bleed`、evenodd)。合字の下絵は、送り幅が 1000 を超えるとき**送り幅いっぱいに等分** (異体字の 1 スロットは横に縮めない)。
- **frame が変わったとき** (送り幅・設定・はみ出した線・文字の切り替え): 表示が fit のとき、または文字・プロジェクト・設定の切り替えのときは、新しい紙全体が収まるよう fit し直す。ズーム中に線を足しただけでは、見ている位置を飛ばさない (パンの範囲だけ補正)。
- **fit (`fitZoomFor`、`view.ts`)**: 紙全体がステージに収まる倍率 (1 を超えない。ステージの大きさ不明なら 1)。**`MIN_ZOOM` を 0.5 → 0.05** (送り幅 8000 の紙も狭い画面に収まる)。パンの範囲は紙の縦横別 (`PaperSize = number | { w, h }`)。fit ボタンは「いまが fit でないとき」に出て、押すと (大きなグリフでは縮小した) fit に戻る。
- **`LayeredCanvas` (Canvas2D)**: `resize(cssSize, dpr, limits, frame)` で frame の縦横比のバッファにし、描画時に `(-frame.x, -frame.y) × scale` だけ平行移動する (frame が既定のときは従来のコードのまま、平行移動なし)。バッファが大きすぎるときは、**面積 (`maxArea`)・一辺 (`MAX_BUFFER_SIDE` = 8192) の上限に収まるよう倍率を落とす** (縦横比は保つ。拡大したときに粗くなるのは割り切り)。`bufferSize` は EM 1000 あたりの長さ、`scale` は px / EM。
- **SVG 書き出し** (`canvasToSvg`): 通常の文字は従来と同じ。送り幅の大きい文字は横を送り幅まで、はみ出した線はそこまで `viewBox` を広げる (width/height は EM あたりの px を保つ)。
- **検証**: 送り幅 6000・枠の外 (y < 0, y > 1000) に線がある .otf を**実物の OTS で受理**。`toEm` が frame を無視する変異でテストが落ちることを確認。
- **割り切り**: 枠の外へ出た線は、ズームイン時のバッファ解像度 (上限あり) に依存して粗くなりうる。余白は固定の 250 EM (これを超えて描いた線は、確定すると紙が広がる)。

### ゼロ幅の文字 (ZWJ など) を含む合字 (オリジナルの絵文字列)
- **ゼロ幅・不可視の文字** (`format/unicode.ts` の `isZeroWidthChar`): U+200B (ZWSP)・U+200C (ZWNJ)・**U+200D (ZWJ)**・U+2060 (WJ)・U+FEFF・U+FE0E / U+FE0F (VS15 / VS16)。`labelFor` は見えないので `ZWJ` のような名前を返す。**`createCanvasForCodePoint` の既定の送り幅が 0** (ほかは 1000)。
- **書き出し (`buildFont`)**: 合字の構成要素 (`project.ligatures` と専用グリフのキー) になっているゼロ幅の文字は、描画 (ストローク) が無くても、**送り幅 0・空の輪郭のグリフとして自動で含め、cmap にも入れる** (警告なし。入れないと cmap に無く、合字の規則が書けない)。`BuiltFont.invisibleGlyphs` に入れたコードポイントを返す。ユーザーが描いた (ストロークのある) グリフがあればそれを使い、送り幅もそのキャンバスの値。合字に使われないゼロ幅の文字は、描画が無ければ従来どおり書き出さない (`no-strokes`)。キャンバスが空・ゴミ箱でも、合字が参照すれば自動の空グリフが入る。足りない構成文字の警告に、ZWJ は出ない (本当に足りない文字だけ)。
- **構成文字数の上限を 8 → 24** (`MAX_LIGATURE_LENGTH`)。**長い合字のグリフ名**: `uni…_uni…` の連結が 63 文字を超えるときは、キーから決まる短い名前 **`liga_XXXXXXXX`** (FNV-1a の 8 桁) にする (同じ入力なら同じ名前)。書き出しではグリフ名の重複を `.1` `.2` で避ける (`uniqueName`)。
- **下絵ガイド・「構成文字の合計に合わせる」**: ゼロ幅の文字は**スロットを取らず**、送り幅の合計では 0 として数える (全部ゼロ幅なら下絵は空)。
- **一覧**: ゼロ幅の文字は `.glyph-char` に `◌`、主表示は `U+200D · ZWJ (ゼロ幅)`。**試し打ち**の表示 (`.trial-view`) に `font-variant-emoji: text` (システムの絵文字フォントより、自作のアウトラインを優先)。
- **検証**: 単体テスト (ZWJ が 0 画のままで警告なし・`traceText` で合字・ZWNJ/ZWSP/VS16 入り・既存グリフへの置換・ユーザーが描いた ZWJ・参照されない ZWJ・24 文字の合字の名前)。**実物の OTS で受理** (家族の絵文字 7 個の合字・ZWNJ/ZWSP/VS16 入り・24 文字の合字・日本語名・ヒンティングの併用)。fontTools で ZWJ 等が送り幅 0 で cmap に入ること、liga の規則 4 件を確認。
- **注意**: ブラウザが ZWJ 付きの絵文字列を表示するとき、システムの絵文字フォント (色付き) が使われることがある。`font-variant-emoji: text` で自作のフォントを優先させているが、環境によっては効かない。確実なのは、試し打ちの下の「文字ごとの解析」の結果 (合字として解析されるか)。

### 文字一覧・ゴミ箱の `.glyph-char` (1 文字用の欄) の崩れの修正
- **現象**: 異体字を追加すると、幅 32px の `.glyph-char` に `辻 VS18` が丸ごと入って崩れた (合字も複数文字で同様)。
- **修正**: `GlyphEntry` に **`mark` (欄に出す 1 文字。通常 = その文字、異体字 = 基底の 1 文字、`.notdef` = ∅、合字 = null)** と **`main` (`.row-main` の主表示。通常 = キー、異体字 = `異体字 · VS18`、合字 = `合字 · より`)** を持たせ、パネルは表示するだけにした (`.glyph-char` は `mark` が null なら作らない)。ゴミ箱も同じ `mark` を使い、全体の名前は `.row-main` の `title` に出す。`.glyph-char` に `overflow: hidden; white-space: nowrap` (極端に横長な ﷽ U+FDFD が隣に被らない)。試し打ちの解析行 (`.check-row .glyph-char`) は `width: auto; min-width: 32px; max-width: 40%` で内容に合わせて伸ばす。
- **テスト**: 一覧・ゴミ箱とも `.glyph-char` が常に 1 文字 (異体字の `VS18` や合字の複数文字・﷽・非 BMP が入らない) を DOM で確認。`GlyphEntry.mark/main` の単体テスト。CSS の契約テスト。

### 補助文 (`.hint`) の左端のずれの修正 (実機で発見)
- **現象**: 詳細設定「フォントの設定」の 3 行 (書き出される名前 / PostScript 名 / ファイル名) が、他の入力欄より左に張り付いていた。同じ崩れが、左ペインの「合字」「異体字」の入力エラー表示にもあった。
- **原因**: `.hint` の余白が `margin: 6px 0 0` (左右 0) で、`.group` や `.liga-body` (どちらも左右のパディングを持たない) の直下に置かれていた。
- **修正**: `.hint` に左右 `var(--row-pad-x)` の余白と `color: var(--text-sub)` を付けた (`.summary` / `.field` と左端がそろう)。すでに左右の余白を持つ `.pane-tools` の中では `margin-inline: 0` で打ち消す (二重にしない。現状 `.pane-tools` 内に `.hint` は無いが、将来の置き場所の保険)。**新しい補助文は、左右の余白を持たない入れ物 (`.group` / `.liga-body`) の直下に置くか、`.pane-tools` に置く**。契約テスト (`styles.test.ts`) と、`.hint` の置き場所の構造テスト (`app.test.ts`) あり。

### プロジェクト・フォント設定 (フォーマット 1.3.0)
- **データ**: `Project.metadata.font?: FontSettings` (`format/src/fontSettings.ts`)。**作業用のプロジェクト名 (`metadata.title`、プロジェクト一覧の正) とは別**に、書き出す .otf の `familyName` / `postScriptName` / `styleName` (既定 Regular) / `weightClass` (1〜1000、既定 **400**。`opentype.js` の既定 500 は使わない) / `version` (既定 `Version 0.1`) / `vendorId` (印字可能な ASCII 1〜4 文字、書き出しで空白詰め) / `designer` / `copyright` / `license` / `licenseUrl` / `fileName` を持つ。すべて任意。未設定の項目は書き出し側が既定を使う (ファミリー名 = プロジェクト名、PostScript 名 = `ファミリー名-スタイル` から自動、ファイル名 = PostScript 名)。フォーマット **1.3.0** (1.0〜1.2 は版が繰り上がるだけ)。
- **検証・保存**: `sanitizeFontSettings` が文字列を trim し、空・未知のキーを捨て、不正な値 (5 文字以上/非 ASCII のベンダー ID、小数・範囲外のウェイト、文字列でない値、2000 文字超) を警告つきで捨てる (読み込み自体は成功)。`ProjectStore.setFontSettings(patch)`: 空文字/undefined = 設定から外す、**不正な値を渡した項目は変更を無視して以前の値を保つ** (実装初期は、不正値で以前の有効な値まで消えていた。UI テストで発見して修正。回帰テストあり)。履歴 (Undo) には載せない。
- **書き出しへの反映** (`exporter/src/projectFont.ts` の `resolveProjectFont` に集約。書き出し・試し打ち・設定画面の「書き出される名前」・ファイル名がすべて同じ関数を通る): 名前 (英語名は ASCII、日本語の名前は name テーブルの `ja` レコード)、ウェイト (`usWeightClass`。700 以上は `fsSelection` の BOLD も自動)、バージョン、ベンダー ID (`achVendID`)、作者・著作権・ライセンスは **`en` に原文のまま、非 ASCII を含めば `ja` にも** (実物の OTS で、UTF-16 の name レコードに日本語を書いても受理されることを確認。Mac プラットフォームの MacRoman に表せない文字のレコードは opentype.js が省く)、ライセンス URL (name ID 14)。出力ファイル名 (`resolveOutputFileName`): `\ / : * ? " < > |` と制御文字を除き、前後の空白・ドットを落とし (`../` を無効化)、`.otf` を付け直す。日本語のファイル名は可。100 文字まで。
- **UI** (新しいモーダルや主画面のボタンは増やさず、既存の詳細設定モーダルに「フォントの設定」グループ): ファミリー名 / スタイル / ウェイト (100〜900 の定型 `select`) / PostScript 名 / 出力ファイル名 / バージョン / ベンダー ID (maxlength 4) / 作者 / 著作権 / ライセンス (**SIL OFL 1.1・MIT の定型ボタン**で本文と URL を入れる) / ライセンスの URL。**確定 (`change`) で保存**し、**入力中は「書き出される名前 (英語)」「PostScript 名 (半角英数字)」「ファイル名」をその場で更新**して、日本語がどう ASCII に整えられるかを見せる。不正なベンダー ID はトーストで知らせて入力欄を保存済みの値へ戻す。プロジェクトを切り替えると、そのプロジェクトの値が入る。
- **検証**: 全項目 (日本語の作者・著作権つき) を設定した .otf を**実物の OTS**で確認済み (受理。`usWeightClass`・`achVendID`・名前を fontTools で確認)。

### 日本語のプロジェクト名で「Invalid font data in ArrayBuffer.」になる不具合の修正 (OTS)
- **現象 (Android 実機)**: プロジェクト名が日本語 (`プロジェクト32`) のとき、試し打ち・「読み戻して確認」が `Invalid font data in ArrayBuffer.` になる。半角英字 (`Test`) なら正常。
- **原因 (実物の OTS で再現・確定)**: `opentype.js` は PostScript 名の既定を `(familyName + styleName)` の空白除去だけで作るので、日本語がそのまま **CFF の Name INDEX** に入り、Chrome の OTS が `CFF : Failed to parse Name INDEX data` で拒否する。
- **修正** (`exporter/src/fontNames.ts`, `buildFont` に統合):
  - **PostScript 名** (`sanitizePostScriptName`): 印字可能な ASCII (33〜126) から禁止記号 `[](){}<>/%` と空白を除き、63 文字まで。**英数字が 1 つも残らなければ** (空・記号だけ・`手書き体-標準` から `-` だけが残る等) `RhizochromaFont` へフォールバック。
  - **英語名** (`asciiName` / `resolveFontNames`): 印字可能な ASCII だけ。**英字を 1 つ以上含まなければ**フォールバック `Rhizochroma Font` (`プロジェクト32` から `32` だけが残る断片を使わない)。63 文字まで。PostScript 名の既定は `Family-Style` (`Font2-Regular` のように空白なし)。
  - **日本語のファミリー名は捨てない**: `name` テーブルの日本語 (ja, Windows LCID 1041) レコードとして `fontFamily` / `fullName` に書く (windows / unicode プラットフォーム。mac は英語名のみ)。
  - `FontBuildOptions` に `postScriptName` を追加 (指定しても必ず ASCII に整える)。
- **検証**: 単体テスト (`fontNames.test.ts`) は、悪い名前 9 種で **.otf のバイナリから CFF の Name INDEX を直接読んで**、有効な PostScript 名であることを確認する。加えて、**実物の OTS** で検証した (修正前は日本語・混在名が拒否、修正後は 8/8 受理。**合字 (GSUB)・非 BMP・ヒンティング入りのフォントも受理される**ことも確認)。OTS を手元で回す方法: `pip install opentype-sanitizer fonttools --break-system-packages` →  `import ots; ots.sanitize(in, out, capture_output=True, check=True)` (拒否されると例外にエラー文が入る)。**書き出しを変えたら、OTS で検証すること** (Chrome は厳格で、opentype.js の出力をそのまま通すとは限らない)。

### 囲み文字 (自己交差する一筆書き) の後半が消えるバグの修正 (`removeInvertedLoops`)
- **現象**: Cobalt ペンで「縦線 → 左下へ回る → 最初の線と交差して右へ抜ける」小さな囲み文字を描くと、`rawPoints` は右 (X = 602) まで正常なのに、確定時の `cachedOutline` は X = 549 より右の後半が丸ごと消えた (実測: 98 頂点中 68 頂点・約 154×125 EM)。
- **原因**: `removeInvertedLoops` が「`signedArea(loop)` が全体と逆符号で面積比 ≤ 0.1」だけで切り落としていた。交差する囲み文字では、交点から先のループに外周 (負の面積) と結び目の穴 (正の面積) が両方入って**符号付き面積が相殺**し、見かけの面積比が 6.2% になって「小さな逆ループ」と誤判定された。
- **修正** (`weightMorph.ts`): 面積比に加えて、次の**すべて**を満たす局所的な小ループだけを切る (`LoopLimits`): ① 頂点数 ≤ max(4, 全体の 25%)、② 周長 ≤ 全体の 15% (面積が相殺しても周長はごまかせない)、③ 外接矩形の長い辺 ≤ `maxSize` (パイプラインが**最大線幅 × 4** (`LOOP_SIZE_PER_WIDTH`) を `simplifyOutline` の `maxLoopSize` 経由で渡す)、④ ループ自身が自己交差しない単純ループ (500 頂点以下のものだけ調べ、それより大きいものは残す)。ガードの定数は `removeInvertedLoops(poly, maxIterations, maxAreaRatio, limits)` の第 4 引数で変えられる。
- **回帰テスト** (`knotRegression.test.ts`): 実機を再現する囲み文字の軌跡 (弧の半径・線幅・出口の角度・尾の長さを振った **360 通り**) で、簡略化後の輪郭の X の最大値が元の輪郭と 3 EM 以内であること (修正前は 33 通りで最大 約 155 EM 欠けた。ガードを無効にする変異を入れるとテストが落ちることを確認済み)。各ガードの単体テスト (小さな裏返りは従来どおり除かれる / 頂点数・周長・大きさ・面積比の各上限で残る)。

### 実機の「謎の線」のバグ修正 (実データのダンプ解析より)
- **`fitting.ts` の制御点暴走**: 急な折り返し・微小な弦長 (実データ: 弦長 約 11 EM の区間) で `generateBezier` の連立方程式がほぼ特異になり、ハンドル長 (alpha) が発散して制御点が弦長の約 50 倍・画面外 (x = 1228) まで飛んでいた。誤差のチェックは標本点でしか測らないのですり抜けた。**修正**: 非有限・負・弦長の 2 倍 (`MAX_HANDLE_RATIO`) を超える解は棄却して Wu/Barsky の弦長/3 へ落とす (誤差が大きければ呼び出し側が分割する)。回帰テスト: 急な折り返しと微小な歩幅を混ぜた閉じた多角形 400 + 200 件のファジングで、全ての C のハンドルが弦長の 2 倍以内・制御点が外接矩形から大きくはみ出さないこと (**修正前のコードでは失敗することを確認済み**)。
- **`sketchEdit.ts` のワープと重複点**: 新しい軌跡の始点・終点が元の線から 155.96 / 91.44 EM も離れていても、無理につないでいた。結合境界に同一座標・同一時刻の重複点 (`dist = 0, dt = 0`) もできていた (原因は、軌跡の最後の点が pointermove と pointerup で重複することなど)。**修正**: ① 始点・終点と元の線の最近傍点との距離が `max(48, baseWidth × 2.5)` px 相当 (`sketchSnapDistance`) を超えたら `too-far` で拒否、② 置き換える区間が 6 px 相当 (`sketchMinSpan`) 未満なら `same-spot` で拒否、③ 結合後の全点列から、直前の点との距離が 0.05 EM 未満の点を除き (`dedupeRawPoints`)、時刻を厳密に単調増加 (進まなければ +1 ms) にそろえる。`trySketchEdit` が理由つきの結果を返し、`sketchEdit` は従来どおり null を返すラッパ。コントローラの `sketchFailureReason` で、トーストが理由 (離れすぎ / 同じ場所 / 短すぎ) を伝える。

### Step 6 の進め方 (小さな PR に分ける)
- [x] **6-1 フォーマット 1.2.0 + 自動移行**: 合字の専用グリフのキー `liga:U+0066+U+0069` (構成文字は 2〜24 個の Unicode スカラ値、正規形のみ。当初は 2〜8 個で、ZWJ 絵文字列のために 24 に拡張)、`Project.ligatures?: LigatureRule[]` (`{ sequence, target }`。target は専用グリフのキーか、既存の Unicode グリフのキー。例 `{ sequence: [0x3088, 0x308a], target: 'U+309F' }`)。専用グリフのキャンバスは `unicode: null`、グリフ名は `uni3088_uni308A` のように構成文字のグリフ名を `_` でつなぐ。**旧 1.0.x / 1.1.x は ligatures 無しのまま読め、版を 1.2.0 へ繰り上げる (新しい版は保つ)**。検証: 不正な規則 (構成文字が不正・対象のグリフが無い・対象が `.notdef` や別の合字・同じ構成文字の重複) は警告つきで捨て、専用グリフがあるのに規則が無ければ補う。空の ligatures は持たない。既存の書き出し (`parseGlyphKey` が null のキーを読み飛ばす) は専用グリフを含んでも壊れない (テスト済み)。
- [x] **6-2 書き出し (完了)**: `buildFont` が `font.substitution.add('liga', { sub, by }, script)` で GSUB LookupType 4 を作る。
  - 専用グリフ (`liga:…`) は **unicode なし**のグリフ (cmap に入らない)、グリフ名は `uni3088_uni308A` / `u20BB7_uni3042` 形式 (キャンバスのグリフ名が不正・重複なら作り直す)。既存 Unicode グリフへの置換は、その文字のグリフ番号へ。
  - 規則 = `project.ligatures` + 規則の無い専用グリフ (保険で補う)。**最長一致**: 構成文字の数が多い順 (同数は構成文字のコードポイント順) に登録する。同じ先頭グリフの集合は登録順に走査され、最初に一致したものが使われるため (並べ替えを外すとテストが落ちることを変異で確認済み)。
  - スクリプトは既定で **DFLT / latn / kana / hani** (`ligatureScripts` で変更可)。`opentype.js` はスクリプトごとに feature / lookup を作る (ファイルは少し大きくなる)。
  - **書き出せない規則はスキップして警告** (`BuiltFont.warnings`): 構成文字のグリフが未作成・空 (`includeEmpty` なら空でも可)、置換先のグリフが無い (未作成・空・ゴミ箱)。`BuiltFont.ligatures` は書き出した規則 (最長一致の順)。
  - **UI**: `ctrl.exportOtf()` が `{ buffer, ligatureCount, warnings }` を返し、書き出しのトーストに合字の件数と警告、「読み戻して確認」に警告の全文を出す。
  - **検証の注意**: `opentype.js` 自身の `stringToGlyphs` は、ラテン文字など一部のスクリプトにしか `liga` を適用しない (かな・非 BMP には適用しない)。そのため、かな・非 BMP のテストは、OpenType の規則 (先頭グリフごとの集合を登録順に走査して最初の一致を採用) を実装したテスト内の `shape()` で検証し、ラテン文字では `stringToGlyphs` の実シェーパーとも一致することを確認している。実ブラウザの HarfBuzz は全スクリプトに適用する (実機での確認をお願いしたい)。
- [x] **6-3 スタジオ UI (完了)**:
  - **ストア**: `addLigature(sequence, targetCp?)` (専用グリフ `liga:…` を作る / 既存の Unicode グリフを置換先にする。同じ構成文字は `exists` で既存を返し、ゴミ箱なら戻す)、`removeLigature(sequence)` (規則を外す。専用グリフはゴミ箱へ、既存グリフへの置換は規則だけ)。ゴミ箱から復元すると規則も戻り、完全削除すると規則も外れる。Undo 履歴には載せない (文字の追加と同じ)。
  - **左ペイン**: ゴミ箱と同じ開閉セクション「合字」(新しいモーダルや箱を増やさない)。構成文字 (2〜24 文字) と、省略可の置換先 (既存の 1 文字) → 追加 → そのグリフが開く。一覧の行で開く / 外す。文字一覧では専用グリフを「合字」と表示 (以前は `unicode === null` を `.notdef` 扱いしていたのを `kind` で判定するように修正)、ヘッダーも「より  合字」。
  - **下絵ガイド**: いま開いているグリフが合字の専用グリフ、または合字の置換先 (例: より → ゟ のゟ) なら、構成する各文字の採用中の描画を、スロット (幅 1000 ÷ 文字数) へ**横に縮めて**薄く並べる (スロットの境目は破線)。書き出しには含まれない。構成文字が未作成なら空のスロット。`ctrl.underlay()` が供給し、`canvasView` の guides 層に描く。
  - **限界**: 下絵は横圧縮 (縦はそのまま) の目安で、実際の字形の見た目と一致するわけではない。送り幅 (advanceWidth) の初期値は 1 em で、調整 UI は 6-4。
- [x] **6-4a 送り幅 (advanceWidth) の調整 UI (完了)**: ストア `setAdvanceWidth(key, w)` (整数に丸め 0〜`MAX_ADVANCE_WIDTH` = 4000 に収める。Undo 履歴には載せない)、右ペインに「送り幅」グループ (スライダー 0〜3000、通常の文字も合字も)。**合字 (専用グリフ・置換先) では「構成文字の合計に合わせる」ボタン**が出る (`suggestedAdvance()` = 構成文字の送り幅の合計、未作成の文字は 1 em)。キャンバスに**右端ガイド線** (破線 + 「送り幅 N」) を出し、EM の枠と同じ「ガイド」の表示切替に従う。1000 を超えるときは枠の右端に寄せ (点線 + 「枠の外」)。`.otf` へは従来どおり `canvas.advanceWidth` が反映される (読み戻しテスト済み)。作業パネルのスライダーは「ペン 2 本 + 送り幅」で、ペンの詳細係数は出さない (SPEC §5.3) を保つ。
- [x] **文字コード入力 (完了)**: `parseGlyphInput` (`unicode.ts`)。文字追加欄・合字の入力で、`U+3042` / `u+10ffff` / `0x20BB7` (接頭辞は大文字小文字不問)、複数 (空白・`,`・`;`・`、` 区切り、区切り無しで連続も可)、範囲 `U+3041..U+3043` (後ろの接頭辞は省略可、展開は 4096 件まで) を認識する。通常の文字と混在できる。**表記として終わらないもの** (単独の `U` や `0`、`U+`、`0x`、直後が英数字の `0xdog` / `U+3042x`) は文字そのもの。単独サロゲート (`U+D800..U+DFFF`) と `U+10FFFF` 超えは `invalid` に表記のまま返す (範囲の内側のサロゲートは読み飛ばす)。表記を含まない入力は従来の `splitScalars` と同じ結果。
- [x] **6-4b 試し打ちプレビュー (完了)**: 詳細設定の「書き出しと保存」の「読み戻して確認」の下に、試し打ち欄 (入力 + 表示 + 文字ごとの解析)。入力は `parseGlyphInput` を通すのでコードポイント表記 (`U+3042`、`0x20BB7`、範囲) も使える (無効な値は無視して一覧する)。**表示**は、いま書き出すフォントを `FontFace` で読み込んで描く (入力から 250ms 後、`font-feature-settings: 'liga'`)。**解析**は、同じバッファを `exporter` の純関数 `traceText(buffer, text, script)` で読み戻し、文字ごとに「対応 / 合字 / 未登録 (.notdef)」とグリフ名を示す。**解析を別に持つ理由**: 未登録の文字はブラウザがシステムのフォールバックフォントで描くので、描画だけでは `.notdef` に気づけない。また `opentype.js` の `stringToGlyphs` はかな等に liga を適用しないため、`traceText` は OpenType の規則 (先頭グリフごとの集合を登録順に走査して最初の一致を採用) を自前で実装している。書き出せなかった合字の警告も併せて表示する。`FontFace` が無い環境 (テスト) では、表示できない旨を出し、解析だけ出す。
- [ ] **6-5 異体字 (IVS / SVS, cmap Format 14)**: 設計は SPEC §3.3.3。
  - [x] **6-5a フォーマット 1.4.0 (完了)**: キャンバスのキー `vs:U+8FBB+U+E0101` (基底 + 選択子の**正規形のみ**)、`unicode: null`、グリフ名 `uni8FBB_uE0101` (基底と選択子のグリフ名を `_` でつなぐ。SVS は `uni8FBB_uniFE00`)、ラベル `辻 VS18`。選択子は SVS (`U+FE00..U+FE0F` = VS1〜16)・IVS (`U+E0100..U+E01EF` = VS17〜256) のみ。基底は Unicode スカラ値で、**選択子自身・単独サロゲートは不可**。`unicode.ts`: `variationSelectorKind` / `variationSelectorNumber` / `variationSelectorFromNumber` / `isVariationSequence` / `variationKey` / `parseVariationKey` / `variationGlyphName` / `variationLabel`。`schema.ts`: `createVariationCanvas(base, selector, variantId)` (送り幅 1 em)。キー自体が対応を表すので、合字のような規則の配列は持たない。検証: `unicode` が入っている・キーが不正な `vs:` キャンバスは拒否、グリフ名・ラベルが無ければキーから補う。**1.0〜1.3 は版が 1.4.0 に繰り上がるだけ**。既存の書き出しは `vs:` を `invalid-key` で読み飛ばして壊れない (テスト済み)。スタジオの一覧は `kind: 'variation'` (文字一覧では「異体字」、ヘッダーは「辻 VS18  異体字」)。
  - [x] **6-5b UI (完了)**:
    - **ストア**: `addVariation(base, selector)` (専用グリフ `vs:…` を作る。送り幅の既定は**基底文字の送り幅**、基底が無ければ 1 em。同じ組は `exists` で既存を返し、ゴミ箱なら戻す。不正な組は `invalid`)、`removeVariation(base, selector)` (ゴミ箱へ。ストロークは残り、復元できる)。規則の配列は持たない (`ligatures` に影響しない)。履歴 (Undo) には載せない。
    - **コントローラ**: `addVariation(baseText, selectorText)`。**選択子は VS 番号 (`18` / `VS18` / `vs 18`、1〜256)・コードポイント (`U+E0101` / `0xE0101`)・選択子の文字そのもの**のどれでも可。**番号の対応: VS1〜VS16 = U+FE00〜U+FE0F (SVS)、VS17〜VS256 = U+E0100〜U+E01EF (IVS)。つまり VS17 = U+E0100、U+E0101 = VS18** (実装・テストで取り違えやすい)。基底は 1 文字 (コードポイント表記可)。結果は `bad-base` / `bad-selector` / `invalid` (基底が選択子) / `exists` / ok。`variationEntries()` (基底・選択子の順、`SVS`/`IVS`・画数つき、ゴミ箱は除く)。`underlay()` は異体字では**基底文字を 1 スロット (横に縮めない) で**返す。`suggestedAdvance()` は異体字では基底文字の送り幅。
    - **左ペイン**: 合字と同じ開閉セクション「異体字」(基底文字の入力 + 選択子の入力 → 追加。一覧の行で開く / 外す)。文字一覧では「異体字」と表示、ヘッダーは「辻 VS18  異体字」。右ペインの送り幅の「合わせる」ボタンは異体字では「基底文字の送り幅に合わせる」。
  - [x] **6-5c 書き出し (完了)**: `exporter/src/cmapFormat14.ts` の `appendCmapFormat14(buffer, mappings)`。
    - **手順**: sfnt のテーブルディレクトリを読み、cmap に encoding record `(0, 5)` を (platform, encoding) の昇順の位置へ差し込む。**ヘッダーが 8 バイト伸びるので既存の record の offset を +8** (Format 4 / 12 のサブテーブルは内部に絶対位置を持たないので、バイト列はそのまま動かせる)。Format 14 のサブテーブル (Default UVS なし、選択子ごとに Non-Default UVS、基底の昇順) を cmap の末尾に置く。cmap の長さが変わるので、**ファイルを組み直し** (元のテーブルの並びを保つ)、全テーブルの checkSum と `head.checkSumAdjustment` (= 0xB1B0AFBA − 全体の和) を計算し直す。異体字が無ければ入力をそのまま返す。(0,5) が既にある・cmap が無い・壊れた sfnt は例外。
    - **`buildFont`**: 異体字のキャンバス (`vs:…`) を、unicode なしのグリフ (グリフ名 `uni8FBB_uE0101`。キャンバスの名前が不正・重複なら作り直す) として追加し、`BuiltFont.variations` (`{ base, selector, glyph }`) に集める。ゴミ箱・描画なしは書き出さない (`includeEmpty` なら描画なしも)。**基底の文字のグリフが無いときは警告** (`variation-base-missing`: 基底ごとブラウザが別フォントへ切り替えるので、異体字は使われない。組自体は書き出す)。
    - **書き出しの入口は `BuiltFont.toArrayBuffer()` / `buildFontBuffer()`** (Format 14 つき)。**`built.font.toArrayBuffer()` は opentype.js の出力そのままで、異体字を含まない** (これまでの呼び出しは合字だけなので互換)。スタジオの `exportOtf` は `toArrayBuffer()` を使い、`variationCount` を返す (書き出しのトーストに「異体字 N 件」)。
    - **試し打ち**: `traceText` が基底 + 選択子を `kind: 'variation'` (表示「異体字」) として解析する。組の無い選択子は無視して基底のグリフ (`char`)、未登録の基底は `.notdef`。入力にコードポイント表記 (`辻U+E0101`) が使える。
    - **検証 (実施済み)**: ① バイト列の単体テスト (手計算との照合、昇順・重複の扱い、範囲外は例外)。② **独立した小さなリーダー** (opentype.js を介さない) で、cmap の record の並び・既存の Format 4/12 が 1 バイトも変わらないこと・ディレクトリの境界/重なり/4 バイト整列・cmap 以外のテーブルが同一・各 checkSum と全体の和 = 0xB1B0AFBA。③ opentype.js で読み戻し (`varSelectorList[選択子].nonDefaultUVS.uvsMappings[基底].glyphID`、`stringToGlyphs`)。④ **実物の OTS で受理**、fontTools の `checkChecksums=2` で合格 (合字 4 スクリプト + 異体字 5 組 + 非 BMP + ヒンティング + 日本語名 + フォント設定を併用した .otf)。⑤ **変異テスト**: `head.checkSumAdjustment` を書かない / 既存 record の offset を +8 しない、のどちらでもテストが落ちる。
    - **opentype.js の注意**: 読み戻しの構造は `font.tables.cmap.varSelectorList[選択子コードポイント].nonDefaultUVS.uvsMappings[基底コードポイント] = { unicodeValue, glyphID }`。シェーパー (`stringToGlyphs`) は異体字シーケンスを適用する (liga はかな等に適用しないのと対照的)。
- [x] (余力) Undo/Redo 履歴の IndexedDB 永続化 (`history:<projectId>`)。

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
