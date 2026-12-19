# 受注と受注ボード Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 受注を 1 件ずつ控え、規格ごとの受注残・今ある・不足を見て、受注から販売を作れるようにする。

**Architecture:** 新しい表 `sales_orders` を `src/features/sales/` が持つ。不足の表は純粋関数、読み書きは server。販売にするのは、販売の新規に初期値を入れ、`saveSales` の同じトランザクションで受注を済みにする（仕入の下書きと `savePurchase` の形）。画面は `/orders`。

**Tech Stack:** Next.js 16（App Router・Server Action）、Drizzle + postgres.js、zod、Vitest、Playwright。

**Spec:** `docs/superpowers/specs/2026-12-20-sales-orders-design.md`（お手本: `docs/superpowers/specs/2026-12-07-quick-purchase-drafts-design.md` とその実装）

## Global Constraints

- 書く前に `AGENTS.md` と `docs/conventions/` の該当する層を読む。お手本は仕入の下書き: `src/features/purchases/rules/purchase-draft.ts`・`server/purchase-drafts.ts`・`server/save-purchase.ts`（`lockOpenDraft`）・`src/app/(app)/purchases/drafts/`・`src/app/(app)/purchases/[categoryId]/new/page.tsx`
- 受注は在庫・売掛・販売の一覧や合計に入れない（在庫ビュー・締め待ち・販売の一覧に手を入れない）
- 受注は単価・付帯・税を持たない。監査の版を持たない。削除は物理削除
- 文言（そのまま使う）: 「この受注はもう販売になっています。」「数量未定の受注 n 件」「数量未定」「受注はありません。」。ボタンは［＋受注］［保存］［削除］［販売にする］。ボードの列は「品目：規格」「受注残」「今ある」「不足」、該当なしは「—」
- 道は `/orders`（ボードと一覧）・`/orders/new`・`/orders/[id]`・`/sales/new?order={id}`。`/sales` の下に置かない
- 数量は numeric(18,4) を十進数の文字列のまま扱う（`@/core/decimal`。JS の number を通さない）
- スキーマは `src/platform/db/schema/` が正。`pnpm db:generate` で作り、SQL を読む。適用済みのマイグレーションは直さない。手元の docker の DB（`farm_flow_web_dev`・`farm_flow_web_test`）にだけ `pnpm db:migrate` を流してよい
- `.env*`・`.dev.vars*` を読まない。`pnpm dev`・`pnpm preview` を手で立ち上げない（E2E が自分で立てる）。push しない
- 各タスクの終わりに `node scripts/verify.mjs` を通す。コミットは対象のファイルを名指しで（`git add -A` を使わない）
- Bash の先頭に `export PATH="/c/Users/Tokunaga/AppData/Local/Author Software/nvm/installs/v26.13.1:$PATH"` を付ける。DB を使うコマンドは 1 つずつ流す

## Review Focus

1. 2 人が同じ受注を同時に［販売にする］: 2 つ目の保存は「この受注はもう販売になっています。」で止まり、販売は 1 件だけ（Task 2 の結合テスト）
2. 在庫の行が無い規格・在庫管理 OFF の区分・今あるがマイナス・数量未定だけの規格: 不足の表が 0／「—」／そのまま引く／行を出さない、で揃う（Task 1 の単体テスト）
3. 受注から開いた販売が在庫不足の確認などで保存に失敗: 受注は開いたまま（Task 2 の結合テスト）
4. 受注の得意先・規格・区分が後から停止: 得意先・規格は空にして知らせ、区分は開かずに戻す（Task 2 の単体テスト）
5. 受注つきの保存を既存の販売の直しに付ける・済みの受注を直す／消す: 拒む（Task 1・2 の結合テスト）

---

### Task 1: 表・規則・サーバー（受注の読み書きと不足の表）

