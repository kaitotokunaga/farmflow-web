# 仕入の入力と詳細（伝票 1） Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 区分ごとに仕入を新規作成・編集・削除（取消）できる詳細画面と、詳細を開くための最小の一覧を作る。金額・合計・重量・税率の既定・採番は WinUI 版と同じ結果にする。

**Architecture:** 計算は純粋な `src/core/`（丸め・端数処理と税率の歴代・単価の引き方）と `src/features/purchases/rules/`（明細の数量と金額・合計・重量ステータス・表示・採番・税率の既定・入力の zod・版のスナップショット）。読み書きは `src/features/purchases/server/`（1 トランザクション）。画面は `src/app/(app)/purchases/[categoryId]/`。インボイスの確認は取引先を書くので masters のユースケース。

**Tech Stack:** マスタと同じ（Next.js 16・Drizzle・Vitest・Playwright・shadcn）。

**Spec:** `docs/superpowers/specs/2026-12-06-purchase-entry-design.md`（以下「設計」）。業務仕様の正は `../FarmFlow/docs/specs/003-purchase.md`（以下 SPEC-003。§3 の 6〜12、§3.1〜3.3、§4、受け入れ基準）

## Global Constraints

- マスタの決まり: 責務コメント、書き込みは `runInTransaction`、Action は `requireUser` → `handleAction` → `refreshOnOk`、処理中の覆い、警告ダイアログの約 3 秒、規約 features F12〜F15（`FormErrors`・`numberFromField`・`notFound`）。規約は `docs/conventions/` の該当する層を読む。コミットはタスクごと、プッシュはしない
- 数量・単価は `Decimal`（規約 core C4）。入力では十進数の文字列（空は null）。円は整数の `number`
- 採番: `P-{yyyyMM}-{連番 3 桁以上}`（例 `P-202612-001`。WinUI `FormatDocumentNumber` の `D3`）。`allocateSequence(tx, "purchase", "yyyyMM")`。仕入日の年月が番号とずれたときだけ振り直す
- 端数処理: 新規の保存のとき、仕入日以前で一番新しい `rounding_rules`（target `payable`）。無ければ `floor`。編集では変えない
- 税率の既定: 仕入先が `has_invoice_registration = false` なら非課税（`12121212-1212-1212-1212-121212121201`）、それ以外は区分の `default_tax_category_id`。金額計算方式を問わない（SPEC-003 Q-038）
- 重量清算の明細で清算重量が空または 0 = 未確定（DB は `quantity`・`line_amount` が NULL。WinUI と同じ）。それ以外の数量の 0 は保存できない
- 表示の文言（WinUI 版と同じ）: 「未確定」「外税 N 円」「内税 N 円」、混在は 2 段。重量ステータス「清算重量確定済」「清算重量未確定」、対象外は「-」。算入ステータス「未算入」「算入済」
- 保存できない入力の文言（WinUI 版と同じ）: 「仕入日は必須です。」「仕入先は必須です。」「明細に区分・品目を入力してください。」「重量清算の明細には総重量（0以外）を入力してください。」「重量清算の明細には入庫重量（0以外）を入力してください。」「明細に数量（0以外）を入力してください。」
- 確認の文言: 保存「この仕入取引を保存します。」「この内容で保存しますか？」、振り直し「仕入日の年月が変わったため、番号を付け直します。」「いまの番号「{番号}」は使われなくなり、欠番になります。」「新しい番号は保存したときに決まります。元の番号には戻せません。」「この仕入取引の番号を付け直して保存しますか？」、削除「この仕入取引を削除します。」「一覧に表示されなくなります。」「この内容で削除しますか？」
- 支払に入っている仕入（`settlement_unit_id` あり）と取り消した仕入は、読むだけ。サーバーでも保存・削除を拒む。文言「支払 {支払番号} に入っているため、支払の画面ができるまで直せません。」「この仕入は削除されています。」
- 併用期間中はサーバー側のデータキャッシュを使わない。手元の `farm_flow_web_dev`・`farm_flow_web_test` だけを使う

