# domain 移植 計画 1（数の扱い・型・store に頼らない処理） Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 十進値（案 B′）と `MoneyRounding` をお手本として入れ、WinUI 版 `FarmFlow.Domain` の型と、store に頼らない Services・Formatting を、WinUI 版テストを同じ入力・同じ期待値で移植して通す。

**Architecture:** `src/domain/` に WinUI 版のフォルダ（Enums・Entities・Models・Services・Formatting）をケバブケースで写す。小数を持つ値（数量・税率・明細の単価）は `bigint` と桁数の組の `Decimal` で持ち、割り算は円に丸めるときだけ行う。今日の日付・新しい ID は引数で受ける。

**Tech Stack:** TypeScript（`target` を ES2020 に上げて `bigint` リテラルを使う）、Vitest（unit project、`src/**/*.test.ts`）。依存は増やさない。

**Spec:** `docs/superpowers/specs/2026-12-04-domain-port-design.md`（§5.1・§5.3・§5.4・§5.5 の 1〜2）

**範囲外（計画 2）:** store（`IAppDataStore`・`InMemoryAppDataStore` の移植）と、store に頼る Services（`DashboardCashService`・`DocumentAmountService.ApplyPurchase`・`NotificationCenterService`・`PartnerActivityService`・`PresenceService`・`PurchaseDocumentRules`・`PurchaseWeightService`・`SettlementAutoCreateService`・`SettlementBalanceService`・`SettlementDocumentLookup`・`SettlementPrintAssembler`・`SettlementTaxService`）、`Models/ReadModels.cs`・`Models/Usage.cs`、`TestCatalog.Create()`／`Seed()`。

## Global Constraints

- WinUI 版のソースは `../FarmFlow/FarmFlow.Domain/`、テストは `../FarmFlow/FarmFlow.Domain.Tests/`。**業務ロジックを変えない**（式の順序・端数の回数・既定値を含む）
- **テストの移植の線引き**: C# のテストのうち `TestCatalog.Create()` か store（`store.`）を使うものは計画 2 で移植する。それ以外は、担当タスクで全部移植する。テスト名は C# のメソッド名をそのまま使う（`describe("<C# のテストクラス名>")`・`it("<メソッド名>")`、`[Theory]` は `it.each`）。入力と期待値は C# と同じ
- ファイルは WinUI 版と 1 対 1（D3）: `Services/MoneyRounding.cs` → `src/domain/services/money-rounding.ts`。冒頭は `// 責務: …。WinUI 版 <C# の型名>（<C# のパス>）`。C# に対応のないファイルは `// 責務: …。Web 版のみ（<理由>）`
- テストはソースの隣に `*.test.ts`（D4）
- domain は I/O・現在時刻（`new Date()` の引数なし・`Date.now()`）・乱数・`crypto.randomUUID` を使わない。今日は `today: DateOnly`、新しい ID は `newId: NewId` を引数で受ける（設計書 §5.3）
- 小数を持つ値は `number` で計算しない。円（金額・マスタの規定単価・付加単価）は `number` の整数
- C# の型の写し方（設計書 §5.4）: `Guid` → `string`、`DateOnly` → `DateOnly`（`"YYYY-MM-DD"` の `string` の別名）、`DateTimeOffset`／`DateTime` → `Date`、`decimal` → `Decimal`、`double` → `number`、`ReadOnlySpan<byte>` → `Uint8Array`
- 列挙は `as const` のオブジェクトと同名の型（`export const RoundingMethod = { Floor: 0, Ceiling: 1, RoundHalfUp: 2 } as const; export type RoundingMethod = (typeof RoundingMethod)[keyof typeof RoundingMethod];`）。値は C# と同じ数
- エンティティは `type` と、C# の `new X { … }` の初期値を入れる `createX(init)` 関数（必須でない項目は C# の初期値で埋める）。C# のエンティティのメソッドは同じファイルの関数にする
- 書式: C# の `N0` は `Intl.NumberFormat("ja-JP")`、`CurrentCulture` の文字列比較は `new Intl.Collator("ja-JP").compare`
- コミットはしない。各タスクの終わりに `node scripts/verify.mjs` を通し、「コミットできる状態」と報告する

## Review Focus

