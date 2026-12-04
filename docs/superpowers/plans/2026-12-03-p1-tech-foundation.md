# P1 技術基盤 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** ログインした人だけが入れる空の FarmFlow Web が Cloudflare Workers で動き、DB（Hyperdrive 経由）を 1 つ読めて、verify・CI・層の lint・各層のお手本がそろった状態にする。

**Architecture:** Next.js 16（App Router）を OpenNext で Workers に載せる。`proxy.ts` で Supabase Auth のトークンを更新し未ログインを `/login` へ送る。DB は `src/db` の Drizzle（postgres.js）を Hyperdrive 経由で使い、`src/server` の関数だけが触る。結合テストと手元の実行は WinUI 版の `docker/`（EF マイグレーション適用済みの Postgres 17、ポート 5433）を使い、共有 DB には触らない。

**Tech Stack:** pnpm、Next.js 16 最新、`@opennextjs/cloudflare` ≥ 1.20.19、wrangler 4 最新、TypeScript 6 系、Tailwind CSS 4 + shadcn/ui、ESLint flat（`eslint-config-next`）+ Prettier（`eslint-config-prettier/flat`）、Vitest 5（projects）、Playwright、drizzle-orm / drizzle-kit、postgres ≥ 3.4.5、`@supabase/ssr` + `@supabase/supabase-js`、zod 4。

**Spec:** `docs/superpowers/specs/2026-12-03-farmflow-web-architecture-design.md`（§5.1〜5.4・5.8・5.9・§8・§9）。足場の中身は `docs/harness/target.md`・`docs/decisions/001-harness-introduction.md`・`docs/harness/research/2026-12-03-nextjs-cloudflare-stack.md`。画面の地図は `docs/superpowers/specs/2026-12-03-farmflow-web-p2-ux-design.md` §5.1。

**範囲外（次の計画）:** domain の移植（金額の表し方 D5 のお手本を含む）、マスタ以降の画面、作業中警告、Storage、印刷、ダンプ、ゴールデン比較の仕組み。

## Global Constraints

- 共有 DB のスキーマ・権限・RLS・Storage ポリシーを変えない。Drizzle のマイグレーションを作らない・流さない（`db:generate`・`db:migrate`・`db:push` の scripts を作らない）
- `wrangler dev --remote` と Hyperdrive の `remote: true` を使わない
- `.env*`・`.dev.vars*` をエージェントは読まない・作らない・コミットしない。値は依頼者が入れる（必要な変数名は Task 6 で AGENTS.md に書く）
- `@opennextjs/cloudflare` は 1.20.18 を避け 1.20.19 以上。wrangler は 4.59.2 以上。Node ランタイムのみ（Edge ランタイムを使わない）
- `wrangler.jsonc`: `compatibility_flags: ["nodejs_compat", "global_fetch_strictly_public"]`、`compatibility_date` は作業日。接続文字列をここに書かない（B4）
- postgres.js は `max: 5`、`prepare: true`（B3）。Hyperdrive のクエリキャッシュは無効
- 依存の向き app → server → domain / db。app から `@/db`・drizzle を import しない。server から Next.js・`@/app` を import しない
- 全ファイル冒頭に `// 責務: …`（G1）。ファイル名 kebab-case（G2）
- `.claude/hooks/` と `scripts/verify.mjs` は手で直さず、Prettier・ESLint の対象から外す
- Cache Components（`use cache`）を有効にしない。ISR・R2 キャッシュ・Durable Objects・Queues を使わない（§5.9）
- サインアップ画面を作らない。権限ロールを持たない（§5.4）
- 文言は日本語。業務用語は `../FarmFlow/docs/glossary.md`

## Review Focus

