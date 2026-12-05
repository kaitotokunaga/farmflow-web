# domain 移植 計画 2（store と store に頼る処理） Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** WinUI 版のメモリ上の store（`InMemoryAppDataStore`）を、本番（`EfAppDataStore`）の業務ルールを取り込んだ形で `src/domain/` に移し、store に頼る Services（清算を含む）を、WinUI 版テストを同じ入力・同じ期待値で移植して通す。

**Architecture:** domain の store は、server が読み込んだ行だけを持つメモリ上の入れ物。読み込んでいない範囲に触れると例外を投げ、Upsert／Remove された行を記録する（server はそれを 1 トランザクションで書き戻す。書き戻しは server の段階）。今日・現在時刻・新しい ID・採番・DB でしか分からない値（FK に紐づく伝票、集計）は、store を作るときの引数で受ける。Services は C# と同じく store を引数に取る関数。

**Tech Stack:** TypeScript、Vitest（unit project）。依存は増やさない。

**Spec:** `docs/superpowers/specs/2026-12-04-domain-port-design.md`（§5.2・§5.3・§5.5 の 3）。計画 1: `docs/superpowers/plans/2026-12-04-domain-port-1-foundation.md`。テストの台帳: `docs/superpowers/plans/2026-12-04-domain-port-test-ledger.md`（「計画 2 への申し送り」を各タスクで守る）

**範囲外:** server での読み込み・書き戻し・採番の受け渡し（請求／支払・在庫などの各段階）、`GetDashboard`・`QueryDocumentDailyTotals`（ダッシュボードの段階で server が組む）、`GetNotifications`（通知画面の段階）、Presence（server の段階）、UseCases、印刷。

## Global Constraints

- WinUI 版のソースは `../FarmFlow/FarmFlow.Domain/`、メモリ版 store は `../FarmFlow/FarmFlow.Infrastructure/Mock/MockDataStore.cs`、本番 store は `../FarmFlow/FarmFlow.Infrastructure/Persistence/EfAppDataStore.cs`、テストは `../FarmFlow/FarmFlow.Domain.Tests/`。**業務ロジックを変えない**（式の順序・端数の回数・既定値・並び順を含む）
- テストの移植: テスト名は C# のメソッド名（`describe("<C# のテストクラス名>")`・`it("<メソッド名>")`、`[Theory]` は `it.each`）。入力と期待値は C# と同じ。各タスクの「移植するテスト」に挙げたものを全部移す
- ファイルは WinUI 版と 1 対 1（D3）。冒頭は `// 責務: …。WinUI 版 <C# の型名>（<C# のパス>）`。テストはソースの隣（D4）
- domain は I/O・現在時刻・乱数・`crypto` を使わない（lint で禁止済み）。C# の `Guid.NewGuid()` → `store.newId()`、`DateTime.Today` → `store.today`、`DateTimeOffset.UtcNow`／`DateTime.Now` → `store.now`。store を受け取らない関数は、C# が時計や ID を読む箇所に限り `today`・`now`・`newId` の引数を足す
- 型の写し方・列挙・エンティティの作り方・書式は計画 1 と同じ（`Guid` → `string`、`DateOnly` → `DateOnly`、`DateTimeOffset`／`DateTime` → `Date`、`decimal` → `Decimal`、エンティティは `createX(init)`）。小数を持つ値は `number` で計算しない。`Decimal` を集計のキーや重複除去に使うときは `toKey()`
- C# の `int` の `/` は `Math.trunc`。C# の `List` を書き換える箇所（`unit.DocumentIds.Add` など）は配列をそのまま書き換える
- C# の `Find…` が `null` を返す箇所は `undefined` ではなく `null` を返す
- コミットはしない。各タスクの終わりに `node scripts/verify.mjs` を通し、「コミットできる状態」と報告する

## store の決めごと（全タスク共通）

設計書 §5.2 の「メモリ版と EF 版で振る舞いが違う箇所は、計画で一覧にして、どちらを写したかを記録する」の一覧。各タスクはこの表に従う。

