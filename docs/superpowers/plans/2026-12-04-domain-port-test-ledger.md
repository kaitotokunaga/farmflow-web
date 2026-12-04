# domain 移植の台帳（計画 1 の完了時点）

WinUI 版 `FarmFlow.Domain.Tests` の全テストが、どの段階で TypeScript に移るかの一覧。計画 2（store と store に頼るサービス）はこの表の「計画 2」列を残りとして進める。

## 数え方

- C# の件数 = `[Fact]` の数 + `InlineData(` の行数（`[Theory]` は行数で数える）。`*Tests.cs` 36 ファイルすべて。数え直した実数は Fact 305・InlineData 44 行で、合計 349（目安どおり）。
- 移植済み = `src/domain/**/*.test.ts` のうち、`describe` が C# のクラス名、`it` が C# のメソッド名のもの（`it.each` は行ごと）。C# にない名前（Web 版のみ）は含めず、右端の列に別に数える。`it.todo` は移植済みに含めない。
- 計画 2 = `TestCatalog.Create()`／store を使うもの、store を使わなくても計画 2 のサービス・ReadModels を呼ぶもの。
- 他段階 = UseCase テスト（server 段階）、`SettlementPrint*`（印刷段階）。
- 各行で「移植済み + 計画 2 + 他段階 = C# の件数」が成り立つ。

## 件数

| C# のテストクラス | C# | 移植済み | 計画 2 | 他段階 | Web 版のみ | 備考 |
|---|---|---|---|---|---|---|
| BackupUseCase | 3 | 0 | 0 | 3 | 0 |  |
| CashDisplayAndNotification | 15 | 0 | 15 | 0 | 0 | store 7 件＋ToCashDisplayStatus の 8 行（SettlementBalanceService 側） |
| DashboardCashService | 5 | 0 | 5 | 0 | 0 |  |
| DashboardPeriodRules | 1 | 1 | 0 | 0 | 0 |  |
| DecimalInputParsing | 11 | 11 | 0 | 0 | 4（it.each の 2 行＋it 2 件） | TS 15 行のうち移植 11、Web 版のみ 4 |
| DeliveryStatusRules | 8 | 8 | 0 | 0 | 0 |  |
| DocumentAmountService | 9 | 5 | 4 | 0 | 0 | ApplyPurchase 系 4 件は計画 2 |
| DocumentLineDetailDisplay | 10 | 10 | 0 | 0 | 0 |  |
| DocumentNumbering | 19 | 5 | 14 | 0 | 0 | store を使う 14 件は計画 2 |
| DocumentQuery | 3 | 0 | 3 | 0 | 0 |  |
| DocumentTotalsDisplay | 10 | 10 | 0 | 0 | 1 |  |
| HarvestDocumentUseCase | 3 | 0 | 0 | 3 | 0 |  |
| InventoryBalance | 6 | 0 | 6 | 0 | 0 |  |
| InventoryChangeLog | 2 | 0 | 2 | 0 | 0 |  |
| ItemCategoryRules | 2 | 2 | 0 | 0 | 0 |  |
| MasterCatalogUseCase | 2 | 0 | 0 | 2 | 0 |  |
| MoneyRoundingHistory | 3 | 3 | 0 | 0 | 0 |  |
| MoneyRounding | 7 | 7 | 0 | 0 | 0 |  |
| OperationalWorkingSet | 1 | 0 | 1 | 0 | 0 |  |
| PartnerActivityService | 12 | 0 | 12 | 0 | 0 |  |
| PresenceService | 2 | 0 | 2 | 0 | 0 |  |
| PurchaseDocumentUseCase | 2 | 0 | 0 | 2 | 0 |  |
| PurchaseWeightService | 10 | 0 | 10 | 0 | 0 | store 9 件＋Weight_settlement_without_strict_inbound_copies_gross_to_inbound |
| SalesDocumentUseCase | 4 | 0 | 0 | 4 | 0 |  |
| SettlementAutoCreate | 11 | 0 | 11 | 0 | 0 |  |
| SettlementBalance | 54 | 0 | 54 | 0 | 0 | store 48 件＋DeriveCashProgress の 6 行 |
| SettlementPrintAssembler | 21 | 0 | 21 | 0 | 0 |  |
| SettlementPrintHtml | 18 | 0 | 0 | 18 | 0 | 印刷段階 |
| SettlementPrintMerge | 8 | 8 | 0 | 0 | 0 |  |
| SettlementPrintSeal | 9 | 0 | 9 | 0 | 0 | store 8 件＋`Settlement_unit_defaults_seal_choice_to_round`（store 不要なのに計画 1 で拾い漏れ。`SettlementUnit.sealChoice` の既定値は実装済みなので、計画 2 の冒頭で 1 件足せばよい） |
| SettlementPrintTaxDisplay | 10 | 0 | 0 | 10 | 0 | SettlementPrintText（FarmFlowPrinting）を呼ぶ。印刷段階に置いた |
| SettlementPrintText | 25 | 0 | 0 | 25 | 0 | 印刷段階 |
| SettlementQuery | 5 | 0 | 5 | 0 | 0 |  |
| SettlementTaxService | 21 | 0 | 21 | 0 | 0 |  |
| SettlementTransferDueDate | 7 | 4 | 1 | 2 | 1 | HTML 2 件は it.todo（印刷段階）。Assembler の 1 件は計画 2 |
| SpecRules | 7 | 5 | 2 | 0 | 0 | DisplayTitle（ReadModels が要る）と UpsertItem（store）の 2 件が計画 2。describe は 2 ファイルに分かれる |
| UnitPriceResolution | 3 | 2 | 1 | 0 | 0 | 例外履歴の 1 件は store |
| **合計** | **349** | **81** | **199** | **69** | | |

