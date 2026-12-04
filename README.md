# Rhizochroma

> *"Rhizochroma: velvet paradox in kaleidoscope mirage, as meteor echoes orbit a deep cobalt catacomb, to illuminate hushed ember, rococo tempo, bronze memory; comet halo and utopian intuition unite a serendipity."*

**Official Full Technical Name**

`Reproeuorthoschediemendomonogrammapunctodeletometataxorecalculopanpachymorphosemiautohintoschneiderocubicbezieraptostabilovarikinesimediovelobarodynamotraceabilitizementette`

上の詩は、この正式名称(173文字)の**完全なアナグラム**です(文字の種類と個数が一致します。スクリプトで検証済み)。ブラシプリセット名 `Velvet` / `Meteor` / `Rococo` / `Cobalt` も、この詩に由来します。

## 概要

Rhizochroma は、**手書きフォント制作**を主軸に、イラストの線画にも使える、**非破壊・速度連動型のベクター輪郭エンジン**と Web スタジオです。

- **閉じたベクター輪郭が第一級出力**: ピクセルの塗り重ねではなく、常に一周閉じたパス(`M … Z`)を生成します。`.otf` / `.ttf` と SVG への出力に必須の形です。
- **非破壊・書き順保持**: すべてのストロークを「書いた順の配列」+「生の入力座標列 (`rawPoints`)」+「適用設定 (`options`)」で保持します。過去の任意の1画だけの削除、順序変更、太さや手ブレ補正の後付け再計算ができます。
- **Unicode スカラ値・非BMP完全準拠**: サロゲートペアを分裂させず、`U+10000`〜`U+10FFFF` と `.notdef` を扱います。
- **形式的検証に裏打ちされた不変条件**: [`SPEC.md`](./SPEC.md) 第6章の Lean 4 モデルで証明された不変条件(閉パス、線幅の正値・上限、ID 一意性、非破壊削除、位置復元 Undo など)を、TypeScript 実装とテストでも守ります。
- **クリーンルーム実装**: 仕様書の数学・幾何アルゴリズム、標準的な CG 技術、存続期間満了済みの公知技術のみで書いています。

## ブラシプリセット

| プリセット | 性格 |
| --- | --- |
| **Velvet** | 筆ペン的。遅いと太く、速いと細い。始点・終点テーパー付き |
| **Meteor** | G ペン的。速いと太い。減衰は即応、増加は緩やか |
| **Rococo** | 停止溜め(Dwell)と、強めの入り・抜き |
| **Cobalt** | 一定幅 (均一線) |

## リポジトリ構成

```text
packages/core      依存ゼロの純粋な輪郭計算エンジン (ブラウザ/Node 非依存)
packages/format    非破壊プロジェクトデータ・履歴管理      (Step 2)
packages/exporter  Canvas2D / SVG / opentype.js 出力        (Step 3)
apps/studio        Vite + TypeScript の Web スタジオ        (Step 4)
```

## 開発状況

| Step | 内容 | 状態 |
| --- | --- | --- |
| 1 | モノレポ土台 + `core`: 入力フィルタ / ダイナミクス / Catmull-Rom 共線ガード / 閉パス輪郭 | 実装済み (PR) |
| 2 | `format`: Unicode / スキーマ / 書き順保持ストア / 位置復元 Undo | 未着手 |
| 3 | `exporter` (SVG, opentype.js, cmap format 12) + `core/fitting` | 未着手 |
| 4 | `studio`: Tinted Glass 方針の UI | 未着手 |
| 5 | 拡張 (`sketchEdit` / `weightMorph` / `hinting`) | 未着手 |

作業の引き継ぎ情報は [`docs/HANDOFF.md`](./docs/HANDOFF.md) にあります。

## 開発

Node.js 20 以上が必要です。

```bash
npm install
npm run check   # 型チェック + テスト
```

テストと型チェックは GitHub Actions (`.github/workflows/ci.yml`) でも毎回走ります。**手元に PC がなくても、PR のチェック結果で動作を確認できます。** スタジオ UI(Step 4)は、スマートフォン/タブレットの実機で試せるよう、GitHub Pages へのプレビュー公開を予定しています。

## ライセンス

[MIT](./LICENSE)
