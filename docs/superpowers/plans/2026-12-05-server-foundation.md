# server の土台と機能で縦に切る構成 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** フォルダを ADR 008 の形（core・features・platform・legacy-port）に移し、全機能が使う server の土台（トランザクション・MV の更新・採番・リビジョンと楽観ロック・エラーの返し方・作業中警告）を作る。

**Architecture:** 純粋な計算は `src/core/` と `src/features/*/rules/`、I/O は `src/features/*/server/` と `src/platform/`。ユースケースは `runInTransaction` の中で SQL で読み、計算し、書く。境界は ESLint で守る。

**Tech Stack:** Next.js 16（App Router）・TypeScript・Drizzle ORM + postgres.js（Hyperdrive）・zod 4・Vitest（unit / integration）・ESLint flat config・pnpm

**Spec:** `docs/superpowers/specs/2026-12-05-server-foundation-design.md`（前提: ADR 006・007・008）

## Global Constraints

- 共有 DB のスキーマ・権限・RLS・Storage ポリシーを変えない。Drizzle のマイグレーションを作らない・流さない。結合テストは手元の DB（`TEST_DATABASE_URL`）だけ
- `.env*`・`.dev.vars*` を読まない。`wrangler dev --remote` を使わない。コミットしない（依頼者が ver1 でまとめてコミットする。各タスクの「Commit」手順は行わない）
- `.claude/hooks/` と `scripts/verify.mjs` は手で直さない（`data-guard.*` を除く）
- 完了の定義: `node scripts/verify.mjs` が通る（format:check・lint（警告 0）・typecheck・test・hooks のテスト）
- 併用中はサーバーでデータをキャッシュしない（`use cache` を使わない）
- `src/legacy-port/` は新しいコードから import しない。`legacy-port` の中身は振る舞いを変えず、テストを回し続ける
- 各ファイルの先頭に責務コメント（`// 責務: …`）。メッセージ・コメントは日本語
- `src/features/*/server/**` と `src/platform/{db,tx,presence}/**` の各ファイルは先頭で `import "server-only";`（テストファイルを除く）

## Review Focus

- WinUI 版と Web 版が同じ月に同時に採番する → 伝票番号の一意違反で落ちた保存は、採番からやり直して通る（Task 4 の `retries on document-number unique violation`）
- 画面を開いた後に別の人が保存した → 上書きせず `conflict` を返す（Task 5 の `rejects a stale expected revision`）
- WinUI 版の保存と同時に `is_latest` を切り替えた → 部分一意索引の違反が `conflict` になる（Task 6 の `maps unique violation to conflict`）
- 同じ MV に何度印を付けても REFRESH は 1 回、ロールバックしたら REFRESH の結果も残らない（Task 3 の 2 つのテスト）
- `../` の相対 import で境界を越える → lint が止める（Task 2 の相対パスのケース）

---

### Task 1: フォルダの移し替え（振る舞いは変えない）

**Files:**
- Move: `src/domain/{decimal,date-only,strings,primitives}.ts`（とテスト）→ `src/core/`
- Move: `src/domain/formatting/decimal-input-parsing.ts`（とテスト）→ `src/core/decimal-input-parsing.ts`
- Move: `src/domain/` の残り全部 → `src/legacy-port/`（フォルダ構成はそのまま）
- Move: `src/db/*` → `src/platform/db/`
- Move: `src/app/_auth/*` → `src/platform/auth/`
- Move: `src/server/test-db.ts` → `src/testing/with-rollback.ts`
- Move: `src/server/masters/item-categories.ts`（とテスト）→ `src/features/masters/server/item-categories.ts`
- Create: `src/features/masters/index.ts`
- Modify: `drizzle.config.ts`（`out: "./src/platform/db"`）、`.prettierignore`・`eslint.config.mjs` の生成物のパス（`src/platform/db/schema.ts`・`relations.ts`）、`package.json` の `db:pull` に後処理があればそのパス、import しているすべてのファイル

**Interfaces:**
- Produces: `@/core/decimal`・`@/core/date-only`・`@/core/strings`・`@/core/primitives`・`@/core/decimal-input-parsing`（中身は今と同じ）、`@/platform/db/client`（`createDb`・`getDb`・`Db`）・`@/platform/db/schema`、`@/platform/auth/*`（`requireUser` ほか今の `_auth` と同じ名前）、`@/testing/with-rollback`（`withRollback`）、`@/features/masters`（`listItemCategories`・`ItemCategoryListItem` を re-export）