**Ruling（計画者）:**
- URL は `/purchases/{categoryId}`（一覧。`?month=YYYY-MM`）、`/purchases/{categoryId}/new`、`/purchases/{categoryId}/{id}`。設計の `?category=` ではなくパスにする — サイドバーの選択中の判定（`isActive`）がパスで見るため
- 「取引を取り消す」は SPEC-003 の文言「取引を削除」にする（中身は取消。設計の図も直した）
- `resolveUnitPrice`・`RevisionPrice`・`PriceSide` は `src/core/unit-price.ts` へ移す — 仕入（のちに販売）の client の部品から使う。`@/features/masters` の index は server-only を含むので client から import できない
- masters の `Field`・`FormMessage`・`ConfirmDialog`・`BusyOverlay`・`DANGER_BUTTON` は `src/components/form/` へ移す — 機能をまたぐ画面の部品で、ui と lib しか使っていない。`FormDialog`・`EditPresence` は platform を使うので masters に残す（`EditPresence` はページ（server）で index から置く）
- 非課税の税率区分の ID は `src/core/tax-categories.ts` の `NON_TAXABLE_TAX_CATEGORY_ID`（種まきの固定 ID。WinUI `WellKnownTaxCategories.NonTaxable`）

## Review Focus

1. 重量清算で清算重量を空のまま保存 → 金額「未確定」、合計「未確定」、重量ステータス「清算重量未確定」。後で入れて保存 → 確定し金額が出る（Task 2・4・6）
2. 新規の仕入日を前の月にして保存 → その月の番号。既存の仕入日を同じ月の別の日に → 番号は変わらない（Task 2・4）
3. 明細の金額の丸め: 負の数量・小数の単価で切り捨て／切り上げ／四捨五入が WinUI 版と同じ（`-1.5 × 3 = -4.5` → floor `-5`、ceiling `-4`、round_half_up `-5`）（Task 1・2）
4. 2 つのタブで同じ仕入を開き、両方で保存 → 後の方が競合で止まる（Task 4）
5. 他の仕入の明細 id を混ぜた保存、支払に入っている仕入の保存・削除 → 拒まれてデータが変わらない（Task 4）

---

### Task 1: core — 丸め・端数処理と税率の歴代・単価の引き方・非課税の ID

**Files:**
- Create: `src/core/money-rounding.ts`（+ `.test.ts`）、`src/core/tax-categories.ts`
- Move: `resolveUnitPrice`・`RevisionPrice`・`PriceSide` を `src/features/masters/rules/price-revision.ts` から `src/core/unit-price.ts`（+ テストの該当ケースを `.test.ts` へ）。masters の import を直す（`carriedPrices` と入力の zod は masters に残す）
- Modify: `src/platform/db/seed.ts`・`src/features/masters/rules/generations.ts` の非課税の ID を `NON_TAXABLE_TAX_CATEGORY_ID` から取る
- Ledger: `feature-rules` スキルの手順で、`src/legacy-port/services/money-rounding.test.ts` の期待値を移す。legacy の本体は他の legacy から import されているので消さず、台帳（`docs/superpowers/plans/2026-12-04-domain-port-test-ledger.md`）に「移した・本体は残す理由」を書く

**Interfaces:**
- Produces:
  - `type RoundingMethod = "floor" | "ceiling" | "round_half_up"`（DB の enum と同じ値）
  - `roundYen(value: Decimal, method: RoundingMethod): number` — legacy `round` と同じ結果（int32 の外は RangeError）
  - `roundQuotient(numerator: Decimal, denominator: Decimal, method: RoundingMethod): number`
  - `resolveRoundingMethod(rules: readonly { target: "payable" | "receivable"; effectiveFrom: DateOnly; method: RoundingMethod }[], target, asOf: DateOnly): RoundingMethod` — 無ければ payable は floor、receivable は ceiling
  - `resolveTaxRatePercent(taxCategory: { isZeroRate: boolean } | undefined, rates: readonly { effectiveFrom: DateOnly; ratePercent: Decimal }[], asOf: DateOnly): Decimal` — 区分が無い・0% の区分・歴代が無い → 0
  - `NON_TAXABLE_TAX_CATEGORY_ID = "12121212-1212-1212-1212-121212121201"`
  - `src/core/unit-price.ts`: `PriceSide`、`RevisionPrice`、`resolveUnitPrice`（今の形のまま）

