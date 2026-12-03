# nextjs-cloudflare-stack（調査日 2026-12-03）

## 問い
Next.js (App Router, TS) + OpenNext Cloudflare + Drizzle/postgres/Hyperdrive + Supabase Auth + Tailwind/shadcn の新規 1 アプリについて、構成・テスト・lint・CI・デプロイ制約・Claude Code 向けプラグイン/MCP の今の推奨は何か。

## 結論（推奨）

### 1. 構成
- Next.js は 16.5（2026-12-02 公開）が最新。新規は 16 系の最新を使う。Turbopack 既定、`next lint` 廃止、`middleware.ts` は `proxy.ts`（Node ランタイム）、`params`/`cookies()`/`headers()` は async のみ、Node 20.9+ / TS 5.1+。
- 重要: Cloudflare 公式は「新規の Next.js on Workers には OpenNext でなく vinext（Vite プラグインで Next.js API を再実装、beta 表記）を推奨」に変わった。OpenNext は「既存 OpenNext アプリ / vinext で互換性ギャップがある場合」の位置づけ。ただし vinext README は OpenNext の方が成熟と述べている（検索結果経由、未確認）。設計書の OpenNext 採用は成立するが、決定の根拠に「vinext を検討して見送った」記録を残すべき。`vinext check` で互換性を事前確認できる。
- OpenNext を使う場合: `@opennextjs/cloudflare` 最新 1.20.19（11/25）。対応は Next 16 全系と 15 の最新 minor。1.20.16 から最低 Next 15.5.29 / 16.4.5。1.20.18 は `proxy.ts` + Cookie で 500 の回帰があるので 1.20.19 以降を使う。Next 16.1+ は wrangler 4.59.2 以上。
- 制約: Node ランタイムを使う（Edge 不可）。`nodejs_compat` 必須、`compatibility_date` は 2024-09-23 以降。Worker サイズ上限は圧縮後 Free 3 MiB / Paid 10 MiB。Cache Components（`use cache`）はビルド時に警告が出る（1.20.18）ので初期は有効化しない。
- Node middleware（`proxy.ts`）: OpenNext 公式サイトは「1.20.3 から experimental で対応」、Cloudflare ガイドは「未対応」と記述が食い違う。Supabase SSR のトークン更新に `proxy.ts` が要るため、最初に動作確認スパイクを入れる。
- Windows: OpenNext は Windows 完全対応ではなく自己責任（WSL / Linux CI 推奨）。開発機は Windows なので、ビルド・デプロイは GitHub Actions（Linux）か WSL に寄せる。
- 付記: 2026-03 に Next.js 16.2 で Adapter API が安定化。OpenNext 系の Cloudflare 公式アダプタは「年内リリース予定」と告知されている（今後の移行先候補）。Next.js は月次のセキュリティリリースがあり、次回 2026-12-15 予定。

### 2. テスト
- 単体・結合: Vitest。最新 5 系は Node 22.12+ / Vite 6.4+ が必要。Next 公式手順は Node 24.15+ を前提にしている。`test.projects` で domain(単体) と server(実 Postgres 結合) を分ける（`test.workspace` は廃止）。
- Next 公式: async Server Component は Vitest 非対応 → E2E で担保。
- E2E: Playwright。Next 公式は「本番ビルドに対して実行」を推奨。Workers 固有挙動を見るなら `opennextjs-cloudflare preview` 等に向けるのが望ましい（推測）。

### 3. lint・整形・型
- Next 16 で `next lint` 廃止、`next build` も lint しない。ESLint CLI + flat config（`eslint.config.mjs`、`eslint-config-next/core-web-vitals` と `/typescript`）が公式の標準。ESLint 9 / 10 対応（16.4.0 から）。codemod: `npx @next/codemod@canary next-lint-to-eslint-cli .`。
- Biome も公式が選択肢として明記（最新 v2.6、2026-10-15）。Next 公式の手順は ESLint 前提のため、迷うなら ESLint(flat) + Prettier（`eslint-config-prettier/flat`）が公式の道筋。Biome 単体運用は Next 専用ルールの網羅度を要確認（未確認）。
- 型: `tsc --noEmit` を CI で実行。TypeScript 7 が出ているが `eslint-config-next` は TS 6 の API を要求するため、当面 TS 6 系が無難。

