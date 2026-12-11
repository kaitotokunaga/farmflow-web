# 在庫 1（在庫の一覧と変化ログ）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在庫画面 `/inventory`（カード一覧・絞り込み）と在庫変化ログ（モーダル）を、在庫の動きのビュー 1 つから作る。

**Architecture:** DB に `inventory_movements`・`inventory_movement_auxiliaries`（動き 1 行ずつ）を作り、`inventory_balances`・`inventory_balance_auxiliaries` をその合計に作り直す。新しい機能 `src/features/inventory/` が rules（状態・棒・書式・URL の条件）、server（カードとログの読み取り）、components（画面）を持つ。ページは Server Component で、条件とログの開閉は URL の検索パラメータ。

**Tech Stack:** Next.js 16 App Router・Drizzle（pgView）・Postgres・zod・Vitest・Playwright・shadcn/ui

**Spec:** `docs/superpowers/specs/2026-12-12-inventory-view-design.md`（仕様の正は `../FarmFlow/docs/specs/004-inventory.md`。数え方は ADR 020）

## Global Constraints

- 数え方は ADR 020 のまま（今の `inventory_balances`・`inventory_balance_auxiliaries` の式の値を変えない）
- 対象は区分の `tracks_inventory` が ON の品目だけ
- 状態: 数量 < 0 → `negative`「不足」、上限 > 0 かつ 数量 > 上限 → `over`「在庫過多」、下限 > 0 かつ 数量 < 下限 → `low`「在庫小」、ほか → `normal`「適正」（この順に判定）
- 棒: 上限が null か 0 なら棒なし。棒＝数量 ÷ 上限（0〜1 に収める）、下限の印＝下限 ÷ 上限（下限が null か 0 なら印なし。0〜1 に収める）。内訳の棒＝内訳の数量 ÷ カードの数量（カードの数量 ≤ 0 なら 0。0〜1 に収める）
- 閾値: 品目単位のカードは品目の `stock_low`・`stock_max`、品目×規格のカードは規格の値（品目の値は使わない）
- 数量の書式: `formatMaxFraction(3)`（WinUI `FormatQty`。3 桁区切りなし）。数量行＝`{数量}{単位}（{付帯名} {残}{付帯の単位}、…）`、付帯の残が 0 でないものが無ければ括弧なし。付帯は名前の順
- 棚卸の摘要: `{理由}（{前 formatN1}→{後 formatN1}）`。理由の名前 `stocktake`「棚卸」・`discard`「破棄」・`weight_change`「重量変化」・`other`「その他」
- 種別の名前: `purchase`「仕入」・`harvest`「収穫」・`sales`「販売」・`stocktake`「棚卸」。種別の絞り込み「すべて／仕入／販売／棚卸」で、「仕入」は収穫も含む
- 文言: 集計の切り替え「品目単位」「品目×規格」、数えない動き「確定済み」（`fixed`）「紐づけなし」（`unallocated`）、清算重量が空の重量清算の仕入の摘要 `{伝票番号}（重量未確定）`、仕入先の無い残の内訳「仕入先なし」、ボタン「条件をクリア」「適用」「さらに表示」、左のメニュー「在庫」（販売の下）、ログの得意先などが無いときは `—`
- 規格名: 裏の規格（`is_base` か名前が `BASE_SPEC_NAME`）と規格を使わない区分は規格名を出さない（`purchases/server/purchase-list.ts` の `specTitle` と同じ決め）
- 色は `globals.css` のトークンだけ。「不足」のバッジだけ警告系（`destructive`）、ほかは白黒
- サーバー側のデータキャッシュを使わない。書き込みは無い（在庫 1 は読むだけ）

## Review Focus

1. 紐づけが複数ある販売明細の付帯が、ログで二重に出ない（最初の紐づけの行にだけ付く）→ Task 3 の結合テスト
2. 仕入先で分ける区分で、仕入先の絞り込みをかけたとき、仕入先の無い残（紐づけない販売）はカードから外れ、内訳の「仕入先なし」は絞り込み無しのときだけ出る → Task 3
3. 取り消した伝票・在庫 OFF の区分の動きは、ログにもカードにも出ない → Task 1
4. 残が 0 の品目もカードに出る（動きがあれば）。付帯だけ残る品目は「0kg（箱 2個）」→ Task 2・Task 3
5. URL の不正な値（存在しない UUID・知らない mode・limit に負数や巨大値）で落ちず既定に戻る（limit は 100〜1000 の 100 刻みに丸める）→ Task 2