- [ ] **Step 1: 失敗するテストを書く** — legacy `money-rounding.test.ts` の期待値を全部（丸め 3 種・負の値・int32 の外・`roundQuotient`・税率と端数処理の日付時点）。加えて `roundYen(Decimal.parse("-4.5"), …)` が floor `-5`・ceiling `-4`・round_half_up `-5`。`resolveRoundingMethod` で未来の日付の規則は使わない
- [ ] **Step 2: 失敗を見る** — `pnpm vitest run src/core/money-rounding`
- [ ] **Step 3: 実装し、`resolveUnitPrice` を移す**（中身は一般的な最善で書き直してよい。enum は文字列に）
- [ ] **Step 4: 通るのを見る** — `pnpm vitest run src/core src/features/masters`、`pnpm lint`
- [ ] **Step 5: コミット**

### Task 2: 規則 — 明細の数量と金額・合計・重量ステータス・表示・採番・税率の既定・区分の範囲

**Files:**
- Create: `src/features/purchases/rules/purchase-amounts.ts`、`purchase-number.ts`、`tax-default.ts`（各 `.test.ts`）、`src/features/purchases/index.ts`
- Ledger: `feature-rules` スキルで `document-amount-service`（仕入の部分）・`purchase-weight-service`・`document-number-rules`・`document-totals-display`・`purchase-document-rules` のテストの期待値を移す。他の legacy から import されていなければ消し、されていれば残して台帳に理由を書く

**Interfaces:**
- Consumes: Task 1 の `roundYen`・`RoundingMethod`
- Produces（`purchase-amounts.ts`）:
  - `type PricingMode = "standard" | "weight_settlement"`、`type LineCategory = { pricingMode: PricingMode; requiresStrictInboundQuantity: boolean }`
  - `normalizeQuantities(category: LineCategory, q: { quantity: Decimal | null; grossQuantity: Decimal | null; inboundQuantity: Decimal | null }): { grossQuantity: Decimal | null; inboundQuantity: Decimal; quantity: Decimal | null }` — 標準は 3 つとも `quantity`。重量清算は `inboundQuantity` = 厳密なら入力、でなければ `grossQuantity`。`quantity` はそのまま（null = 未確定）。前提の欠け（標準の quantity が null など）は入力の検証（Task 3）が先に止める
  - `lineAmount(quantity: Decimal | null, unitPrice: Decimal, method: RoundingMethod): number | null` — null は null
  - `documentTotals(lines: readonly { lineAmount: number | null; unitPriceTaxMode: "exclusive" | "inclusive" }[]): { taxExcluded: number; taxIncluded: number; unconfirmed: boolean }` — 確定の行だけを税区分ごとに足す。1 行でも null なら `unconfirmed`
  - `type WeightStatus = "confirmed" | "not_applicable" | "unconfirmed"`、`weightStatus(lines: readonly { pricingMode: PricingMode; quantity: Decimal | null }[]): WeightStatus`
  - `WEIGHT_STATUS_LABEL: Record<WeightStatus, string>`（`-` を含む）、`AMOUNT_UNCONFIRMED = "未確定"`
  - `totalLines(t: ReturnType<typeof documentTotals>): string[]` — 未確定は `["未確定"]`、それ以外は legacy `formatLines`
  - `formatLineAmount(amount: number | null, mode): string` — null は「未確定」
  - `containsCategory(lineCategoryIds: readonly string[], categoryId: string): boolean`
- Produces（`purchase-number.ts`）: `formatPurchaseNumber(date: DateOnly, sequence: number): string`、`needsRenumber(documentNumber: string | null, date: DateOnly): boolean`（legacy と同じ）、`periodOf(date: DateOnly): string`（`yyyyMM`）
- Produces（`tax-default.ts`）: `defaultTaxCategoryId(input: { categoryDefaultTaxCategoryId: string; partnerHasInvoiceRegistration: boolean | null }): string` — `false` のときだけ非課税。仕入先が未選択（null）は区分の既定

- [ ] **Step 1: 失敗するテストを書く** — legacy 5 ファイルの仕入にかかわる期待値（WinUI の「数量 0 = 未確定」は「null = 未確定」に読み替える。台帳に書く）。加えて: 標準の区分でもインボイス未登録なら非課税（Q-038。WinUI のコードは重量清算だけ。設計 §4.3）、`formatPurchaseNumber("2026-12-06", 1)` → `P-202612-001`、`1000` → `P-202612-1000`、外税だけ／内税だけ／混在／全部 0 の `totalLines`
- [ ] **Step 2: 失敗を見る** — `pnpm vitest run src/features/purchases/rules`
- [ ] **Step 3: 実装する**
- [ ] **Step 4: 通るのを見る**、`pnpm lint`
- [ ] **Step 5: コミット**

