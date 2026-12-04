# farm-flow-web

WinUI 版 FarmFlow（`../FarmFlow`）を Web に作り直すアプリ。業務ルールは変えずに器を替える。設計は `docs/superpowers/specs/`、設計判断は `docs/decisions/`、ハーネスの目標形は `docs/harness/target.md`。

## 技術スタック
- Next.js 16（App Router, TypeScript）を OpenNext（`@opennextjs/cloudflare`）で Cloudflare Workers に載せる
- DB: 既存 Supabase Postgres（WinUI 版と共有）。Drizzle ORM + postgres.js、Hyperdrive 経由（クエリキャッシュは無効）
- 認証: Supabase Auth（`@supabase/ssr`）。Storage は サーバーの `service_role` で
- UI: Tailwind CSS + shadcn/ui
- テスト: Vitest（domain 単体 / server 結合）、Playwright（E2E）。lint: ESLint flat config + Prettier
- パッケージ管理は pnpm（構成のお手本は `../alba-works-site`）

## コマンド
- 検証: `node scripts/verify.mjs`（`.claude/harness.json` の `verify.steps` を順に流す。完了の定義）
- 開発: `pnpm dev`（next dev。Cloudflare の binding はエミュレート）
- Workers での確認: `pnpm preview`（OpenNext でビルドして workerd で起動、http://localhost:8787）
- デプロイ: `pnpm deploy`（手元から。ADR 001 / F-002）
- テスト: `pnpm test`（unit と integration）、`pnpm test:unit`、`pnpm test:integration`、`pnpm test:e2e`（preview に向ける）
- スキーマの取り込み: `pnpm db:pull`（手元の DB から `src/db/schema.ts`・`relations.ts` を生成）
- binding の型: `pnpm cf-typegen`（`wrangler.jsonc` を変えたら流す）
- 手元の DB は WinUI 版の `../FarmFlow/docker/up.ps1`（Postgres 17、EF 適用済み、ポート 5433）。共有 Supabase に向けない
- 依頼者が入れる変数（値はここに書かない）: `.env.local` に `NEXT_PUBLIC_SUPABASE_URL`・`NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`（開発用 Supabase）、`E2E_EMAIL`・`E2E_PASSWORD`（テストユーザー）、`CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE`・`DATABASE_URL`・`TEST_DATABASE_URL`（手元の DB）

## 業務仕様の正（WinUI 版）
- 仕様・用語・業務の判断は `../FarmFlow/docs/` が正：`requirements/`（SPEC-001〜010）、`glossary.md`、`decisions/`（ADR-0001〜0008）、`requirements/open-questions.md`
- 計算（金額・税・端数・在庫・清算）は `../FarmFlow/FarmFlow.Domain` と結果が一致すること。対応するファイルが 1 対 1 で追える名前にする
- 仕様の写しをこのリポジトリに作らない。参照する

## 開発の進め方
- 設計（superpowers:brainstorming）→ 計画（superpowers:writing-plans）→ テストを先に → 実装 → レビュー（`nextgen:harness-reviewer`）
- 決定権は依頼者 1 人。決めていないこと・ベストプラクティスとのずれは `docs/findings.md` に載せて依頼者に聞く。エージェントの判断で方針を変えない
- 決めたことは ADR（`docs/decisions/`）に残す
- 未決の置き場所: 業務仕様は `../FarmFlow/docs/requirements/open-questions.md`、技術・ハーネスは `docs/findings.md`（ADR 001）

## 層と置き場所
依存は app → server → domain / db の一方向（WinUI 版 ADR-0003 を踏襲）。

| 層 | 置き場 | 置くもの |
|---|---|---|
| domain | `src/domain/` | 計算・業務ルール・帳票 DTO の組み立て。純粋関数のみ、I/O なし |
| server | `src/server/` | ユースケース（1 トランザクション、リビジョン規則、採番、MATVIEW Refresh）と Drizzle クエリ |
| db | `src/db/` | `drizzle-kit pull` で生成したスキーマと接続 |
| app | `src/app/` | ページ・Server Action（セッション確認 → 入力検証 → ユースケース呼び出しのみ）・UI 部品 |

- 画面から Drizzle を直接呼ばない。書き込みは必ず server のユースケースを通す

## コーディング規約
- 書く前に `docs/conventions/` の該当する層のファイルとお手本を読む
- domain はテストを先に書く（WinUI 版 `FarmFlow.Domain.Tests` の同じ入力・同じ結果）
- 入力検証とセッションの検証は Server Action / Route Handler で必ず行う（画面のガードだけに頼らない）

## 禁止事項・注意
- `.env*`・`.dev.vars*` を読まない・表示しない・コミットしない
- **共有 DB のスキーマ・権限・RLS・Storage ポリシーを変えない**。Drizzle のマイグレーションを作らない・流さない（スキーマの正は WinUI 版の EF。併用期間中）。変更が要るなら影響を示して依頼者に確認
- `drizzle-kit pull` の出力は `schema.ts`・`relations.ts` だけ残す（SQL とスナップショットは捨てる。ADR 001）
- `wrangler dev --remote` を使わない（本番データを書き換える）
- `.claude/hooks/` と `scripts/verify.mjs` は nextgen のひな形。手で直さず、整形・lint の対象から外す

## 完了の定義
変更後は `node scripts/verify.mjs` を通してから完了とする。画面を変えたら、Playwright で画面を動かして確かめ、主要フローの E2E を通す。

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
