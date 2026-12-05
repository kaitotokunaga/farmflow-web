# データモデルの作り直しと切り替え Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 新しいスキーマ（34 表・6 ビュー）を Web 版が持ち、旧 DB のダンプから 1 トランザクションで全件を移して、画面と帳票の結果が旧と一致することを照合で示せる状態にする。

**Architecture:** スキーマは手で書く Drizzle（`src/platform/db/schema/`）を正にし、`drizzle-kit generate` のマイグレーション（`drizzle/`）で入れる。切替だけに使うコードは `src/migration/` に隔離し、`legacy` スキーマ（旧のダンプ）から `public` へ INSERT … SELECT で移し、請求／支払の印字スナップショットは legacy-port の組み立てを通して作る。結合テストは使い捨ての DB（`farm_flow_web_test`）に旧スキーマとマイグレーションを入れて流す。

**Tech Stack:** Drizzle ORM 0.45 / drizzle-kit 0.31、postgres.js、zod 4、Vitest（unit / integration）、tsx（CLI 実行。新規の devDependency）、手元の Postgres 17（docker `farmflow-pg-test`、ポート 5433）

**Spec:** `docs/superpowers/specs/2026-12-05-data-model-redesign-design.md`（以下「設計」）。§番号は設計の節

## Global Constraints

- 旧のプロジェクト（共有 Supabase）と本番には一切つながない・書かない。エージェントが触る DB は手元の docker だけ。本番への適用（`cutover`・`db:migrate`）は依頼者が行う
- `.env*`・`.dev.vars*` を読まない・表示しない。`TEST_DATABASE_URL`・`DATABASE_URL` は環境変数として使うだけ
- `.claude/hooks/` のうち手で直してよいのは `data-guard.*` だけ（ADR 004）。`scripts/verify.mjs` は直さない
- コミットしない（依頼者の指示: ver1 まで。各タスクの「Commit」の段は飛ばし、`node scripts/verify.mjs` の通過で区切る）
- 型・名前・キー・FK・取消・追記だけ・楽観ロック・スナップショットの規則は設計 §3 のとおり（金額 `integer`、数量と明細単価 `numeric(18,4)`、税率 `numeric(5,2)`、暦日 `date`、制約名 `<表>_<列>_<種類>`、enum は英小文字）
- ID は旧の uuid を保つ。`auth.users` への FK は張らない
- 移行は 1 トランザクション。照合が 1 つでもずれたら例外で全体を戻す（設計 §6.6・§7）
- 種まきの固定 ID: 自社取引先 `00000000-0000-0000-0000-000000000001`、税率区分 非課税 `12121212-1212-1212-1212-121212121201`・軽減 `…1202`・標準 `…1203`。中身は Q-039（`../FarmFlow/docs/requirements/open-questions.md`）と WinUI の EF の種まきに合わせる
- エラーメッセージは日本語。conflict の文言は `CONFLICT_MESSAGE`（`src/platform/errors.ts`）を使う
- 新しいコードから `src/legacy-port/` を import しない。例外は `src/migration/` だけ（このタスク群で lint に足す）

## Review Focus

1. 旧データの `quantity = 0` が、重量清算かつ仕入の行だけ NULL になり、収穫・標準方式の 0 は 0 のまま残る → Task 7 の結合テストで両方を固定する
2. 取消済み（最新リビジョンが `is_void`）の伝票と請求／支払が、在庫・集計・未算入から外れる → Task 5（ビュー）と Task 7 のテスト
3. 返金があって充当が未リンク（Q-068）の取引先の未充当が、旧 MV と同じ式で出る → Task 5 のテストと Task 9 の照合
4. 締め直しで印刷マージのメンバーが消えた明細を指すとき、スナップショットが組み立ての prune と同じ結果になる → Task 8 のテスト
5. 採番: 旧の `last_value` が既存の番号の最大より小さいとき、移行後の次の番号が既存とぶつからない → Task 7 のテスト

---

## ファイルの地図