### Task 3: 規則 — 入力の zod と版のスナップショット

**Files:**
- Create: `src/features/purchases/rules/purchase-input.ts`、`version-snapshot.ts`（各 `.test.ts`）

**Interfaces:**
- Produces（`purchase-input.ts`。文言は Global Constraints）:
  - `DecimalText`（空・空白 → null、十進数の文字列 → `Decimal`、それ以外は「数値で入力してください。」）
  - `PurchaseLineInput = { id: MasterId | null; specId: MasterId; pricingMode: PricingMode; requiresStrictInboundQuantity: boolean; quantity; grossQuantity; inboundQuantity: DecimalText; unitPrice: DecimalText（必須。0 可）; unitPriceTaxMode: "exclusive" | "inclusive"; taxCategoryId: MasterId; memo: string; internalMemo: string; auxiliaries: { typeId: MasterId; quantity: DecimalText（空は 0） }[] }`。数量の検証は `superRefine` で: 標準は `quantity` が null か 0 →「明細に数量（0以外）…」、重量清算は `grossQuantity` が null か 0 →「…総重量（0以外）…」、厳密なら `inboundQuantity` も →「…入庫重量（0以外）…」、清算重量の 0 は「…数量（0以外）…」（null は未確定で通る）
  - `SavePurchaseInput = { id: MasterId | null; version: number | null; categoryId: MasterId; purchaseDate（空は「仕入日は必須です。」）; deliveryDate: 日付 | null; partnerId（空は「仕入先は必須です。」）; memo; internalMemo; lines: PurchaseLineInput[]（0 件は「明細に区分・品目を入力してください。」）; renumberConfirmed: boolean }`。`pricingMode` などの区分の値は画面の表示用で、サーバーは DB から引き直す（信じない）
  - `DeletePurchaseInput = { id: MasterId; version: number }`
- Produces（`version-snapshot.ts`）: `PurchaseSnapshot`（zod）と `type PurchaseSnapshot`。ヘッダの全列（`kind`・`documentNumber`・`purchaseDate`・`deliveryDate`・`partnerId`・`roundingMethod`・`invoiceRegistrationConfirmed`・`memo`・`internalMemo`・`settlementUnitId`・`voidedAt`）、明細の全列（金額を含む）、付帯（`auxiliaryQuantityTypeId`・`name`・`unitName`・`quantity`）。数量・単価は十進数の文字列、円は整数、日付は `YYYY-MM-DD`（お手本 `src/features/settlements/rules/version-snapshot.ts`）

- [ ] **Step 1: 失敗するテストを書く** — 各文言が出る入力、`"1.5"`・`"-2"` は通る、`"abc"` は拒む、標準で数量 `"0"` は拒む、重量清算で清算重量が空は通る、スナップショットに明細 2 件・付帯 1 件を入れて parse が通り、`quantity` の欠けは拒む
- [ ] **Step 2〜4: 失敗を見る → 実装 → 通る**（`pnpm vitest run src/features/purchases/rules`）
- [ ] **Step 5: コミット**

### Task 4: サーバー — 読み出し・保存・削除・インボイスの確認

**Files:**
- Create: `src/features/purchases/server/purchase-forms.ts`（読み）、`save-purchase.ts`、`delete-purchase.ts`（各 `.int.test.ts`）
- Modify: `src/features/masters/server/partners.ts`（+ `confirmInvoiceRegistration`）、`src/features/masters/rules/partner-input.ts`（+ `ConfirmInvoiceInput`）、両方の index