---

### Task 1: 在庫の動きのビュー

**Files:**
- Modify: `src/platform/db/schema/views.ts`（`inventoryMovements`・`inventoryMovementAuxiliaries` を足し、`inventoryBalances`・`inventoryBalanceAuxiliaries` をその合計に）
- Create: `drizzle/00NN_*.sql`（`pnpm db:generate`。生成された SQL を読む）
- Test: `src/platform/db/schema/views.int.test.ts`
- Modify: `src/legacy-port/store/inventory-change-log.test.ts`（移した 2 つを消す）、`docs/superpowers/plans/2026-12-04-domain-port-test-ledger.md`（InventoryChangeLog の行）

**Interfaces:**
- Produces: `inventoryMovements`（列: `kind` text `'purchase'|'harvest'|'sales'|'stocktake'`、`specId`、`partnerId`（在庫のキー）、`sourcePartnerId`（表示用の仕入先）、`customerId`、`bizDate` date、`createdAt` timestamptz、`documentId`、`documentNumber`、`lineId`、`quantity` numeric、`excluded` text `'fixed'|'unallocated'|null`、`settledPending` boolean、`memo`、`adjustmentId`、`reason`（adjustment_reason）、`quantityBefore`、`quantityAfter`）
- Produces: `inventoryMovementAuxiliaries`（列: `kind`、`lineId`、`adjustmentId`、`specId`、`partnerId`、`auxiliaryQuantityTypeId`、`name`、`unitName`、`quantity`、`excluded`）
- `inventoryBalances`・`inventoryBalanceAuxiliaries` の列と値は今と同じ

行の決め（設計 §5.1）:
- 仕入・収穫: 取り消していない伝票の明細 1 行。`kind` は伝票の `kind`。`quantity` は今の式、確定した重量清算の明細は `0` で `excluded='fixed'`。`settled_pending` は重量清算で `quantity`（清算重量）が NULL。`source_partner_id` は明細の仕入先。`biz_date` は `purchase_date`、`created_at` は伝票の `created_at`
- 販売（紐づけなし）: 明細 1 行。重量清算の区分は `quantity=0`・`excluded='unallocated'`、標準は `-quantity`。`source_partner_id` は明細の `source_partner_id`
- 販売（紐づけあり）: 紐づけ 1 つにつき 1 行。キーは紐づけた仕入明細の規格×仕入先。紐づけ先が確定済みなら `0`・`excluded='fixed'`、ほかは `-al.quantity`。`line_id` は販売明細
- 調整: 1 行。`biz_date` は `occurred_at` の Asia/Tokyo の日付、`created_at` は調整の `created_at`
- 付帯: 明細ごとに 1 行（紐づけごとに割らない）。キー・数える条件は今の `inventory_balance_auxiliaries` の式のまま。数えないもの（今の式で WHERE が外していたもの）も `quantity=0` と `excluded` を付けて出す（`a.quantity <> 0` の付帯だけ）
- `inventory_balances` ＝ `inventoryMovements` を `spec_id, partner_id` で sum。`inventory_balance_auxiliaries` ＝ 付帯を今のキーで sum し `HAVING sum <> 0`、名前と単位は max

- [ ] **Step 1: 失敗するテストを足す**（`views.int.test.ts`。既存の種まきの補助を使う）

```ts
test("inventory_movements: 合計は inventory_balances と一致する（標準・重量清算の未確定と確定・紐づけあり／なし・収穫・調整）", …
  // 同じ種で、spec×partner ごとの sum(movements.quantity) と inventory_balances.quantity が等しい
test("inventory_movements: 確定した明細とその紐づけは 0 で excluded='fixed'、紐づけない重量清算の販売は 0 で 'unallocated'", …
test("inventory_movements: 販売の行だけ customer_id を持ち、仕入の行は null（legacy Sales_change_log_includes_customer・Purchase_change_log_has_no_customer）", …
test("inventory_movements: 取消した伝票と在庫 OFF の区分の動きは出ない（Review Focus 3）", …
test("inventory_movements: 調整は stocktake の行で、biz_date は occurred_at の JST の日付、前後と理由を持つ", …
  // occurred_at = '2090-01-31T16:00:00Z' → biz_date '2090-02-01'
test("inventory_movement_auxiliaries: 紐づけが 2 つの販売明細の付帯は 1 行（最初の紐づけの仕入先）。合計は inventory_balance_auxiliaries と一致", …
```