- [ ] **Step 1:** `git mv` で上の移動を行う（履歴を残す）
- [ ] **Step 2:** `legacy-port` の中の `../decimal` などの相対 import を `@/core/...` に直す。`core` から `legacy-port` への import が無いことを確かめる（`grep -rn "legacy-port" src/core` が空）
- [ ] **Step 3:** app・proxy・テストの import を新しいパスに直す。`src/app/(app)/settings/item-categories/page.tsx` は `@/features/masters` から読む
- [ ] **Step 4:** `pnpm typecheck && pnpm test` → 通る。テストの件数が移す前と同じ（366）
- [ ] **Step 5:** `src/domain`・`src/db`・`src/server`・`src/app/_auth` が空で消えていることを確かめる

### Task 2: 依存の境界を ESLint で守る

**Files:**
- Modify: `eslint.config.mjs`（今の層の `layer(...)` を置き換える）
- Create: `src/testing/eslint-boundaries.test.ts`

**Interfaces:**
- Consumes: Task 1 のフォルダ

ルール（設計書 §5.1 の表）。`@/…` と相対パス（`../`）の両方を止める。相対パスは「その層の外に出る `../`」をパターンで禁じる（例: `src/core/**` で `../features/**`・`../platform/**`・`../legacy-port/**`・`../../**` など。書き方は builder の判断、テストが正）:

| ファイル | 禁止 |
|---|---|
| `src/core/**` | `@/features`・`@/platform`・`@/app`・`@/legacy-port`・`@/components`・next・drizzle-orm・postgres・`@supabase/*`・`node:*` と、それらへの相対パス。今の D1 の時計・乱数の禁止（`domainPurity`）もここに |
| `src/features/*/rules/**` | 上と同じ＋別の機能・同じ機能の `server`・`components`。`domainPurity` も |
| `src/features/*/server/**` | `@/app`・`@/legacy-port`・別の機能の `index.ts` 以外（`@/features/<other>/**` で `index` でないもの） |
| `src/features/*/components/**` | `@/platform/db/**`・`@/platform/tx/**`・drizzle-orm・postgres・同じ機能の `server`・`@/legacy-port` |
| `src/app/**` | `@/platform/db/**`・`@/platform/tx/**`・drizzle-orm・postgres・`@/features/*/{rules,server,components}/**`（入口だけ使う）・`@/legacy-port` |
| `src/platform/**` | `@/features`・`@/app`・`@/legacy-port` |
| `src/legacy-port/**` | `@/features`・`@/platform`・`@/app`（`@/core` はよい）。`domainPurity` も |

- [ ] **Step 1: 失敗するテストを書く** — ESLint の `new ESLint({ cwd })` と `lintText(code, { filePath })` で、次を確かめる（`it.each`）:
  - `src/core/x.ts` で `import { db } from "@/platform/db/client";` → error
  - `src/core/x.ts` で `import { a } from "../platform/db/client";` → error
  - `src/features/masters/rules/x.ts` で `import { a } from "../server/item-categories";` → error
  - `src/features/masters/server/x.ts` で `import { a } from "@/features/sales/server/y";` → error、`from "@/features/sales";` → ok
  - `src/app/x.tsx` で `import { getDb } from "@/platform/db/client";` → error
  - `src/features/masters/server/x.ts` で `import { a } from "@/legacy-port/decimal";` → error
  - `src/core/x.ts` で `const t = Date.now();` → error
  - `src/features/masters/server/x.ts` で `import { Decimal } from "@/core/decimal";` → ok
- [ ] **Step 2:** `pnpm vitest run src/testing/eslint-boundaries.test.ts` → FAIL
- [ ] **Step 3:** `eslint.config.mjs` を書き換える
- [ ] **Step 4:** 同じテスト → PASS。`pnpm lint` → 警告 0

### Task 3: トランザクションの枠と MV の更新

**Files:**
- Create: `src/platform/tx/run-in-transaction.ts`
- Create: `src/platform/tx/run-in-transaction.int.test.ts`
- Modify: `src/platform/db/client.ts`（`getDb` を React の `cache()` で包む。F-011）

