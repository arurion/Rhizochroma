<p align="center">
  <img src="apps/studio/public/icon.svg" width="112" height="112" alt="Rhizochroma のロゴ (R の字形に、青い払いとピンクの終点)">
</p>

# Rhizochroma

手書きフォント制作のための、非破壊・速度連動型のベクター輪郭エンジンと Web スタジオ。

**スタジオを開く: https://arurion.github.io/Rhizochroma/** (インストール不要。スマートフォン・タブレット・PC のブラウザで動きます)

> *"Rhizochroma: velvet paradox in kaleidoscope mirage, as meteor echoes orbit a deep cobalt catacomb, to illuminate hushed ember, rococo tempo, bronze memory; comet halo and utopian intuition unite a serendipity."*

**Official Full Technical Name**

`Reproeuorthoschediemendomonogrammapunctodeletometataxorecalculopanpachymorphosemiautohintoschneiderocubicbezieraptostabilovarikinesimediovelobarodynamotraceabilitizementette`

上の詩は、この正式名称(173文字)の**完全なアナグラム**です(文字の種類と個数が一致します。スクリプトで検証済み)。ブラシプリセット名 `Velvet` / `Meteor` / `Rococo` / `Cobalt` も、この詩に由来します。

## 概要

Rhizochroma は、**手書きフォント制作**を主軸に、イラストの線画にも使える、**非破壊・速度連動型のベクター輪郭エンジン**と Web スタジオです。描いた線を、常に閉じたベクター輪郭として保ち、OpenType フォント (`.otf`) や SVG として書き出せます。

## 主要機能

- **描く**: 4 つのペン (Velvet 毛筆 / Rococo 払い筆 / Meteor ペン / Cobalt 鉛筆)。描く速さで太さが変わり、手ブレ補正・詳細な係数の調整・マイプリセットの保存ができます。指・マウス・スタイラスに対応し、スタイラス優先・2 本指のピンチとパン・2 本指タップで元に戻す、に対応します。
- **直す**: 書き順を保ったまま、1 画だけの削除・順序変更・太さの後付け再計算。**部分修正** (区間だけ描き直す)・**形を整える** (つまみで曲げる・線ごと動かす。ドラッグ中は拡大プレビュー窓で手元を確認)・太字/細字の案の自動作成。Undo/Redo は文字・案ごとに独立し、履歴も保存されます。
- **文字**: Unicode スカラ値 (非 BMP を含む)・`.notdef`・**合字** (`liga`。ZWJ を含む絵文字列も)・**異体字** (IVS・SVS)・送り幅の調整と広い紙 (﷽ のような横長のグリフ)・試し打ち。
- **管理**: 1 つの文字に複数の描画案 (採用中の案だけを書き出し)・ゴミ箱 (2 段階削除)・複数プロジェクト・自動保存 (ブラウザ内の IndexedDB)・プロジェクトの JSON での保存と読み込み。
- **書き出し**: OpenType (`.otf`、CFF アウトライン)・SVG・プロジェクト JSON。書き出したフォントの読み戻し確認と、フォント名・作者・ウェイトなどの設定。TrueType (`.ttf`) は未対応です。
- **使いやすさ**: アプリ内の**操作ヘルプ** (詳細設定の見出しのボタン、または `?` キー)・ホーム画面に追加できる PWA (オフライン動作はしません)。

## 設計の特徴

- **閉じたベクター輪郭が第一級出力**: ピクセルの塗り重ねではなく、常に一周閉じたパス(`M … Z`)を生成します。OpenType と SVG への出力に必須の形です。
- **非破壊・書き順保持**: すべてのストロークを「書いた順の配列」+「生の入力座標列 (`rawPoints`)」+「適用設定 (`options`)」で保持します。過去の任意の 1 画だけの削除、順序変更、太さや手ブレ補正の後付け再計算ができます。
- **Unicode スカラ値・非 BMP 完全準拠**: サロゲートペアを分裂させず、`U+10000`〜`U+10FFFF` と `.notdef` を扱います。
- **形式的検証に裏打ちされた不変条件**: [`SPEC.md`](./SPEC.md) 第 6 章の Lean 4 モデルで証明された不変条件(閉パス、線幅の正値・上限、ID 一意性、非破壊削除、位置復元 Undo など)を、TypeScript 実装とテストでも守ります。
- **クリーンルーム実装**: 仕様書の数学・幾何アルゴリズム、標準的な CG 技術、存続期間満了済みの公知技術のみで書いています。