1. **負の値の丸め**（返品・値引きの行）: Floor は −∞ 方向、Ceiling は +∞ 方向、RoundHalfUp は 0 から遠い方。分母が負の商でも同じ → Task 3 のテスト `roundQuotient_negative_denominator`
2. **桁の多い明細単価**（例: `0.333333`）× 数量 `1.5000` → 正確な積で丸める → Task 4 のテスト `line_amount_with_many_fraction_digits`
3. **DB の `numeric` 文字列のいろいろな形**（`"1.5000"`・`"-0.0001"`・`"0"`・`"12345678901234.5678"`）→ 誤差なく読み、同じ値として比べられる → Task 1 のテスト
4. **数量の表示 `0.###` の丸め**（`1.0005` → `"1.001"`、`-1.0005` → `"-1.001"`、`2.0000` → `"2"`）→ Task 1 のテスト `formatMaxFraction`
5. **円の整数に収まらない結果**（int32 を超える）→ C# の `OverflowException` と同じく例外 → Task 3 のテスト `round_throws_outside_int32`

---

### Task 1: 十進値 `Decimal`・規約 D1 の改訂・ADR 003

**Files:**
- Create: `src/domain/decimal.ts`、`src/domain/decimal.test.ts`、`docs/decisions/003-domain-port.md`
- Modify: `tsconfig.json`（`"target": "ES2020"`）、`docs/conventions/domain.md`（D1）、`docs/decisions/README.md`（表に 003）

**Interfaces:**
- Produces（`src/domain/decimal.ts`。冒頭は「Web 版のみ（C# の decimal の代わり。設計書 §5.1）」）:
  - `class Decimal`（`private constructor(readonly units: bigint, readonly scale: number)`。値 = `units × 10^-scale`）
  - `static parse(text: string): Decimal` — `/^[+-]?\d+(\.\d+)?$/` のみ受ける。それ以外は `RangeError`。桁数は文字列のまま（`"1.50"` は scale 2）
  - `static fromInt(value: number): Decimal` — `Number.isSafeInteger` でなければ `RangeError`
  - `static readonly ZERO: Decimal`、`static readonly ONE: Decimal`
  - `add(o)`・`sub(o)`（scale は大きい方）、`mul(o)`（scale は和）、`neg()`、`abs()`: `Decimal`
  - `compare(o): -1 | 0 | 1`、`eq(o): boolean`（`1.5` と `1.50` は等しい）、`isZero()`、`sign(): -1 | 0 | 1`
  - `toString(): string` — scale を保つ（C# の decimal の `ToString()` と同じ。`parse("1.50").toString() === "1.50"`、`"-0.5"`）
  - `formatMaxFraction(maxFractionDigits: number): string` — C# の `"0.###"` と同じ（0 から遠い方へ丸め、末尾の 0 と小数点を落とす、桁区切りなし）
  - `type NewId = () => string`、`type DateOnly = string`（この 2 つは `src/domain/primitives.ts` に置く。冒頭は「Web 版のみ（設計書 §5.3・§5.4）」）

- [ ] **Step 1: 失敗するテストを書く**（`src/domain/decimal.test.ts`）

```ts
expect(Decimal.parse("1.15").mul(Decimal.fromInt(100)).toString()).toBe("115.00");
expect(Decimal.parse("1.5000").eq(Decimal.parse("1.5"))).toBe(true);
expect(Decimal.parse("-0.0001").sign()).toBe(-1);
expect(Decimal.parse("12345678901234.5678").add(Decimal.parse("0.0001")).toString()).toBe("12345678901234.5679");
expect(Decimal.parse("0.1").add(Decimal.parse("0.2")).eq(Decimal.parse("0.3"))).toBe(true);
expect(Decimal.parse("2").compare(Decimal.parse("10"))).toBe(-1);
for (const bad of ["", "1e5", "1.", ".5", "1,000", "NaN", " 1"]) expect(() => Decimal.parse(bad)).toThrow(RangeError);
expect(() => Decimal.fromInt(1.5)).toThrow(RangeError);
// formatMaxFraction
expect(Decimal.parse("1.0005").formatMaxFraction(3)).toBe("1.001");
expect(Decimal.parse("-1.0005").formatMaxFraction(3)).toBe("-1.001");
expect(Decimal.parse("2.0000").formatMaxFraction(3)).toBe("2");
expect(Decimal.parse("1234.5").formatMaxFraction(3)).toBe("1234.5");
// number と混ぜた計算は型エラー（設計書 §5.1）
// @ts-expect-error Decimal は + できない
void (Decimal.ONE + Decimal.ONE);
// @ts-expect-error Decimal は * できない
void (Decimal.ONE * 2);
```