| 置き場 | 役割 |
|---|---|
| `src/platform/db/schema/{enums,masters,purchases,sales,settlements,inventory,system,views,index}.ts` | 新しいスキーマ（手書き）。`index.ts` が全部を export。今の `schema.ts`・`relations.ts`（pull の生成物）は消す |
| `drizzle/` | `drizzle-kit generate` の出力。関数・トリガー・権限は `--custom` の SQL |
| `src/platform/db/seed.ts` | `seed(tx)`。固定 ID の種まき（`ON CONFLICT DO NOTHING`） |
| `src/platform/tx/version.ts` | 楽観ロックと版の行（`revision.ts` を置き換え） |
| `src/migration/` | 切替だけに使うコード。切替が済んだら丸ごと消す |
| `src/migration/legacy-schema.sql` | 旧スキーマの DDL（docker の DB から `pg_dump --schema-only`、`public` を `legacy` に置き換えたもの）。テスト用 |
| `src/testing/test-database.ts` | 結合テストの DB の URL（`farm_flow_web_test`）を出す |
| `docs/runbooks/cutover.md` | 依頼者が本番で流す手順 |

---

### Task 1: 決定と道具を新しい持ち方に切り替える

**Files:**
- Create: `docs/decisions/009-web-owns-schema.md`, `docs/decisions/010-current-state-plus-versions.md`
- Modify: `docs/decisions/README.md`, `docs/decisions/004-data-guard.md`, `docs/decisions/007-db-first-data-access.md`（併用の前提の部分を 009 で置き換えたと注記）, `AGENTS.md`（禁止事項・コマンド・置き場の表）, `.claude/hooks/data-guard.mjs`, `.claude/hooks/data-guard.test.mjs`, `drizzle.config.ts`, `package.json`, `docs/superpowers/specs/2026-12-05-server-foundation-design.md`（冒頭に「§3・§5.3〜5.5 はデータモデルの設計で置き換え」）, `docs/superpowers/specs/2026-12-05-data-model-redesign-design.md`（状態を「採用」に）
- Delete: `scripts/db-pull-clean.mjs`

**Interfaces:**
- Produces: `pnpm db:generate`（`drizzle-kit generate`）、`pnpm db:migrate`（`drizzle-kit migrate`）、`pnpm db:seed`（`tsx scripts/db-seed.ts`。中身は Task 4）、`pnpm cutover`（`tsx src/migration/cli.ts`。中身は Task 9）。`drizzle.config.ts` は `schema: "./src/platform/db/schema/index.ts"`、`out: "./drizzle"`、`schemaFilter: ["public"]`、`casing` の指定なし（列名は schema に snake_case で書く）

- [ ] **Step 1: data-guard のテストを新しい規則に書き換える（先に失敗させる）**

`data-guard.test.mjs` の期待:
- 止める: `pnpm drizzle-kit push`、`npx drizzle-kit drop`、`pnpm cutover run --url postgres://x@db.example.com/postgres --allow-remote`、`tsx src/migration/cli.ts run --allow-remote`、`wrangler dev --remote`（今のまま）
- 通す: `pnpm drizzle-kit generate`、`pnpm db:generate`、`pnpm db:migrate`、`pnpm cutover run --url postgres://postgres:pw@127.0.0.1:5433/farm_flow_web_dev`
- 止めるときのメッセージ: push／drop は「`drizzle-kit push`・`drop` は使わない。スキーマの変更は `pnpm db:generate` でマイグレーションを作る」、`--allow-remote` は「手元以外の DB への切替・移行は依頼者が流す（AGENTS.md）」

Run: `node --test .claude/hooks/data-guard.test.mjs` → FAIL

- [ ] **Step 2: `data-guard.mjs` を直して通す**（generate／migrate の禁止を外し、push／drop と `--allow-remote` を止める）

Run: `node --test .claude/hooks/` → PASS

- [ ] **Step 3: ADR 009・010 を書く**

- 009「スキーマを Web 版が持つ（新しいプロジェクトへの一括切替）」: 背景（併用をやめた依頼者の決定 2026-12-05）、決定（設計 §7 の道具 3 つと段、旧のプロジェクトには書かない、本番への適用は依頼者、旧は 3 か月残す）、ADR 004・007 のどこを置き換えるか
- 010「版の持ち方は今の状態＋追記するスナップショット」: 設計 §2 の 3 案と採用理由、§3.7〜3.9 の要点
- README の表に 2 行

- [ ] **Step 4: AGENTS.md を直す**

