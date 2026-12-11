# 販売一覧（販売 2） Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 販売 1 の最小の一覧を、絞り込み・明細ごと⇄取引ごと・下の合計・出荷バッジの切替を持つ販売一覧に置き換える。

**Architecture:** 仕入一覧（伝票 2）と同じ形。条件は URL、サーバーで絞り込み・ページ送り・合計（SQL の集計）。一覧の条件の読み書きなど仕入と販売で同じ純粋関数は `src/core/list-query.ts` へ移して両方から使う。販売の規則・server・画面は `src/features/sales/` に足す。

**Tech Stack:** Next.js 16 App Router・Drizzle（postgres.js）・zod・Vitest（unit／integration）・Playwright・shadcn/ui

**Spec:** `docs/superpowers/specs/2026-12-11-sales-list-design.md`（以下「設計」）。業務仕様は `../FarmFlow/docs/specs/005-sales.md` §3 の 2〜4。お手本は仕入一覧（`src/features/purchases/{rules/purchase-list.ts,server/purchase-list.ts,components/purchase-list*.tsx}` と `docs/superpowers/specs/2026-12-07-purchase-list-design.md`）

## Global Constraints

- 層・import の決まりは AGENTS.md と `docs/conventions/`。書く前に該当する層のファイルを読む。別の機能の rules・server・components を import しない（入口の `index.ts` だけ）
- 値と文言を決める計算は `rules/`／`core/`（ADR 015）。server で文言を組まない。合計は SQL で集計し、全件を画面に送らない
- 1 ページ 50 件（`PAGE_SIZE = 50`）、販売日・販売番号の降順。明細ごとは取引内で `line_no` の昇順
- 取り消した販売（`voided_at` あり）は出さない
- 条件の URL パラメータは仕入一覧に揃える: `view`（`lines` 既定／`documents`）・`from`・`to`・`customer`・`shipping`（`pending`／`shipped`）・`settled`（`unsettled`／`settled`）・`unpriced=1`・`q`・`page`
- 文言（そのまま使う）:
  - 0 件: 「条件に合う販売はありません」
  - 出荷: `pending` = 「未出荷」、`shipped` = 「出荷済」。算入: 「未算入」「算入済」
  - 単価 0: 「単価未入力」
  - 合計の文: 仕入一覧の `summaryText` と同じ（`{件数} 件 / {外税・内税の行を「／」で}`。販売は未確定 0 件）
- 出荷の切替は販売 1 の `setShippingAction`（`{ id, version, status }`）を使う。在庫・金額は変えない。請求に算入済の販売は押せない

## Review Focus