| 箇所 | メモリ版 | EF 版（本番） | 写すもの |
|---|---|---|---|
| 採番 `Next…Number` | 読み込んだ行の同じ頭（`P-202608-` など）の最大 + 1 | `number_sequences`（scope `P`/`H`/`S`/`INV`/`PAY`、period `yyyyMM`）の次の値 | 形式は共通（`{prefix}-{yyyyMM}-{seq:D3}`、清算は `FormatUnitNumber`）。連番は `allocateSequence` で差し替える。省略時はメモリ版 |
| `UpsertSettlementUnit` の FK に紐づく伝票 | なし | `unit.RevisionNumber > max(0, 前のリビジョン)` なら前の複製に足す（正の選択）、そうでなければ `unit.DocumentIds` に足す。再計算は足したあと | EF 版。FK に紐づく伝票の ID は `fkLinkedDocumentIds` で受ける。省略時は空（= メモリ版） |
| `UpsertPurchase`／`UpsertSales` の連鎖 | 正規化 → 採番 → リビジョン → 保存 → 連鎖 | 連鎖を止めて保存 → 書き込み → 連鎖 | domain に書き込みはないので結果は同じ。メモリ版の順で写す |
| `Remove…` | 行を消す（清算は `CancelEntry`／`VoidUnit`） | 行を消したあと DB では void にする | 行を消し、`changes().removed` に記録する（void にするのは server） |
| `GetInventoryBalances` | メモリ上の伝票から集計 | MATVIEW | 移植しない。`aggregates.inventoryBalances` で受ける。受けていなければ例外 |
| `QueryPartnerActivitySummaries` | `PartnerActivityService.ComputeSummariesFromQueries(this)` | MATVIEW の読み込み | `aggregates.partnerActivitySummaries` で受ける。省略時はメモリ版（`computeSummariesFromQueries(store)`。domain の関数なので移植する） |
| `DiscardOperationalWorkingSet` | 何もしない | 伝票・清算のキャッシュを空にする | メモリ版（何もしない）。Web 版の store は 1 リクエストで捨てる |
| 作成日時 `CreatedAt` の既定 | `UtcNow` | `UtcNow` | `store.now`（1 つの store の中では同じ時刻） |

## Review Focus

1. **読み込んでいない範囲への問い合わせ**（取引先 A だけ読んだ store で、取引先 B の伝票を `queryPurchasesForPartner`・`findPurchase` する）→ 空や `null` ではなく例外 → Task 2 のテスト `unloaded_scope_throws`
2. **連鎖で書き換わった行の記録**（伝票を直すと、所属する清算単位のリビジョンが上がる）→ 清算単位も `changes().upserted` に入る → Task 6 のテスト `cascade_records_touched_settlement_unit`
3. **本番の採番**（収穫の伝票は `H`、支払の清算単位は `PAY`、月が変わると period も変わる）→ `allocateSequence` に正しい scope と period が渡る → Task 3 のテスト `allocate_sequence_receives_scope_and_period`
4. **FK に紐づく伝票の取り込み**（画面の選択より DB の紐づきが多い）→ リビジョンが上がった保存では前の側に足し、上がっていない保存では今の側に足す → Task 6 のテスト `fk_linked_documents_follow_ef_rule`
5. **数量の `N0` 表示**（通知の在庫数 `-0.5`・`1234.5`・`-0.4`）→ .NET と同じく 0 から遠い方へ丸め、`-0` は `"0"`（`"-1"`・`"1,235"`・`"0"`）→ Task 9 のテスト `formatN0_matches_dotnet`

---

### Task 1: 計画 1 の残りと ReadModels・Usage

**Files:**
- Create: `src/domain/models/read-models.ts`、`src/domain/models/usage.ts`、`src/domain/services/spec-rules-display.test.ts`（DisplayTitle の 1 件。計画 1 の台帳の「describe は 2 ファイルに分かれる」）
- Modify: `eslint.config.mjs`（domain の禁止に `globalThis.crypto` と `new` なしの `Date()` を足す）、`src/domain/services/invoice-registration.ts`（`isBlank` の写しを `isNullOrWhiteSpace` に置き換える）、`src/domain/services/money-rounding.test.ts`（重なった `describe("Web 版のみ")` を 1 つにまとめる）
- Create: `src/domain/services/settlement-print-seal.test.ts`（`Settlement_unit_defaults_seal_choice_to_round`。残り 8 件は Task 8 で足す）

**Interfaces:**
- Produces: `Models/ReadModels.cs`・`Models/Usage.cs` の全型（`InventoryBalance`・`ItemInventoryCard`・`InventoryChangeLogEntry`・`PartnerActivitySummary`・`NotificationItem` など）を `type` と `createX(init)` で。C# の計算プロパティ（`=>`）は同じファイルの関数（例: `inventoryBalanceQuantity(b)`）

