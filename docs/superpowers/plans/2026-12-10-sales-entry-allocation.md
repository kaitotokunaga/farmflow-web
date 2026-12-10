# 販売の入力と仕入の紐づけ（販売 1） Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 販売を新規・編集・取消・出荷の切替ができるようにし、重量清算の明細で同じ規格の仕入の明細へ kg 付きで紐づけられるようにする。

**Architecture:** 新しい機能 `src/features/sales/`（rules・server・components・index）を仕入（伝票 1）と同じ形で作る。仕入と販売で同じ計算（明細金額・合計・表示・採番・十進の入力）は `src/core/` へ移して両方から使う。紐づけは新しい表 `sales_line_allocations`、在庫ビューの販売の項を紐づけで引くように変える。

**Tech Stack:** Next.js 16 App Router・Drizzle（postgres.js）・zod・Vitest（unit／integration）・Playwright・shadcn/ui

**Spec:** `docs/superpowers/specs/2026-12-10-sales-entry-allocation-design.md`（以下「設計」）。業務仕様は `../FarmFlow/docs/specs/005-sales.md` と `../FarmFlow/docs/requirements/functional/sales.md`

## Global Constraints

- 層・import の決まりは AGENTS.md と `docs/conventions/`（core.md・features.md・app.md）。書く前に該当する層のファイルを読む。お手本は仕入の同じ役のファイル
- 書き込みは `runInTransaction` の 1 ユースケース。`bumpVersion` → `appendVersion(tx, "sales", …)`、採番は `allocateSequence(tx, "sales", period)`（F5・F6）
- 値を決める計算は `rules/`／`core/`（ADR 015）。server で金額・文言を組まない
- 画面で見える結果（明細金額・加算・合計の表示・採番）は WinUI 版と同じ。legacy-port の期待値は `feature-rules` スキルの手順で移し、台帳 `docs/superpowers/plans/2026-12-04-domain-port-test-ledger.md` を更新する
- 販売番号 `S-yyyyMM-連番`（`formatDocumentNumber("S", …)`）。新規は「保存後採番」
- 紐づけを出すのは区分の `pricing_mode = 'weight_settlement'` の明細だけ。候補は同じ規格・取り消していない仕入（収穫を含む）の明細
- 紐づける明細は「紐づけた kg の合計 ＝ 明細の重量」でないと保存できない。残りを超えても止めない
- 請求に入っている販売（`settlement_unit_id` あり）は読むだけ（保存・取消・出荷の切替をサーバーでも拒む）
- 文言（そのまま使う）:
  - `SALES_DATE_REQUIRED` = 「販売日は必須です。」
  - `CUSTOMER_REQUIRED` = 「得意先は必須です。」
  - `SOURCE_PARTNER_REQUIRED` = 「仕入先は必須です。」
  - `SALES_QUANTITY_MESSAGE` = 「明細に数量（0以外）を入力してください。」
  - `SALES_VOIDED_MESSAGE` = 「この販売は削除されています。」
  - `invoicedMessage(n)` = 「請求 {n} に入っているため、請求の画面ができるまで直せません。」
  - `ALLOCATION_REQUIRED_MESSAGE` = 「仕入を選ぶか、［紐づけない］にしてください。」
  - `allocationTotalMessage(total, quantity, unit)` = 「紐づけた重量の合計（{total}{unit}）を明細の重量（{quantity}{unit}）と同じにしてください。」（数値は `formatN0` でなく入力どおりの十進の文字列）
  - `ALLOCATION_DUPLICATE_MESSAGE` = 「同じ仕入の明細は 1 回だけ選べます。」
  - `ALLOCATION_QUANTITY_MESSAGE` = 「紐づける重量は 0 より大きい値を入れてください。」
  - `ALLOCATION_NEGATIVE_LINE_MESSAGE` = 「重量が負の明細は紐づけられません。［紐づけない］にしてください。」
  - `ALLOCATION_SPEC_MISMATCH_MESSAGE` = 「選んだ仕入の明細が、この明細と同じ規格ではありません。選び直してください。」
  - `ALLOCATION_VOIDED_MESSAGE` = 「選んだ仕入は削除されています。選び直してください。」
  - 仕入側 `allocatedLineMessage(action, salesNumbers)` = 「販売 {番号を「、」で} に紐づいているため、{action}。」（action は「消せません」「規格を変えられません」「仕入を削除できません」）