**Interfaces:**
- Consumes: `Db`・`createDb`・`getDb`（Task 1）、`withRollback`
- Produces:
  ```ts
  export type MaterializedView =
    | "inventory_balances" | "inventory_balance_auxiliaries"
    | "mv_partner_activity_summaries" | "mv_document_daily_totals";
  export type TxContext = { tx: Db; markRefresh(...views: MaterializedView[]): void };
  export async function runInTransaction<T>(db: Db, fn: (ctx: TxContext) => Promise<T>): Promise<T>;
  ```
  `fn` が終わった後、コミットの前に、印の付いた MV を上の型の並び順で 1 回ずつ `REFRESH MATERIALIZED VIEW <name>` する。番号の一意違反のやり直しは Task 4 でここに足す

- [ ] **Step 1: 失敗するテストを書く**（`withRollback` の `db` を `runInTransaction` に渡す。入れ子はセーブポイントになる）
  - `refreshes each marked view once`: 同じ MV に 2 回印を付けて行を足し、終わった後に MV からその行が読める。`REFRESH` が 1 回だけ流れたこと（postgres.js の `debug` か、`tx.execute` を包んだ数え上げで確かめる）
  - `does not refresh when fn throws`: `fn` が投げたら `runInTransaction` も同じエラーを投げ、足した行は残らない
  - `returns fn result`
- [ ] **Step 2:** `pnpm test:integration -- run-in-transaction` → FAIL
- [ ] **Step 3:** 実装（Drizzle の `db.transaction`）
- [ ] **Step 4:** → PASS

### Task 4: 採番

**Files:**
- Create: `src/platform/tx/number-sequence.ts`
- Create: `src/platform/tx/number-sequence.int.test.ts`
- Modify: `src/platform/tx/run-in-transaction.ts`（番号の一意違反でやり直す）

**Interfaces:**
- Consumes: `runInTransaction`・`TxContext`（Task 3）
- Produces:
  ```ts
  /** 同じトランザクションの中で 1 文で次の番号を取る（初回は 1） */
  export async function allocateSequence(tx: Db, scope: string, period: string): Promise<number>;
  export const NUMBER_UNIQUE_CONSTRAINTS = [
    "IX_purchase_documents_document_number",
    "IX_sales_documents_document_number",
    "IX_settlement_units_unit_number",
  ] as const;
  ```
  SQL: `INSERT INTO number_sequences (id, scope, period, last_value) VALUES ($id, $scope, $period, 1) ON CONFLICT (scope, period) DO UPDATE SET last_value = number_sequences.last_value + 1 RETURNING last_value`。`runInTransaction` は、エラーが postgres の `23505` で `constraint_name` が上のどれかなら、`fn` を最初からやり直す（合わせて 3 回まで。3 回目も失敗すればそのエラーを投げる）

- [ ] **Step 1: 失敗するテストを書く**
  - `starts at 1 and increments`（`withRollback`、scope `"TST"`・period `"209901"`）: 1、2、3
  - `concurrent allocations never collide`: `createDb(TEST_DATABASE_URL)` を 2 つ作り、別々のトランザクションで同じ scope・period を 10 回ずつ並べて取る → 20 個が重ならず 1〜20。後片付けで `number_sequences` のその行を消す（`finally`。scope はテスト専用の値 `"TSTC"`）
  - `retries on document-number unique violation`: `fn` の 1 回目だけ `23505`・`IX_purchase_documents_document_number` のエラーを投げる（postgres のエラーの形の偽物でよい）→ 2 回目で成功し、結果を返す。別の制約名の 23505 はやり直さず投げる
- [ ] **Step 2:** → FAIL
- [ ] **Step 3:** 実装
- [ ] **Step 4:** → PASS

### Task 5: リビジョンの書き方と楽観ロック

**Files:**
- Create: `src/platform/tx/revision.ts`
- Create: `src/platform/tx/revision.int.test.ts`
- Create: `src/platform/errors.ts`