- [ ] **Step 2: 失敗を確かめる** — Run: `pnpm vitest run src/domain/decimal.test.ts` / Expected: FAIL（モジュールがない）

- [ ] **Step 3: `tsconfig.json` の `target` を `"ES2020"` にし、`Decimal`・`primitives.ts` を実装する**

- [ ] **Step 4: 通ることを確かめる** — Run: `pnpm vitest run src/domain/decimal.test.ts` と `pnpm typecheck` / Expected: PASS（`@ts-expect-error` が「使われていない」と言われないこと）

- [ ] **Step 5: ADR 003 と規約を書く**

`docs/decisions/003-domain-port.md`: 設計書 §4.1（B′ を採用、B を捨てた理由）・§4.2（W）・§5.2 の提案者判断 4 点・§5.3 を、背景／決定／理由／影響の形で。`docs/conventions/domain.md` の D1 を設計書 §5.3 の「新」の文に置き換え（理由の行は「WinUI 版と同じ入力で同じ結果。store の書き換えは WinUI 版が書き換えている箇所に限る（ADR 003）」）。README の表に `| [003](003-domain-port.md) | domain の移植（数の表し方・store の置き方） | 採用（2026-12） |`。

- [ ] **Step 6: `node scripts/verify.mjs` が通ることを確かめ、コミットできる状態と報告する**

---

### Task 2: 型（Enums・Entities・定数）と日付の道具

**Files:**
- Create: `src/domain/enums/domain-enums.ts`、`src/domain/entities/{masters,documents,inventory-and-settlements,stock-threshold,backup-history}.ts`、`src/domain/{well-known-tax-categories,system-partners,presence-targets}.ts`、`src/domain/date-only.ts`、`src/domain/date-only.test.ts`、`src/domain/entities/settlement-transfer-due-date.test.ts`、`src/domain/testing/test-catalog.ts`

**Interfaces:**
- Consumes: Task 1 の `Decimal`・`DateOnly`・`NewId`
- Produces:
  - C# の全列挙（`DomainEnums.cs`）と全エンティティの型・`createX(init)`。`decimal` の項目は `Decimal`
  - `SettlementUnit.NormalizeTransferDueDate()` など、エンティティのメソッドは `normalizeTransferDueDate(unit: SettlementUnit): void` のように同じファイルの関数
  - `src/domain/date-only.ts`（Web 版のみ。`DateOnly` の計算）: `addDays(d: DateOnly, n: number): DateOnly`、`addMonths(d, n): DateOnly`（C# の `AddMonths` と同じく月末に寄せる）、`dayOfWeek(d): number`（0=日曜、C# の `DayOfWeek`）、`toYearMonth(d): string`（`"yyyyMM"`）、`dateOnly(y, m, d): DateOnly`。中では `Date.UTC` だけを使う
  - `src/domain/testing/test-catalog.ts`: C# `TestCatalog` の ID 定数と、store を使わないファクトリ（`standardLine`・`purchase`・`sale`）。`create`／`seed` は計画 2

- [ ] **Step 1: 失敗するテストを書く**
  - `date-only.test.ts`: `addMonths("2026-01-31", 1) === "2026-02-28"`、`addMonths("2028-01-31", 1) === "2028-02-29"`、`addDays("2026-12-31", 1) === "2027-01-01"`、`dayOfWeek("2026-12-04") === 5`、`toYearMonth("2026-08-01") === "202608"`
  - `settlement-transfer-due-date.test.ts`: `SettlementTransferDueDateTests` のうち store を使わない 6 件

- [ ] **Step 2: 失敗を確かめる** — Run: `pnpm vitest run src/domain/date-only.test.ts src/domain/entities` / Expected: FAIL

- [ ] **Step 3: 列挙・エンティティ・定数・`date-only.ts`・`test-catalog.ts` を書く**