## Review Focus

1. 紐づけの kg の小数（`300.5` と `199.5` で 500）— 十進で足して等しさを `eq()` で見る。number で足さない → Task 2 のテスト
2. 編集で紐づけを入れ替えたとき（仕入 A を外して B を足す）— 古い紐づけ行が残らず、A の残りが戻る → Task 4 のテスト
3. 取り消した販売の紐づけ — 仕入の残りと在庫の両方から外れる → Task 4 のテスト
4. 紐づける ⇄ 紐づけないを切り替えて保存 — 紐づけないにしたら紐づけの行が消え、`source_partner_id` が入る。逆は `source_partner_id` が null → Task 4 のテスト
5. 同じ仕入の明細を、同じ販売の別の明細で選ぶ — 明細をまたいだ重複は許す（一意は明細 × 仕入明細）。残りは両方を引く → Task 2・4 のテスト

---

### Task 1: 仕入と販売で同じ計算を core へ移す

振る舞いは変えない移動だけ。仕入のテストがそのまま通ること。

**Files:**
- Create: `src/core/document-amounts.ts`（＋ `.test.ts`）— `purchase-amounts.ts` から `lineAmount`・`documentTotals`・`totalLines`・`formatLineAmount`・`AMOUNT_UNCONFIRMED`・`AMOUNT_TOO_LARGE_MESSAGE`・`TaxMode` 型（export する）を移す
- Create: `src/core/document-number.ts`（＋ `.test.ts`）— `purchase-number.ts` の `periodOf`・`formatDocumentNumber`・`needsRenumber` を移し、prefix を `"P" | "H" | "S"` に広げる
- Create: `src/core/decimal-text.ts`（＋ `.test.ts`）— `purchase-input.ts` の `Version`・`DECIMAL_MESSAGE`・`DECIMAL_DIGITS_MESSAGE`・`DecimalText`（と内部の `fitsColumn`）を移す
- Modify: 仕入の rules・server・components の import（`purchase-amounts.ts`・`purchase-number.ts`・`purchase-input.ts` からは消し、`@/core/…` を import する。再 export で残さない）
- Delete: `src/features/purchases/rules/purchase-number.ts` と、そのテスト（中身が全部移るなら）

**Interfaces:**
- Produces: `@/core/document-amounts` の `lineAmount(quantity: Decimal | null, unitPrice: Decimal, method: RoundingMethod): number | null`、`documentTotals(lines)`、`totalLines(t)`、`formatLineAmount(amount, mode)`、`type TaxMode`。`@/core/document-number` の `formatDocumentNumber(prefix: "P" | "H" | "S", date: DateOnly, sequence: number)`、`needsRenumber(documentNumber: string | null, date: DateOnly)`、`periodOf`。`@/core/decimal-text` の `DecimalText`・`Version`・`DECIMAL_MESSAGE`・`DECIMAL_DIGITS_MESSAGE`

- [ ] **Step 1:** 移す関数のテストを、今のテストファイルから新しい `src/core/*.test.ts` へ移す（期待値は変えない）。`formatDocumentNumber("S", DateOnly("2026-08-01"), 2)` が `"S-202608-0002"`（今の P の桁と同じ形）になるテストを足す
- [ ] **Step 2:** `pnpm test:unit` が「モジュールが無い」で落ちるのを見る
- [ ] **Step 3:** 関数を移し、仕入側の import を全部 `@/core/…` に直す
- [ ] **Step 4:** `pnpm typecheck && pnpm test:unit && pnpm lint` が通る
- [ ] **Step 5:** commit `refactor: 仕入と販売で使う金額・採番・十進の入力を core へ移す`