- 「共有 DB のスキーマ…を変えない。Drizzle のマイグレーションを作らない・流さない」を「スキーマは `src/platform/db/schema/` が正。変更は `pnpm db:generate` で作り、生成された SQL を読む。適用済みのマイグレーションは直さない。旧のプロジェクト（WinUI 版の Supabase）には何も書かない。本番への `db:migrate`・`cutover` は依頼者が流す」に置き換える
- `drizzle-kit pull` の段落と `db:pull` のコマンドを消し、`db:generate`・`db:migrate`・`db:seed`・`cutover` を足す
- 「併用期間中、サーバー側のデータキャッシュを使わない」は残す（キャッシュは別に決める。F-012 の扱いは変えない）
- 置き場の表に `src/migration/`（切替だけ。legacy-port を import してよい唯一の場所。切替後に消す）を足す

- [ ] **Step 5: `package.json`（scripts と devDependency `tsx`）と `drizzle.config.ts` を Interfaces のとおりにし、`pnpm install` を流す**

- [ ] **Step 6: 確かめる**

Run: `node scripts/verify.mjs` → 全部通る（スキーマはまだ旧のまま。typecheck が通ること）

---

### Task 2: 結合テストを使い捨ての DB で流す

**Files:**
- Create: `src/testing/test-database.ts`, `src/migration/legacy-schema.sql`
- Modify: `vitest.integration-setup.mts`, `src/testing/with-rollback.ts`

**Interfaces:**
- Produces: `testDatabaseUrl(): string`（`TEST_DATABASE_URL` のデータベース名を `farm_flow_web_test` に替えた URL。`TEST_DATABASE_URL` が無ければ今と同じ文言で投げる）。globalSetup は毎回、`farm_flow_web_test` を DROP（`WITH (FORCE)`）→ CREATE → `legacy-schema.sql` を流す → `drizzle/` を `migrate()`（`drizzle-orm/postgres-js/migrator`）→ `seed()`（Task 4 で中身が入るまでは無ければ飛ばす）。`withRollback` は `testDatabaseUrl()` につなぐ

- [ ] **Step 1: `legacy-schema.sql` を作る**

`docker exec farmflow-pg-test pg_dump -U postgres --schema-only --no-owner --no-privileges -n public postgres` の出力の `public.` と `CREATE SCHEMA public` を `legacy` に置き換え、先頭に `CREATE SCHEMA IF NOT EXISTS legacy;` と、生成したコマンド・日付を 1 行のコメントで残す。MV 4 つと索引を含むこと（`grep -c "MATERIALIZED VIEW" src/migration/legacy-schema.sql` が 4 以上）

- [ ] **Step 2: テストを書く** `src/testing/test-database.int.test.ts`

```ts
it("結合テストの DB は farm_flow_web_test で、legacy と public が両方ある", async () => {
  const db = createDb(testDatabaseUrl());
  const rows = await db.execute(sql`select current_database() as d,
    to_regclass('legacy.purchase_documents') is not null as legacy`);
  expect(rows[0]).toEqual({ d: "farm_flow_web_test", legacy: true });
  await db.$client.end();
});
```

- [ ] **Step 3: globalSetup と `withRollback` を Interfaces のとおりに直す**（この時点の `drizzle/` は空でよい）

- [ ] **Step 4: `pnpm test:integration` → この新しいテストは PASS。今ある結合テスト（tx・presence・masters）は旧スキーマ前提なので落ちてよい。Task 6 で直すまで `describe.skip` にはせず、落ちる一覧をレポートに書く**

---

### Task 3: マスタと共通の仕組みのスキーマ

**Files:**
- Create: `src/platform/db/schema/{enums,masters,system,index}.ts`, `drizzle/`（generate の出力）、`drizzle/<番号>_functions.sql`（`pnpm db:generate --custom --name=functions`）
- Delete: `src/platform/db/schema.ts`, `src/platform/db/relations.ts`（`client.ts` の import も直す）
- Test: `src/platform/db/schema/masters.int.test.ts`

**Interfaces:**
- Produces: 全 enum（設計 §6.2 の右辺の値。`pgEnum` の変数名は camelCase、型名は snake_case: `purchase_kind`・`rounding_target`・`rounding_method`・`pricing_mode`・`unit_price_tax_mode`・`shipping_status`・`settlement_side`・`delivery_status`・`cash_progress`・`seal_choice`・`adjustment_sign`・`adjustment_reason`・`backup_status`・`number_scope`・`presence_target`・`version_change`）。表: 設計 §4.1 の 12 表と §4.6 の 3 表。SQL 関数 `set_audit()`（INSERT で `created_by`、UPDATE で `updated_at = now()` と `updated_by`。値は `nullif(current_setting('app.user_id', true), '')::uuid`）と `guard_append_only()`（§3.7。後の表でも使う）。監査列を持つ全表に `set_audit` のトリガー。全表で RLS を有効にし、anon／authenticated からすべての権限を外す（同じ custom SQL。今後の表にも効くよう `ALTER DEFAULT PRIVILEGES` も）
- 監査列の組み立ては `schema/system.ts` の `auditColumns()` 1 つにまとめ、各表で展開する