- [ ] **Step 4: 通ることを確かめる** — Run: 同上と `pnpm typecheck` / Expected: PASS

- [ ] **Step 5: `node scripts/verify.mjs` → コミットできる状態と報告する**

---

### Task 3: `MoneyRounding`（お手本）と規約 D5

**Files:**
- Create: `src/domain/services/money-rounding.ts`、`src/domain/services/money-rounding.test.ts`
- Modify: `docs/conventions/domain.md`（D5 とお手本の行）

**Interfaces:**
- Consumes: `Decimal`、`RoundingMethod`・`RoundingTarget`、`TaxCategory`・`ConsumptionTaxRate`・`RoundingRule`
- Produces:
  - `round(value: Decimal, method: RoundingMethod): number`
  - `roundQuotient(numerator: Decimal, denominator: Decimal, method: RoundingMethod): number` — 割り算は値を作らず、ここで丸める（設計書 §5.1）。分母 0 は `RangeError`
  - 両方とも結果が int32（−2,147,483,648〜2,147,483,647）の外なら `RangeError`（C# の `(int)` 変換の `OverflowException` に対応）
  - `resolveTaxRatePercent(taxCategoryId: string, asOf: DateOnly, categories: readonly TaxCategory[], rates: readonly ConsumptionTaxRate[]): Decimal`
  - `resolveRoundingMethod(rules: readonly RoundingRule[], target: RoundingTarget, asOf: DateOnly): RoundingMethod`

- [ ] **Step 1: 失敗するテストを書く** — `MoneyRoundingTests`（InlineData 7 行、値は `Decimal.parse("1.9")` のように文字列から）と `MoneyRoundingHistoryTests`（3 件）を移植。加えて Web 版のみのテスト:

```ts
it("roundQuotient_exact_rational", () => {
  // 税額 = 1080 × 8 ÷ 108 = 80（割り切れる）、1000 × 8 ÷ 108 = 74.07…
  expect(roundQuotient(Decimal.fromInt(1080 * 8), Decimal.fromInt(108), RoundingMethod.Floor)).toBe(80);
  expect(roundQuotient(Decimal.fromInt(8000), Decimal.fromInt(108), RoundingMethod.Ceiling)).toBe(75);
  expect(round(Decimal.parse("1.15").mul(Decimal.fromInt(100)), RoundingMethod.Floor)).toBe(115);
});
it("roundQuotient_negative_denominator", () => {
  expect(roundQuotient(Decimal.fromInt(7), Decimal.fromInt(-2), RoundingMethod.Floor)).toBe(-4);
  expect(roundQuotient(Decimal.fromInt(7), Decimal.fromInt(-2), RoundingMethod.Ceiling)).toBe(-3);
  expect(roundQuotient(Decimal.fromInt(7), Decimal.fromInt(-2), RoundingMethod.RoundHalfUp)).toBe(-4);
  expect(roundQuotient(Decimal.fromInt(-7), Decimal.fromInt(-2), RoundingMethod.Floor)).toBe(3);
});
it("round_throws_outside_int32", () => {
  expect(() => round(Decimal.parse("2147483648"), RoundingMethod.Floor)).toThrow(RangeError);
  expect(round(Decimal.parse("-2147483648.5"), RoundingMethod.Ceiling)).toBe(-2147483648);
  expect(() => roundQuotient(Decimal.ONE, Decimal.ZERO, RoundingMethod.Floor)).toThrow(RangeError);
});
```

- [ ] **Step 2: 失敗を確かめる** — Run: `pnpm vitest run src/domain/services/money-rounding.test.ts` / Expected: FAIL

- [ ] **Step 3: 実装する** — `round` は `roundQuotient(value, Decimal.ONE, method)`。`roundQuotient` は両方の桁を揃えた `bigint` の分子 n・分母 d（d を正にそろえる）で、`q = n / d`・`r = n % d` から Floor（`r ≠ 0` かつ `n < 0` なら `q − 1`）、Ceiling（`r ≠ 0` かつ `n > 0` なら `q + 1`）、RoundHalfUp（`2|r| ≥ d` なら `q + sign(n)`）

- [ ] **Step 4: 通ることを確かめる** — Run: 同上 / Expected: PASS