### Task 2: 販売の規則（金額・入力・紐づけ・版）

**Files:**
- Create: `src/features/sales/rules/sales-amounts.ts`（＋ `.test.ts`）
- Create: `src/features/sales/rules/sales-input.ts`（＋ `.test.ts`）
- Create: `src/features/sales/rules/allocation.ts`（＋ `.test.ts`）
- Create: `src/features/sales/rules/stock-forecast.ts`（＋ `.test.ts`）
- Create: `src/features/sales/rules/version-snapshot.ts`（＋ `.test.ts`）
- Modify: `src/legacy-port/services/document-amount-service.test.ts`（移した `Apply_sales_*` の 3 件を消す）、台帳

**Interfaces:**
- Consumes: Task 1 の core
- Produces:
  - `salesLineAmount(quantity: Decimal, unitPrice: Decimal, surchargeUnitPrice: number | null, method: RoundingMethod): number`（`(単価 + 加算単価) × 数量` を一度だけ丸める）
  - `SaveSalesInput`（zod）と型。形:
    ```ts
    { id: string | null; version: number | null; salesDate: string; customerId: string; memo: string; internalMemo: string;
      renumberConfirmed: boolean; shortageConfirmed: boolean;
      lines: { id: string | null; categoryId: string; specId: string; quantity: string; unitPrice: string;
        unitPriceTaxMode: "exclusive" | "inclusive"; taxCategoryId: string;
        surchargeTypeId: string | null; surchargeUnitPrice: string;   // 空 = なし
        sourcePartnerId: string | null; memo: string; internalMemo: string;
        auxiliaries: { typeId: string; quantity: string }[];
        allocate: boolean;                                              // true = 紐づける
        allocations: { purchaseLineId: string; quantity: string }[] }[] }
    ```
    `superRefine` に渡す区分の情報は仕入の `SavePurchaseInput` と同じやり方（区分の `pricingMode`・`splitInventoryBySupplier`・`tracksInventory` を引数で受ける関数 `salesLineIssues(category, line): { field: string; message: string }[]` を export し、画面とサーバーの両方が呼ぶ）
  - `DeleteSalesInput = { id, version }`、`SetShippingInput = { id, version, status: "pending" | "shipped" }`
  - `allocation.ts`: `initialAllocationQuantity(remaining: Decimal, lineQuantity: Decimal, allocatedSoFar: Decimal): Decimal | null`（`min(remaining, lineQuantity − allocatedSoFar)`、0 以下は null）、`allocationTotal(allocs: readonly { quantity: Decimal }[]): Decimal`、`purchaseRemaining(gross: Decimal | null, inbound: Decimal, allocatedElsewhere: Decimal): Decimal`（`(gross ?? inbound) − allocatedElsewhere`）
  - `stock-forecast.ts`: `stockForecast(current: Decimal, decrease: Decimal): { ok: boolean; current: Decimal; after: Decimal }` と整形 `formatStockBadge(f, unitName): string`（`在庫あり（現在個：○{単位} / 残り：○{単位}）`／`在庫不足（現在個：○{単位} / 不足：○{単位}）`。数は `formatN0` でなく十進の表示。functional/sales.md の明細項目の在庫見込み）
  - `SalesSnapshot`（zod）: ヘッダの全列・明細の全列・付帯・紐づけ（`purchaseLineId`・`purchaseDocumentNumber`・`partnerId`・`quantity`）

