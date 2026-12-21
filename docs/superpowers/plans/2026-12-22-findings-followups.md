# 指摘台帳の本決定 4 件 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 指摘台帳で本決定した 4 件（バックアップの「成功」・離れるときの確認・受注をまとめる・ホームの「今月の流れ」の図）を作る。

**Architecture:** 4 件は互いに独立で、タスク 1 つが設計 1 本に当たる。どれも既存の機能（backup・components/form・sales・home）の中に足し、スキーマは変えない。計算と判定は純粋な `rules/`、DB は `server/`、画面は `components/`。

**Tech Stack:** Next.js 16 App Router・Drizzle・Vitest・Playwright・recharts 3.8（導入済み）・shadcn/ui。

**Spec:** タスクごとに 1 本（`docs/superpowers/specs/2026-12-22-*.md`）。末尾の「読み直しで決めたこと」までが正。

## Global Constraints

- マイグレーションを作らない（4 件ともスキーマを変えない）。要ると思ったら止めて報告する
- 層の決まり（`AGENTS.md` の表、`docs/conventions/`）。app は `platform/db` を import しない（A2）。別の機能は `index.ts` からだけ
- 規則（`rules/`）はテストを先に書く。金額・在庫・清算の計算は変えない
- 文言は設計書のとおり（一字一句）
- `.env*`・`.dev.vars*` を読まない。DB の接続情報を docker やコンテナの設定から取らない。`.claude/hooks/`・`scripts/verify.mjs` を直さない。push しない。`git add -A` を使わない
- コマンドの前に `export PATH="/c/Users/Tokunaga/AppData/Local/Author Software/nvm/installs/v26.13.1:$PATH"`。DB を使うコマンドは同時に 1 つ。`pnpm dev`・`pnpm preview` を手で起動しない（E2E は `pnpm exec playwright test --workers=1 <spec>` が preview を立てる）
- タスクの終わりに `node scripts/verify.mjs` を通す

## Review Focus

1. 直しかけのまま保存 → 保存の直後の移動で確認や `beforeunload` が出ない（タスク 2 の E2E）
2. 受注 [a, b] と [b, a] の同時の保存で待ちの輪にならない（タスク 3 の同時の結合）
3. 受注 2 件のうち片方が済みのとき、何も書かれない（タスク 3 の結合）
4. 今月 31 日・先月 30 日、今日が 1 日、今月の取引なし（タスク 4 の規則のテスト）
5. 途中で切れたバックアップが「成功」にならず、他人の id・本当の失敗の行が成功に書き換わらない（タスク 1 の結合）

---

### Task 1: バックアップの「成功」を保存できてから付ける

**Spec:** `docs/superpowers/specs/2026-12-22-backup-confirm-design.md`

**Files:**
- Create: `src/features/backup/rules/unconfirmed.ts`（`UNCONFIRMED_MESSAGE`）、`src/features/backup/server/confirm.ts`、`src/app/(app)/settings/backup/actions.ts`
- Modify: `src/features/backup/server/dump.ts`、`src/features/backup/index.ts`、`src/features/backup/components/backup-panel.tsx`、`src/app/(app)/settings/backup/download/route.ts`
- Test: `src/features/backup/server/dump.int.test.ts`（期待を直す）、`src/features/backup/server/confirm.int.test.ts`（新）、`e2e/backup.spec.ts`

**Interfaces:**
- Produces: `createDump(...)` の返り値に `historyId: string`。`confirmBackupSaved(db, userId, id): Promise<void>` と、`getDb()` を内側で呼ぶ `confirmBackup(userId, id)`（`index.ts` から出す）。Server Action `confirmBackupAction(id: string): Promise<ActionResult>`（既存の Action の結果の型）

