# 設計判断（ADR）

ファイル名は `NNN-<英小文字ケバブ>.md`（3 桁、欠番を再利用しない）。既存の決定を変えるときは古い ADR を書き換えず、古い方の状態を「NNN で置き換え」にする。

業務仕様に関わる判断の正は WinUI 版 `../FarmFlow/docs/decisions/`（ADR-0001〜0008）。ここには Web 版の技術・ハーネスの判断を置く。

| 番号 | 題 | 状態 |
|---|---|---|
| [001](001-harness-introduction.md) | ハーネスの導入 | 採用（2026-12） |
| [002](002-tech-foundation.md) | 技術基盤の構成 | 採用（2026-12） |
| [003](003-domain-port.md) | domain の移植（数の表し方・store の置き方） | 採用（2026-12） |
| [004](004-data-guard.md) | スキーマを壊す・手元以外の DB を変えるコマンドを hook で止める | 採用（2026-12）。規則は 009 で変更 |
| [005](005-pwa-native-like.md) | PWA として、ネイティブ（Windows アプリ）のように使う | 採用（2026-12） |
| [006](006-replace-by-best-practice.md) | 中身はフルリプレース。WinUI 版と一致させるのは画面で見える情報だけ | 採用（2026-12） |
| [007](007-db-first-data-access.md) | データは DB を正にする（メモリの store をやめる） | 採用（2026-12） |
| [008](008-feature-first-structure.md) | フォルダは機能で縦に切る（純粋な芯と I/O の殻） | 採用（2026-12） |
| [009](009-web-owns-schema.md) | スキーマを Web 版が持つ（新しいプロジェクトへの一括切替） | 採用（2026-12） |
| [010](010-current-state-plus-versions.md) | 版の持ち方は今の状態＋追記するスナップショット | 採用（2026-12） |
| [011](011-shadcn-generated-files.md) | shadcn の生成物は責務コメントと import 経路の規約から外す | 採用（2026-12） |
| [012](012-masters-review-alignment.md) | マスタの区切りの見直しでそろえたこと（E2E の後片付け・見つからない誤り・数値の欄・フォームの誤り） | 採用（2026-12） |
| [013](013-spec-price-revisions.md) | 規格の単価は改定（日付つき）で持ち、取引先ごとの例外単価をやめる | 採用（2026-12） |
| [014](014-winui-parity-display-and-harvest-rounding.md) | 日付の表示を yyyy/MM/dd に、収穫の端数処理を新規は切り捨てに、仕入一覧の合計と範囲を WinUI の動きに | 採用（2026-12） |
| [015](015-conventions-by-best-practice.md) | 規約を最適かで見直す（集計は SQL 可・表示の整形も rules でテスト・画面は server の型を import type・ID は core・確認の待ちは削除と取消だけ） | 採用（2026-12） |
| [016](016-purchase-unit-price-from-table.md) | 仕入の単価は単価表の値を仮に入れて人が直す（下書きの後日の仕上げも引き直さない。売れた分ずつ明細を分ける） | 採用（2026-12） |
| [017](017-draft-and-supplier-flow-provisional.md) | 伝票 4・5 の仮決定を本決定にする（停止した値の下書き・作った人の表示・仕入先ごとの流れ） | 採用（2026-12） |
| [018](018-ci-integration-and-small-conventions.md) | CI で結合テストを回す・テストに責務コメントは要らない・eslint-config-prettier と末尾の符号は見送り | 採用（2026-12） |
| [019](019-sales-1-shortage-color-and-void-race.md) | 販売の在庫不足は明細ごと・紐づけの「合っている」は白黒のまま・取消と紐づけの競合は販売 3 で | 採用（2026-12） |
| [020](020-purchase-fix-and-inbound-removal.md) | 重量清算の明細は人が［確定］する・入庫重量をなくす（販売 3） | 採用（2026-12） |
| [021](021-inventory-stocktake.md) | 棚卸は 1 件ずつをカードのダイアログ、まとめてを専用のページで・WinUI に無い 4 点を入れる（在庫 2） | 採用（2026-12） |
| [022](022-settlements-close.md) | 請求／支払は 4 段階で作り、清算 1 は手動の作成・詳細・一覧・伝票の改訂での締め直し。サマリの金額は符号つき | 採用（2026-12） |
| [023](023-settlements-pending.md) | 締め待ちは専用のページ 1 つで、選んだ取引先 × 区分から請求／支払をまとめて作る（清算 2） | 採用（2026-12） |
| [024](024-settlements-cash.md) | 入金／出金は請求／支払の詳細と一覧から登録し、古い順に充当する。取引先のお金は取引先の画面で扱う（清算 3） | 採用（2026-12） |