- [ ] **Step 1: テストを書く**
  - `sales-amounts.test.ts`: legacy の 3 件を移す — `(1.5, 101, 加算 1, 切り上げ)` → 153、`(2, 100, 加算 10, 内税)` → 220、外税 100（1×100）＋内税 300（2×150）の合計が `documentTotals` で `{ taxExcluded: 100, taxIncluded: 300 }`。加算なし（null）は `lineAmount` と同じ値
  - `sales-input.test.ts`: 販売日・得意先・規格の欠け、数量 0 で `SALES_QUANTITY_MESSAGE`、生産者分割 ON・紐づけないで仕入先なし → `SOURCE_PARTNER_REQUIRED`、重量清算で `allocate: true`・0 件 → `ALLOCATION_REQUIRED_MESSAGE`、`300.5`＋`199.5`＝`500` は通る、`300`＋`150`≠`500` → `allocationTotalMessage("450", "500", "kg")`、同じ `purchaseLineId` 2 回 → `ALLOCATION_DUPLICATE_MESSAGE`、kg `0`／`-1` → `ALLOCATION_QUANTITY_MESSAGE`、数量 `-5` で `allocate: true` → `ALLOCATION_NEGATIVE_LINE_MESSAGE`、標準の区分で `allocate: true` は紐づけを無視して通る（`allocate` は重量清算だけで意味を持つ）
  - `allocation.test.ts`: 残り 600・重量 500・既に 0 → 500、残り 600・重量 500・既に 300 → 200、残り 100・重量 500 → 100、残り −20 → null、総重量 null は入庫重量で数える
  - `stock-forecast.test.ts`: 現在 100・減り 30 → ok・後 70、現在 10・減り 30 → 不足、文言 2 種
  - `version-snapshot.test.ts`: 紐づけを含むスナップショットが parse を通る
- [ ] **Step 2:** `pnpm test:unit` が落ちるのを見る
- [ ] **Step 3:** 実装する（お手本は仕入の同名の rules）
- [ ] **Step 4:** `pnpm test:unit && pnpm typecheck` が通る。legacy から 3 件を消し、台帳の DocumentAmount の行に「2026-12-10 `Apply_sales_*` 3 件を `src/features/sales/rules/sales-amounts.test.ts` へ」と書く
- [ ] **Step 5:** `winui-parity-reviewer` に `sales-amounts.ts` と `stock-forecast.ts` を見てもらう。指摘を直す
- [ ] **Step 6:** commit `feat: 販売の規則（金額・加算・入力・紐づけ・在庫見込み・版）`

### Task 3: 紐づけの表と在庫ビュー

**Files:**
- Modify: `src/platform/db/schema/sales.ts`（`salesLineAllocations` を足す）、`src/platform/db/schema/views.ts`（`inventory_balances`・`inventory_balance_auxiliaries` の販売の項）
- Create: `pnpm db:generate` で `drizzle/00NN_*.sql`。RLS と権限は手で書いたマイグレーション（`drizzle/0006_*` の形をお手本に、`pnpm db:generate --custom` で空の SQL を作り）で `ENABLE ROW LEVEL SECURITY` と `REVOKE ALL … FROM anon, authenticated`
- Test: `src/platform/db/schema/views.int.test.ts`

**Interfaces:**
- Produces: `salesLineAllocations` = `{ id, salesLineId (cascade), purchaseLineId (restrict), quantity numeric(18,4) NOT NULL CHECK > 0, sortOrder integer NOT NULL }`、一意 `(sales_line_id, purchase_line_id)`、索引 `purchase_line_id`
- ビューの販売の項（設計 §5.4）:
  - 紐づけのある販売明細: 紐づけ 1 行ごとに、**仕入の明細の** `spec_id` ×（区分が `split_inventory_by_supplier` なら仕入の明細の `partner_id`）から `−quantity`。区分は仕入の明細の規格から引く
  - 紐づけの無い販売明細: 今の式のまま
  - 付帯（`inventory_balance_auxiliaries`）: 紐づけのある販売明細は、`sort_order` が一番小さい紐づけの仕入の明細の `partner_id` で引く。無いものは今のまま
  - 取り消した販売（`voided_at`）は今と同じく除く