- [ ] **Step 5: 規約 D5 を書く** — `docs/conventions/domain.md` の D5 を次に置き換え、「お手本」の行を `src/domain/services/money-rounding.ts`（十進値は `src/domain/decimal.ts`）にする:
  「D5 金額・数量の端数処理は WinUI 版の規則どおり。小数を持つ値（数量・税率・明細の単価）は `Decimal`、円は `number` の整数。`number` で小数を計算しない。割り算は `roundQuotient` で丸めるときだけ行う（ADR 003）」

- [ ] **Step 6: `node scripts/verify.mjs` → コミットできる状態と報告する**

---

### Task 4: 金額の計算（`DocumentAmountService` の store に頼らない部分・`SettlementPrintMergeService`）

**Files:**
- Create: `src/domain/services/document-amount-service.ts`（+ `.test.ts`）、`src/domain/services/settlement-print-merge-service.ts`（+ `.test.ts`）、`src/domain/models/settlement-print-document.ts`

**Interfaces:**
- Consumes: Task 2 のエンティティ、Task 3 の `round`・`roundQuotient`
- Produces:
  - `computeLineAmount(quantity: Decimal, unitPrice: Decimal, method: RoundingMethod, unconfirmed = false): number`
  - `computeSalesLineAmount(quantity: Decimal, unitPrice: Decimal, surchargeUnitPrice: number, method: RoundingMethod): number`
  - `applySales(document: SalesDocument): void`（C# と同じく書き換える）。`applyPurchase` は計画 2
  - `SettlementPrintMergeService` の全公開メソッド（`unitPriceFromTotals(quantity: Decimal, amount: number): number` は `roundQuotient(Decimal.fromInt(amount), quantity, RoundHalfUp)`。C# の 0 数量の扱いはソースどおり）
  - `models/settlement-print-document.ts`: C# `SettlementPrintDocument.cs` の全型

- [ ] **Step 1: 失敗するテストを書く** — `DocumentAmountServiceTests`（store を使わない 5 件）・`SettlementPrintMergeTests`（8 件）を移植。加えて:

```ts
it("line_amount_with_many_fraction_digits", () => {
  // 1.5 × 0.333333 = 0.4999995
  expect(computeLineAmount(Decimal.parse("1.5000"), Decimal.parse("0.333333"), RoundingMethod.RoundHalfUp)).toBe(0);
  expect(computeLineAmount(Decimal.parse("1.5000"), Decimal.parse("0.333334"), RoundingMethod.RoundHalfUp)).toBe(1);
  expect(computeLineAmount(Decimal.parse("-1.5000"), Decimal.parse("0.333334"), RoundingMethod.Floor)).toBe(-1);
});
```

- [ ] **Step 2: 失敗を確かめる** — Run: `pnpm vitest run src/domain/services` / Expected: FAIL
- [ ] **Step 3: 実装する**
- [ ] **Step 4: 通ることを確かめる** — Run: 同上 / Expected: PASS
- [ ] **Step 5: `node scripts/verify.mjs` → コミットできる状態と報告する**

---

### Task 5: 業務ルール（マスタ・伝票・配達・登録番号・印影・期間）

**Files:**
- Create（すべて `.test.ts` 付き。`invoice-registration` は C# にテストがないので、`isValidNumber`・`normalize`・`fromDigits` に C# のソースどおりの値で 1 件ずつ足す）: `src/domain/services/{spec-rules,unit-price-service,document-number-rules,delivery-status-rules,invoice-registration,item-category-rules,seal-image-rules,dashboard-period-rules}.ts`

**Interfaces:**
- Consumes: Task 2 のエンティティ・`date-only.ts`・`NewId`
- Produces: 各 C# クラスの全公開メソッドを camelCase の関数で。C# から変わるところだけ:
  - `SpecRules.EnsureBaseSpec(itemId, specs)` → `ensureBaseSpec(itemId: string, specs: Spec[], newId: NewId): Spec`（`EnsureVisibleSpecIfUsesSpecs` も同じく `newId` を末尾に）
  - `DashboardPeriodRules.Resolve(period, today?)` → `resolve(period: DashboardPeriod, today: DateOnly): { from: DateOnly; to: DateOnly; label: string }`（`today` は必須）
  - `UnitPriceService.ResolvePurchase`／`ResolveSales` は `Decimal` を返す
  - `SealImageRules` の `ReadOnlySpan<byte>` は `Uint8Array`。`BuildObjectPath` の `{companyId:N}` は ID からハイフンを除いた小文字