### 4. CI（GitHub Actions）
- 構成案: PR で lint → typecheck → Vitest（単体 + 結合）→ Playwright。Playwright 公式例は `actions/checkout@v6`、`actions/setup-node@v6`、`npx playwright install --with-deps`、`actions/upload-artifact@v5`（`if: !cancelled()`）、`globalTimeout` 設定。
- デプロイ: 2 択。(a) Workers Builds（Git 連携、dashboard の Worker 名と wrangler `name` の一致が必須、ビルド変数は Build variables and secrets に設定）。(b) GitHub Actions + `cloudflare/wrangler-action@v4`（`CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_ACCOUNT_ID` を Actions secrets に、トークンは「Edit Cloudflare Workers」テンプレートでアカウント限定）。Windows 開発機・結合テスト（実 Postgres）を踏まえ、(b) を推奨（推測）。
- `next upgrade --ci`（16.5）で依存更新 PR を自動化できるが、必須ではない。

### 5. デプロイ先の制約
- wrangler: `name`、`main: .open-next/worker.js`、`assets` は `.open-next/assets`（binding `ASSETS`）、`compatibility_flags: ["nodejs_compat", "global_fetch_strictly_public"]`、`open-next.config.ts` は `defineCloudflareConfig()`。スクリプト: `preview` / `deploy` / `cf-typegen`。
- 環境変数: 秘密は CI の `process.env` かローカルの `.dev.vars*` / `.env*`、公開値は `wrangler.jsonc`。`.dev.vars` は wrangler 専用、`.env*` は `next dev` も読む。いずれもコミットしない。
- Hyperdrive + postgres.js: `postgres@>=3.4.5`、`max: 5`、`fetch_types: false`（配列型を使わない場合のみ）、`prepare: true` を維持（false だとハングし得る）。リクエストごとの client 生成で可。公式は pg(node-postgres) を推奨（キャッシュ互換が最良）。OpenNext 1.20.17 に「`cloudflare:*` を external に保つ、`postgres` 4 を修正」とある。
- Hyperdrive ローカル開発: `localConnectionString`（wrangler 設定）または環境変数 `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_<BINDING>`（優先）で直結。プーリングやキャッシュは効かない。`remote: true`（wrangler 4.152.0+）は本番の Hyperdrive 設定を使う。`wrangler dev --remote` は本番データを書き換えるので避ける。
- Drizzle: `drizzle-kit pull` は schema.ts のほか meta スナップショットと SQL ファイルも出す。「マイグレーションは作らない」方針なら、生成物のうち schema.ts（と relations.ts）だけ残す運用にする（推測）。Supabase の `auth` 等は対象外にするためスキーマ絞り込みが必要（推測、設定名は未確認）。
- Supabase Auth: Next 16 は `proxy.ts`、15 以前は `middleware.ts`。保護には `getClaims()`、サーバ側で `getSession()` を信用しない。環境変数名は `NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`。

### 6. Claude Code 向けプラグイン・MCP
- context7: 導入済み。ライブラリ公式ドキュメント参照に継続利用。
- Next.js: `next-devtools-mcp`（`.mcp.json` に `npx -y next-devtools-mcp@latest`）。Next 16+ の dev サーバの `/_next/mcp` を読む。エラー・ルート・コンパイル確認用。`nextjs_docs` で `node_modules/next/dist/docs/` の版一致ドキュメントを参照できる。
- Cloudflare: `https://mcp.cloudflare.com/mcp`（API + ドキュメント、OAuth）。プラグイン: `/plugin marketplace add cloudflare/skills`。権限は最小に絞る。
- Supabase: `claude mcp add --scope project --transport http supabase "https://mcp.supabase.com/mcp?project_ref=<ref>&read_only=true"`。本番に繋ぐなら project_ref 固定 + read_only + 必要な feature だけ。手動承認は維持。スキル: `npx skills add supabase/agent-skills`。
- Playwright: `claude mcp add playwright npx @playwright/mcp@latest`（Node 20+）。探索・デバッグ向け。トークン効率が要るなら Playwright CLI + skills が README で提案されている。セキュリティ境界ではない。
- 環境ではすでに supabase / vercel / figma 等のプラグインが見えている。Vercel MCP は Cloudflare デプロイでは不要（使わない）。

