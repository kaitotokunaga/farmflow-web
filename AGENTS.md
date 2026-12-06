# farm-flow-web

WinUI 版 FarmFlow（`../FarmFlow`）を Web に作り直すアプリ。業務ルールは変えずに器を替える。設計は `docs/superpowers/specs/`、設計判断は `docs/decisions/`、ハーネスの目標形は `docs/harness/target.md`。

## 技術スタック
- Next.js 16（App Router, TypeScript）を OpenNext（`@opennextjs/cloudflare`）で Cloudflare Workers に載せる
- DB: Supabase Postgres（新しいプロジェクト。スキーマは Web 版が持つ。ADR 009）。Drizzle ORM + postgres.js、Hyperdrive 経由（クエリキャッシュは無効）
- 認証: Supabase Auth（`@supabase/ssr`）。Storage は サーバーの `service_role` で
- UI: Tailwind CSS + shadcn/ui
- テスト: Vitest（規則の単体 / server の結合）、Playwright（E2E）。lint: ESLint flat config + Prettier
- パッケージ管理は pnpm（構成のお手本は `../alba-works-site`）

## コマンド
- 検証: `node scripts/verify.mjs`（`.claude/harness.json` の `verify.steps` を順に流す。完了の定義）
- 開発: `pnpm dev`（next dev。Cloudflare の binding はエミュレート）
- Workers での確認: `pnpm preview`（OpenNext でビルドして workerd で起動、http://localhost:8787）
- デプロイ: `pnpm deploy`（手元から。ADR 001 / F-002）
- テスト: `pnpm test`（unit と integration）、`pnpm test:unit`、`pnpm test:integration`、`pnpm test:e2e`（preview に向ける）
- スキーマ: `pnpm db:generate`（`src/platform/db/schema/` からマイグレーションを `drizzle/` に作る）、`pnpm db:migrate`（適用）、`pnpm db:seed`（種まき）、`pnpm cutover`（旧からの切替。依頼者が流す）
- binding の型: `pnpm cf-typegen`（`wrangler.jsonc` を変えたら流す）
- 手元の DB は WinUI 版の `../FarmFlow/docker/up.ps1`（Postgres 17、ポート 5433、コンテナ `farmflow-pg-test`）。共有 Supabase に向けない。中の DB は 4 つ: `postgres` = 旧 WinUI のデータ（旧スキーマ。リハーサルの元。書き込まない）、`farm_flow_web_dev` = 新スキーマ（`pnpm dev` 用。`pnpm cutover migrate --url <dev の URL>` と `DATABASE_URL=<dev の URL> pnpm db:seed` で作る。旧データは入れない）、`farm_flow_web_rehearsal` = 切替のリハーサル用（`docs/runbooks/cutover.md`）、`farm_flow_web_test` = テスト用の使い捨て
- 切替の手順書: `docs/runbooks/cutover.md`（依頼者が流す。エージェントは流さない）。道具は `pnpm cutover <prepare|migrate|check|run> --url <url>`
- 依頼者が入れる変数（値はここに書かない）: `.env.local` に `NEXT_PUBLIC_SUPABASE_URL`・`NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`（開発用 Supabase）、`E2E_EMAIL`・`E2E_PASSWORD`（テストユーザー）、`CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE`・`DATABASE_URL`・`TEST_DATABASE_URL`（手元の DB。開発用は `farm_flow_web_dev`、`TEST_DATABASE_URL` は `farm_flow_web_test`。`DATABASE_URL` と `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE` の向け先は依頼者が `farm_flow_web_dev` に替える）

## 業務仕様の正（WinUI 版）
- 仕様・用語・業務の判断は `../FarmFlow/docs/` が正：`requirements/`（SPEC-001〜010）、`glossary.md`、`decisions/`（ADR-0001〜0008）、`requirements/open-questions.md`
- ユーザーが画面で見る情報（金額・税・端数・在庫・清算の結果など）は WinUI 版と一致すること。中身の作りは一般的な最善でフルリプレースしてよい（ADR 006）
- 仕様の写しをこのリポジトリに作らない。参照する