- [ ] **Step 1: 失敗するテストを書く** — `SettlementPrintSealTests.Settlement_unit_defaults_seal_choice_to_round`、`SpecRulesTests` の DisplayTitle の 1 件
- [ ] **Step 2: 失敗を確かめる** — Run: `pnpm vitest run src/domain` / Expected: 新しい 2 件が FAIL
- [ ] **Step 3: 実装する** — ReadModels・Usage を写す。lint の 2 件・`isBlank`・`describe` の重なりを直す。lint は `globalThis.crypto` と `CallExpression[callee.name='Date']` を禁止に足し、既存コードに違反がないこと
- [ ] **Step 4: 通ることを確かめる** — Run: `pnpm vitest run src/domain && pnpm lint` / Expected: PASS
- [ ] **Step 5: `node scripts/verify.mjs` → コミットできる状態と報告する**

---

### Task 2: store の骨組み（口・読み込み範囲・変更の記録・マスタ）

**Files:**
- Create: `src/domain/abstractions/app-data-store.ts`（WinUI 版 `IAppDataStore`）、`src/domain/store/in-memory-app-data-store.ts`（WinUI 版 `InMemoryAppDataStore` と `EfAppDataStore` の業務ルール）、`src/domain/store/in-memory-app-data-store.test.ts`
- Modify: `src/domain/testing/test-catalog.ts`（`create`・`seed`・`sequentialIds` を足す）

**Interfaces:**
- Consumes: 計画 1 のエンティティ・定数、Task 1 の ReadModels
- Produces:
  - `interface AppDataStore` — `IAppDataStore` のうち、移植する Services と移植するテストが呼ぶメンバーだけ（C# 名の camelCase。省くもの: Presence 3 つ・`TouchFetchedAt`・`InvalidateDocumentCache`・`ReloadMasterCache`・`AddBackupHistory`・`GetDashboard`・`QueryDocumentDailyTotals`・`GetNotifications`）。これに加えて `readonly today: DateOnly`・`readonly now: Date`・`newId(): string`
  - `type SequenceScope = "P" | "H" | "S" | "INV" | "PAY"`
  - `type StoreOptions = { today: DateOnly; now: Date; newId: NewId; allocateSequence?: (scope: SequenceScope, period: string) => number; fkLinkedDocumentIds?: (kind: SettlementUnitKind, unitId: string) => readonly string[]; aggregates?: { inventoryBalances?: () => readonly InventoryBalance[]; partnerActivitySummaries?: (store: AppDataStore) => readonly PartnerActivitySummary[] } }`
  - `type StoreTable` — 表の名前の和（`"partners" | "itemCategories" | "items" | "specs" | "units" | "surchargeTypes" | "auxiliaryQuantityTypes" | "taxCategories" | "taxRates" | "roundingRules" | "unitPriceExceptions" | "company" | "purchases" | "sales" | "adjustments" | "settlementUnits" | "settlements" | "allocations" | "refundAllocations" | "offsetGenerations" | "stockThresholds"`）
  - `type LoadScope = { kind: "all" } | { kind: "ids"; ids: readonly string[] } | { kind: "partner"; partnerIds: readonly string[] }`
  - `class InMemoryAppDataStore implements AppDataStore` — `constructor(options: StoreOptions)`、`load(table: StoreTable, rows: readonly object[], scope: LoadScope): void`、`changes(): { upserted: ReadonlyMap<StoreTable, readonly object[]>; removed: ReadonlyMap<StoreTable, readonly string[]> }`
  - 範囲の規則: 読み込んでいない表に触れたら `Error`（メッセージに表の名前）。`all` の表は C# と同じ（`find` で無ければ `null`）。`ids`・`partner` の表では、`find` で見つからない・範囲外の取引先の `query…ForPartner`・全件を前提にする `query…`（`queryPurchasesUnsettled` など）は `Error`。Upsert した新しい行はどの範囲でも見える
  - 記録の規則: `upsert…`・`add…` された行は表ごとに最後の状態を 1 件（同じ ID は上書き）、`remove…` は ID。記録は行の参照を持つ（あとで書き換えられた値が書き戻される）
  - `TestCatalog.create(options?: Partial<StoreOptions>): InMemoryAppDataStore` — 全表を `all` で読み込み、C# の `Seed` と同じマスタを入れる。既定の `today` は C# のテストが `DateTime.Today` に頼らずに通る値で、頼るテストには `today` を明示する。`newId` の既定は `sequentialIds()`
  - `sequentialIds(prefix = "00000000-0000-4000-8000-"): NewId` — 12 桁の連番の ID を返す（`TestCatalog` の固定 ID と重ならない prefix）
  - `queryPartnerActivitySummaries()`: `aggregates.partnerActivitySummaries` があればそれ。無ければ Task 9 までは `Error`、Task 9 でメモリ版（`computeSummariesFromQueries`）を既定にする
  - マスタの Upsert／Find（C# の正規化を含む。`upsertCompany` の `SyncSystemCompanyPartner`、`upsertItem` の `SpecRules` など）