- [ ] **Step 1:** `dump.int.test.ts` の成功の期待を「失敗・`UNCONFIRMED_MESSAGE`・id は `historyId`」に直し、`confirm.int.test.ts` を書く（成功になる／他人の id・読みの失敗の行・二度目は変わらない）。落ちることを確かめる
- [ ] **Step 2:** `unconfirmed.ts`・`dump.ts`（id を先に決める・記録を失敗で入れる）・`confirm.ts` を実装し、通す
- [ ] **Step 3:** Route Handler に `X-Backup-Id`、Action、`backup-panel.tsx`（保存を始めたあとに Action。ヘッダ無し・Action 失敗は「保存しましたが、履歴に記録できませんでした。」）
- [ ] **Step 4:** `e2e/backup.spec.ts` を設計の「読み直しで決めたこと」に合わせて直し、画面からの保存で履歴の先頭が「成功」を見る。流す
- [ ] **Step 5:** `node scripts/verify.mjs` → コミット（`feat: バックアップの履歴の成功を、保存できてから付ける（F-067）`）

### Task 2: 編集中に離れるときの確認

**Spec:** `docs/superpowers/specs/2026-12-22-leave-guard-design.md`

**Files:**
- Create: `src/components/form/leave-guard.tsx`、`src/components/form/leave-guard-click.ts`（純粋な判定）、`src/components/form/leave-guard-click.test.ts`、`e2e/leave-guard.spec.ts`
- Modify: `src/app/(app)/layout.tsx`、`src/features/purchases/components/purchase-form.tsx`・`harvest-form.tsx`、`src/features/sales/components/sales-form.tsx`、`src/features/settlements/components/settlement-form.tsx`

**Interfaces:**
- Produces: `shouldGuardClick(e: { button: number; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }, a: { href: string; target: string; download: boolean }, current: string): string | null`（止めるなら行き先のパス＋クエリ、止めないなら null）。`LeaveGuardProvider({ children })`、`useLeaveGuard(dirty: boolean): void`

- [ ] **Step 1:** `leave-guard-click.test.ts`（左クリック以外・修飾キー・別オリジン・`_blank`・`download`・今と同じ URL は null、同じオリジンの別の URL は行き先）。落ちることを確かめる
- [ ] **Step 2:** `leave-guard-click.ts` と `leave-guard.tsx` を実装（確認は既存の `ConfirmDialog`。文言は設計のとおり）。`layout.tsx` で包む
- [ ] **Step 3:** フォーム 4 つに `useLeaveGuard(dirty && !pending && !saved)`。`purchase-form.tsx` に `dirty` を足す（設計の「読み直しで決めたこと」）
- [ ] **Step 4:** `e2e/leave-guard.spec.ts`（変えずに移る・変えて止まる・続ける・離れる・保存の後は出ない・`beforeunload`）。既存の E2E のうち仕入・収穫・販売・請求／支払を触る spec を流し、`beforeunload` で詰まるものを設計のとおり直す
- [ ] **Step 5:** `node scripts/verify.mjs` → コミット（`feat: 直しかけで画面を離れるときに確認を出す（F-050）`）

### Task 3: 複数の受注を 1 件の販売にまとめる

**Spec:** `docs/superpowers/specs/2026-12-22-orders-bundle-design.md`（前の設計 `2026-12-20-sales-orders-design.md`）

**Files:**
- Create: `src/features/sales/components/order-list.tsx`（client）
- Modify: `src/features/sales/rules/order-prefill.ts`・`sales-input.ts`、`src/features/sales/server/save-sales.ts`・`sales-orders.ts`、`src/features/sales/components/order-board.tsx`・`sales-form.tsx`、`src/features/sales/index.ts`、`src/app/(app)/sales/new/page.tsx`、`src/testing/sales-fixtures.ts`
- Test: `rules/order-prefill.test.ts`・`sales-input.test.ts`、`server/save-sales-order.int.test.ts`・`save-sales-order.concurrency.int.test.ts`、`e2e/orders.spec.ts`

**Interfaces:**
- Produces: `orderPrefill(orders: Order[], data, salesDate): { orderIds: string[]; customerId: string; memo: string; lines: PrefillLine[]; messages: string[] }`。`canBundle(orders: { partnerId: string }[]): boolean`（1〜50 件・得意先が同じ）。`SaveSalesInput.orderIds: string[]`（`orderId` は消す）。`getSalesOrders(ids: string[], db?)`。誤りの文言 `ORDER_CUSTOMER_MISMATCH_MESSAGE = "受注と得意先が違います。受注を選び直してください。"`