- [ ] **Step 1:** `views.int.test.ts` にテストを足す: 仕入 2 つ（田中 1000・佐藤 400、生産者分割 ON の区分）に販売 1 明細 500 を 300／200 で紐づけ → 在庫 田中 700・佐藤 200。紐づけない販売 50（仕入先 田中）→ 田中 650。販売を取り消す → 田中 1000・佐藤 400。付帯 コンテナ 5 を持つ紐づけた販売 → 付帯は先頭の紐づけ（田中）から 5 減る
- [ ] **Step 2:** `pnpm test:integration -- views` が落ちるのを見る
- [ ] **Step 3:** スキーマ・ビューを直し、`pnpm db:generate`。生成された SQL を読み、ビューの `CREATE OR REPLACE`／`DROP` が意図どおりか確かめる。RLS の SQL を足す
- [ ] **Step 4:** `pnpm test:integration` 全体が通る（`transactions.int.test.ts` を含む）
- [ ] **Step 5:** commit `feat: 販売明細と仕入明細の紐づけの表と、在庫ビューの販売の項`

### Task 4: 販売の server（読み出し・候補・保存・取消・出荷・最小の一覧）

**Files:**
- Create: `src/features/sales/server/sales-forms.ts` — `getSalesForm(id: string | null, db?): Promise<SalesFormData>`（区分（販売に出す区分。仕入の `listPurchaseCategories` と同じ絞り）・規格・得意先・仕入先・税率・加算区分・付帯の種類・単価の改定・在庫の残り（`inventory_balances`）・既存なら伝票と明細と付帯と紐づけ（紐づけ先の仕入番号・仕入日・仕入先名・総重量・残り））
- Create: `src/features/sales/server/allocation-candidates.ts` — `listAllocationCandidates(input: { specId: string; excludeSalesDocumentId: string | null }, db?): Promise<AllocationCandidate[]>`。`AllocationCandidate = { purchaseLineId; purchaseDocumentId; documentNumber; purchaseDate; partnerId; partnerName; grossQuantity: string | null; inboundQuantity: string; allocatedElsewhere: string }`。取り消していない仕入、同じ規格、古い順（仕入日 → 番号 → `line_no`）。`allocatedElsewhere` は取り消していない販売の紐づけの合計で、`excludeSalesDocumentId` の販売の分は除く（画面で今の値を足す）
- Create: `src/features/sales/server/save-sales.ts` — `saveSales(userId: string, input: SaveSalesInput, db?): Promise<{ id: string; version: number; documentNumber: string }>`
- Create: `src/features/sales/server/delete-sales.ts` — `deleteSales(userId, input: DeleteSalesInput, db?)`
- Create: `src/features/sales/server/set-shipping.ts` — `setShippingStatus(userId, input: SetShippingInput, db?): Promise<{ version: number }>`（版を上げ、`appendVersion` の change は保存と同じ `"updated"`）
- Create: `src/features/sales/server/sales-list.ts` — `listSalesDocuments({ month: string; page: number }, db?)`（設計 §5.1 の列。合計は `amountSums` と同じ形で SQL 集計）
- Create: `src/features/sales/index.ts`（他の機能と app に見せるもの。画面の部品も）
- Test: 各 `*.int.test.ts`

**Interfaces:**
- Consumes: Task 2 の rules、Task 3 の表。仕入の `readStoredLines`・`checkAuxiliaries`・`replaceLines` のような汎用の手順は真似て書く（purchases の server を import しない。F1）
- 保存の順（設計 §5.5）: zod → 区分を読んで `salesLineIssues` → 既存なら `lockEditableSales`（取消・請求入りを拒む）＋ `bumpVersion` → 採番（`needsRenumber` で `renumberConfirmed` が無ければ `BusinessError("rule_violation", RENUMBER_REQUIRED_MESSAGE)`（仕入の `save-purchase.ts` の定数を sales にも同じ文言で置く））→ 紐づけ先の仕入明細を読む（無い → `notFound()`、規格違い → `ALLOCATION_SPEC_MISMATCH_MESSAGE`、取り消し → `ALLOCATION_VOIDED_MESSAGE`。誤りは明細のフィールドに付ける）→ 在庫不足（`stockForecast` の不足が 1 つでもあり `shortageConfirmed` が false なら `BusinessError("rule_violation", SHORTAGE_CONFIRM_REQUIRED_MESSAGE)`（= 「在庫不足の確認が要ります」） で画面が警告ダイアログを出す）→ ヘッダ・明細（紐づける明細は `source_partner_id = null`）・付帯・紐づけ（明細ごとに消して入れ直す）→ 金額（`salesLineAmount`）→ `appendVersion`
- 端数の処理は新規だけ、販売日以前で最新の `rounding_rules.target = "receivable"` の端数処理（仕入は `"payable"`。読み方は仕入と同じ）