**Interfaces:**
- Consumes: Task 1〜3
- Produces（`purchase-forms.ts`）:
  - `listPurchaseCategories(db?): Promise<{ id: string; name: string }[]>` — 利用停止と `allows_settlement_adjustment` を除き、並び順 → 名称
  - `listPurchases(categoryId: string, month: string /* YYYY-MM */, page: number, db?): Promise<{ rows: PurchaseListRow[]; hasNext: boolean }>` — 取り消したもの・収穫を除き、明細のどれかの品目がその区分、仕入日がその月。仕入日の新しい順 → 番号の新しい順、1 ページ 50 件。`PurchaseListRow = { id; documentNumber; purchaseDate; partnerName; totalLines: string[]; weightStatus: WeightStatus; settled: boolean }`
  - `getPurchaseForm(categoryId: string, id: string | null, db?): Promise<PurchaseFormData | null>` — 詳細の値（既存なら）と、選べる仕入先（仕入先で利用停止でないもの。今の仕入先は停止でも含める）、区分の品目・規格（区分・品目・規格の利用停止を除く。今の明細のものは含める）、区分の値（`pricingMode`・`requiresStrictInboundQuantity`・`allowsAuxiliaryQuantity`・既定の税率区分）、付帯の種類（利用停止を除く）と単位の名前、税率区分と税率の歴代、その区分の規格の `RevisionPrice[]`、算入なら支払番号。既存で、明細のどれもその区分でなければ null
- Produces（`save-purchase.ts`）: `savePurchase(userId: string, input: SavePurchaseInput, db?): Promise<{ id: string; documentNumber: string }>` — 設計 §4.4 の順。区分の値・付帯の名前と単位はトランザクションの中で DB から引く。新しい明細の品目は一覧の区分のもの、既存の明細は自分の区分のまま。`partner_id` はヘッダを写す。`renumberConfirmed` が false で振り直しが要れば `BusinessError("rule_violation", "番号の付け直しの確認が要ります")`。取り消し済み・算入済みは Global Constraints の文言で拒む。版の `change` は新規 `created`・編集 `updated`。`invoice_registration_confirmed` は新規 false・編集はそのまま（WinUI 版も画面から立てない）
- Produces（`delete-purchase.ts`）: `deletePurchase(userId: string, input: DeletePurchaseInput, db?): Promise<void>` — `bumpVersion` → `voided_at = now()` → 版（`voided`）。算入済み・取り消し済みは拒む
- Produces（masters）: `ConfirmInvoiceInput = { partnerId: MasterId; version: number; digits: string; effectiveFrom: 日付 }`（文言は `INVOICE_DIGITS_MESSAGE`・`INVOICE_DATE_MESSAGE`）、`confirmInvoiceRegistration(userId, input, db?): Promise<void>`（`bumpVersion`、登録番号は `fromDigits`）

- [ ] **Step 1: 失敗するテストを書く**（`withRollback`、種は各テストで作る）
  - 新規 → `P-{仕入日の年月}-001`、版 1（`created`）、明細の `partner_id` がヘッダ、端数処理が仕入日以前で最新（未来の規則があっても使わない）、金額と在庫ビュー `inventory_balances` に入庫数量
  - 編集 → 版が上がる（`updated`）。古い版 → `CONFLICT_MESSAGE`。同じ月の別の日 → 番号そのまま。別の月 → `renumberConfirmed: false` は拒み、true は新しい番号。端数処理は変わらない
  - 明細を消す・足す・並べ替える → `line_no` が 1 から振り直し。他の仕入の明細 id → `notFound()`
  - 重量清算で清算重量が空 → `quantity`・`line_amount` が NULL、在庫には入庫数量
  - 付帯 → 名前と単位を写す
  - 削除 → `voided_at`、版 `voided`、在庫ビューと `listPurchases` から外れる
  - `settlement_unit_id` ありの保存・削除、取り消し済みの保存 → 拒んで何も変わらない
  - `listPurchases`: 区分の混ざった仕入が両方の区分に出る、収穫・別の月は出ない、ページ送り
  - `confirmInvoiceRegistration`: 登録される、古い版は競合
- [ ] **Step 2: 失敗を見る** — `pnpm vitest run src/features/purchases/server src/features/masters/server/partners`
- [ ] **Step 3: 実装する**
- [ ] **Step 4: 通るのを見る**、`pnpm lint`
- [ ] **Step 5: コミット**

### Task 5: 画面 — 部品の移動・サイドバー・一覧

**Files:**
- Move: masters の `field.tsx`・`confirm-dialog.tsx`・`busy-overlay.tsx`・`danger.ts` → `src/components/form/`（masters の import を直す）
- Modify: `src/components/nav-main.tsx`（`NavIcon` に `"purchase"`）、`src/app/(app)/nav-items.ts`（固定の項目と、仕入の子を作る `buildNavItems(categories)`）、`src/app/(app)/layout.tsx`（`listPurchaseCategories` を読んで渡す）
- Create: `src/app/(app)/purchases/[categoryId]/page.tsx`、`src/features/purchases/components/purchase-list.tsx`