1. **セッションなしで Server Action を直接 POST される** → 何も実行せず拒否される。Task 4 の `requireUser()` を全 Server Action の 1 行目に置き、E2E で「ログアウト後に / を開くと `/login` へ送られる」を確かめ、レビューで全 Server Action の 1 行目を見る
2. **アクセストークンの期限切れ後の画面遷移** → `proxy.ts` が更新してそのまま表示（ログイン画面に飛ばない・無限リダイレクトしない）。Task 3 のスパイクで Workers 上の Cookie 書き戻しを確かめ、Task 4 の E2E でリロード後もログインが保たれることを見る
3. **保存直後の再読込で古い値が返る**（Hyperdrive キャッシュ） → 無効化を Task 7 で `wrangler hyperdrive get` の出力で確認する
4. **秘密がブラウザに出る** → `NEXT_PUBLIC_` は Supabase の URL と publishable key だけ。Task 4 でビルド後の `.open-next/assets` に接続文字列・`service_role` が含まれないことを grep で確かめる
5. **DB が落ちている／接続できない** → 画面は 500 の生のスタックではなく Next の error 画面になる。Task 5 で `src/app/(app)/error.tsx` を置き、手で docker を止めて確かめる

---

### Task 1: 足場（Next.js・整形・lint・型・verify・層の lint）

**Files:**
- Create: `package.json`、`pnpm-lock.yaml`、`tsconfig.json`、`next.config.ts`、`eslint.config.mjs`、`.prettierrc.json`、`.prettierignore`、`postcss.config.mjs`、`components.json`、`src/app/layout.tsx`、`src/app/globals.css`、`src/app/page.tsx`（仮。Task 5 で置き換え）、`.mcp.json`
- Create（ひな形）: `.claude/hooks/format.mjs`
- Modify: `.claude/harness.json`、`.claude/settings.json`、`.gitignore`

**Interfaces:**
- Produces: scripts `format`・`format:check`・`lint`・`typecheck`・`build`・`dev`。パス別名 `@/*` → `src/*`

- [ ] **Step 1: 雛形を作る**

`pnpm create next-app@latest`（TypeScript・ESLint・Tailwind・App Router・`src/`・別名 `@/*`・Turbopack）を一時フォルダに作り、既存ファイル（AGENTS.md・CLAUDE.md・docs・.claude・scripts・.gitattributes・.gitignore）を上書きせずに中身を移す。`typescript` は 6 系に固定。`packageManager` に使った pnpm の版を書く。`.gitignore` に `.next/`・`.open-next/`・`.wrangler/`・`node_modules/`・`.env*`・`.dev.vars*`・`test-results/`・`playwright-report/` があることを確かめる。

- [ ] **Step 2: Prettier と ESLint**

`prettier`・`eslint-config-prettier` を入れる。`.prettierrc.json` は `{ "printWidth": 120 }` のみ。`.prettierignore` に `.claude/hooks/`、`scripts/verify.mjs`、`pnpm-lock.yaml`、`docs/`、`.next/`、`.open-next/`、`.wrangler/`。`eslint.config.mjs` は alba-works-site と同じ形（`core-web-vitals`・`typescript`・`globalIgnores` に `.open-next/**`・`.wrangler/**`・`.claude/hooks/**`・`scripts/verify.mjs`）の末尾に `eslint-config-prettier/flat`。scripts: `"format": "prettier --write ."`、`"format:check": "prettier --check ."`、`"lint": "eslint"`、`"typecheck": "tsc --noEmit"`。

- [ ] **Step 3: 層の境界を `no-restricted-imports` で入れる**

`eslint.config.mjs` に `files` ごとのブロックを足す。`message` に直し方を書く。

| files | 禁止する import（`patterns.group`） | message |
|---|---|---|
| `src/domain/**` | `@/server/**`、`@/db/**`、`@/app/**`、`next`、`next/**`、`drizzle-orm`、`drizzle-orm/**`、`postgres`、`@supabase/**` | `domain は純粋関数のみ（D1・D2）。必要な値は引数で受ける` |
| `src/server/**` | `@/app/**`、`next`、`next/**`、`@supabase/**` | `server は Next.js と画面に依存しない（S3）。セッションは呼び出し側から引数で受ける` |
| `src/db/**` | `@/server/**`、`@/app/**`、`@/domain/**` | `db は他の層に依存しない` |
| `src/app/**` | `@/db`、`@/db/**`、`drizzle-orm`、`drizzle-orm/**`、`postgres` | `画面から DB を直接触らない（A2）。src/server の関数を呼ぶ` |

- [ ] **Step 4: 層の lint が効くことを確かめる**