- [ ] **Step 1: 結合テストを書く**（設計 §10 のサーバーの列を全部。加えて Review Focus 2〜5）
  - 新規で `S-yyyyMM-0001`・版 1、編集で版 2、古い版で conflict、販売日を別の月にして `renumberConfirmed` なしは拒む・ありは振り直す
  - 2 つの仕入へ 300／200 で紐づけて保存 → 紐づけ 2 行・`source_partner_id` null・`listAllocationCandidates` の田中の `allocatedElsewhere` が 300
  - 編集で A を外して B を足す → A の行が無くなる
  - 紐づけない ⇄ 紐づけるの切替（Review Focus 4）
  - 別の規格・取り消した仕入 → 拒む（明細のフィールドの誤り）。残りを超える kg は保存できる
  - 取消 → 版が上がり `voided_at`、候補の `allocatedElsewhere` から外れる
  - `settlement_unit_id` のある販売の保存・取消・出荷 → `invoicedMessage`
  - 出荷を完了 → `shipping_status = shipped`・版が上がる
  - 在庫不足で `shortageConfirmed: false` は拒み、true なら保存
  - 同じ販売の 2 つの明細が同じ仕入の明細を選ぶ → 保存でき、候補の `allocatedElsewhere` は両方の和（別の販売から見て）
- [ ] **Step 2:** `pnpm test:integration -- sales` が落ちるのを見る
- [ ] **Step 3:** 実装する（お手本は `save-purchase.ts`・`purchase-forms.ts`・`delete-purchase.ts`・`purchase-list.ts`）
- [ ] **Step 4:** `pnpm test:integration && pnpm typecheck && pnpm lint` が通る
- [ ] **Step 5:** commit `feat: 販売の保存・取消・出荷・仕入の候補・最小の一覧`

### Task 5: 仕入側の守りと、紐づいた販売へのリンク

**Files:**
- Modify: `src/features/purchases/server/save-purchase.ts`（消す明細・規格を変える明細に紐づけがあれば拒む）、`delete-purchase.ts`（紐づけがあれば拒む）
- Modify: `src/features/purchases/server/purchase-forms.ts`（明細ごとに紐づいた販売 `{ salesDocumentId; documentNumber; customerName; quantity }[]` を読む）、`purchase-line-card.tsx`（リンクの並び。`/sales/<id>?line=<販売明細 id>`）
- Modify: `src/features/purchases/server/supplier-flow.ts` と `components/supplier-flow.tsx`（行に紐づいた販売の件数と kg、押すとリンクの一覧のポップオーバー）
- Modify: `src/features/purchases/rules/purchase-input.ts`（`allocatedLineMessage`）
- Test: `save-purchase.int.test.ts`・`delete-purchase` の結合テスト・`supplier-flow.int.test.ts`

**Interfaces:**
- 仕入の server は sales の表を `@/platform/db/schema` から直接読む（sales の index は import しない。循環を作らない。F1）
- 拒んだときは `BusinessError("rule_violation", allocatedLineMessage(…))` で、明細の誤りは `fieldErrors` の `lines.<i>` に付ける。リンクは明細カードに常に出ている紐づいた販売の並び（下の Step 3）がそのまま役に立つので、エラーの型は広げない

