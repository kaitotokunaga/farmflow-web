# 009 スキーマを Web 版が持つ（新しいプロジェクトへの一括切替）

状態: 採用（2026-12-05）。ADR 004 の hook の規則と、ADR 007 の「WinUI 版と DB を共有する」前提を置き換える

## 背景

これまでは WinUI 版の EF がスキーマの正で、Web 版は `drizzle-kit pull` で取り込むだけだった。併用をやめて一括で切り替える、と依頼者が決めた（2026-12-05）。スキーマを Web 版が持ち、新しい Supabase プロジェクトへ入れ直す。設計は `docs/superpowers/specs/2026-12-05-data-model-redesign-design.md`（§7・§8・§9）。

## 決定

- スキーマの正は `src/platform/db/schema/`。変更は `pnpm db:generate` でマイグレーションを作り、生成された SQL を読む。適用済みのマイグレーションは直さない
- 旧のプロジェクト（WinUI 版の Supabase）には何も書かない。旧のデータは `pg_dump` で新しいプロジェクトの `legacy` スキーマに持ち込む
- 道具は 3 つに分ける（設計 §7）
  - マイグレーション（`drizzle/`、`pnpm db:migrate`）: 新しいスキーマだけ。旧のことは知らない
  - 種まき（`pnpm db:seed`）: 固定 GUID、`ON CONFLICT DO NOTHING`
  - 移行スクリプト（`pnpm cutover`）: `legacy` から `public` へ 1 トランザクションで移し、照合してずれたら全部戻す
- 本番（新しいプロジェクト）への `db:migrate`・`cutover` と `legacy` スキーマの削除は依頼者が流す。旧のプロジェクトは切替から 3 か月残す
- data-guard（ADR 004）は `drizzle-kit push`・`drop` と `--allow-remote` を止め、`generate`・`migrate` は通す

## 結果

- `drizzle-kit pull`・`pnpm db:pull`・`scripts/db-pull-clean.mjs` はやめる
- ADR 007 の「DB を正にする」は変わらない。WinUI 版と同じ DB を読み書きする前提だけを、この ADR で置き換える
- `src/migration/` は切替だけに使い、切替後に消す