## 開発の進め方
- 設計（superpowers:brainstorming）→ 計画（superpowers:writing-plans）→ テストを先に → 実装 → レビュー（`harness:harness-reviewer`。金額・税・端数・在庫・清算の計算は `winui-parity-reviewer` も）。機能の規則を仕様から作り、`legacy-port` の期待値を移すときは `feature-rules` スキルの手順で
- 決定権は依頼者 1 人。決めていないこと・ベストプラクティスとのずれは `docs/findings.md` に載せて依頼者に聞く。エージェントの判断で方針を変えない
- 決めたことは ADR（`docs/decisions/`）に残す
- 未決の置き場所: 業務仕様は `../FarmFlow/docs/requirements/open-questions.md`、技術・ハーネスは `docs/findings.md`（ADR 001）

## 層と置き場所
機能で縦に切る（ADR 008）。計算は純粋な芯（`core/`・`rules/`）、I/O は殻（`server/`）。

| 置き場 | 置くもの |
|---|---|
| `src/app/` | ルートだけ。ページ・layout・薄い Server Action（`requireUser` → 入力検証 → 機能の呼び出し）。import してよいのは機能の `index.ts`・`platform/auth`・`platform/action-result`・`platform/errors`・`platform/presence`・`components`（ui・枠・入力の部品）・`lib`・`core` |
| `src/features/<機能>/rules/` | その機能の純粋関数（I/O なし） |
| `src/features/<機能>/server/` | 読み取りとユースケース（1 トランザクション）。`server-only` |
| `src/features/<機能>/components/` | その機能の画面部品 |
| `src/features/<機能>/index.ts` | 他の機能・app に見せる入口 |
| `src/core/` | 機能をまたぐ純粋な計算（十進値・丸め・税・日付など） |
| `src/platform/` | `db/`（接続・スキーマ）・`tx/`（トランザクション・版・採番・`app.user_id`）・`auth/`・`presence/`・エラーと Action の結果 |
| `src/components/ui/` | shadcn |
| `src/components/form/` | 機能をまたぐ入力の部品（`Field`・`FormMessage`・確認のダイアログ・処理中の覆いなど）。import してよいのは `core`・`lib`・`components`（ui） |
| `src/components/` 直下 | 機能をまたぐ画面の枠（shadcn dashboard-01 のサイドバー・ヘッダなど）。import してよいのは `core`・`lib`・`hooks`・`components` |
| `src/hooks/` | shadcn の hook（`use-mobile` など）。import してよいのは `core`・`lib`・`hooks` |
| `src/testing/` | テスト専用（`withRollback` など）。本番のコードから import しない |
| `src/migration/` | 旧からの切替だけ。`legacy-port` を import してよい唯一の場所。切替後に消す |
| `src/legacy-port/` | 旧 domain の写し。読むだけ（新しいコードから import しない）。期待値を移したら消す |

- 画面から Drizzle を直接呼ばない。書き込みは必ず機能の server のユースケース（`runInTransaction`）を通す
- 別の機能は `index.ts` からだけ import する。相対パスで機能の外へ出ず `@/` を使う（lint が止める）
- データの型は Drizzle から取る。C# のエンティティを写した型は作らない
- 併用期間中、サーバー側のデータキャッシュを使わない（WinUI 版の書き込みで古い値が出るため）

## コーディング規約
- 書く前に `docs/conventions/` の該当する層のファイルとお手本を読む
- 規則（`core/`・`rules/`）はテストを先に書く（画面で見える結果は WinUI 版と同じ入力・同じ結果。`legacy-port` のテストの期待値を引き継ぐ）。中身の作りは一般的な最善で、C# の形に合わせない（ADR 006）
- 入力検証とセッションの検証は Server Action / Route Handler で必ず行う（画面のガードだけに頼らない）

## 禁止事項・注意
- `.env*`・`.dev.vars*` を読まない・表示しない・コミットしない
- スキーマは `src/platform/db/schema/` が正。変更は `pnpm db:generate` で作り、生成された SQL を読む。適用済みのマイグレーションは直さない。旧のプロジェクト（WinUI 版の Supabase）には何も書かない。本番への `db:migrate`・`cutover` は依頼者が流す（ADR 009）
- `wrangler dev --remote` を使わない（本番データを書き換える）
- `.claude/hooks/` と `scripts/verify.mjs` は harness のひな形。手で直さず、整形・lint の対象から外す（`data-guard.*` だけはプロジェクト独自。ADR 004）

## 完了の定義
変更後は `node scripts/verify.mjs` を通してから完了とする。画面を変えたら、Playwright で画面を動かして確かめ、主要フローの E2E を通す。

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