**移植するテスト:** `SpecRulesTests` の UpsertItem の 1 件、`UnitPriceResolutionTests` の例外履歴の 1 件

- [ ] **Step 1: 失敗するテストを書く** — 上の 2 件と、Web 版のみ:

```ts
it("unloaded_scope_throws", () => {
  const store = new InMemoryAppDataStore({ today: "2026-08-01", now: new Date(0), newId: sequentialIds() });
  store.load("purchases", [purchaseOfA], { kind: "partner", partnerIds: [A] });
  expect(store.queryPurchasesForPartner(A)).toHaveLength(1);
  expect(() => store.queryPurchasesForPartner(B)).toThrow(/purchases/);
  expect(() => store.findPurchase(unknownId)).toThrow(/purchases/);
  expect(() => store.findSales(anyId)).toThrow(/sales/); // 読み込んでいない表
});
it("changes_record_upserts_and_removals", () => {
  const store = TestCatalog.create();
  store.upsertPartner(partner);
  partner.name = "変更後";
  expect(store.changes().upserted.get("partners")).toEqual([partner]);
});
```

- [ ] **Step 2: 失敗を確かめる** — Run: `pnpm vitest run src/domain/store` / Expected: FAIL
- [ ] **Step 3: 実装する** — 表は `Map<string, row>`（挿入順を保つ。C# の `List` の順に頼る `query…` があるため）。範囲の確かめは表ごとの 1 つの関数にまとめる
- [ ] **Step 4: 通ることを確かめる** — Run: 同上 / Expected: PASS
- [ ] **Step 5: `node scripts/verify.mjs` → コミットできる状態と報告する**

---

### Task 3: 伝票（Upsert・採番・問い合わせ・在庫の読み物）

**Files:**
- Modify: `src/domain/store/in-memory-app-data-store.ts`
- Create: `src/domain/store/document-numbering.test.ts`、`src/domain/store/document-query.test.ts`、`src/domain/store/inventory-change-log.test.ts`、`src/domain/store/operational-working-set.test.ts`

**Interfaces:**
- Produces:
  - `upsertPurchase(document, bumpRevision = true, cascadeSettlement = true)`・`upsertSales(...)`・`removePurchase(id)`・`removeSales(id)` — 収穫の正規化・`NeedsRenumber` による採番・リビジョン・`createdAt` の既定（`store.now`）。**清算への連鎖（`AutoRevUpForDocumentChange` と Remove の単位からの切り離し）は Task 6 で足す**。ここでは引数だけ受ける
  - `nextPurchaseDocumentNumber(asOf)`・`nextHarvestDocumentNumber(asOf)`・`nextSalesDocumentNumber(asOf)`・`nextSettlementUnitNumber(kind, asOf)` — `allocateSequence` があればそれ、無ければメモリ版。`nextSettlementUnitNumber` の書式は Task 6 の `formatUnitNumber` を使う（ここでは同じ書式の仮の関数を置き、Task 6 で置き換える）
  - 在庫調整の `add…`／`upsert…`／`remove…`／`find…`、伝票・清算の `query…`（C# と同じ条件と並び）、`discardOperationalWorkingSet()`（何もしない）
  - `getItemInventoryCards()`・`getInventoryCards(mode)`・`getInventoryChangeLogs(itemId)` — `aggregates.inventoryBalances` を使うものは、受けていなければ `Error`

**移植するテスト:** `DocumentNumberingTests` の store を使う 14 件、`DocumentQueryTests` 3 件、`InventoryChangeLogTests` 2 件、`OperationalWorkingSetTests` 1 件。`InventoryBalanceTests` 6 件は移植しない（`GetInventoryBalances` の集計を確かめるテストなので server の結合テストへ。Task 10 で台帳を直す）