`src/domain/_probe.ts` に `import { db } from "@/db";` を書き、`pnpm lint` → 上の domain の message で FAIL。`src/app/_probe.ts` に `import "drizzle-orm";` → app の message で FAIL。確かめたら 2 ファイルを消す。

- [ ] **Step 5: verify と format hook をつなぐ**

`.claude/harness.json` の `verify.steps` を `["pnpm format:check", "pnpm lint", "pnpm typecheck", "node --test .claude/hooks/"]`（Vitest は Task 2 で足す）、`"format": { "command": "node_modules/prettier/bin/prettier.cjs", "args": ["--write", "--ignore-unknown"] }`。`node <nextgen プラグイン>/scripts/install-templates.mjs . .claude/hooks/format.mjs` で format hook を入れ、結果の JSON を依頼者に見せる。`.claude/settings.json` の `hooks` に `"PostToolUse": [{ "matcher": "Write|Edit|MultiEdit", "hooks": [{ "type": "command", "command": "node \"$CLAUDE_PROJECT_DIR/.claude/hooks/format.mjs\"" }] }]` を足す。`.mcp.json` に `{ "mcpServers": { "next-devtools": { "command": "npx", "args": ["-y", "next-devtools-mcp@latest"] } } }`。

- [ ] **Step 6: shadcn/ui を初期化**

`pnpm dlx shadcn@latest init`（既定のスタイル）。部品は使う Task で足す。

- [ ] **Step 7: 検証**

Run: `pnpm format && node scripts/verify.mjs`
Expected: `✔ 検証が通りました`。`pnpm build` も通る。

- [ ] **Step 8: コミットの提案**（依頼者の承認後にコミット）

---

### Task 2: テスト基盤（Vitest projects・Playwright・CI）

**Files:**
- Create: `vitest.config.mts`、`playwright.config.ts`、`.github/workflows/ci.yml`、`src/domain/harness-smoke.test.ts`（Task 4 で消す）
- Modify: `package.json`、`.claude/harness.json`

**Interfaces:**
- Produces: projects `unit`（`src/**/*.test.ts`、ただし `*.int.test.ts` を除く）と `integration`（`src/**/*.int.test.ts`、環境変数 `TEST_DATABASE_URL` 必須）。scripts `test`（両方）・`test:unit`・`test:integration`・`test:e2e`。E2E は `e2e/*.spec.ts`

- [ ] **Step 1: Vitest を入れて projects を書く**

`vitest.config.mts` に別名 `@` → `./src`、`environment: "node"`、`test.projects` で上の 2 つ。`integration` は `fileParallelism: false`。`globalSetup` で `TEST_DATABASE_URL` が無ければ `TEST_DATABASE_URL が無い：../FarmFlow/docker/up.ps1 で起動し、postgres://postgres:<パスワード>@127.0.0.1:5433/postgres を設定する` と throw。scripts: `"test": "vitest run"`、`"test:unit": "vitest run --project unit"`、`"test:integration": "vitest run --project integration"`。

- [ ] **Step 2: 煙のテストで unit が回ることを確かめる**

`src/domain/harness-smoke.test.ts` に `expect(1 + 1).toBe(2)`。Run: `pnpm test:unit` → 1 passed。

- [ ] **Step 3: Playwright を入れる**

`@playwright/test` と chromium。`playwright.config.ts`: `testDir: "e2e"`、`globalTimeout: 10 * 60_000`、`use.baseURL: "http://localhost:8787"`、`webServer: { command: "pnpm preview", url: "http://localhost:8787", timeout: 300_000, reuseExistingServer: true }`（`preview` は Task 3 で作る。Workers 上の挙動＝`proxy.ts` を E2E で見るため本番ビルドの preview に向ける）。script `"test:e2e": "playwright test"`。

- [ ] **Step 4: CI**

`.github/workflows/ci.yml`: push と pull_request で ubuntu-latest、`actions/checkout@v6`、`pnpm/action-setup`、`actions/setup-node@v6`（`node-version-file` は使わず `24`、cache pnpm）、`pnpm install --frozen-lockfile` → `pnpm format:check` → `pnpm lint` → `pnpm typecheck` → `pnpm test:unit`。結合テストと E2E は CI に載せない（スキーマを CI の Postgres に入れる方法が未決。Task 6 で F-007 として台帳に載せる）。