- [ ] **Step 2: 落ちるのを確かめる** — Run: `pnpm exec vitest run --project integration src/platform/db/schema/views.int.test.ts` / Expected: 新しいテストが FAIL（ビューが無い）

- [ ] **Step 3: ビューを書き、`pnpm db:generate` でマイグレーションを作る。** 生成 SQL は DROP → CREATE の順（依存: balances は movements を読む）を確かめる。手元の DB へは `pnpm db:migrate`（テスト DB は globalSetup が作り直す）

- [ ] **Step 4: テストを通す** — Run: 同上 / Expected: 既存も含め全部 PASS。`pnpm db:generate` を再度流して「No schema changes」

- [ ] **Step 5: legacy-port の 2 つ（`Sales_change_log_includes_customer`・`Purchase_change_log_has_no_customer`）を消し、台帳の InventoryChangeLog の行に移した先を書く**

- [ ] **Step 6: Commit** — `feat: 在庫の動きのビューを作り、在庫の残をその合計にする`

### Task 2: 在庫の規則（rules）

**Files:**
- Create: `src/features/inventory/rules/stock-level.ts`・`stock-level.test.ts`
- Create: `src/features/inventory/rules/inventory-text.ts`・`inventory-text.test.ts`
- Create: `src/features/inventory/rules/inventory-query.ts`・`inventory-query.test.ts`
- Delete: `src/legacy-port/store/inventory-change-log.test.ts`（残る 2 つを移したら）。台帳を更新

**Interfaces:**
- Produces（`stock-level.ts`）:
  - `type StockStatus = "negative" | "low" | "over" | "normal"`、`STOCK_STATUS_LABEL: Record<StockStatus, string>`
  - `type Threshold = { low: Decimal | null; max: Decimal | null }`
  - `stockStatus(quantity: Decimal, t: Threshold): StockStatus`
  - `stockBar(quantity: Decimal, t: Threshold): { ratio: number; lowMark: number | null } | null`
  - `shareRatio(part: Decimal, total: Decimal): number`
- Produces（`inventory-text.ts`）:
  - `type AuxAmount = { name: string; unitName: string; quantity: Decimal }`
  - `quantityLine(quantity: Decimal, unitName: string, aux: readonly AuxAmount[]): string`
  - `auxDeltaText(aux: readonly AuxAmount[]): string`（`パレット +20枚／箱 -4個`。正に `+`。無ければ `—`）
  - `adjustmentSummary(reason: AdjustmentReason, before: Decimal, after: Decimal): string`
  - `breakdownLabel(mode: InventoryMode, p: { partnerName: string | null; split: boolean; specName: string | null }): string`（品目単位: 分ける区分は `{仕入先 ?? "仕入先なし"}：{規格}`、規格名が無ければ仕入先だけ。分けない区分は規格名。品目×規格: 仕入先名か「仕入先なし」）
  - `MOVEMENT_KIND_LABEL`・`ADJUSTMENT_REASON_LABEL`・`EXCLUDED_LABEL`
- Produces（`inventory-query.ts`）:
  - `type InventoryMode = "item" | "spec"`、`type LogKind = "purchase" | "sales" | "stocktake"`
  - `type InventoryFilter = { mode: InventoryMode; supplierId: string | null; categoryId: string | null; itemId: string | null; specId: string | null; status: StockStatus | null; q: string }`
  - `type InventoryLogQuery = { supplierId: string | null; customerId: string | null; categoryId: string | null; itemId: string | null; specId: string | null; kind: LogKind | null; limit: number }`
  - `parseInventoryQuery(query: Query): { filter: InventoryFilter; log: InventoryLogQuery | null }`（`log=1` のときだけ log。itemId が無い specId は捨てる、categoryId が無い itemId は捨てる（カードの絞り込み）。mode=item のとき specId は捨てる）
  - `toInventoryQuery(filter: InventoryFilter, log: InventoryLogQuery | null): string`（既定値は書かない）
  - URL の名前: `mode`（`spec` のときだけ）、`supplier`・`category`・`item`・`spec`・`status`・`q`、ログは `log=1`・`logSupplier`・`logCustomer`・`logCategory`・`logItem`・`logSpec`・`logKind`・`logLimit`
  - `LOG_PAGE = 100`。`limit` は 100〜1000 の 100 刻みに丸める（範囲外・不正は 100）

- [ ] **Step 1: 失敗するテストを書く**

