# バックアップ（ローカルダンプ）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 設定の「バックアップ」から、業務データ一式を `.dump`（JSON）としてダウンロードでき、結果が履歴に残って同じ画面に出る。

**Architecture:** 新しい機能 `src/features/backup/`。`createDump` が読み取り専用のトランザクション（REPEATABLE READ）で `public` の表を順に読み、Postgres に作らせた JSON の文字をつないで流す。入口は POST の Route Handler（このリポジトリで最初）。画面は fetch で受け切ってから保存する。

**Tech Stack:** Next.js 16 App Router（Route Handler）、OpenNext / workerd、Drizzle + postgres.js、Vitest、Playwright。依存は足さない。スキーマ・マイグレーションは変えない。

**Spec:** `docs/superpowers/specs/2026-12-19-backup-dump-design.md`（仮決定は `docs/findings.md` F-067）

## Global Constraints

- ファイルの形は設計書 §3 の文字どおり: `{"formatVersion":2,"schemaVersion":"<最後の tag>","dumpedAt":"<UTC の ISO>","tables":{"<表の名前>":[…]}}`。字下げなし。表と列の名前は DB のまま
- 行は `row_to_json(t)::text` を文字のままつなぐ。サーバーで行を `JSON.parse` しない・JS の数値に通さない
- 表の一覧は `src/platform/db/schema` の export から導く（`is(x, PgTable)`・`getTableName`）。手で列挙しない。表の名前は `sql.identifier` で渡す
- 読み取りは `db.transaction(fn, { isolationLevel: "repeatable read", accessMode: "read only" })`、先頭で `set local time zone 'UTC'`。`db` は接続そのもの（トランザクションの中身を渡さない）
- 1 回に読むのは 500 行（`where t.ctid > $1::tid order by t.ctid limit 500`、初回は `'(0,0)'`）。カーソルは使わない
- 履歴は読み取りのトランザクションの外で、`runInTransaction(db, userId, …)` を通して入れる。成功の行を入れてから JSON を閉じる
- ファイル名は `farmflow-YYYYMMDD-HHmmss.dump`（日本時間）
- 文言は設計書 §5・§6 の文字どおり: 「バックアップ」「バックアップ履歴」「バックアップを保存」「バックアップしています…」「保存しました。」「失敗しました。」「成功」「失敗」「出力日時 yyyy/MM/dd HH:mm」「出力先 」「まだ履歴はありません。」「業務データ一式をダンプファイル（.dump、中身は JSON）としてダウンロードします。復元はアプリからは行いません。」
- 規則（`rules/`）はテストを先に書く。書く前に `docs/conventions/features.md`・`app.md`・`platform.md` を読む。`src/app` は機能の `index.ts` からだけ import する
- Next.js 16: 書く前に `node_modules/next/dist/docs/01-app/01-getting-started/15-route-handlers.md` と route の API リファレンスを読む
- Bash のコマンドは先頭に `export PATH="/c/Users/Tokunaga/AppData/Local/Author Software/nvm/installs/v26.13.1:$PATH"` を付ける。DB を使うコマンドは 1 つずつ。`.env*`・`.dev.vars*` は読まない。`pnpm dev`・`pnpm preview` を手で起こさない（E2E が自分で起こす）。E2E は `pnpm exec playwright test --workers=1 <spec>`
- コミットはパスを名指しして main に（`git add -A` を使わない）。push しない。メッセージは `docs/conventions/` のコミットの決まり

## Review Focus

1. 未ログインの POST: ファイルを返さない（proxy の 307。Route Handler 単体でも 401）。Task 1 の E2E
2. `numeric` の末尾の 0・大きい値: ファイルの中で文字どおり。Task 1 の結合テスト
3. 500 行を超える表: 全件・重複なし。Task 1 の結合テスト
4. 途中の失敗: 履歴に「失敗」と文、流れは失敗で終わり、画面はファイルを保存しない。Task 1 の結合テスト・Task 2 の画面
5. ログインが切れたまま押した: ログイン画面の HTML を `.dump` として保存しない。Task 2（`redirect: "manual"` と `Content-Type` の確認）

---

### Task 1: ダンプを作るサーバーと入口（workerd で流れることを先に確かめる）