内訳（合計 349）: 移植済み 81、計画 2 が 199、他段階 69（server の UseCase 14、印刷 55 = Html 18・Text 25・TaxDisplay 10・TransferDueDate の HTML `it.todo` 2）。

## 行が合わない・拾い漏れ

- 合わない行はない。ただし次の 1 件は計画 1 で拾い漏れた（コードは直していない）。
  - `SettlementPrintSealTests.Settlement_unit_defaults_seal_choice_to_round`（1 件）。store を使わないので計画 1 の対象だった。計画 2 の冒頭で 1 件足す。
- 判断を入れた分類（要確認ならここ）:
  - `SettlementPrintTaxDisplayTests` 10 件は、C# 側が `FarmFlowPrinting.SettlementPrintText` を呼ぶので印刷段階に置いた（指示では Html・Text のみ明記）。うち `Resolve_mode_*`・`Header_and_base_amount_follow_mode` の 4 件は HTML を使わないので、計画 2 で先に移すのも可。
  - `CashDisplayAndNotificationTests.Cash_display_prefers_needs_settlement_then_carryover`（8 行）と `SettlementBalanceTests.DeriveCashProgress_respects_amount_unconfirmed`（6 行）は store を使わないが、呼ぶ先の `SettlementBalanceService` が計画 2 なので計画 2 に置いた。

## Web 版のみのテスト（C# にないので移植済みに数えない）

`decimal.test.ts` 13、`date-only.test.ts` 4、`formatting/decimal-input-parsing.test.ts` 4、`formatting/item-spec-display.test.ts`（`ItemSpecDisplay`）3、`formatting/list-order.test.ts` 2、`services/invoice-registration.test.ts` 3、`services/seal-image-rules.test.ts` 4、`services/money-rounding.test.ts`（Web 版のみ）4、`services/document-amount-service.test.ts`（Web 版のみ）1、`services/document-totals-display.test.ts` 1、`entities/settlement-transfer-due-date.test.ts` 1、`strings.test.ts` 5。合計 45。

## 計画 2 への申し送り

- `createPartner` の `createdAt` は `UtcNow` の既定値を持たない。呼ぶ側が渡す。
- `normalizeTransferDueDate(unit, today)`: 今日の日付を引数で受ける（C# の `DateTime.Today` の代わり）。
- `resolveTaxRatePercent` には直接のテストがない。`SettlementTaxService`・`SettlementPrintAssembler` のテストで確かめる。
- `DocumentAmountService.applyPurchase` は未移植（計画 2）。
- `tryParseDecimalInput` は `"12.-"`・`"5 -"` を拒むが、.NET は受ける。差は保留（要判断）。
- `NotificationCenterService` の数量 N0 は Decimal 用の N0 書式が要る（未実装）。
- C# の `int` の `/` は切り捨て（0 方向）。TS では `Math.trunc` を使う。
- `DateTime` → `Date` はミリ秒精度（timestamptz はマイクロ秒）。比較に使うなら server で注意。
- Decimal を集計キー・重複除去に使うときは `toKey()`（10 と 10.00 を同じキーにする）。