- [ ] **Step 1: 失敗するテストを書く** — `SpecRulesTests`・`UnitPriceResolutionTests`・`DeliveryStatusRulesTests`・`ItemCategoryRulesTests`・`DashboardPeriodRulesTests` の store を使わない全件。`DocumentNumberingTests` は store を使わない 5 行（InlineData）。`SealImageRules` は C# に直接のテストがない（`SettlementPrintSealTests` は全件 store を使うので計画 2）。`normalizeSizeMm`・`isPng`／`isJpeg`・`buildObjectPath`・`buildLogoObjectPath` に、C# のソースの定数どおりの値で 1 件ずつテストを足す
- [ ] **Step 2: 失敗を確かめる** — Run: `pnpm vitest run src/domain/services` / Expected: FAIL
- [ ] **Step 3: 実装する**
- [ ] **Step 4: 通ることを確かめる** — Run: 同上 / Expected: PASS
- [ ] **Step 5: `node scripts/verify.mjs` → コミットできる状態と報告する**

---

### Task 6: 表示と入力（Formatting・`DocumentTotalsDisplay`）

**Files:**
- Create（`.test.ts` 付き）: `src/domain/formatting/{decimal-input-parsing,document-line-detail-display,item-spec-display,list-order}.ts`、`src/domain/services/document-totals-display.ts`

**Interfaces:**
- Consumes: `Decimal`（`formatMaxFraction`）、Task 5 の `hidesDisplayName`
- Produces:
  - `tryParseDecimalInput(text: string | null | undefined): Decimal | null` — C# の `TryParse(text, culture, out value)` を ja-JP 固定で。入力途中・解析できないものは `null`（C# の false）。C# の `NumberStyles.Number` と同じく前後の空白・先頭の符号・`,` 区切り・`.` 小数点を受ける
  - `DocumentLineDetailDisplay`・`ItemSpecDisplay`・`ListOrder`・`DocumentTotalsDisplay` の全公開メソッドを camelCase の関数で。数量の `"0.###"` は `formatMaxFraction(3)`、`N0` は `Intl.NumberFormat("ja-JP")`
  - `ListOrder` は `IOrderedEnumerable` の代わりに新しい配列を返す（元の配列は並べ替えない）。`ThenBy(name, CurrentCulture)` は `Intl.Collator("ja-JP").compare`

- [ ] **Step 1: 失敗するテストを書く** — `DecimalInputParsingTests`（InlineData 11 行）・`DocumentLineDetailDisplayTests`（10 件）・`DocumentTotalsDisplayTests`（10 件）を移植。加えて `tryParseDecimalInput("１２") === null`（全角数字は C# でも false）、`tryParseDecimalInput(" 1,000.5 ")?.toString() === "1000.5"`
- [ ] **Step 2: 失敗を確かめる** — Run: `pnpm vitest run src/domain/formatting src/domain/services/document-totals-display.test.ts` / Expected: FAIL
- [ ] **Step 3: 実装する**
- [ ] **Step 4: 通ることを確かめる** — Run: 同上 / Expected: PASS
- [ ] **Step 5: `node scripts/verify.mjs` → コミットできる状態と報告する**

---

### Task 7: 移植の台帳と件数

**Files:**
- Create: `.superpowers/sdd/2026-12-04-domain-port-1/progress.md`
- Modify: `docs/superpowers/specs/2026-12-03-farmflow-web-architecture-design.md`（§8 の「187 件」）

- [ ] **Step 1: 台帳を作る** — C# のテストクラスごとに「C# の件数（Fact＋InlineData 行）／この計画で移植した件数／計画 2 に回した件数（store）／担当段階に回した件数（UseCases・Printing）」の表。合計が C# の総数（Fact 305＋InlineData 44 行。数え直して確かめる）と一致すること
- [ ] **Step 2: 設計書 §8 を直す** — 「187 件」を、数え直した総数と内訳（domain・server・印刷）に置き換える
- [ ] **Step 3: `node scripts/verify.mjs` → コミットできる状態と報告する**