- [ ] **Step 1: 失敗するテストを書く** — 上の 20 件と、Web 版のみ:

```ts
it("allocate_sequence_receives_scope_and_period", () => {
  const calls: [string, string][] = [];
  const store = TestCatalog.create({ allocateSequence: (s, p) => (calls.push([s, p]), 7) });
  store.upsertPurchase(harvestOn("2026-08-31"));  // Kind = Harvest、番号なし
  store.upsertSales(salesOn("2026-09-01"));
  expect(calls).toEqual([["H", "202608"], ["S", "202609"]]);
  expect(store.findSales(sales.id)!.documentNumber).toBe("S-202609-007");
});
```

- [ ] **Step 2: 失敗を確かめる** — Run: `pnpm vitest run src/domain/store` / Expected: FAIL
- [ ] **Step 3: 実装する**
- [ ] **Step 4: 通ることを確かめる** — Run: 同上 / Expected: PASS
- [ ] **Step 5: `node scripts/verify.mjs` → コミットできる状態と報告する**

---

### Task 4: 仕入の金額と重量（`ApplyPurchase`・`PurchaseDocumentRules`・`PurchaseWeightService`・`SettlementDocumentLookup`）

**Files:**
- Modify: `src/domain/services/document-amount-service.ts`（`applyPurchase` を足す）と同じテスト
- Create: `src/domain/services/purchase-document-rules.ts`・`purchase-weight-service.ts`・`settlement-document-lookup.ts` とそれぞれのテスト

**Interfaces:**
- Consumes: `AppDataStore`（Task 2・3）
- Produces: C# の public static メソッドを camelCase の関数で（第 1 引数は `store: AppDataStore`）。Task 6 は `purchaseWeightService.isPayableWeightUnconfirmed(store, unit)` を使う

**移植するテスト:** `DocumentAmountServiceTests` の ApplyPurchase 4 件、`PurchaseWeightServiceTests` 10 件

- [ ] **Step 1: 失敗するテストを書く**
- [ ] **Step 2: 失敗を確かめる** — Run: `pnpm vitest run src/domain/services` / Expected: 新しい 14 件が FAIL
- [ ] **Step 3: 実装する**
- [ ] **Step 4: 通ることを確かめる** — Expected: PASS
- [ ] **Step 5: `node scripts/verify.mjs` → コミットできる状態と報告する**

---

### Task 5: `SettlementTaxService`

**Files:**
- Create: `src/domain/services/settlement-tax-service.ts`、同じテスト

**Interfaces:**
- Consumes: `moneyRounding.resolveTaxRatePercent`・`resolveRoundingMethod`・`roundQuotient`、`AppDataStore`
- Produces: `computeClearing(store, unit, documents?)`（戻り値は C# の型を写した `type`）、`computeDocumentsTaxExcluded(store, unit, documents?)`、`computeAdjustmentsTaxExcluded(unit)`／`(store, unit)`（C# の多重定義は、引数の数で分ける 1 つの関数か、名前を分けた 2 つの関数。どちらにしたかを冒頭の責務の行の下に書く）ほか public static 全部

**移植するテスト:** `SettlementTaxServiceTests` 21 件。このテストは清算単位を `store.upsertSettlementUnit` で入れるので、**Task 6 の前に `upsertSettlementUnit` を再計算なし（`recalculate` を無視）で仮に置く**。正規化・採番・`IssueDate` の既定は Task 6 で入れる

- [ ] **Step 1: 失敗するテストを書く**
- [ ] **Step 2: 失敗を確かめる** — Expected: FAIL
- [ ] **Step 3: 実装する**（割り算は `roundQuotient`、税率の `/100` は分母に畳む。D5）
- [ ] **Step 4: 通ることを確かめる** — Expected: PASS
- [ ] **Step 5: `node scripts/verify.mjs` → コミットできる状態と報告する**

---

### Task 6: `SettlementBalanceService` 前半と、store の清算の口・連鎖

