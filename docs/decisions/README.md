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