- [ ] **Step 5: verify に Vitest を足す**

`verify.steps` の `node --test .claude/hooks/` の前に `pnpm test` を足す。Run: `node scripts/verify.mjs`（WinUI 版 `docker/up.ps1` を起動し `TEST_DATABASE_URL` を設定した状態で） → 通る（integration は 0 件で可。0 件で失敗する設定なら `passWithNoTests: true`）。

- [ ] **Step 6: コミットの提案**

---

### Task 3: OpenNext・wrangler と `proxy.ts` のスパイク

**Files:**
- Create: `wrangler.jsonc`、`open-next.config.ts`、`cloudflare-env.d.ts`（`cf-typegen` の生成物）、`src/proxy.ts`（スパイク版。Task 4 で書き換え）
- Modify: `package.json`、`next.config.ts`、`.gitignore`、`eslint.config.mjs`（`cloudflare-env.d.ts` を ignore）

**Interfaces:**
- Produces: script `preview`（`opennextjs-cloudflare build && opennextjs-cloudflare preview`）・`deploy`・`cf-typegen`（`wrangler types --env-interface CloudflareEnv cloudflare-env.d.ts`）。binding `HYPERDRIVE`（Hyperdrive）。Worker 名 `farm-flow-web`

- [ ] **Step 1: 入れて設定する**

`@opennextjs/cloudflare@^1.20.19`、`wrangler`。`wrangler.jsonc` は alba-works-site と同じ形（`main`・`assets`・`WORKER_SELF_REFERENCE`・`observability`）に `name: "farm-flow-web"` と `"hyperdrive": [{ "binding": "HYPERDRIVE", "id": "00000000000000000000000000000000" }]`（仮の id。Task 7 で本物に替える）。 `localConnectionString` を書かず、手元は環境変数 `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE`（依頼者が `.dev.vars` に入れる）で直結する。`next.config.ts` で `initOpenNextCloudflareForDev()`。`open-next.config.ts` は `defineCloudflareConfig({})`。

- [ ] **Step 2: スパイク用の `src/proxy.ts`**

全パス（`_next/static`・`_next/image`・画像を除く `matcher`）で、リクエスト Cookie `spike` の値に 1 を足してレスポンス Cookie に書き戻し、ヘッダ `x-proxy: ok` を付ける。

- [ ] **Step 3: Workers（workerd）で動くか確かめる**

Run: `pnpm preview` を起動し、`curl -i -b "spike=1" http://localhost:8787/`
Expected: 200、`x-proxy: ok`、`set-cookie: spike=2`。

- [ ] **Step 4: 結果を記録する**

動いた → `docs/findings.md` には載せず、Task 6 の ADR 002 に「OpenNext <版> で proxy.ts が動いた」と書くメモを残す。動かない（500・ヘッダなし・Windows でビルド不可） → ここで止め、症状と版を `docs/findings.md` に次の番号で載せて依頼者に聞く（ADR 001 の「Windows でのビルドが壊れたら F-002 を見直す」）。

- [ ] **Step 5: verify → コミットの提案**

---

### Task 4: 認証（ログイン・ログアウト・未ログインの追い返し）

**Files:**
- Create: `src/app/_auth/supabase-server.ts`、`src/app/_auth/require-user.ts`、`src/app/_auth/auth-redirect.ts`、`src/app/_auth/auth-redirect.test.ts`、`src/app/login/page.tsx`、`src/app/login/login-form.tsx`、`src/app/login/actions.ts`、`src/app/(app)/actions.ts`（signOut）、`e2e/auth.spec.ts`
- Modify: `src/proxy.ts`（スパイクを置き換え）
- Delete: `src/domain/harness-smoke.test.ts`