**Interfaces:**
- Consumes: `TxContext`（Task 3）
- Produces:
  ```ts
  // errors.ts（server でも画面でも使う。server-only にしない）
  export type ErrorCode = "invalid_input" | "conflict" | "rule_violation";
  export class BusinessError extends Error { constructor(readonly code: ErrorCode, message: string) }
  export const CONFLICT_MESSAGE = "他の人（または WinUI 版）が先に保存しました。開き直してください";
  export const conflict = () => new BusinessError("conflict", CONFLICT_MESSAGE);

  // revision.ts
  export type RevisionKind = "purchase" | "sales" | "settlementUnit";
  /** 論理行を FOR UPDATE で取り、楽観ロックを確かめ、今の最新を is_latest=false にして、次の番号を返す。
   *  呼び出し側はその番号で新しいリビジョン行（is_latest=true）と子を入れる。
   *  expectedRevision: 画面が開いたときの番号。新規は null（そのとき最新があれば conflict）。
   *  論理行が無ければ（新規）呼び出し側が先に入れておく */
  export async function beginRevision(tx: Db, kind: RevisionKind, logicalId: string, expectedRevision: number | null): Promise<number>;
  ```
  表と列の対応: purchase → `purchase_documents` / `purchase_document_revisions.document_id`、sales → `sales_documents` / `sales_document_revisions.document_id`、settlementUnit → `settlement_units` / `settlement_unit_revisions.unit_id`。次の番号は `max(revision_number) + 1`（取消済みを含む全リビジョン）

- [ ] **Step 1: 失敗するテストを書く**（`withRollback`。購入伝票の論理行とリビジョン 1 を最小の列で入れる下ごしらえの関数をテストの中に置く。必須列は `src/platform/db/schema.ts` を見る）
  - `starts at 1 for a new document`: 論理行だけ入れて `beginRevision(tx, "purchase", id, null)` → 1
  - `flips latest and returns next`: リビジョン 1（is_latest）があり、expected 1 → 2 を返し、リビジョン 1 の `is_latest` が false
  - `rejects a stale expected revision`: 最新が 2 で expected 1 → `BusinessError`（code `"conflict"`）。リビジョン 2 の `is_latest` は true のまま
  - `rejects null expected when a revision exists` → conflict
  - `counts voided revisions`: 最新が取消のリビジョン 3 → expected 3 で 4
- [ ] **Step 2:** → FAIL
- [ ] **Step 3:** 実装
- [ ] **Step 4:** → PASS

### Task 6: Server Action の結果の形

**Files:**
- Create: `src/platform/action-result.ts`
- Create: `src/platform/action-result.test.ts`

**Interfaces:**
- Consumes: `BusinessError`・`conflict`・`CONFLICT_MESSAGE`（Task 5）、zod
- Produces:
  ```ts
  export type ActionResult<T> =
    | { ok: true; data: T }
    | { ok: false; error: { code: ErrorCode; message: string; fieldErrors?: Record<string, string[]> } };
  /** 入力を検証し、通れば run を呼ぶ。BusinessError は ok:false に、
   *  postgres の 23505（制約名が revision の一意・is_latest の部分一意）は conflict に変える。ほかは投げ直す */
  export async function handleAction<I, T>(schema: z.ZodType<I>, input: unknown, run: (input: I) => Promise<T>): Promise<ActionResult<T>>;
  ```
  conflict にする制約名: `IX_purchase_document_revisions_document_id_revision_number`・`ix_purchase_document_revisions_latest`・sales と settlement_unit の同じ 2 つ（計 6 つ）。検証の失敗は `invalid_input`、メッセージ `"入力を確かめてください"`、`fieldErrors` は zod の `flattenError` の `fieldErrors`

- [ ] **Step 1: 失敗するテストを書く**（unit）
  - `returns data on success`
  - `returns invalid_input with field errors`（`z.object({ name: z.string().min(1) })` に `{ name: "" }`）
  - `maps BusinessError`（`rule_violation`・任意のメッセージがそのまま）
  - `maps unique violation to conflict`（`{ code: "23505", constraint_name: "ix_sales_document_revisions_latest" }` の形のエラー → conflict・`CONFLICT_MESSAGE`）
  - `rethrows unknown errors`（23505 でも番号の制約名なら投げ直す。普通の Error も投げ直す）
- [ ] **Step 2:** → FAIL
- [ ] **Step 3:** 実装（`requireUser` は呼ばない。セッションの確認は Server Action の 1 行目で別に行う）
- [ ] **Step 4:** → PASS