```ts
// stock-level.test.ts（legacy inventory_cards_require_aggregates_and_build_cards の期待値を含む）
expect(stockStatus(D(5), { low: D(8), max: D(10) })).toBe("low");
expect(stockBar(D(5), { low: D(8), max: D(10) })).toEqual({ ratio: 0.5, lowMark: 0.8 });
expect(shareRatio(D(5), D(5))).toBe(1);
expect(stockStatus(D("-0.4"), { low: D(8), max: D(10) })).toBe("negative");
expect(stockStatus(D(11), { low: D(8), max: D(10) })).toBe("over");
expect(stockStatus(D(5), { low: null, max: null })).toBe("normal");
expect(stockBar(D(5), { low: D(8), max: null })).toBeNull();
expect(stockBar(D(20), { low: null, max: D(10) })).toEqual({ ratio: 1, lowMark: null });
expect(stockBar(D(-3), { low: null, max: D(10) })).toEqual({ ratio: 0, lowMark: null });
expect(shareRatio(D(3), D(0))).toBe(0);
// inventory-text.test.ts（legacy stocktake_log_summary_and_order の要約）
expect(adjustmentSummary("discard", D(1234), Decimal.parse("1000.25"))).toBe("破棄（1,234.0→1,000.3）");
expect(quantityLine(D(1250), "kg", [{ name: "箱", unitName: "個", quantity: D(80) }, { name: "パレット", unitName: "枚", quantity: D(12) }])).toBe("1250kg（パレット 12枚、箱 80個）");
expect(quantityLine(D(300), "kg", [{ name: "箱", unitName: "個", quantity: D(0) }])).toBe("300kg");
expect(quantityLine(D(0), "kg", [{ name: "箱", unitName: "個", quantity: D(2) }])).toBe("0kg（箱 2個）"); // Review Focus 4
expect(auxDeltaText([{ name: "パレット", unitName: "枚", quantity: D(20) }, { name: "箱", unitName: "個", quantity: D(-4) }])).toBe("パレット +20枚／箱 -4個");
expect(auxDeltaText([])).toBe("—");
expect(breakdownLabel("item", { partnerName: "仕入先A", split: true, specName: "2L" })).toBe("仕入先A：2L");
expect(breakdownLabel("item", { partnerName: null, split: true, specName: "2L" })).toBe("仕入先なし：2L");
expect(breakdownLabel("item", { partnerName: null, split: false, specName: "2L" })).toBe("2L");
expect(breakdownLabel("spec", { partnerName: "仕入先A", split: true, specName: "2L" })).toBe("仕入先A");
// inventory-query.test.ts（Review Focus 5）
expect(parseInventoryQuery({}).filter).toEqual({ mode: "item", supplierId: null, categoryId: null, itemId: null, specId: null, status: null, q: "" });
expect(parseInventoryQuery({ mode: "x", status: "bad", item: "not-a-uuid" }).filter.mode).toBe("item");
expect(parseInventoryQuery({ log: "1", logLimit: "-5" }).log?.limit).toBe(100);
expect(parseInventoryQuery({ log: "1", logLimit: "99999" }).log?.limit).toBe(100);
expect(parseInventoryQuery({ log: "1", logLimit: "300" }).log?.limit).toBe(300);
// 往復: toInventoryQuery(parse(x)) を parse し直すと同じ
```


- [ ] **Step 2: 落ちるのを確かめる** — Run: `pnpm exec vitest run src/features/inventory/rules` / Expected: FAIL（モジュールが無い）
- [ ] **Step 3: 3 つのファイルを実装する**（`core/list-query` の `pick`・`first`・`parseKeyword` と `Id` を使う）
- [ ] **Step 4: 通す** — Run: 同上 / Expected: PASS
- [ ] **Step 5: legacy-port の `inventory-change-log.test.ts` を消し、台帳の InventoryChangeLog を「移植済み 4」に**
- [ ] **Step 6: Commit** — `feat: 在庫の状態・棒・書式と URL の条件の規則`

### Task 3: 在庫のカードとログの読み取り（server）

**Files:**
- Create: `src/features/inventory/server/inventory-cards.ts`・`inventory-cards.int.test.ts`
- Create: `src/features/inventory/server/inventory-log.ts`・`inventory-log.int.test.ts`
- Create: `src/features/inventory/index.ts`