**Files:**
- Create: `src/domain/services/settlement-balance-service.ts`（C# の 1〜1132 行と 1544 行〜末尾: 状態の変換・`Compute…`・`Derive…`・`RecalculateUnit`・`RebalanceOffsets`・`RecalculateAffected…`・`SyncDocumentFromUnit`・`HealInvalidStatuses`・`AutoRevUpForDocumentChange`・`FormatUnitNumber`・相殺の選択・繰越・`CancelEntry`・`VoidUnit`・`CreateCarryover`・`ComputePartnerBalance`・`UnallocatedOf`・`EnsureOffsetGeneration`・`PushOffsetGeneration`）、`src/domain/services/settlement-balance-service.test.ts`、`src/domain/store/settlement-query.test.ts`
- Modify: `src/domain/store/in-memory-app-data-store.ts`

**Interfaces:**
- Consumes: Task 4 の `isPayableWeightUnconfirmed`、Task 5 の `computeClearing` ほか
- Produces:
  - store: `upsertSettlementUnit(unit, recalculate = true)`（前の状態の複製・`issueDate` の既定 `store.today`・`normalizeTransferDueDate(unit, store.today)`・採番・EF 版の FK に紐づく伝票の規則・`recalculateAffectedByUnit`）、`removeSettlementUnit`（`voidUnit`）、`upsertSettlement(entry, recalculate = true)`（`createdAt`・相殺なら `ensureOffsetGeneration`・`recalculateAffected`）、`removeSettlement(id, clearStatuses = true)`（`cancelEntry`）、`upsertAllocation`・`upsertRefundAllocation`・`upsertOffsetGeneration` と各 `find…`／`query…`
  - store: Task 3 の `upsertPurchase`／`upsertSales`／`remove…` に清算への連鎖を足す（メモリ版の順）。Task 3 の仮の書式を `formatUnitNumber` に置き換える。Task 5 の仮の `upsertSettlementUnit` を置き換える
  - service: 上の C# メソッドを camelCase で。Task 7 はこのファイルに後半を足す

**移植するテスト:** `SettlementBalanceTests` のうち次の 34 件（`[Theory]` は行で数える）: `Target_amount_is_clearing_minus_offset_plus_carryover`、`Posted_cash_transaction_amount_is_not_rewritten`、`Print_memo_change_marks_needs_redelivery`、`Heal_does_not_bump_revision_for_already_synced_documents`、`Unconfirmed_payable_stays_unpaid_after_weight_confirmed_without_cash`、`DeriveCashProgress_respects_amount_unconfirmed`（6 行）、`Carryover_source_requires_earlier_issue_and_no_outgoing`、`Compute_carryover_*` の 10 件、`Carryover_rejects_circular_and_duplicate_outgoing`、`Settled_unit_can_enter_needs_settlement`、`Partial_receipt_then_invoice_decrease_auto_deposits`、`Transfer_overpay_to_deposit_clears_difference_without_cash_move`、`Carryover_sources_are_positive_difference_only`、`Receipt_over_target_is_absorbed_on_save`、`Recalc_unallocates_existing_overpay_to_deposit`、`Void_unit_cancels_offset_and_carryover_without_removing_rows`、`Remove_settlement_cancels_instead_of_deleting`、`Offset_generation_keeps_original_entry_amount`、`Apply_offset_selections_keeps_logical_id_and_cancels_deselected`、`Cash_carryover_applied_counts_only_later_allocations`。加えて `SettlementQueryTests` 5 件、`CashDisplayAndNotificationTests.Cash_display_prefers_needs_settlement_then_carryover`（8 行）。数が合わなければ、移した名前の一覧を報告に書く

- [ ] **Step 1: 失敗するテストを書く** — 上のテストと、Web 版のみ:

```ts
it("cascade_records_touched_settlement_unit", () => {
  // 清算単位に入った仕入を直すと、単位のリビジョンが上がり、単位も記録に入る
  const store = TestCatalog.create();
  /* 仕入 p を作り、p を含む支払の清算単位 u を upsertSettlementUnit する */
  p.lines[0].quantity = Decimal.fromInt(20);
  store.upsertPurchase(p);
  expect(store.changes().upserted.get("settlementUnits")).toContain(store.findSettlementUnit(u.id));
});
it("fk_linked_documents_follow_ef_rule", () => {
  // 前の状態が rev 1・DocumentIds [p1]、DB の紐づきは [p1, p2]
  // rev 2 で [p1] を保存 → 前の状態の複製に p2 が足され、保存した unit は [p1] のまま
  // rev 1 のまま [p1] を保存 → 保存した unit が [p1, p2] になる
});
```