- [ ] **Step 1: 失敗する結合テストを書く**（`withRollback` の中。各 1 ケース）
  - `partners` に役割が全部 OFF の行 → CHECK 違反（`partners_role_check`）
  - 登録ありで番号が `T123` → CHECK 違反
  - 自社（`is_system_company`）を 2 行 → 一意違反
  - `items` に `stock_low = 10, stock_max = 5` → CHECK 違反。片方だけ NULL → CHECK 違反
  - `item_categories` で仕入先で分ける ON・在庫管理 OFF → CHECK 違反
  - `company_profile` を 2 行 → 失敗
  - `set_config('app.user_id', '<uuid>', true)` のあとに `units` を INSERT → `created_by` がその uuid。UPDATE → `updated_at` が進み `updated_by` が入る
  - anon で `select * from partners` → 権限エラー（`set local role anon`）

Run: `pnpm test:integration -- masters` → FAIL（表が無い）

- [ ] **Step 2: スキーマを書き、`pnpm db:generate` と custom SQL を作る。生成された SQL を読み、制約名が `<表>_<列>_<種類>` になっていることを確かめる**

- [ ] **Step 3: `pnpm test:integration -- masters` → PASS**

- [ ] **Step 4: `pnpm typecheck` → `schema.ts` を import していた箇所（masters の server・presence・tx）が落ちる一覧をレポートに書く。直すのは Task 6**

---

### Task 4: 伝票・請求支払・在庫・採番のスキーマと種まき

**Files:**
- Create: `src/platform/db/schema/{purchases,sales,settlements,inventory}.ts`, `src/platform/db/seed.ts`, `scripts/db-seed.ts`, `drizzle/<番号>_append_only.sql`（custom）
- Modify: `src/platform/db/schema/{system,index}.ts`（`number_sequences`・`edit_presences`・`backup_history` はここ）
- Test: `src/platform/db/schema/transactions.int.test.ts`, `src/platform/db/seed.int.test.ts`

**Interfaces:**
- Produces: 設計 §4.2〜4.6 の表すべて（`purchase_documents`・`purchase_lines`・`purchase_line_auxiliaries`・`purchase_document_versions`・`sales_*` 4 表・`settlement_units`・`settlement_adjustment_lines`・`settlement_unit_versions`・`cash_entries`・`cash_allocations`・`cash_refund_allocations`・`offsets`・`offset_generations`・`carryovers`・`inventory_adjustments`・`inventory_adjustment_auxiliaries`）。`seed(tx: Db): Promise<void>`
- 版の表と取消マークの表に `guard_append_only` のトリガー
- 複合 FK `(…_id, side)` は `settlement_units (id, side)` と `cash_entries (id, side)` の unique を参照

- [ ] **Step 1: 失敗する結合テストを書く**
  - `purchase_lines` で `quantity` NULL・`line_amount` 100 → CHECK 違反
  - 収穫（`kind = 'harvest'`）の伝票に `settlement_unit_id` → CHECK 違反
  - `cash_allocations` で入金（receivable）を支払（payable）の単位に充当 → FK 違反
  - `cash_entries` の `amount` を UPDATE → トリガーが拒む。`cancelled` を false → true の UPDATE は通る。true → false は拒む。DELETE は拒む
  - `purchase_document_versions` の UPDATE と DELETE → 拒む
  - `settlement_units` で請求の `transfer_due_date` が NULL → CHECK 違反。発行日より前 → CHECK 違反
  - `carryovers` で from = to → CHECK 違反
  - `inventory_adjustments` で delta ≠ after − before → CHECK 違反
  - `number_sequences` の period `2026-1` → CHECK 違反
  - seed: `seed(tx)` を 2 回流しても行数が変わらず、標準税率区分 `12121212-1212-1212-1212-121212121203` と自社取引先 `00000000-0000-0000-0000-000000000001` がある

- [ ] **Step 2: スキーマと custom SQL と `seed.ts` を書き、`pnpm db:generate`。種まきの中身は Q-039 と WinUI の EF の種まき（`../FarmFlow/FarmFlow.Infrastructure/Persistence/` の HasData と種まきのスクリプト）から写す**