**Interfaces:**
- Consumes: Task 3 の `preview`
- Produces:
  - `decideAuthRedirect(input: { pathname: string; isAuthenticated: boolean }): string | null` — 返すのは送り先パス、送らないなら null
  - `createSupabaseServerClient(): Promise<SupabaseClient>` — `cookies()` を使う `@supabase/ssr` の `createServerClient`
  - `requireUser(): Promise<{ userId: string }>` — `getClaims()` で検証。無ければ `redirect("/login")`。Server Component と Server Action の 1 行目で呼ぶ
  - Server Action `signIn(prev: { error?: string }, formData: FormData): Promise<{ error?: string }>`、`signOut(): Promise<void>`
  - 環境変数 `NEXT_PUBLIC_SUPABASE_URL`・`NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`（依頼者が開発用 Supabase の値を `.env.local` と `.dev.vars` に入れる）、E2E 用 `E2E_EMAIL`・`E2E_PASSWORD`（依頼者が開発用 Supabase にテストユーザーを作って `.env.local` に入れる）

- [ ] **Step 1: 失敗するテストを書く**（`auth-redirect.test.ts`）

```ts
expect(decideAuthRedirect({ pathname: "/", isAuthenticated: false })).toBe("/login");
expect(decideAuthRedirect({ pathname: "/settings/item-categories", isAuthenticated: false })).toBe("/login");
expect(decideAuthRedirect({ pathname: "/login", isAuthenticated: false })).toBeNull();
expect(decideAuthRedirect({ pathname: "/login", isAuthenticated: true })).toBe("/");
expect(decideAuthRedirect({ pathname: "/", isAuthenticated: true })).toBeNull();
```

Run: `pnpm test:unit` → FAIL（未定義）

- [ ] **Step 2: `decideAuthRedirect` を実装 → PASS**

公開パスは `/login` だけ。元のページへ戻す `next` パラメータは持たない（開いたリダイレクトを作らないため）。

- [ ] **Step 3: `proxy.ts` を Supabase のトークン更新に置き換える**

Supabase 公式の Next.js SSR 手順（`createServerClient` に request/response の Cookie を渡し `getClaims()`）どおりに書き、`decideAuthRedirect` が返したら `NextResponse.redirect`。リダイレクト時も更新後の Cookie をレスポンスに写す。`matcher` は Task 3 と同じ。

- [ ] **Step 4: `require-user.ts`・ログイン画面・Server Action**

`signIn` は zod で `email`（メール形式）・`password`（1 文字以上）を検証し、失敗も認証エラーも `{ error: "メールアドレスかパスワードが違います" }`（入力不正と区別しない）。成功は `redirect("/")`。`login-form.tsx` は `useActionState` と shadcn の `Input`・`Button`・`Label`、送信中はボタンを無効にする。`signOut` は `requireUser()` → `auth.signOut()` → `redirect("/login")`。

- [ ] **Step 5: E2E を書く**（`e2e/auth.spec.ts`）

- `未ログインで / を開くと /login に送られる`
- `間違ったパスワードで「メールアドレスかパスワードが違います」が出る`
- `正しくログインすると / が開き、リロードしてもログインのまま`
- `ログアウトすると /login に戻り、/ を開くと /login に送られる`

Run: `pnpm test:e2e` → Task 5 前なので「/ が開く」の確認はヘッダの `ログアウト` ボタン以外（`page.url()` が `/` で終わる）で行う。PASS。

- [ ] **Step 6: 秘密がブラウザに出ないことを確かめる**

Run: `grep -rlE "service_role|postgres://" .open-next/assets` → 何も出ない。

- [ ] **Step 7: verify → コミットの提案**

---

### Task 5: DB 接続・骨格・各層のお手本（区分一覧の読み取り）

**Files:**
- Create: `drizzle.config.ts`、`scripts/db-pull-clean.mjs`、`src/db/schema.ts`・`src/db/relations.ts`（pull の生成物）、`src/db/client.ts`、`src/server/masters/item-categories.ts`、`src/server/masters/item-categories.int.test.ts`、`src/server/test-db.ts`、`src/app/(app)/layout.tsx`、`src/app/(app)/nav-items.ts`、`src/app/(app)/page.tsx`、`src/app/(app)/error.tsx`、`src/app/(app)/settings/item-categories/page.tsx`、`e2e/item-categories.spec.ts`
- Delete: `src/app/page.tsx`（Task 1 の仮）
- Modify: `package.json`、`eslint.config.mjs`・`.prettierignore`（`src/db/schema.ts`・`src/db/relations.ts` を除外）