**Interfaces:**
- Consumes: Task 4 の `listPurchaseCategories`・`listPurchases`
- Produces: サイドバー「仕入」（ホームの次）。子は区分ごとに `/purchases/{id}`。一覧は SPEC-003 §3 の 6 の列のうち 仕入番号｜仕入日｜仕入先｜合計｜重量ステータス｜算入ステータス、[前の月]・[次の月]（`?month=`）、[新規]、行の鉛筆から詳細、ページ送り（`?page=`）。区分が無い・その区分が選べない id → `notFound()`（Next の）

- [ ] **Step 1: 部品を移し、`pnpm lint`・`pnpm test:unit` が通るのを見る**
- [ ] **Step 2: サイドバーと一覧を作る**（shadcn の Table。混在の合計は 2 段）
- [ ] **Step 3: `pnpm dev` で区分のメニュー → 一覧が出る・月を送れることを Playwright（MCP）で確かめる**
- [ ] **Step 4: コミット**

### Task 6: 画面 — 詳細（新規・編集・削除・インボイスの確認）と E2E

**Files:**
- Create: `src/app/(app)/purchases/[categoryId]/new/page.tsx`、`[id]/page.tsx`、`actions.ts`、`src/features/purchases/components/purchase-form.tsx`・`purchase-line-card.tsx`・`invoice-confirm-dialog.tsx`、`e2e/purchases.spec.ts`
- Modify: `e2e/global-teardown.ts`（E2E の仕入先の仕入を消す。版の表は RESTRICT なので先に版を消す）

**Interfaces:**
- Consumes: Task 1〜5。`EditPresence`（masters の index。ページで置く、`targetType: "purchase"`）
- Produces: 設計 §4.2・§4.3・§4.6 と SPEC-003 §3 の 7〜11 の画面
  - 品目を選んだとき単価 = `resolveUnitPrice(prices, specId, 仕入日, "purchase")`、税区分 = 外税、税率 = `defaultTaxCategoryId`。仕入日を変えても単価は引き直さない
  - 仕入先を変えた・インボイスを登録したとき、消していない全部の明細の税率を `defaultTaxCategoryId` で入れ直す
  - 金額・合計・重量の表示は Task 2 の関数でその場で出す（税率のラベルは `resolveTaxRatePercent`、0% の区分は区分の名前）
  - 明細の削除はグレーにして「復元」でき、保存で消える。付帯は区分が付帯 ON のとき全種（空は 0）
  - 保存は右上。振り直しが要れば先にその確認、次に保存の確認（文言は Global Constraints）。保存したら `/purchases/{categoryId}/{id}` へ
  - [キャンセル] → 確認「入力内容は保存されません。」「一覧へ戻りますか？」→ 一覧へ。保存・削除の間は `BusyOverlay`
  - 「取引を削除」（既存のみ。明細カードの外・左下）→ 警告ダイアログ（約 3 秒）→ 一覧へ
  - 算入済み・取り消し済みは入力を全部 disabled、保存・削除を出さず、Global Constraints の文言を出す
  - インボイス未登録なら、ヘッダの上に未登録の表示と [インボイス登録を確認] → 登録番号（数字 13 桁）・適用開始日のダイアログ → `confirmInvoiceRegistration`

- [ ] **Step 1: E2E を書く**（`e2e/purchases.spec.ts`。種の区分・品目に頼らず、`E2E` で始まる区分（標準と重量清算）・品目・仕入先を作る）
  - 区分のメニューから新規 → 仕入先・品目・数量を入れて保存 → `P-` の番号が付き、開き直すと値が残る
  - 重量清算で清算重量を空で保存 → 合計「未確定」→ 清算重量を入れて保存 → 金額が出る
  - インボイス未登録の仕入先 → 税率が非課税
  - 取引を削除 → 一覧から消える
- [ ] **Step 2: 失敗を見る** — `pnpm test:e2e e2e/purchases.spec.ts`
- [ ] **Step 3: 画面を作る**
- [ ] **Step 4: 通るのを見る**。Playwright（MCP）で詳細を開いて、カード・合計の 2 段・未確定・グレーの明細を目で確かめる
- [ ] **Step 5: `node scripts/verify.mjs` と `pnpm test:e2e` の全部が通るのを見る**
- [ ] **Step 6: コミット**