**Files:**
- Modify: `src/platform/db/schema/sales.ts`（`salesOrders`）、`src/platform/db/schema/index.ts`（export が要れば）
- Create: `drizzle/0012_*.sql`（`pnpm db:generate`。`set_audit` のトリガーと RLS の有効化を手で足す。形は `drizzle/0006_bumpy_blink.sql` の `purchase_drafts`）
- Create: `src/features/sales/rules/sales-order.ts`・`sales-order.test.ts`
- Create: `src/features/sales/rules/order-board.ts`・`order-board.test.ts`
- Create: `src/features/sales/server/sales-orders.ts`・`sales-orders.int.test.ts`
- Modify: `src/features/sales/index.ts`

**Interfaces:**
- Produces（`rules/sales-order.ts`）:
  - `ORDER_COMPLETED_MESSAGE = "この受注はもう販売になっています。"`
  - `SaveSalesOrderInput`（zod）: `{ id: Id.nullable(), partnerId, categoryId, specId（3 つとも必須）, quantity: 十進数か null（0 より大きい）, dueDate: 日付か null, memo: string }`
  - `DeleteSalesOrderInput`: `{ id: Id }`
- Produces（`rules/order-board.ts`。純粋関数）:
  - `type OrderDemand = { specId: string; label: string; unitName: string; tracksInventory: boolean; quantity: Decimal | null }`（開いている受注 1 件）
  - `type BoardRow = { specId: string; label: string; unitName: string; ordered: Decimal; onHand: Decimal | null; shortage: Decimal | null }`
  - `buildOrderBoard(demands: readonly OrderDemand[], stock: ReadonlyMap<string, Decimal>): { rows: BoardRow[]; undecided: number }`。`rows` は数量のある受注を規格ごとに足したもの。`onHand` は在庫管理 OFF なら null、在庫の行が無ければ 0。`shortage` は `ordered − onHand` が 0 より大きいときだけ値。並びは不足のある行が先、あとは入力の順（server が品目・規格の並びで渡す）。`undecided` は数量 null の件数
  - `boardRowText(row): { ordered: string; onHand: string; shortage: string }`（数は `formatMaxFraction(1)` と単位。無いものは「—」）
- Produces（`server/sales-orders.ts`。`server-only`）:
  - `saveSalesOrder(userId, input, db?): Promise<{ id: string }>`（得意先・区分・規格が販売の新規で選べるものか確かめる。規格はその区分のもの。停止した値も、その受注の今の値なら通す。済みの受注の直しは `ORDER_COMPLETED_MESSAGE`）
  - `deleteSalesOrder(userId, id, db?): Promise<void>`（開いているものだけ。済みは `ORDER_COMPLETED_MESSAGE`、無ければ `notFound()`）
  - `lockOpenOrder(tx, id)`（行ロック。消えた・済みは `ORDER_COMPLETED_MESSAGE`）
  - `getSalesOrder(id, db?)`（済みも返す。`completedSalesDocumentId` つき。無ければ null）
  - `getOrderFormOptions(db?): Promise<{ customers; categories; specs }>`（販売の新規と同じ選べる集合。規格は `{ id, categoryId, label, unitName }`。軽い読みで、`getSalesForm` を呼ばない）
  - `listOpenOrders(db?): Promise<OpenOrderRow[]>`（`{ id, dueDate, partnerName, label, quantityText, memo, createdBy }`。`ORDER BY due_date ASC NULLS LAST, created_at ASC, id ASC`）
  - `getOrderBoard(db?): Promise<{ rows: BoardRow[]; undecided: number }>`（`inventory_balances` を規格ごとに足して `buildOrderBoard` に渡す）
  - `countOpenOrders(db?): Promise<number>`

- [ ] **Step 1: `order-board.test.ts` を書く（失敗を確かめる）**

  確かめる値:
  - 同じ規格の 300 と 500 → `ordered` 800。在庫 500 → `shortage` 300
  - 在庫 450・受注 400 → `shortage` null（文字は「—」）
  - 在庫の行なし・受注 10 → `onHand` 0・`shortage` 10
  - 在庫 −5・受注 10 → `shortage` 15
  - 在庫管理 OFF → `onHand` null・`shortage` null（文字は両方「—」）
  - 数量 null だけの規格 → 行なし、`undecided` に数える
  - 並び: 不足のある行が先。不足どうし・不足なしどうしは入力の順
  - `boardRowText`: 800 と単位 kg → 「800kg」