- [ ] **Step 3: globalSetup で `seed()` を流すようにし、`pnpm test:integration -- schema seed` → PASS**

---

### Task 5: 集計ビュー

**Files:**
- Create: `src/platform/db/schema/views.ts`
- Modify: `src/platform/db/schema/index.ts`
- Test: `src/platform/db/schema/views.int.test.ts`

**Interfaces:**
- Produces: `pgView` で 6 つ（設計 §5）: `inventoryBalances`・`inventoryBalanceAuxiliaries`・`offsetAmounts`・`cashEntryBalances`・`partnerActivitySummaries`・`documentDailyTotals`。列名は旧 MV と同じ意味の snake_case（旧 MV の列名をそのまま使えるものは使う）
- 式の正は旧 MV の定義（手元の docker で `select pg_get_viewdef('public.<mv>'::regclass, true)`。4 つ）。旧の表の結合を新の表に読み替えるだけで、式（未充当・未確定・自社と利用停止の除外・外税／内税の分け方）は変えない。設計 §5 の「注意」5 点を守る

- [ ] **Step 1: 失敗する結合テストを書く**（各ケースで新の表に最小のデータを入れて、ビューの 1 行を見る）
  - 在庫: 区分が仕入先で分けない → 仕入先 NULL の 1 行。分ける → 仕入先ごと。収穫も同じ規則。取消の伝票は数えない。在庫管理 OFF の区分は出ない
  - 付帯の残が 0 の行は出ない
  - 相殺の今の額は世代番号の最大の行
  - 未充当: 入金 10000、請求充当 6000、返金 −1000 を返金充当でリンク → 未充当 3000。リンクしない返金 → 「符号付き合計 − 請求充当」で 3000
  - 取引先の支払総額から、所属する仕入の明細に `quantity IS NULL` がある支払を除く
  - 仕入の件数と未算入は、ヘッダの `partner_id` が NULL の伝票を数えない
  - 日ごとの合計: 外税と内税を別の列に出す

- [ ] **Step 2: ビューを書き、`pnpm db:generate` → `pnpm test:integration -- views` → PASS**

---

### Task 6: 土台を新しいスキーマに合わせる

**Files:**
- Create: `src/platform/tx/version.ts`, `src/platform/tx/version.int.test.ts`
- Delete: `src/platform/tx/revision.ts`, `src/platform/tx/revision.int.test.ts`
- Modify: `src/platform/tx/{run-in-transaction,number-sequence,pg-errors}.ts` とそのテスト、`src/platform/action-result.ts`、`src/platform/presence/presence.ts` とテスト、`src/features/masters/server/item-categories.ts` とテスト、`src/app/(app)/settings/item-categories/page.tsx`（列名が変わる分だけ）、`docs/conventions/{platform,features}.md`、`docs/harness/target.md`、`docs/findings.md`

**Interfaces:**
- Produces:
  - `bumpVersion(tx: Db, table: VersionedTable, id: string, expected: number): Promise<number>` — `UPDATE … SET version = version + 1 WHERE id = $id AND version = $expected RETURNING version`。0 行なら `conflict()` を投げる。`VersionedTable` は `version` 列を持つ表の Drizzle オブジェクトの和
  - `appendVersion(tx: Db, kind: "purchase" | "sales" | "settlementUnit", parentId: string, version: number, change: VersionChange, snapshot: unknown, opts?: { migrated?: boolean }): Promise<void>`
  - `runInTransaction<T>(db: Db, userId: string | null, fn: (tx: Db) => Promise<T>): Promise<T>` — 先頭で `select set_config('app.user_id', $userId, true)`。`markRefresh`・`MaterializedView`・採番のやり直しは消す
  - `allocateSequence(tx: Db, scope: NumberScope, period: string): Promise<number>`（`NumberScope` は enum の値の型）。`NUMBER_UNIQUE_CONSTRAINTS` は消す
  - `VERSION_UNIQUE_CONSTRAINTS`（版の表の `unique(親, version)` の名前 3 つ）。`handleAction` は一意違反がこれに当たれば conflict にする（念のための網）
  - presence の `targetType` は `presence_target` の値の型
- 設計 §8 の `closeSettlementUnit` は、請求・支払の機能の計画で作る（この計画では作らない）