## 根拠
- Next.js 16.5 公開、Turbopack 高速化、`next upgrade --ci` — https://nextjs.org/blog/next-16-5.md （2026-12-02）
- Next.js 16 の破壊的変更（`next lint` 廃止、proxy.ts、async API、Node 20.9+、Turbopack 既定） — https://nextjs.org/blog/next-16.md （2025-10-21）
- Adapter API 安定化、Cloudflare/OpenNext の今後 — https://nextjs.org/blog/nextjs-across-platforms.md （2026-03-25）
- Next ブログ一覧（最新リリース・12/15 セキュリティリリース予告） — https://nextjs.org/blog （2026-12-03 取得）
- ESLint flat config と `eslint-config-next`、ESLint 10 対応、TS 7 の注意 — https://nextjs.org/docs/app/api-reference/config/eslint （最終更新 2026-11-06）
- Vitest 手順、async Server Component 非対応 — https://nextjs.org/docs/app/guides/testing/vitest （最終更新 2026-11-17）
- Playwright 手順、本番ビルドで実行推奨 — https://nextjs.org/docs/app/guides/testing/playwright （最終更新 2026-12-02）
- Vitest 5 は Node >=22.12 / Vite >=6.4、`test.projects` — Context7 /vitest-dev/vitest（vitest リポジトリ docs）
- Playwright の GitHub Actions 例 — https://playwright.dev/docs/ci-intro
- Biome v2.6（2026-10-15） — https://biomejs.dev/blog/
- Cloudflare: 新規は vinext 推奨、OpenNext は代替 — https://developers.cloudflare.com/workers/framework-guides/web-apps/nextjs/ および https://developers.cloudflare.com/workers/framework-guides/web-apps/opennext/index.md
- vinext 1.0（beta 表記と 1.0 の記述が混在、Cache Components は限定対応） — https://blog.cloudflare.com/vinext-nextjs-on-vite/ （2026-09-28）
- OpenNext の対応版・制約・Windows 注意 — https://opennext.js.org/cloudflare
- OpenNext リリース 1.20.10〜1.20.19 — https://github.com/opennextjs/opennextjs-cloudflare/releases （最新 11/25）
- wrangler 4.59.2 要件、env の読み込み順、`nodejs_compat` テンプレート — Context7 /opennextjs/opennextjs-cloudflare
- Hyperdrive ローカル開発 — https://developers.cloudflare.com/hyperdrive/configuration/local-development/
- Hyperdrive + postgres.js 設定 — https://developers.cloudflare.com/hyperdrive/examples/connect-to-postgres/postgres-drivers-and-libraries/postgres-js/
- Workers Builds — https://developers.cloudflare.com/workers/ci-cd/builds/
- GitHub Actions デプロイ（wrangler-action@v4） — https://developers.cloudflare.com/workers/ci-cd/external-cicd/github-actions/
- Supabase SSR（getClaims, proxy.ts, publishable key） — https://supabase.com/docs/guides/auth/server-side/nextjs
- Supabase MCP と安全設定 — https://supabase.com/docs/guides/getting-started/mcp
- Next.js MCP — https://nextjs.org/docs/app/guides/mcp （最終更新 2026-10-02）
- Cloudflare MCP — https://developers.cloudflare.com/agents/model-context-protocol/mcp-servers-for-cloudflare/
- Playwright MCP — https://github.com/microsoft/playwright-mcp
- `drizzle-kit pull` の出力物 — Context7 /drizzle-team/drizzle-orm-docs

## 推測（出典が無いもの）
- GitHub Actions + wrangler-action を Workers Builds より推奨する点（Windows 開発機と実 Postgres 結合テストを CI に載せる都合）。
- Workers 固有挙動を E2E で見るために `preview` に向ける案。
- `drizzle-kit pull` の生成物を schema.ts のみ残す運用、Supabase の auth 等スキーマの絞り込み方法。
- vinext が OpenNext より成熟度で劣る点は検索要約経由で、README 本文は未取得。
- Biome 単体で Next 専用ルールがどこまで代替できるか。

## 次に調べ直す条件
- 設計書で OpenNext か vinext かを最終決定する直前（`vinext check` の結果を含めて）。
- Cloudflare 公式の Next.js アダプタ（Adapter API 版）がリリースされたとき。
- Next.js 16.5 の最初のパッチ、または 12/15 のセキュリティリリース後。
- `proxy.ts` が OpenNext で安定サポートされたとき（スパイク結果次第で前倒し）。
- 90 日後（2027-03-03 以降）。