**Interfaces:**
- Consumes: Task 4 の `requireUser()`、Task 2 の `integration` project
- Produces:
  - `type Db`（drizzle の postgres-js インスタンス型）
  - `createDb(connectionString: string): Db` — `postgres(cs, { max: 5, prepare: true })` を drizzle（`schema`・`relations` 付き）に渡す
  - `getDb(): Db` — `getCloudflareContext().env.HYPERDRIVE.connectionString` から `createDb`。リクエストごとに作る
  - `listItemCategories(db: Db = getDb()): Promise<{ id: string; name: string; sortOrder: number; isSuspended: boolean }[]>` — `sort_order`、`name` の順
  - `withRollback(fn: (db: Db) => Promise<void>): Promise<void>`（`src/server/test-db.ts`）— `TEST_DATABASE_URL` で接続しトランザクション内で `fn` を走らせ最後に必ずロールバック
  - `NAV_ITEMS: readonly { href: string; label: string }[]` — P2 §5.1 の順。P1 時点は `{ href: "/", label: "ホーム" }` と `{ href: "/settings/item-categories", label: "設定" }` だけ。画面ができるたびに足す

- [ ] **Step 1: `drizzle-kit pull` を手元の DB に向ける**

`drizzle.config.ts`: `dialect: "postgresql"`、`out: "./src/db"`、`dbCredentials.url: process.env.DATABASE_URL`、`schemaFilter: ["public"]`、`tablesFilter: ["*", "!__EFMigrationsHistory", "!app_environment", "!debug_fixture_*"]`、`introspect.casing: "camel"`。`scripts/db-pull-clean.mjs` は `src/db/meta/` と `src/db/*.sql` を消すだけ。script `"db:pull": "drizzle-kit pull && node scripts/db-pull-clean.mjs"`。`DATABASE_URL` は WinUI 版 `docker/up.ps1` の Postgres（5433）。共有 Supabase には向けない。

Run: `pnpm db:pull` → `src/db/` に `schema.ts`・`relations.ts`・`client.ts` だけ。`schema.ts` に `itemCategories` と `editPresences` があり、`__EFMigrationsHistory` が無い。`pnpm typecheck` が通る（通らない生成物の手直しは最小にし、`docs/conventions/db.md` に再適用の手順を 1 行書く）。

- [ ] **Step 2: 失敗する結合テストを書く**（`item-categories.int.test.ts`）

`withRollback` の中で、税区分の既存行の id を 1 つ取り（seed 済み）、`item_categories` に `{ name: "テスト区分B", sortOrder: 9001 }` と `{ name: "テスト区分A", sortOrder: 9001 }` と `{ name: "テスト区分C", sortOrder: 9000, isSuspended: true }` を入れ、`listItemCategories(db)` の末尾 3 件が

```ts
[
  { name: "テスト区分C", sortOrder: 9000, isSuspended: true },
  { name: "テスト区分A", sortOrder: 9001, isSuspended: false },
  { name: "テスト区分B", sortOrder: 9001, isSuspended: false },
]
```

（`id` は除いて比較）。Run: `pnpm test:integration` → FAIL

- [ ] **Step 3: `client.ts`・`test-db.ts`・`listItemCategories` を実装 → PASS**

停止中も返す（一覧で停止を表示するのは WinUI 版のマスタ画面と同じ）。ロールバックは drizzle の `tx.rollback()` で。

- [ ] **Step 4: 骨格と画面**

`(app)/layout.tsx` は `requireUser()` → ヘッダ（アプリ名「FarmFlow」、`NAV_ITEMS` のリンク、`signOut` のボタン「ログアウト」）＋`children`。`(app)/page.tsx`（ホーム）は見出し「ホーム」だけ（中身は P2 §5.2 の計画で作る）。`settings/item-categories/page.tsx` は `requireUser()` → `listItemCategories()` → shadcn の `Table` で「区分」「並び順」「状態（停止なら『停止中』）」。`error.tsx` は「データを読み込めませんでした。時間をおいて再読み込みしてください。」と再試行ボタン。

- [ ] **Step 5: E2E**（`e2e/item-categories.spec.ts`）

`ログインして設定を開くと区分の表が出る`（見出し「区分」の列がある、1 行以上）。Task 4 の E2E の「/ が開く」をヘッダの「ログアウト」ボタンの表示で確かめる形に直す。Run: `pnpm test:e2e` → PASS。Playwright MCP でも画面を開いて目で確かめる。