1. キーワードに `%`・`_`・`\` を入れる — 文字として一致し、全件一致にならない → Task 3 のテスト
2. 明細ごとで、取引のメモでなく明細の品目名だけに当たるキーワード — 当たった取引の全明細でなく、条件に合う明細の範囲が取引ごとの範囲と食い違わない（取引ごと・明細ごとの合計件数が同じ条件で矛盾しない）→ Task 3 のテスト
3. 紐づけが 2 つで仕入先が同じ明細 — 仕入先の列に 1 度だけ出る → Task 2 のテスト
4. ほかの人が先に出荷を切り替えた行のバッジを押す — 競合の文言が出て一覧が読み直され、値が上書きされない → 版の競合で拒むことは販売 1 の結合テスト（`sales-lifecycle.int.test.ts`）が確かめ済み。Task 4 は失敗でも `router.refresh()` すること（レビューで見る）
5. `page` が最後のページより大きい URL — 0 件の表示になり、エラーにならない → Task 3 のテスト

---

### Task 1: 一覧の条件と表示の純粋関数を core へ移す

振る舞いは変えない移動だけ。仕入（一覧・収穫一覧・下書き・仕入先ごとの流れ）のテストがそのまま通ること。

**Files:**
- Create: `src/core/list-query.ts`（＋ `.test.ts`）— `src/features/purchases/rules/purchase-list.ts` から `Query` 型・`pick`・`parsePeriod`・`parseKeyword`・`parsePage`・`periodPreset`（と内部の `monthStart`・`monthEnd`・`isDate`・`Q_MAX`・`first`）・`partnerDetail`・`unitPriceLabel`・`ListSummary` 型・`summaryText`・`itemSpecLabel` を移す。`src/features/purchases/server/purchase-list.ts` の `escapeLike` も移す
- Modify: 仕入の rules・server・components の import を `@/core/list-query` に直す（再 export で残さない）
- Modify: `src/features/purchases/rules/purchase-list.test.ts` から移した関数のテストを `src/core/list-query.test.ts` へ移す（期待値は変えない）

**Interfaces:**
- Produces（`@/core/list-query`）: `type Query = Record<string, string | string[] | undefined>`、`pick<T>(schema, v): T | undefined`、`parsePeriod(query, today): { from; to }`、`parseKeyword(query): string`、`parsePage(query): number`、`periodPreset(today, monthsBack: 0 | 1 | 2)`、`partnerDetail(p)`、`unitPriceLabel(unitPrice: Decimal)`、`type ListSummary`、`summaryText(s)`、`itemSpecLabel(itemName, specName | null)`、`escapeLike(s)`

- [ ] **Step 1:** テストを `src/core/list-query.test.ts` へ移し、`pnpm test:unit` が「モジュールが無い」で落ちるのを見る
- [ ] **Step 2:** 関数を移し、呼び出し元の import を全部直す（`rg "purchase-list\"" src` で残りを確かめる）
- [ ] **Step 3:** `pnpm typecheck && pnpm test:unit && pnpm lint` が通る
- [ ] **Step 4:** コミットは統括が行う（`refactor: 一覧の条件と表示の純粋関数を core へ移す`）

### Task 2: 販売一覧の規則

**Files:**
- Create: `src/features/sales/rules/sales-list.ts`（＋ `.test.ts`）

**Interfaces:**
- Consumes: Task 1 の `@/core/list-query`
- Produces:
  - `type SalesListView = "lines" | "documents"`、`type ShippingStatus = "pending" | "shipped"`、`type SettledFilter = "unsettled" | "settled"`
  - `type SalesListFilter = { view; from: DateOnly; to: DateOnly; customerId: string | null; shipping: ShippingStatus | null; settled: SettledFilter | null; unpriced: boolean; q: string; page: number }`
  - `defaultSalesListFilter(today)`、`parseSalesListFilter(query: Query, today): SalesListFilter`、`toSalesListQuery(filter, today): string`（既定の項は書かない）、`isSalesFiltered(filter, today): boolean`（view・page を除いて既定と違うか）
  - `SHIPPING_LABEL: Record<ShippingStatus, string>`、`SETTLED_LABEL: Record<SettledFilter, string>`
  - `salesLineCaption({ unitName, quantity: Decimal, auxiliaries: { name; unitName; quantity: Decimal }[] }): string` — `{数量}{単位}`（小数は最大 3 桁）、0 でない付帯を `（{名} {数量}{単位}、…）`
  - `surchargeCaption({ name: string | null; unitPrice: number | null }): string | null` — 加算が無ければ null、あれば `{名} {単価}円`（単価は 3 桁区切り。`@/core/decimal` の `formatN0`）
  - `supplierNames(names: string[]): string` — 並び順のまま重複を除き「、」でつなぐ。空はハイフン「-」

- [ ] **Step 1:** テストを書く:
  - `parseSalesListFilter({}, "2026-12-11")` が `{ view: "lines", from: "2026-12-01", to: "2026-12-31", customerId: null, shipping: null, settled: null, unpriced: false, q: "", page: 1 }`
  - 不正な `shipping=x`・`customer=abc`・`settled=y` は null
  - `toSalesListQuery(parseSalesListFilter(q, today), today)` が往復する（全項目を入れた例で）
  - `isSalesFiltered` は view と page だけ違っても false
  - `salesLineCaption`: `500` kg・付帯なし → `"500kg"`、`12.3456` → `"12.346kg"`、付帯 `箱 0` と `袋 3` → `"500kg（袋 3袋）"`
  - `surchargeCaption({ name: "特選", unitPrice: 1200 })` → `"特選 1,200円"`、`{ name: null, unitPrice: null }` → `null`
  - `supplierNames(["A", "B", "A"])` → `"A、B"`、`[]` → `"-"`
- [ ] **Step 2:** `pnpm test:unit` で落ちるのを見る
- [ ] **Step 3:** 実装する（URL の読み書きは仕入の `parseListFilter`・`toListQuery` と同じ書き方）
- [ ] **Step 4:** `pnpm test:unit` が通る
- [ ] **Step 5:** コミットは統括が行う（`feat: 販売一覧の規則（条件・キャプション・仕入先）`）

### Task 3: 販売一覧の server

販売 1 の `listSalesDocuments({ month, page })` を置き換える。

**Files:**
- Modify: `src/features/sales/server/sales-list.ts`（＋ `sales-list.int.test.ts` を作る）
- Modify: `src/features/sales/index.ts`（export を差し替え）

**Interfaces:**
- Consumes: Task 2 の `SalesListFilter`・`salesLineCaption`・`surchargeCaption`・`supplierNames`、Task 1 の `escapeLike`・`partnerDetail`・`itemSpecLabel`・`ListSummary`
- Produces:
  - `type SalesDocumentRow = { id; version: number; documentNumber; salesDate; customerName; customerDetail: string; details: { title: string; caption: string }[]; totalLines: string[]; shippingStatus: ShippingStatus; invoiced: boolean }`
  - `type SalesLineRow = { id; documentId; version: number; lineNo: number; salesDate; customerName; supplier: string; title: string; caption: string; unitPrice: string; surcharge: string | null; amount: string; shippingStatus; invoiced: boolean }`（`unitPrice` は `unitPriceLabel`、`amount` は販売 1 の明細金額の表示）
  - `type ListPage<R> = { rows: R[]; hasNext: boolean; summary: ListSummary }`
  - `listSalesDocuments(filter: SalesListFilter, db?): Promise<ListPage<SalesDocumentRow>>`、`listSalesLines(filter, db?): Promise<ListPage<SalesLineRow>>`、`listSalesCustomers(db?): Promise<{ id: string; name: string }[]>`（取り消していない販売に出てくる得意先を名前順）
- 絞り込みの決め方:
  - 期間は販売日、得意先は `customer_id`、出荷は `shipping_status`、算入は `settlement_unit_id` の有無
  - 単価未入力: 取引ごとは単価 0 の明細を含む取引、明細ごとはその明細
  - キーワード（`ilike` と `escapeLike`）: 販売番号・得意先名・取引のメモ・内部メモ・請求番号（`settlement_units` の番号）・どれかの明細の品目名・規格名・メモ・内部メモ。取引ごとは条件に合う明細を 1 つでも持つ取引。明細ごとは、取引の項（番号・得意先・取引のメモ・請求番号）に当たればその取引の全明細、明細の項に当たればその明細（**統括の判断**: 仕入一覧の明細ごとと同じ範囲の考え方。実装前に仕入一覧の server の書き方を読み、同じにする）
  - 仕入先（設計 §4.3）: 明細の紐づけがあれば紐づけた仕入の仕入先を `sort_order` 順、無ければ `source_partner_id` の名前、どちらも無ければ空（`supplierNames` がハイフンにする）
  - 合計: 絞り込み結果すべての件数（取引ごとは取引、明細ごとは明細）と、外税・内税の `line_amount` の合計（SQL の `filter`）

- [ ] **Step 1:** 結合テストを書く（`withRollback` と販売 1 の `src/testing/sales-fixtures.ts`）:
  - 期間・得意先・出荷・算入・単価未入力のそれぞれで、合う取引だけが返る
  - 取り消した販売は出ない
  - キーワード `50%_\` は文字どおりにだけ当たる。`%` だけでは全件にならない
  - 明細の品目名で当てたとき、取引ごとの件数と、明細ごとで当たった明細の取引の数が矛盾しない
  - 紐づけ 2 つ（同じ仕入先）の明細の `supplier` が 1 度だけ
  - 51 件で `hasNext` が true、2 ページ目に 1 件。最後より大きいページは `rows: []` と、合計は全件の値
  - 合計の外税・内税が混在の例で分かれて返る
- [ ] **Step 2:** `pnpm test:integration` で落ちるのを見る
- [ ] **Step 3:** 実装する。`index.ts` の export を `listSalesDocuments`・`listSalesLines`・`listSalesCustomers`・型に差し替える。今の `src/app/(app)/sales/page.tsx` は Task 4 で直すので、この Task では型が通る最小の直し（既定の条件で `listSalesDocuments` を呼ぶ）に留める
- [ ] **Step 4:** `pnpm typecheck && pnpm test` が通る
- [ ] **Step 5:** コミットは統括が行う（`feat: 販売一覧の絞り込み・ページ送り・合計`）

### Task 4: 画面と E2E

**Files:**
- Modify: `src/app/(app)/sales/page.tsx`（`parseSalesListFilter` → view で `listSalesLines`／`listSalesDocuments`、`listSalesCustomers`）
- Modify: `src/features/sales/components/sales-list.tsx`（2 つの表・下の合計・ページ送り・[新規]・明細ごと⇄取引ごとの切替）
- Create: `src/features/sales/components/sales-list-filter.tsx`（仕入の `purchase-list-filter.tsx` と同じ形: 折りたたみ・既定は閉じる・閉じていても条件の短い表示・期間のワンタッチ 当月／先月／先々月・[条件をクリア]／[条件を適用]）
- Create: `src/features/sales/components/shipping-badge.tsx`（押すと Popover で 未出荷／出荷済、今の値にチェック。選ぶと `setShippingAction`。処理中は `BusyOverlay`。失敗は販売 1 と同じトーストの出し方。成功・競合とも `router.refresh()`。`invoiced` のときは押せないバッジ）
- Modify: `e2e/sales.spec.ts`（一覧のテストを足す）

**Interfaces:**
- Consumes: Task 2・3 のすべて。`setShippingAction` は `src/app/(app)/sales/actions.ts` にあり、部品へは props で渡す（販売 1 の `SalesForm` が action を受け取る形と同じ）

- 表（設計 §4.3・§4.4）:
  - 明細ごと: 販売日｜得意先｜仕入先｜品目・規格｜数量｜単価｜金額｜状態｜操作。単価の下に薄く `surcharge`。状態は出荷のバッジ（押せる）と算入のバッジ。操作の鉛筆は `/sales/{documentId}?line={lineNo}`
  - 取引ごと: 販売番号｜販売日｜得意先｜詳細｜合計｜出荷ステータス｜算入ステータス｜操作。得意先の下に薄く `customerDetail`。詳細は `title` と薄い `caption` を明細ごと
  - 出荷済のバッジは白黒＋チェックのアイコン、未出荷は枠だけ（F-037 / ADR 019: 色を増やさない）
- [ ] **Step 1:** E2E を書く（`e2e/sales.spec.ts` に 1 本。種は既存の `seed`・`saveSales` を使う）:
  - 販売を 2 つ作る（得意先は同じ、1 つはメモに一意の語）。一覧で キーワードにその語を入れて適用 → 1 件、下の合計が「1 件 / 外税 …」
  - 取引ごとに切り替えても条件が残る（URL に `view=documents` と `q=`）
  - 出荷のバッジ → 出荷済を選ぶ → バッジが出荷済になる。詳細を開いても出荷済、一覧に戻ると条件が残る
  - 出荷を「未出荷」で絞ると、出荷済にした販売が出ない
  - スクリーンショット `sales-list.png` を `SHOT_DIR` に撮る
- [ ] **Step 2:** 画面を作る
- [ ] **Step 3:** `node scripts/verify.mjs` が通る。`pnpm exec opennextjs-cloudflare build` のあと `pnpm exec playwright test e2e/sales.spec.ts` が通る（10 分を超えるので裏で流す）
- [ ] **Step 4:** コミットは統括が行う（`feat: 販売一覧の画面（絞り込み・明細ごと⇄取引ごと・出荷の切替）と E2E`）