**Interfaces:**
- Consumes: Task 1 のビュー、Task 2 の rules
- Produces:
  - `type InventoryCard = { key: string; itemId: string; specId: string | null; categoryId: string; title: string; unitName: string; quantity: Decimal; aux: AuxAmount[]; status: StockStatus; bar: { ratio: number; lowMark: number | null } | null; split: boolean; breakdown: { label: string; partnerId: string | null; specId: string; quantity: Decimal; aux: AuxAmount[]; share: number }[] }`
  - `listInventoryCards(filter: InventoryFilter, db?: Db): Promise<InventoryCard[]>`
  - `type InventoryFilterOptions = { suppliers: Option[]; categories: Option[]; items: (Option & { categoryId: string })[]; specs: (Option & { itemId: string })[] }`（`Option = { id: string; name: string }`。区分は在庫 ON だけ、品目・規格は在庫 ON の区分のもの、仕入先は `is_supplier`）
  - `getInventoryFilterOptions(db?: Db): Promise<InventoryFilterOptions>`
  - `type InventoryLogRow = { key: string; bizDate: DateOnly; kind: MovementKind; supplierName: string | null; customerName: string | null; specLabel: string; quantity: Decimal; excluded: "fixed" | "unallocated" | null; auxDelta: AuxAmount[]; memo: string | null; summary: string; href: string | null }`
  - `type InventoryLog = { header: { categoryName: string; itemName: string; quantity: Decimal; unitName: string; aux: AuxAmount[]; bar: … | null; split: boolean }; customers: Option[]; rows: InventoryLogRow[]; hasMore: boolean }`
  - `getInventoryLog(q: InventoryLogQuery, db?: Db): Promise<InventoryLog | null>`（`itemId` が無い・在庫 OFF の品目なら null）

決め:
- カード: `inventory_balances` を規格→品目→区分に join（在庫 ON）。mode=item は品目ごと（内訳＝キーごと）、mode=spec は規格ごと（内訳＝仕入先ごと。分けない区分は内訳なし）。並びは区分の `sort_order` → 品目の `sort_order`・名前 → 規格の `sort_order`。付帯は `inventory_balance_auxiliaries` を同じ単位で足す
- 絞り込み: `supplierId` はキーの仕入先が一致する残だけを数える（仕入先の無い残は外れる。Review Focus 2）。`categoryId`・`itemId`・`specId`。`q` は品目名・規格名・仕入先名・区分名の部分一致（大小無視、`escapeLike`）。`status` はカードの状態で絞る（数量・状態は絞り込んだ残で計算）
- ログ: `inventory_movements` を `itemId`（必須）・`categoryId`・`specId`・`supplierId`（キー）で絞り、`customerId` と `kind`（`purchase` は purchase と harvest）は一覧だけに効かせる。並び `biz_date desc, created_at desc`、`limit + 1` 行読んで `hasMore`
- ログの上の数量・付帯・棒は、`inventory_balances`（付帯は `inventory_balance_auxiliaries`）を同じキー（仕入先・品目・規格）で足したもの。閾値は `specId` があれば規格、無ければ品目
- 付帯増減: `inventory_movement_auxiliaries` を `line_id`（調整は `adjustment_id`）で付ける。販売で同じ `line_id` の動きが複数あるときは最初の紐づけ（`sort_order` 最小）の行にだけ付ける（Review Focus 1）。`excluded` の付帯は増減 0 として出さない
- 摘要と `href`: 仕入 → `/purchases/{categoryId}/{documentId}`、収穫 → `/harvests/{documentId}`、販売 → `/sales/{documentId}`（既存の詳細の URL に合わせる）。棚卸は `adjustmentSummary`、`href=null`。重量清算で `settledPending` なら `{番号}（重量未確定）`
- 得意先の候補: その品目の販売の動きに出る得意先（名前順）

- [ ] **Step 1: 失敗する結合テストを書く**

```ts
test("listInventoryCards: 品目単位は品目ごと、内訳は仕入先：規格。閾値は品目の値で状態と棒", …
test("listInventoryCards: 品目×規格は規格ごと。閾値は規格の値で、規格が空なら品目に値があっても棒なし・状態は適正か不足", …
test("listInventoryCards: 残が 0 の品目も出る。付帯だけ残る品目の付帯も出る（Review Focus 4）", …
test("listInventoryCards: 仕入先で絞ると仕入先の無い残は外れ、絞らなければ内訳に 仕入先なし（Review Focus 2）", …
test("listInventoryCards: 在庫 OFF の区分の品目は出ない。キーワードは品目・規格・仕入先・区分のどれかに当たる", …
test("listInventoryCards: 状態で絞ると、その状態のカードだけ", …
test("getInventoryLog: 日付の新しい順、同じ日は登録の新しい順。種別「仕入」は収穫も含む。得意先で絞っても上の数量は変わらない", …
test("getInventoryLog: 確定済み・紐づけなしの行は増減 0 と excluded。重量未確定の仕入の摘要に（重量未確定）", …
test("getInventoryLog: 紐づけ 2 つの販売明細の付帯は最初の行にだけ付く（Review Focus 1）", …
test("getInventoryLog: limit を超えると hasMore、棚卸の摘要は 棚卸（前→後）", …
```