- [ ] **Step 6: DB 停止時の確かめ（Review Focus 5）**

WinUI 版の docker を止めて `/settings/item-categories` を開く → `error.tsx` の文言。確かめたら docker を戻す。

- [ ] **Step 7: お手本を登録**

`docs/conventions/README.md` の表と各層ファイルの「お手本」に: db → `src/db/client.ts`、server → `src/server/masters/item-categories.ts`（テストは `item-categories.int.test.ts`）、app → `src/app/(app)/settings/item-categories/page.tsx` と `src/app/login/actions.ts`。domain は「次の計画で指定」のまま。

- [ ] **Step 8: verify → `nextgen:harness-reviewer` → コミットの提案**

---

### Task 6: 手元の手順とドキュメント

**Files:**
- Modify: `AGENTS.md`（「コマンド」節）、`docs/harness/target.md`（今との差）、`docs/findings.md`
- Create: `docs/decisions/002-tech-foundation.md`

- [ ] **Step 1: AGENTS.md の「コマンド」**

`pnpm dev`・`pnpm preview`・`pnpm deploy`・`pnpm test`（unit / integration）・`pnpm test:e2e`・`pnpm db:pull`・`pnpm cf-typegen` を 1 行ずつ。手元の前提を 3 行で: WinUI 版 `../FarmFlow/docker/up.ps1` で Postgres を起動、依頼者が入れる変数の名前（`TEST_DATABASE_URL`・`DATABASE_URL`・`CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE`・`NEXT_PUBLIC_SUPABASE_URL`・`NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`・`E2E_EMAIL`・`E2E_PASSWORD`）と置き場（`.env.local`・`.dev.vars`）。値は書かない。

- [ ] **Step 2: ADR 002**

決めたこと: 手元・結合テストの DB は WinUI 版 docker、`drizzle-kit pull` の対象（除外テーブル）、E2E は `opennextjs-cloudflare preview` に向ける、CI は結合と E2E を載せない（F-007 待ち）、`proxy.ts` のスパイク結果と OpenNext の版、Auth の置き場（`src/app/_auth/`）、`getDb()` を server の既定引数で受ける形。

- [ ] **Step 3: findings に F-007**

「CI で結合テスト・E2E を回すためのスキーマの入れ方」。案 A: WinUI 側で `dotnet ef migrations script --idempotent` の SQL を出して Web リポジトリに置く（.NET を CI に入れない・置いた SQL の更新が手間）、案 B: 開発用 Supabase から `pg_dump --schema-only`（共有 DB に読み取りで触る）、案 C: CI に載せず手元の verify だけで担保。

- [ ] **Step 4: target.md の「今との差」を更新**（P2・P4・P7 を済または残りに）

- [ ] **Step 5: verify → コミットの提案**

---

### Task 7: Workers へのデプロイ（依頼者が手を動かす部分あり）

外向きの操作なので、各コマンドは依頼者の確認を得てから。秘密の値はエージェントが見ない（依頼者が自分の端末で入れる）。

- [ ] **Step 1: Hyperdrive を作る（依頼者）**

`pnpm wrangler hyperdrive create farm-flow-web --connection-string="<開発用 Supabase の接続文字列>" --caching-disabled`。出た id を `wrangler.jsonc` の `hyperdrive[0].id` に入れる（id は秘密ではない）。

- [ ] **Step 2: キャッシュ無効を確かめる（Review Focus 3）**

Run: `pnpm wrangler hyperdrive get <id>` → `caching.disabled: true`。

- [ ] **Step 3: ビルドとデプロイ**

`NEXT_PUBLIC_*` はビルド時に埋まるので、依頼者が `.env.production` に開発用 Supabase の値を入れてから `pnpm deploy`。

- [ ] **Step 4: 本番の Worker で確かめる**

Playwright MCP でデプロイ先 URL を開き、未ログインで `/login` に送られる → ログイン → 設定で区分の表が出る → ログアウト、を通す。Cloudflare の Workers のログに 500 が無い。

- [ ] **Step 5: ADR 002 に Worker 名・確かめた日・OpenNext の版を追記 → verify → コミットの提案**