### Task 7: 作業中警告

**Files:**
- Create: `src/platform/presence/presence.ts`
- Create: `src/platform/presence/presence.int.test.ts`

**Interfaces:**
- Consumes: `Db`、`edit_presences`（既存の表。一意索引 `(target_type, target_id, machine_id)`）
- Produces:
  ```ts
  export const PRESENCE_TTL_MS = 3 * 60 * 1000;
  export type PresenceKey = { targetType: string; targetId: string; userId: string };
  export async function heartbeat(db: Db, key: PresenceKey, now: Date): Promise<void>;   // upsert（last_heartbeat_at = now）
  export async function leave(db: Db, key: PresenceKey): Promise<void>;                  // その行を消す
  /** 自分以外が TTL 内に開いているか */
  export async function isEditedByOthers(db: Db, target: Omit<PresenceKey, "userId">, userId: string, now: Date): Promise<boolean>;
  ```
  `machine_id` に `userId` を入れる（設計書 §5.5）。対象種別の値（`"purchase"`・`"sales"`・`"settlement-unit"` など）は WinUI 版と同じ文字列で、使う機能の計画で定数にする。Server Action とハートビートを送る画面の部品は、最初に詳細画面を作る機能の計画で作る

- [ ] **Step 1: 失敗するテストを書く**（`withRollback`）
  - `others within ttl are reported`: 別ユーザーが now−1 分にハートビート → true
  - `own heartbeat is ignored`: 自分だけ → false
  - `expired heartbeat is ignored`: 別ユーザーが now−4 分 → false
  - `heartbeat upserts`: 2 回送っても行は 1 つで、`last_heartbeat_at` が新しい方
  - `leave removes`
- [ ] **Step 2:** → FAIL
- [ ] **Step 3:** 実装
- [ ] **Step 4:** → PASS

### Task 8: 規約・AGENTS.md・エージェントの手順を新しい形に

**Files:**
- Modify: `AGENTS.md`（「層と置き場所」の表を §5.1 の形に、コマンド節の `src/db` のパス、「開発の進め方」の domain-port の説明）
- Replace: `docs/conventions/domain.md`・`server.md`・`db.md` → `core.md`・`features.md`・`platform.md`（`app.md` は直す）。`docs/conventions/README.md` の表とお手本（`src/features/masters/server/item-categories.ts`、`src/platform/tx/run-in-transaction.ts`、`src/core/decimal.ts`）
- Modify: `docs/superpowers/specs/2026-12-03-farmflow-web-architecture-design.md` §5.2（ADR 008 を指す形に）、`docs/decisions/002-tech-foundation.md` の状態行（認証の置き場所は ADR 008 で `src/platform/auth/`）
- Rewrite: `.claude/skills/domain-port/SKILL.md` → 「機能の規則を仕様から `features/*/rules/` に作り、`legacy-port` の対応するテストの期待値を移し、移し終えたファイルを消し、台帳を更新する」手順（名前は `feature-rules` に変えてよい）
- Modify: `.claude/agents/winui-parity-reviewer.md`（対象を `src/core/**`・`src/features/*/rules/**` に。見るのは画面で見える結果（金額・税・端数・在庫・清算）が同じ入力で同じか。C# の中身の形との突き合わせはしない）
- Modify: `docs/findings.md`（F-010・F-011 をクローズ済みへ（ADR 008・この設計書）、「テスト専用ヘルパーの置き場」の行の昇格欄に `src/testing/`）

- [ ] **Step 1:** 上を書き直す。規約は今の決まり（D1 の純粋さ、A の画面の決まり、G1 の責務コメント）を新しいファイルへ移し、C# との 1 対 1 に触れる文を消す。features.md に「Server Action は 1 行目で `requireUser`、入力は `handleAction` の zod、書き込みは `runInTransaction`」と「別の機能は入口からだけ」を書く
- [ ] **Step 2:** `grep -rn "src/domain\|src/server\|src/db/\|_auth" AGENTS.md docs/conventions .claude/skills .claude/agents` → 残っていない（ADR・過去の計画と台帳は歴史の記録なので直さない）
- [ ] **Step 3:** `node scripts/verify.mjs` → 通る