- [ ] **Step 2: 落ちるのを確かめる** — Run: `pnpm exec vitest run --project integration src/features/inventory` / Expected: FAIL
- [ ] **Step 3: 実装し、`index.ts` から `listInventoryCards`・`getInventoryFilterOptions`・`getInventoryLog`・`parseInventoryQuery`・`toInventoryQuery` と型を出す**
- [ ] **Step 4: 通す** — Run: 同上 / Expected: PASS
- [ ] **Step 5: Commit** — `feat: 在庫のカードと変化ログの読み取り`

### Task 4: 在庫画面と変化ログ（画面）

**Files:**
- Create: `src/app/(app)/inventory/page.tsx`（`requireUser()` → `parseInventoryQuery` → 読み取り → `<InventoryPage>`）
- Create: `src/features/inventory/components/inventory-page.tsx`・`inventory-filter.tsx`・`inventory-card.tsx`・`inventory-log-dialog.tsx`（`index.ts` から `InventoryPage` を出す）
- Modify: `src/app/(app)/nav-items.ts`（販売の下に `{ href: "/inventory", label: "在庫", icon: … }`。アイコンは既存の `NavIcon` に合うものを足す）と、その単体テストがあれば追従
- Test: `e2e/inventory.spec.ts`

**Interfaces:**
- Consumes: Task 3 の `index.ts`

決め:
- 見た目は設計 §5.2 の図。カードの並びは `grid-cols-1 sm:grid-cols-2 xl:grid-cols-4`。絞り込みは販売一覧の絞り込み欄（`sales-list-filter.tsx`）と同じ形の折りたたみのカード（初期は閉じる。適用中の条件の数を見出しに出す）
- 品目の選択は区分を選ぶまで disabled、規格は mode=spec のときだけ出し、品目を選ぶまで disabled。［条件をクリア］［適用］で URL を `router.push`
- カードの上（題・数量・棒）と内訳の行はボタン（キーボードで押せる）。押すと `log=1` とプリセット（品目、内訳からは仕入先・規格も）を URL に足す
- ログは shadcn `Dialog`（広め）。閉じると `log*` を消す。上に絞り込み（仕入先は分ける区分のときだけ）、数量行・棒、種別の切り替え、表（日付・種別・仕入先・得意先・規格・増減・付帯増減・メモ・摘要）。増減は `+`／`-` を付け、`excluded` の行は `0` と「確定済み」「紐づけなし」。［さらに表示］で `logLimit` を 100 足す
- 棒は `div` の幅（%）と下限の印。`role="meter"` と `aria-valuenow` などを付ける

- [ ] **Step 1: E2E を書く**（`e2e/inventory.spec.ts`。種は E2E の中で仕入を 1 件作る既存のやり方に合わせる）

```ts
test("在庫: 開く → 品目単位のカード → 品目×規格に切り替え → 絞り込み → カードからログ → 伝票へ", …
  // メニュー「在庫」で /inventory。作った品目のカードに数量行が出る
  // 「品目×規格」で URL に mode=spec
  // 絞り込みを開き、区分 → 品目 → 適用で、そのカードだけ
  // カードを押すとダイアログ。仕入の行の摘要のリンクで仕入の詳細へ
test("在庫: 確定した仕入はログで 0 と「確定済み」", …
```

- [ ] **Step 2: 画面を作る**
- [ ] **Step 3: 通す** — Run: `pnpm exec opennextjs-cloudflare build && pnpm exec playwright test e2e/inventory.spec.ts` / Expected: PASS。1280px とスマホ幅（390px）でスクリーンショットを撮り、崩れが無いのを見る
- [ ] **Step 4: 検証** — Run: `node scripts/verify.mjs` / Expected: 通る
- [ ] **Step 5: Commit** — `feat: 在庫画面と在庫変化ログ`