- [ ] **Step 2: `buildOrderBoard`・`boardRowText` を書いて通す**（`pnpm test:unit src/features/sales/rules/order-board.test.ts`）

- [ ] **Step 3: `sales-order.test.ts` を書いて、`SaveSalesOrderInput` を通す**

  確かめる値: 得意先・区分・規格のどれかが空 → 誤り。数量 空 → null で通る。数量 0・負 → 誤り。予定日 空 → null。

- [ ] **Step 4: `salesOrders` を schema に足し、マイグレーションを作る**

  列と CHECK・索引は Spec §4.6。`pnpm db:generate` → 生成された SQL を読み、`set_audit` のトリガーと `ENABLE ROW LEVEL SECURITY` を足す → `pnpm db:migrate` を dev とテスト用の DB に流す（向け先の切り替えは `AGENTS.md` と既存の scripts の流儀で。`.env*` は読まない）。

- [ ] **Step 5: `sales-orders.int.test.ts` を書く（失敗を確かめる）**（`withRollback`）

  - 保存 → 一覧に出る。直し → 値が替わる。削除 → 消える
  - 別の区分の規格・得意先でない取引先・停止した規格の新規 → 拒む。停止した値でも、その受注の今の値なら直しは通る
  - 済みの受注（`completed_sales_document_id` を入れる）は一覧・件数・ボードに出ず、直し・削除は `ORDER_COMPLETED_MESSAGE`
  - 一覧の並び: 予定日の早い順、予定日なしが最後
  - ボード: 仕入先で分ける区分の在庫は仕入先を足した数。在庫管理 OFF は「—」になる値。数量未定は件数だけ
  - `created_by` が入る

- [ ] **Step 6: server を書いて通す**（`pnpm test:integration src/features/sales/server/sales-orders.int.test.ts`）。`index.ts` から出す

- [ ] **Step 7: `node scripts/verify.mjs` を通す**（バックアップの結合テストが DB の表と schema の表の一致を見る）

- [ ] **Step 8: コミット**（`feat: 受注の表・規則・読み書きと不足の表`）

---

### Task 2: 受注から販売にする（`saveSales` と販売のフォームの初期値）

**Files:**
- Modify: `src/features/sales/rules/sales-input.ts`（`SaveSalesInput` に `orderId: Id.nullable()`）とそのテスト
- Modify: `src/features/sales/server/save-sales.ts`・`save-sales.int.test.ts`（または新しい `save-sales-order.int.test.ts`）
- Create: `src/features/sales/rules/order-prefill.ts`・`order-prefill.test.ts`
- Modify: `src/features/sales/components/sales-form.tsx`（`prefill`・`notices`・保存の入力に `orderId`）
- Modify: `src/app/(app)/sales/new/page.tsx`（`?order=`）、`src/app/(app)/sales/actions.ts`（要れば）、`src/features/sales/index.ts`
- Modify: `SaveSalesInput` を組み立てている既存の呼び出し元とテスト（`orderId: null` を足す）

**Interfaces:**
- Consumes: Task 1 の `lockOpenOrder`・`getSalesOrder`・`ORDER_COMPLETED_MESSAGE`
- Produces（`rules/order-prefill.ts`。純粋関数）:
  - `orderOpenState(order: { completedSalesDocumentId: string | null; categoryId: string } | null, categories: readonly { id: string }[]): "open" | "completed" | "suspended"`（無い・済み → `completed`。区分が販売の新規で選べない → `suspended`）
  - `ORDER_CATEGORY_SUSPENDED_MESSAGE`（仕入の `DRAFT_CATEGORY_SUSPENDED_MESSAGE` の言い方に合わせる）
  - `orderPrefill(order, data: SalesFormData の要る部分, today): { orderId; customerId; memo; line: { categoryId; specId; quantity; unitPrice; taxCategoryId }; messages: string[] }`。得意先・規格がいま選べなければ空にして `messages` に知らせを足す（仕入の `dropUnselectable` と同じ言い方）。`unitPrice` と `taxCategoryId` は、フォームの `selectCategory`・`selectSpec` と同じ決め方（`resolveUnitPrice(prices, specId, 販売日, "sales")` と区分の既定の税）。同じ式を 2 か所に書かず、フォームと共有する