`fk_linked_documents_follow_ef_rule` の期待値は、EF 版 `UpsertSettlementUnit`（1186〜1223 行）を読んで、上のコメントの 2 つの場合のそれぞれで `unit.documentIds` と、再計算に渡る前の状態の `documentIds` を確かめる形で書く。

- [ ] **Step 2: 失敗を確かめる** — Run: `pnpm vitest run src/domain` / Expected: 新しいテストが FAIL
- [ ] **Step 3: 実装する** — store と service は互いを呼ぶ。service は store を `import type` だけで参照し、実行時の循環を作らない
- [ ] **Step 4: 通ることを確かめる** — Run: `pnpm vitest run src/domain` / Expected: 全部 PASS（Task 2〜5 のテストを含む）
- [ ] **Step 5: `node scripts/verify.mjs` → コミットできる状態と報告する**

---

### Task 7: `SettlementBalanceService` 後半（入出金・預り・返金）

**Files:**
- Modify: `src/domain/services/settlement-balance-service.ts`（C# の 1133〜1543 行: `PostCash`・`CancelCashEntry`・`ReplaceCashEntry`・`ApplyPartnerBalance`・`RefundPartnerBalance`・`FindRelatedRefunds`・`ShouldDefaultSelectRelatedRefund`・`DescribeCashEntry`・`FormatCashEntryBreakdown` と、その中で使う private）と同じテスト

**Interfaces:**
- Consumes: Task 6 のすべて
- Produces: 上の C# メソッドを camelCase で。新しい入出金・消込の ID は `store.newId()`、日時は `store.now`。Task 9 は `postCash`・`cancelCashEntry`・`refundPartnerBalance` を使う

**移植するテスト:** `SettlementBalanceTests` の残り 19 件（`Posting_cash_does_not_mark_needs_redelivery`、`Payable_with_unconfirmed_weight_blocks_payment_registration`、`Payable_with_disbursement_resets_delivery_when_weight_becomes_unconfirmed`、`Carryover_after_partial_cash_shows_partially_carried_over`、`Full_receipt_cancel_clears_settled_flag_to_unpaid`、`Apply_and_refund_partner_balance`、`Replace_cash_entry_cancels_original_and_posts_new`、`Allocation_overpay_apply_cancel_and_refund`、`S17_replace_overpaid_receipt_and_cancel_matching_refund`、`Replace_does_not_silently_cancel_related_refund`、`S17_keep_refund_rejects_when_new_receipt_cannot_cover_claim_and_refund`、`Refund_fifo_links_multiple_sources_in_full`、`Apply_rejects_allocation_date_before_receipt_date`、`Refund_rejects_date_before_source_receipt`、`Cash_entry_breakdown_includes_claim_refund_and_unallocated`、`S16_cancel_rejects_when_related_refund_is_kept`、`S16_cancel_also_cancels_refund_when_not_actually_refunded`、`Void_unit_leaves_receipt_unallocated`、`Void_unallocated_receipt_applies_to_next_invoice`）。C# の例外（`InvalidOperationException` など）は `Error` を投げ、テストはメッセージを C# と同じ文字列で確かめる

- [ ] **Step 1: 失敗するテストを書く**
- [ ] **Step 2: 失敗を確かめる** — Expected: FAIL
- [ ] **Step 3: 実装する**
- [ ] **Step 4: 通ることを確かめる** — Run: `pnpm vitest run src/domain` / Expected: 全部 PASS
- [ ] **Step 5: `node scripts/verify.mjs` → コミットできる状態と報告する**

---

### Task 8: 自動作成と印刷用の組み立て（`SettlementAutoCreateService`・`SettlementPrintAssembler`）

**Files:**
- Create: `src/domain/services/settlement-auto-create-service.ts`・`settlement-print-assembler.ts` とそれぞれのテスト、`src/domain/services/settlement-print-seal.test.ts` に store を使う 8 件を足す、`src/domain/services/settlement-transfer-due-date.test.ts` に Assembler の 1 件を足す（ファイルが無ければ作る）

**Interfaces:**
- Consumes: Task 5・6、計画 1 の `SettlementPrintDocument`・`SettlementPrintMergeService`・`SealImageRules`
- Produces: C# の public static を camelCase で。`SettlementPrintAssembler` は印刷の段階が使う

**移植するテスト:** `SettlementAutoCreateTests` 11 件、`SettlementPrintAssemblerTests` 21 件、`SettlementPrintSealTests` の store を使う 8 件、`SettlementTransferDueDateTests` の Assembler の 1 件