- [ ] **Step 1:** 結合テスト: 紐づけのある明細を消す → `allocatedLineMessage("消せません", ["S-…"])`、規格を変える → 「規格を変えられません」、仕入を削除 → 「仕入を削除できません」、紐づけの無い明細はこれまでどおり消せる、`getPurchaseForm` が紐づいた販売を返す、流れの行が件数と kg を返す
- [ ] **Step 2:** 落ちるのを見る
- [ ] **Step 3:** 実装する
- [ ] **Step 4:** `pnpm test:integration && pnpm typecheck && pnpm lint` が通る
- [ ] **Step 5:** commit `feat: 紐づけのある仕入明細の削除・規格変更・取消を止め、紐づいた販売へのリンクを出す`

### Task 6: 画面と E2E

**Files:**
- Modify: `src/app/(app)/nav-items.ts`（「販売」を「仕入」の下に。子は無い。`href: "/sales"`、icon は `sales`（無ければ nav-main のアイコンの表に足す））
- Create: `src/app/(app)/sales/page.tsx`（最小の一覧）、`sales/new/page.tsx`、`sales/[id]/page.tsx`（`?line=` を受ける）、`sales/actions.ts`（`saveSalesAction`・`deleteSalesAction`・`setShippingAction`・`listAllocationCandidatesAction`。どれも `requireUser` → zod → 機能の呼び出し）
- Create: `src/features/sales/components/sales-list.tsx`・`sales-form.tsx`・`sales-line-card.tsx`・`allocation-editor.tsx`
- Create: `e2e/sales.spec.ts`

**UI の決め**（設計 §5.2・§5.3 の図。UX は依頼者から任されている）:
- `allocation-editor.tsx`: 明細カードの中の区画。見出しの右に「紐づけ 450 / 500kg」（合えば緑のチェック、ずれは赤）。行は 仕入先・仕入日・仕入番号（仕入の詳細へのリンク）・総重量・残り（負は赤）・kg の欄・外すボタン。［＋ 仕入を選ぶ］は `Popover`＋`Command`（shadcn。仕入先名・仕入番号で絞り込める一覧。各行に残りを出す）。選ぶと行を足し、kg に `initialAllocationQuantity` を入れて、その欄にフォーカスする。［紐づけない］は同じ区画のトグル（`Switch` か 2 つのボタン）で、紐づけないにすると仕入先の選択に替わる（入れた紐づけは、トグルを戻すまで画面に残す）
- 規格を変えたら紐づけを空にする（候補が変わるため）。区分を重量清算でないものに変えたら紐づけの区画を消す
- `?line=<id>` で開いたら、その明細カードまでスクロールし、紐づけの区画を数秒強調する（`ring`）
- 出荷の［出荷を完了］／［出荷を取消］はタイトルの右。既存で請求に入っていない販売だけ
- 在庫不足は保存の確認で赤系のダイアログ（`shortageConfirmed: true` で送り直す）。再採番の確認が先（仕入と同じ順）
- 詳細を開いている間は `EditPresence`（`targetType: "sales"`）

- [ ] **Step 1:** E2E を書く: (a) 仕入を 2 つ作る（流れの E2E の作り方をお手本に）→ 販売の新規で規格を選び、重量 500、仕入を 2 つ選んで 300／200 → 保存で `S-` の番号、開き直すと紐づけが残り、候補の残りが減っている (b) 紐づけないで保存 → 開き直して紐づけるに変えて保存 (c) 出荷を完了 → バッジが出荷済 (d) 仕入の詳細に「販売 S-… 」のリンクが出て、押すと販売の明細に飛ぶ (e) その仕入の明細を消して保存 → 拒まれてリンクが出る。スクリーンショット `sales-allocation.png` を撮る
- [ ] **Step 2:** `pnpm exec opennextjs-cloudflare build` のあと `pnpm test:e2e -- sales` が落ちるのを見る
- [ ] **Step 3:** 画面を作る（`frontend-design` スキルを読んでから。見た目は今の仕入の詳細にそろえる）
- [ ] **Step 4:** `node scripts/verify.mjs` と `pnpm test:e2e -- sales supplier-flow purchases` が通る。スクリーンショットを見て、紐づけの区画が詰まりすぎていないか確かめる
- [ ] **Step 5:** commit `feat: 販売の一覧・詳細と仕入の紐づけの画面、E2E`