- [ ] **Step 1: `order-prefill.test.ts` を書く（失敗を確かめる）**

  - 済み・無い → `completed`。区分が選べない → `suspended`。ほかは `open`
  - 選べる受注 → 得意先・区分・規格・数量・メモが入り、単価は単価表の値、税は区分の既定
  - 得意先が停止 → `customerId` 空と知らせ 1 件。規格が停止 → `specId` 空・単価は空と知らせ 1 件
  - 数量未定 → `quantity` 空

- [ ] **Step 2: `orderOpenState`・`orderPrefill` を書いて通す**

- [ ] **Step 3: 結合テストを書く（失敗を確かめる）**

  - `orderId` つきの新規の保存 → 販売ができ、受注の `completed_sales_document_id` がその販売、`completed_at` が入る
  - 済みの受注の `orderId` で保存 → `ORDER_COMPLETED_MESSAGE`、販売は増えない
  - 同じ受注で 2 つの保存を同時に流す → 販売は 1 件だけ、もう片方は `ORDER_COMPLETED_MESSAGE`（同時実行の既存の結合テストの形に合わせる。`withRollback` の外で流すなら自分で消す）
  - `orderId` つきで `id` が既存の販売 → 拒む（`notFound()`）
  - 在庫不足の確認が要る保存（`shortageConfirmed: false`）→ 止まり、受注は開いたまま

- [ ] **Step 4: `saveSales` に足して通す**

  トランザクションの最初に `lockOpenOrder`（`lockEditableSales` より前）。販売を入れたあとに受注を済みにする。

- [ ] **Step 5: `SalesForm` に `prefill` と `notices` を足し、`/sales/new?order=` を作る**

  ページは仕入の `new/page.tsx` の形: `?order=` を `Id` で確かめる → `getSalesOrder` → `orderOpenState` が `open` でなければ `redirect("/orders?{state}=1")` → `orderPrefill` → フォームへ。保存の入力に `orderId` を入れる。保存の時点の `ORDER_COMPLETED_MESSAGE` は、フォームの今の誤りの帯に出る（新しい道具を足さない）。

- [ ] **Step 6: `node scripts/verify.mjs` を通す**

- [ ] **Step 7: コミット**（`feat: 受注から販売にする（saveSales と販売のフォームの初期値）`）

---

### Task 3: 画面（受注の入力・受注ボード・ヘッダ・メニュー）と E2E

**Files:**
- Create: `src/app/(app)/orders/page.tsx`・`orders/new/page.tsx`・`orders/[id]/page.tsx`・`orders/actions.ts`
- Create: `src/features/sales/components/order-form.tsx`・`order-board.tsx`
- Modify: `src/components/site-header.tsx`（［＋受注］）、`src/components/nav-main.tsx`（親の無い項目にも件数。`NavItem` に `count?`）、`src/app/(app)/nav-items.ts`（「受注」を「販売」の前）、`src/app/(app)/layout.tsx`（`countOpenOrders`）
- Modify: `src/features/sales/index.ts`
- Create: `e2e/orders.spec.ts`
- Modify: `e2e/global-teardown.ts`（`sales_orders` を、販売・取引先・規格を消す前に消す。絞り方は `purchase_drafts` の行に合わせる）

**Interfaces:**
- Consumes: Task 1 の server すべて、Task 2 の `/sales/new?order=`
- Produces: Server Action `saveOrderAction`・`deleteOrderAction`（`requireUser` → zod → 機能の呼び出し。`docs/conventions/app.md` の形）