- [ ] **Step 1: テストを書き換える（失敗させる）**
  - `bumpVersion`: expected が合えば 2 を返す。合わなければ `BusinessError`（code `conflict`）で、行の version は 1 のまま
  - `appendVersion`: 同じ版を 2 回足すと一意違反 → `handleAction` が conflict を返す
  - `runInTransaction(db, "<uuid>", …)` の中で INSERT した `units` の `created_by` がその uuid
  - `allocateSequence(tx, "purchase", "202612")` を 2 回 → 1, 2。並行に 2 つ → 重ならない（今のテストを移す）
  - presence と区分一覧のテストは、今の期待のまま新しいスキーマで通す

- [ ] **Step 2: 実装を直し、`pnpm test:integration` → 全部 PASS（Task 2 で落ちた一覧がなくなる）**

- [ ] **Step 3: 規約を直す**（`platform.md` P1: スキーマは `schema/` が正、generate したマイグレーションの SQL を読む、適用済みは直さない／P2: 本番への適用は依頼者。`features.md` F5 から markRefresh を消す／F6 を `bumpVersion` ＋ `appendVersion` に。スナップショットの形は機能の `rules/` に zod で 1 つ。`target.md` のフェーズの行。`findings.md` F-016 を「新しいスキーマで解消（採番は Web だけ）」で閉じる）

- [ ] **Step 4: `node scripts/verify.mjs` → PASS**

---

### Task 7: 移す前の確認とデータの移し替え（SQL）

**Files:**
- Create: `src/migration/{precheck,copy-masters,copy-documents,copy-settlements,copy-numbering}.ts`, `src/migration/fixtures/legacy-sample.ts`
- Modify: `eslint.config.mjs`（`src/migration/**` は `@/legacy-port/**`・`@/platform/**`・`@/core/**`・`@/features/*/index`（とその server 入口）を import してよい。`src/migration` を他から import することは禁止）、`src/testing/eslint-boundaries.test.ts`（この 2 つを固定）
- Test: `src/migration/copy.int.test.ts`, `src/migration/precheck.int.test.ts`

**Interfaces:**
- Produces:
  - `precheck(tx: Db): Promise<PrecheckReport>` — `{ blocking: { name: string; count: number }[]; info: { name: string; count: number }[] }`。設計 §6.5 の各項目を 1 つの名前で。「報告だけ」と書かれた 3 つ（ヘッダの仕入先が NULL の仕入、今のデータに無い明細を指す印刷調整、`-infinity` の充当）と「quantity = 0 の行（収穫・標準方式）」は `info`、ほかは `blocking`
  - `copyMasters(tx)`（マスタ 12 表・閾値・組織情報）, `copyDocuments(tx)`（仕入・販売の今の状態・明細・付帯・版、棚卸と付帯）, `copySettlements(tx)`（請求／支払の今の状態・調整行・print_layout、入出金・充当・返金充当・相殺・世代・繰越）, `copyNumbering(tx)`（採番・バックアップの履歴）: すべて `Promise<void>`。`legacy.*` から `public.*` へ INSERT … SELECT。変換は設計 §6.1〜6.4（版の snapshot は伝票だけ。請求／支払の版は Task 8）。enum の範囲外は CASE の ELSE で `raise exception`（SQL の関数 `legacy_enum_error(text)` を使ってよい。移行の中で作って消す）
  - `insertLegacySample(tx): Promise<LegacySampleIds>` — `legacy` に入れる代表データ（区分 2 つ（重量清算・在庫を仕入先で分ける／標準）、取引先 3（自社・仕入先・得意先）、仕入 2 リビジョン（2 つめが最新）＋未確定の行、収穫 1、取消の販売 1、販売 1、請求 1 と支払 1（それぞれ 2 リビジョン、印刷マージあり）、入金・返金・充当・返金充当・相殺 2 世代・繰越、棚卸 1、採番の last_value が既存の番号より小さい scope 1 つ）。Task 8・9 のテストも使う

