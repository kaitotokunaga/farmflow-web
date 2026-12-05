# 004 スキーマを壊す・手元以外の DB を変えるコマンドを hook で止める

状態: 採用（2026-12-04）。止める規則は ADR 009 で変更（下の「決定」は変更後）

## 背景

当初、AGENTS.md は Drizzle のマイグレーションを作る・流すことを禁じていた（スキーマの正が WinUI 版の EF だったため）。ADR 009 でスキーマを Web 版が持つことにしたので、止める規則を変えた。`wrangler dev --remote` は本番データを書き換えるので止めたまま。harness の guard はこれを止めない。ADR 009 により、旧のプロジェクトには書かず、新しいプロジェクトは Web 版が持つ。手元以外の DB への切替・移行は依頼者が流す。

## 決定

- プロジェクト独自の PreToolUse hook `.claude/hooks/data-guard.mjs`（Bash / PowerShell）で、次を exit 2 で止める
  - `drizzle-kit` の `push`・`drop`（`generate`・`migrate` は通す。スキーマの変更は `pnpm db:generate`）
  - `--allow-remote` を含むコマンド（手元以外の DB への切替・移行は依頼者が流す）
  - `wrangler dev --remote`（`-r`・`--remote=true` を含む）
- harness のひな形（印つきのファイル）は手で直さないので、guard とは別のファイルにする。テストは `data-guard.test.mjs`（verify の `node --test .claude/hooks/` で流れる）

## 結果

- コマンドの文字列で判定するので、引用符の中の文字にも反応することがある（hook のコメントに記載）
- Supabase MCP の書き込み（`apply_migration`・`execute_sql`）は対象外。止めるなら `permissions.deny` で別に決める