- [ ] **Step 1: `e2e/orders.spec.ts` を書く（失敗を確かめる）**

  種は既存の E2E の流儀（`E2E` で始まる名前のマスタ。`e2e/` の既存の spec とヘルパーを読む）。
  1. ヘッダの［＋受注］→ 得意先・区分・規格・数量・予定日・メモを入れて［保存］→ `/orders` に戻り、一覧にその受注、不足の表にその規格（受注残が入れた数、在庫が無ければ不足も同じ数と ⚠）
  2. 数量を空で保存 → 一覧に「数量未定」、表の下に「数量未定の受注 1 件」
  3. 一覧の［販売にする］→ `/sales/new?order=…` に得意先・規格・数量が入っている → 保存 → `/orders` の一覧からその受注が消える。もう一度同じ URL を開く → `/orders` に戻り「この受注はもう販売になっています。」
  4. 直しの画面で数量を替えて保存 → 一覧の数が替わる。［削除］→ 一覧から消える
  5. スマホの幅（390px）で 1 を流し、横にはみ出さないこと（仕入のクイックの E2E の確かめ方に合わせる）
  6. サイドバーの「受注」に件数が出る。`/orders` でヘッダの名前が「受注」

- [ ] **Step 2: Server Action とページ・部品を書く**

  - 入力: 1 列。得意先 → 区分 → 品目：規格（区分で絞る）→ 数量（単位を横に。`inputMode="decimal"`）→ 予定日 → メモ → ［保存］。直しには［削除］（確認のダイアログは `src/components/form/` の部品）
  - ボード: 上に不足の表、下に一覧。スマホの幅では一覧をカードに。`?completed=1`・`?suspended=1` で文言を出す（仕入の `drafts/page.tsx` の形）。0 件は「受注はありません。」と［＋受注］
  - 入力の部品は `src/components/form/` の `Field`・`FormMessage` を使う。色は規約（`docs/conventions/app.md` A5）の範囲で、⚠ は文字で出す

- [ ] **Step 3: ヘッダ・メニュー・layout を直す**

- [ ] **Step 4: E2E を通す**（`pnpm exec playwright test --workers=1 e2e/orders.spec.ts e2e/sales.spec.ts`）。スクリーンショット（PC とスマホの幅のボード）を報告に添える

- [ ] **Step 5: `node scripts/verify.mjs` を通す**

- [ ] **Step 6: コミット**（`feat: 受注の入力と受注ボードの画面、ヘッダの［＋受注］とメニュー、E2E`）

---

### Task 4: ホームのやること（受注・仕入の下書き）

**Files:**
- Modify: `src/features/home/rules/todo.ts`・`todo.test.ts`
- Modify: `src/features/home/server/home-todos.ts`・`home-todos.int.test.ts`

**Interfaces:**
- Consumes: `@/features/sales` の `countOpenOrders`・`getOrderBoard`、`@/features/purchases` の `countOpenPurchaseDrafts`
- Produces: `TodoInput` に `orders: { open: number; shortage: number }` と `purchaseDrafts: number`

- [ ] **Step 1: `todo.test.ts` に足す（失敗を確かめる）**

  - 受注 3・不足 2 → 題「受注」、件数 3、`note`「不足 2 件」、`href` `/orders`
  - 受注 3・不足 0 → `note` なし。受注 0 → 行なし
  - 仕入の下書き 2 → 題「仕入の下書き」、件数 2、`href` `/purchases/drafts`。0 → 行なし
  - 並び: 「仕入の下書き」は仕入の行（7・8）のすぐあと、「受注」は販売の行（9）のすぐ前

- [ ] **Step 2: `buildTodoItems` に足して通す**

- [ ] **Step 3: `home-todos.int.test.ts` に足し、読みを足して通す**（`shortage` は `getOrderBoard` の `rows` で `shortage` が値の行の数）

- [ ] **Step 4: `node scripts/verify.mjs` と `pnpm exec playwright test --workers=1 e2e/home.spec.ts` を通す**

- [ ] **Step 5: コミット**（`feat: ホームのやることに受注と仕入の下書きを足す`）