**Files:**
- Create: `src/platform/db/schema-version.ts`（＋ `schema-version.test.ts`）
- Create: `src/features/backup/rules/dump-file-name.ts`（＋ `.test.ts`）
- Create: `src/features/backup/server/dump.ts`（＋ `dump.int.test.ts`）
- Create: `src/features/backup/index.ts`
- Modify: `src/platform/auth/require-user.ts`（`findUser` を足す）
- Create: `src/app/(app)/settings/backup/download/route.ts`
- Create: `e2e/backup.spec.ts`

**Interfaces:**
- Produces:
  - `latestSchemaVersion(): string` — `drizzle/meta/_journal.json` の最後の `tag`
  - `dumpFileName(now: Date): string`
  - `createDump(db: Db, input: { userId: string; now: Date }): { fileName: string; body: ReadableStream<Uint8Array> }`（`server-only`。`index.ts` から export）
  - `dumpTableNames(): string[]`（スキーマから導いた表の名前。テストと `createDump` が使う）
  - `findUser(): Promise<{ userId: string; email: string } | null>`（送らない。`requireUser` はこれを使って書き直してよい）
  - `POST /settings/backup/download`

- [ ] **Step 1: 単体テストを先に書く**
  - `dumpFileName(new Date("2026-12-19T03:04:05Z"))` → `"farmflow-20261219-120405.dump"`
  - `dumpFileName(new Date("2026-12-31T15:00:00Z"))` → `"farmflow-20270101-000000.dump"`（日付またぎ）
  - `latestSchemaVersion()` が `/^\d{4}_/` に合い、`_journal.json` の最後の `tag` と等しい
- [ ] **Step 2: 落ちるのを確かめる** — `pnpm test:unit src/features/backup src/platform/db/schema-version.test.ts`
- [ ] **Step 3: `dumpFileName`・`latestSchemaVersion` を書く**（日本時間は `src/core/date-only.ts` の今あるやり方に合わせる）
- [ ] **Step 4: 通るのを確かめる**
- [ ] **Step 5: 結合テストを先に書く**（`dump.int.test.ts`。`withRollback` は使わない。`createDb(testDatabaseUrl())` でデータをコミットし、`afterEach` で自分が入れた行と `backup_history` の行を消し、`$client.end()` する。流れは `new Response(body).text()` で読み切る）
  - 読み切った文字が `JSON.parse` でき、`formatVersion === 2`、`schemaVersion === latestSchemaVersion()`、`dumpedAt === now.toISOString()`
  - `Object.keys(tables).sort()` が `select tablename from pg_tables where schemaname = 'public'` の結果（sort）と等しい
  - `numeric` の列に `1.50` と `12345678901234.5678`（列の桁に収まる値に合わせる）を入れた行について、読み切った文字（parse する前）に `:1.50` と その大きい値の文字が含まれる
  - 1 つの表に 1201 行入れると、`tables[その表]` に入れた 1201 行が全部あり、id に重複が無い
  - 成功のあと `backup_history` に 1 行: `status = 'succeeded'`、`file_name = fileName`、`created_by = userId`、`schema_version = latestSchemaVersion()`、`finished_at` が入っている
  - 失敗: 読みの途中で例外を起こす（テスト用に `createDump` の第 3 引数 `tableNames` で実在しない表の名前を渡せるようにする。既定は `dumpTableNames()`）と、流れを読み切る Promise が reject し、`backup_history` に `status = 'failed'`・`error_message` が空でない行が 1 行
- [ ] **Step 6: 落ちるのを確かめる** — `pnpm test:integration src/features/backup`
- [ ] **Step 7: `createDump` を書く**（設計書 §4 の 0〜6。背圧に従い、どこからも待たれない Promise に頼らない）
- [ ] **Step 8: 通るのを確かめる**
- [ ] **Step 9: `findUser` と Route Handler を書く**（設計書 §4「入口」。`findUser()` が `null` なら 401。ヘッダ 4 つ。`getDb()` は 1 回）
- [ ] **Step 10: E2E を書いて通す**（`e2e/backup.spec.ts`。画面はまだ無いので `page.request` で叩く）
  - ログインして `page.request.post("/settings/backup/download")` → 200、`content-disposition` が `attachment; filename="farmflow-\d{8}-\d{6}\.dump"` に合う、本文が JSON で `formatVersion === 2`、`tables.units` が配列で 1 行以上、`tables.backup_history` がある
  - ログインしていない `request.newContext({ maxRedirects: 0 })` の POST → 307 で `location` が `/login` で終わる
  - Run: `pnpm exec playwright test --workers=1 backup`
  - これが workerd + Hyperdrive で流れることの確かめ。通らなければ流れの組み立てを直す（設計を変えるなら報告に書く）