- [ ] **Step 1: 失敗する結合テストを書く**（各テストは `withRollback` の中で `public` を TRUNCATE してから `insertLegacySample`）
  - precheck: 相殺の `is_latest` の世代が最大の世代番号でない相殺 → `blocking` が 1。最新の請求／支払の参照と伝票の current_settlement_unit_id が食い違う → `blocking` が 1
  - precheck: サンプルでは `blocking` がすべて 0。`legacy.purchase_document_revisions` の `is_latest` を 2 件にすると `blocking` の該当が 1
  - 行数: 設計 §6.6 の「行数」のとおり、旧と新が一致する
  - 重量清算の仕入の `quantity = 0` の行は NULL、収穫の 0 は 0（Review Focus 1）
  - 取消の販売は `voided_at` が入る（Review Focus 2）
  - `apply_surcharge = false` の販売明細は加算の 3 列が NULL
  - 充当日が `-infinity` の充当は入金日になる
  - 採番: last_value は旧の値と既存の番号の連番の最大の大きい方。`allocateSequence` の次の番号が既存と重ならない（Review Focus 5）
  - 伝票の版: リビジョンの数だけ行があり、`change` が created → updated、snapshot がヘッダ・明細・付帯の入れ子で `format: 1`
  - 閾値: spec_id が NULL の閾値は `items`、ある閾値は `specs` に入る
  - enum の範囲外（`legacy.units` ではなく `legacy.rounding_rules.method = 9`）→ 例外

- [ ] **Step 2: 実装して PASS させる。`pnpm test:integration -- migration`**

---

### Task 8: 請求／支払の印字スナップショット

**Files:**
- Create: `src/features/settlements/rules/version-snapshot.ts`（zod と型）、`src/features/settlements/rules/version-snapshot.test.ts`、`src/features/settlements/index.ts`（rules の export だけ）、`src/migration/snapshots/{load-legacy-store,build-settlement-versions}.ts`
- Test: `src/migration/snapshots/build-settlement-versions.int.test.ts`

**Interfaces:**
- Produces:
  - `settlementVersionSnapshot`（zod）と `SettlementVersionSnapshot` 型。設計 §4.4.1 の 9 キー、§3.9 の値の書き方（金額は数値、数量・単価・税率は十進数の文字列、日付は `YYYY-MM-DD`）
  - `loadLegacyStore(tx: Db, today: DateOnly): Promise<InMemoryAppDataStore>` — `legacy.*` を legacy-port の entity の形に読み替えて `store.load(table, rows, { kind: "all" })` で全部入れる
  - `buildSettlementVersions(tx: Db, store: AppDataStore): Promise<void>` — 請求／支払の全リビジョンについて `settlement_unit_versions` を 1 行ずつ足す（`migrated = true`）。入力がそろう版は `build(store, unit, unit.issueDate)` の結果を snapshot にし、そろわない版は header・amounts・taxBuckets だけにする（設計 §6.4）。マージの `newId` で出る ID は、版の中で決まった順（旧のマージグループの ID を使えるならそれ）にして、同じ入力なら同じ snapshot になるようにする
- `print_layout` の形は設計 §4.4.2

- [ ] **Step 1: 失敗する単体テストを書く**（`version-snapshot.test.ts`）: 正しい形は通る。金額が文字列・日付が `2026/12/01`・`format` が無い → 失敗

- [ ] **Step 2: 失敗する結合テストを書く**（サンプルで `copy*` の後に流す）
  - 版の数 = 旧のリビジョンの数。全部 zod を通る
  - 最新の版の `taxBuckets` の税額の合計 = `settlement_units.tax_total`、税込の合計 = `clearing_amount`
  - 最新の版の `lines` が、legacy-port の `build` に同じ store を入れた結果の行と一致する
  - 消えた明細を指すマージのメンバーは snapshot の `printLayout` と `lines` に出ない（Review Focus 4）
  - 同じ入力で 2 回作ると snapshot が同じ（決まった順）

- [ ] **Step 3: 実装して PASS させる**

---

### Task 9: 照合と切替の実行

**Files:**
- Create: `src/migration/{postcheck,prepare-legacy,run-cutover,cli}.ts`
- Test: `src/migration/run-cutover.int.test.ts`