## ブラシプリセット

| プリセット | 性格 |
| --- | --- |
| **Velvet** | 筆ペン的 (Brush)。遅いと太く、速いと細い。余弦 EWMA による自然な丸め抜き |
| **Rococo** | 尖り抜き Brush。Velvet の幅に、速く払ったときだけ効く終端抜きを加える (確定時に適用) |
| **Meteor** | G ペン的 (Pen)。速いと太い。減衰は即応、増加は緩やかな非対称べき乗 EWMA |
| **Cobalt** | 鉛筆・製図的 (Pencil)。一定幅 |

標準の 4 プリセットは削除・上書きできません。詳細な係数を編集して、名前を付けた**カスタムペンプリセット**として保存・上書き・削除・呼び出しできます(LocalStorage に保存し、プロジェクトファイルへの同梱にも対応)。係数は実機 (Android) の描き心地テストで確定した値です。速度や最小距離は画面の実ピクセル基準で評価するため、縮小表示でも描き心地が変わりません。

## リポジトリ構成

```text
packages/core      依存ゼロの純粋な輪郭計算エンジン (ブラウザ/Node 非依存)
packages/format    非破壊プロジェクトデータ・履歴管理・ペンプリセット
packages/exporter  Canvas2D / SVG / OpenType (.otf) 出力
apps/studio        Vite + TypeScript の Web スタジオ (Tinted Glass UI)
```

## 開発状況

| Step | 内容 | 状態 |
| --- | --- | --- |
| 1 | モノレポ土台 + `core`: 入力フィルタ / ダイナミクス / Catmull-Rom 共線ガード / 閉パス輪郭 | 完了 |
| 2 | `core` の確定調整 (実機の描き心地反映、px 基準) + `format`: Unicode / スキーマ / 書き順保持ストア / 位置復元 Undo / ペンプリセット保存 | 完了 |
| 3 | `core/fitting` (Schneider) + `exporter` (SVG, Canvas2D, OpenType・非BMP の cmap format 12) | 完了 |
| 4 | `studio`: Tinted Glass 方針の UI + GitHub Pages 公開 (複数プロジェクト・案・ゴミ箱・Undo/Redo・自動保存) | 完了 |
| 5 | 拡張: `weightMorph` (太字/細字の案) / `hinting` (既定オフ) / `sketchEdit` (部分修正) / パスの平行移動・中心線の頂点移動 (短い線でも反対の端は動かない・ドラッグ中は拡大プレビュー窓で手元を確認できる)。`webglLoopBlinn` は見送り | 完了 |
| 6 | OpenType 拡張: 合字 (`liga`、ZWJ を含む絵文字列も) / 異体字 (IVS・SVS、cmap Format 14) / 送り幅・試し打ち / フォント設定 (名前・メタデータ・ウェイト) / 大きなグリフ (﷽ など) | 完了 |
| 仕上げ (v1.0) | 公式ロゴ・PWA アイコン / 操作ヘルプ / ドキュメントの整理 | 完了 |

作業の引き継ぎ情報は [`docs/HANDOFF.md`](./docs/HANDOFF.md) にあります。

## 試す

`main` に反映されるたびに、スタジオが GitHub Pages へ公開されます (`.github/workflows/pages.yml`)。

**https://arurion.github.io/Rhizochroma/**

スマートフォン・タブレットのブラウザで開けます。文字を追加して、指・マウス・スタイラスで描き、書き順の確認やフォント (`.otf`) の書き出しまでできます。作業内容はブラウザ内 (IndexedDB) に自動保存されます。

操作のしかたは、アプリ内の「操作ヘルプ」にまとめています (右ペインの「詳細設定」の見出しのボタン、または PC の `?` キー)。

## 開発

Node.js 20 以上が必要です。

```bash
npm install
npm run check   # 型チェック + テスト
npm run dev     # スタジオを開発サーバーで起動
npm run build   # 本番ビルド (apps/studio/dist)
```

テストと型チェックは GitHub Actions (`.github/workflows/ci.yml`) でも毎回走ります。**手元に PC がなくても、PR のチェック結果で動作を確認できます。** スタジオは `main` へのマージのたびに GitHub Pages (https://arurion.github.io/Rhizochroma/) へ公開されるので、スマートフォン/タブレットの実機でそのまま試せます。引き継ぎと現在の状態は `docs/HANDOFF.md`、仕様は `SPEC.md` を参照してください。

## ライセンス

[MIT](./LICENSE)