- [ ] **Step 1: 失敗するテストを書く**
- [ ] **Step 2: 失敗を確かめる** — Expected: FAIL
- [ ] **Step 3: 実装する**（自動作成のまとめのキーに `Decimal` を使うなら `toKey()`）
- [ ] **Step 4: 通ることを確かめる** — Expected: PASS
- [ ] **Step 5: `node scripts/verify.mjs` → コミットできる状態と報告する**

---

### Task 9: 取引先の動き・ダッシュボードの入出金・通知

**Files:**
- Create: `src/domain/services/partner-activity-service.ts`・`dashboard-cash-service.ts`・`notification-center-service.ts` とそれぞれのテスト
- Modify: `src/domain/decimal.ts`（`formatN0` を足す）と同じテスト、`src/domain/services/settlement-balance-service.test.ts`（`Partner_activity_summary_keeps_unconfirmed_out_of_open` を足す）

**Interfaces:**
- Consumes: Task 3・6・7
- Produces:
  - `formatN0(value: Decimal): string` — .NET の `decimal.ToString("N0")`（ja-JP）と同じ。0 から遠い方へ整数に丸め、3 桁ごとに `,`、`-0` は `"0"`
  - `partnerActivityService.computeSummariesFromQueries(store)` ほか public static。store の `queryPartnerActivitySummaries()` の既定はこれ（Task 2 の表）
  - `dashboardCashService.build(store, …)`、`notificationCenterService.buildGroups(store, …)`（C# と同じ引数。`today` が要る箇所は `store.today`）

**移植するテスト:** `PartnerActivityServiceTests` 12 件、`SettlementBalanceTests.Partner_activity_summary_keeps_unconfirmed_out_of_open`、`DashboardCashServiceTests` 5 件、`CashDisplayAndNotificationTests` の store を使う 7 件

- [ ] **Step 1: 失敗するテストを書く** — 上の 25 件と、Web 版のみ:

```ts
it("formatN0_matches_dotnet", () => {
  expect(formatN0(Decimal.parse("1234.5"))).toBe("1,235");
  expect(formatN0(Decimal.parse("-0.5"))).toBe("-1");
  expect(formatN0(Decimal.parse("-0.4"))).toBe("0");
  expect(formatN0(Decimal.parse("1000000"))).toBe("1,000,000");
});
```

- [ ] **Step 2: 失敗を確かめる** — Expected: FAIL
- [ ] **Step 3: 実装する**
- [ ] **Step 4: 通ることを確かめる** — Run: `pnpm vitest run src/domain` / Expected: 全部 PASS
- [ ] **Step 5: `node scripts/verify.mjs` → コミットできる状態と報告する**

---

### Task 10: 台帳と文書

**Files:**
- Modify: `docs/superpowers/plans/2026-12-04-domain-port-test-ledger.md`、`docs/conventions/domain.md`、`docs/decisions/003-domain-port.md`

- [ ] **Step 1: 台帳を直す** — 計画 2 の列を「移植済み」に移し、`InventoryBalanceTests` 6 件を他段階（server の結合テスト、MATVIEW）、`PresenceServiceTests` 2 件を他段階（server）に移す。各行で「移植済み + 計画 2 + 他段階 = C# の件数」が成り立ち、計画 2 の列が 0 になること。「計画 2 への申し送り」を「server の段階への申し送り」に書き換える（採番の受け渡し・`fkLinkedDocumentIds` と集計の読み込み・`changes()` の書き戻しと void・`Date` のミリ秒精度）
- [ ] **Step 2: 規約に store を足す** — `docs/conventions/domain.md` に D7「store に頼る処理は `AppDataStore` を引数に取る。時計・ID は `store.today`・`store.now`・`store.newId()`。読み込みの範囲と書き戻しは server が決める（ADR 003）」
- [ ] **Step 3: ADR 003 に追記** — 「store の決めごと」の表（この計画の表）へのリンクと、Presence・`GetDashboard`・`GetNotifications`・`QueryDocumentDailyTotals` を domain に移さないこと
- [ ] **Step 4: 件数を確かめる** — Run: `pnpm test:unit` / Expected: 計画 1 の 133 件 + 計画 2 の 191 件 + Web 版のみの追加分が PASS（数は報告に書く）
- [ ] **Step 5: `node scripts/verify.mjs` → コミットできる状態と報告する**