- [ ] **Step 1:** 規則のテスト（`orderPrefill` の 2 件・メモの連結・停止の知らせ、`canBundle`、`orderIds` の重複と 51 件）を書き、落ちることを確かめる。実装して通す
- [ ] **Step 2:** 結合のテスト（2 件とも済みになる／片方が済みなら何も書かれない／2 件以上で得意先が違えば止まる／既存の販売への `orderIds` は拒む）と同時の結合（[a, b] と [b, a]）を書く。`save-sales.ts`（id の順にロック）・`getSalesOrders` を実装して通す。`orderId` を使う既存のテストと fixtures を `orderIds` に直す
- [ ] **Step 3:** `/sales/new` のページ（`order` の配列・優先の順）と `sales-form.tsx`（`prefill.lines`・key）
- [ ] **Step 4:** `order-list.tsx`（チェック・帯・押せないときの文。表とカードで選択を共有）。`order-board.tsx` から切り出す
- [ ] **Step 5:** `e2e/orders.spec.ts` に足す（2 件選んで販売 → 明細 2 行・一覧から消える／得意先の違う 2 件は押せない）。`orders`・`sales` の spec を流す。幅 390px のスクリーンショットを撮って見る
- [ ] **Step 6:** `node scripts/verify.mjs` → コミット（`feat: 複数の受注を 1 件の販売にまとめる（F-068）`）

### Task 4: ホームの「今月の流れ」の図

**Spec:** `docs/superpowers/specs/2026-12-22-home-flow-chart-design.md`

**Files:**
- Create: `src/features/home/rules/flow.ts`・`flow.test.ts`、`src/features/home/server/home-flow.ts`・`home-flow.int.test.ts`、`src/features/home/components/flow-chart.tsx`
- Modify: `src/features/home/index.ts`、`src/features/home/rules/`（`HOME_COPY` に見出しと文言）、`src/app/(app)/page.tsx`、`src/app/globals.css`（`--flow-purchase`・`--flow-sales` を明・暗に）、`e2e/home.spec.ts`

**Interfaces:**
- Produces: `buildFlow(rows: { bizDate: string; stream: "purchase" | "sales"; amountTaxExcluded: number; amountTaxIncluded: number }[], today: string): { purchase: FlowSeries; sales: FlowSeries; yMax: number }`、`FlowSeries = { points: { day: number; current: number | null; previous: number | null; ex: number; inc: number }[]; total: number; previousSameDay: number; hasCurrent: boolean }`、`formatFlowAmount(n: number): string`（10000 以上は `Math.round(n / 10000)` を桁区切りして「万円」、未満は桁区切りして「円」）。`readHomeFlow(today: string, db?)`。`FlowChart({ flow })`

- [ ] **Step 1:** `flow.test.ts`（Review Focus 4 と、累計・取引の無い日・`yMax`・書式: `3120000` → `312 万円`、`8500` → `8,500 円`）。落ちることを確かめ、`flow.ts` を実装して通す
- [ ] **Step 2:** `home-flow.int.test.ts`（仕入・収穫・販売・取消・今日より後の伝票）→ `home-flow.ts`
- [ ] **Step 3:** `flow-chart.tsx`（設計の「見せ方」「作り」。recharts と `components/ui/chart`）。`globals.css` のトークン。ページに別の `Suspense` で足す
- [ ] **Step 4:** `e2e/home.spec.ts` に足す。明・暗、PC の幅と 390px のスクリーンショットを撮って見る（ラベルの重なり・はみ出し）。`dataviz` スキルが使えれば、仕上げの確認（anti-patterns）に使う
- [ ] **Step 5:** `node scripts/verify.mjs` → コミット（`feat: ホームに今月の仕入と販売の流れの図を入れる（F-064）`）