**Interfaces:**
- Produces:
  - `postcheck(tx: Db, store: AppDataStore): Promise<void>` — 設計 §6.6 の 9 項目。ずれたら `CutoverCheckError`（項目名と、ずれた最初の 5 件のキーと値を持つ）を投げる。旧 MV は照合の前に `REFRESH MATERIALIZED VIEW legacy.<mv>`
  - `runCutover(tx: Db, today: DateOnly): Promise<CutoverReport>` — `public` の業務の表がすべて空であることを確かめる（空でなければ投げる）→ `SET LOCAL statement_timeout = 0` → `precheck`（blocking が 1 つでもあれば投げる）→ `copyMasters` → `copyDocuments` → `copySettlements` → `buildSettlementVersions` → `seed` → `copyNumbering` → `postcheck`。`CutoverReport` は precheck の info と表ごとの件数
  - `prepareLegacy(sql)`: 新しいプロジェクトに戻したダンプの `public` を `legacy` に名前を変え、空の `public` を作り直す（Supabase の既定の `GRANT USAGE ON SCHEMA public TO postgres, anon, authenticated, service_role`）。`public` に `legacy` 由来でない表があれば止める
  - CLI: `pnpm cutover <prepare|migrate|check|run> --url <接続文字列> [--allow-remote]`。ホストが `127.0.0.1`・`localhost` 以外なら `--allow-remote` が無い限り止める。`migrate` は `drizzle/` を `migrate()`、`check` は precheck だけを読むだけのトランザクションで、`run` は 1 トランザクションで `runCutover` を流してから COMMIT し、レポートを表で出す。どれも postgres.js の直接の接続（`prepare: false`、`max: 1`）

- [ ] **Step 1: 失敗する結合テストを書く**
  - サンプルで `runCutover` が通り、レポートの件数が旧と同じ
  - `public` に 1 行でもあると、何も書かずに投げる
  - 照合のずれ: サンプルの後で `legacy.settlement_unit_revisions` の最新の `tax_total` を 1 円ずらす → `CutoverCheckError`（項目「請求／支払ごとの金額」）
  - CLI のホスト判定（単体テスト `cli.test.ts`）: `postgres://u:p@db.x.supabase.co/postgres` は `--allow-remote` が無ければ止める。`127.0.0.1:5433` は通す

- [ ] **Step 2: 実装して PASS させる。`node scripts/verify.mjs` → PASS**

---

### Task 10: 手元のリハーサルと手順書

**Files:**
- Create: `docs/runbooks/cutover.md`
- Modify: `AGENTS.md`（コマンドの節に手元の開発用 DB `farm_flow_web_dev` と、依頼者が `.env.local` で向け先を替える変数の名前）

**Interfaces:**
- Consumes: Task 9 の CLI

- [ ] **Step 1: 手元の WinUI の DB のデータで、本番と同じ段を流す**

```
docker exec farmflow-pg-test psql -U postgres -c "drop database if exists farm_flow_web_dev with (force)" -c "create database farm_flow_web_dev"
docker exec farmflow-pg-test sh -c "pg_dump -U postgres -n public --no-owner --no-privileges postgres | psql -U postgres -d farm_flow_web_dev"
pnpm cutover prepare --url <docker の farm_flow_web_dev>
pnpm cutover migrate --url …
pnpm cutover check --url …
pnpm cutover run --url …
```

Expected: `run` がレポートを出して COMMIT する。かかった時間を手順書に書く。ずれが出たら、その照合の項目を直す（Task 7〜9 に戻る）

- [ ] **Step 2: 手順書を書く**（設計 §7 の段 0〜7 をコマンドに落とす）
  - 旧のプロジェクトからのダンプ: `pg_dump "<旧の直接接続>" -n public --no-owner --no-privileges -Fc -f farmflow-<日付>.dump`（読むだけ）
  - 新しいプロジェクトへ: `pg_restore --no-owner --no-privileges -d "<新の直接接続>" farmflow-<日付>.dump` → `pnpm cutover prepare|migrate|check|run --url "<新の直接接続>" --allow-remote`
  - Storage の会社の画像: 旧のバケットから同じパスで新のバケットへ（ダッシュボードでダウンロードとアップロード。件数が少ないため）
  - Auth のユーザーを作る、Hyperdrive・`NEXT_PUBLIC_SUPABASE_URL`・publishable key を新しいプロジェクトに替えて `pnpm deploy`
  - 読むだけの確認の項目、戻し方（段 5 まで: 新しいプロジェクトを捨てて WinUI を入れ直す）、旧のプロジェクトを 3 か月残すこと
  - 依頼者が流すコマンドだけで、エージェントは流さないことを冒頭に書く

- [ ] **Step 3: 依頼者に、`.env.local` の `DATABASE_URL` と `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE` を `farm_flow_web_dev` に替えてもらうよう、完了の報告で頼む（エージェントは `.env.local` を触らない）**

- [ ] **Step 4: `node scripts/verify.mjs` → PASS。画面（区分の一覧）は依頼者が向け先を替えた後に Playwright で確かめる**