- [ ] **Step 11: `node scripts/verify.mjs` を通してコミット**

### Task 2: 画面（ボタン・履歴）とメニュー

**Files:**
- Create: `src/features/backup/rules/history-row.ts`（＋ `.test.ts`）
- Create: `src/features/backup/server/history.ts`（＋ `history.int.test.ts`）
- Create: `src/features/backup/components/backup-panel.tsx`
- Modify: `src/features/backup/index.ts`
- Create: `src/app/(app)/settings/backup/page.tsx`
- Modify: `src/app/(app)/nav-items.ts`（`SETTINGS.children` の最後に `{ href: "/settings/backup", label: "バックアップ" }`）
- Modify: `e2e/backup.spec.ts`
- Modify（要れば）: `src/components/form/busy-overlay.tsx`（文字を出せなければ、任意の文字を受けられるようにする）

**Interfaces:**
- Consumes: `POST /settings/backup/download`（Task 1）
- Produces:
  - `historyRow(h: { startedAt: Date; status: "succeeded" | "failed"; fileName: string | null; errorMessage: string | null }): { status: "成功" | "失敗"; title: string; subtitle: string }`
  - `listBackupHistory(db: Db): Promise<…[]>`（`started_at` の降順、全件）

- [ ] **Step 1: 単体テストを先に書く**（`historyRow`）
  - 成功・`startedAt = 2026-12-19T03:04:05Z`・`fileName = "farmflow-20261219-120405.dump"` → `{ status: "成功", title: "出力日時 2026/12/19 12:04", subtitle: "出力先 farmflow-20261219-120405.dump" }`
  - 成功・`fileName = null` → `subtitle: "出力先 "`
  - 失敗・`errorMessage = "接続できません"` → `subtitle: "接続できません"`
  - 失敗・`errorMessage = "  "`・`fileName = "a.dump"` → `subtitle: "a.dump"`
  - 失敗・どちらも無い → `subtitle: "失敗"`
- [ ] **Step 2: 落ちるのを確かめてから `historyRow` を書き、通す**
- [ ] **Step 3: `listBackupHistory` の結合テスト（`withRollback` でよい。2 行入れて新しい順）を書き、落ちるのを確かめてから書いて通す**
- [ ] **Step 4: ページと部品を書く**（設計書 §5。ページは 1 行目で `requireUser()`。部品は client）
  - 押す → 覆い「バックアップしています…」→ `fetch("/settings/backup/download", { method: "POST", redirect: "manual" })`
  - `opaqueredirect` か 401 → `window.location.assign("/login")`
  - 200 かつ `content-type` が `application/json` で始まる → `await res.blob()` → `content-disposition` の名前で保存（`<a download>` と blob URL。使い終えたら `URL.revokeObjectURL`）→ toast「保存しました。」＋ファイル名 → `router.refresh()`
  - それ以外・`blob()` が失敗 → 保存せず toast「失敗しました。」→ `router.refresh()`
  - 履歴は 状態のバッジ・1 行目・2 行目。無ければ「まだ履歴はありません。」
- [ ] **Step 5: E2E を足して通す**
  - メニューの「バックアップ」から開く → ［バックアップを保存］→ `page.waitForEvent("download")`（クリックと `Promise.all`）→ `suggestedFilename()` が `farmflow-\d{8}-\d{6}\.dump` に合う → ファイルを読んで `formatVersion === 2`・`tables.partners` が配列 → 画面に「保存しました。」、履歴の先頭に「成功」と そのファイル名
  - Run: `pnpm exec playwright test --workers=1 backup auth`
- [ ] **Step 6: 画面を目で見る**（スクリーンショットを撮って崩れが無いか。報告に置き場所を書く）
- [ ] **Step 7: `node scripts/verify.mjs` を通してコミット**
