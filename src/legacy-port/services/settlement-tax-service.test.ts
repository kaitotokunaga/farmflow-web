// 責務: 請求／支払の税率別税額・清算額を固定する。WinUI 版 SettlementTaxServiceTests（FarmFlow.Domain.Tests/SettlementTaxServiceTests.cs）21 件の移植
import { describe, expect, it } from "vitest";
import { Decimal } from "@/core/decimal";
import {
  RoundingMethod,
  RoundingTarget,
  SettlementUnitKind,
  SettlementUnitLineSign,
  UnitPriceTaxMode,
} from "../enums/domain-enums";
import { createConsumptionTaxRate, createRoundingRule } from "../entities/masters";
import { createSettlementUnit, createSettlementUnitLine } from "../entities/inventory-and-settlements";
import { TestCatalog, purchase, sale, sequentialIds, standardLine } from "../testing/test-catalog";
import { WellKnownTaxCategories } from "../well-known-tax-categories";
import { isLineWeightUnconfirmedInStore } from "./purchase-weight-service";
import { round } from "./money-rounding";
import * as SettlementPrintAssembler from "./settlement-print-assembler";
import {
  computeAdjustmentsTaxExcluded,
  computeAdjustmentsTaxExcludedInStore,
  computeBucketAmounts,
  computeClearing,
} from "./settlement-tax-service";

const d = Decimal.parse;
const newId = sequentialIds("00000000-0000-4000-8000-5");
const WELL = WellKnownTaxCategories;

const saleOf = (date: string, number: string, price: number, tax: string, mode?: UnitPriceTaxMode, qty = "1") => {
  const s = sale(newId, date, TestCatalog.CustomerId, number, TestCatalog.PotatoSpecId, d(qty), price, price);
  s.lines[0].taxCategoryId = tax;
  if (mode !== undefined) s.lines[0].unitPriceTaxMode = mode;
  return s;
};
const unitOf = (kind: SettlementUnitKind, partnerId: string, issueDate: string, name: string, documentIds: string[]) =>
  createSettlementUnit({ id: newId(), kind, partnerId, issueDate, name, documentIds });
const receivable = (issueDate: string, name: string, ...ids: string[]) =>
  unitOf(SettlementUnitKind.Receivable, TestCatalog.CustomerId, issueDate, name, ids);
const payable = (issueDate: string, name: string, ...ids: string[]) =>
  unitOf(SettlementUnitKind.Payable, TestCatalog.SupplierId, issueDate, name, ids);
const rule = (target: RoundingTarget, method: RoundingMethod, from: string) =>
  createRoundingRule({ id: newId(), target, method, effectiveFrom: from });
const rate = (pct: string, from: string) =>
  createConsumptionTaxRate({ id: newId(), taxCategoryId: WELL.Standard, ratePercent: d(pct), effectiveFrom: from });
const pLine = (spec: string, price: number, tax: string, mode?: UnitPriceTaxMode) => {
  const l = standardLine(newId, spec, TestCatalog.SupplierId, d("1"), price, price);
  l.taxCategoryId = tax;
  if (mode !== undefined) l.unitPriceTaxMode = mode;
  return l;
};

describe("SettlementTaxServiceTests", () => {
  it("Clearing_tax_uses_transaction_date_rate_not_issue_date", () => {
    const store = TestCatalog.create();
    const s = saleOf("2026-08-01", "S-202608-001", 1000, WELL.Standard, undefined, "10");
    s.lines[0].unitPrice = d("100");
    store.upsertSales(s);
    const unit = receivable("2026-08-31", "税額基準日", s.id);
    store.upsertSettlementUnit(unit);

    const before = computeClearing(store, store.findSettlementUnit(unit.id)!);
    expect(before.taxAmountTotal).toBe(100);

    store.upsertTaxRate(rate("99", "2026-08-02"));

    const after = computeClearing(store, store.findSettlementUnit(unit.id)!);
    expect(after.taxAmountTotal).toBe(100);
    expect(after.clearingAmount).toBe(before.clearingAmount);
  });

  it("Clearing_tax_splits_same_tax_category_by_transaction_date_rate", () => {
    const store = TestCatalog.create();
    store.upsertTaxRate(rate("8", "2026-01-01"));
    store.upsertTaxRate(rate("10", "2026-08-01"));
    const saleBefore = saleOf("2026-07-31", "S-202607-001", 1000, WELL.Standard);
    store.upsertSales(saleBefore);
    const saleAfter = saleOf("2026-08-01", "S-202608-001", 1000, WELL.Standard);
    store.upsertSales(saleAfter);
    const unit = receivable("2026-08-20", "税率跨ぎ", saleBefore.id, saleAfter.id);
    store.upsertSettlementUnit(unit);

    const clearing = computeClearing(store, store.findSettlementUnit(unit.id)!);

    expect(clearing.taxAmountTotal).toBe(180);
    expect(clearing.clearingAmount).toBe(2180);
    expect(clearing.buckets.length).toBe(2);
    expect(
      clearing.buckets.some(
        (x) => x.ratePercent.eq(d("8")) && x.taxExcluded === 1000 && x.taxAmount === 80 && x.taxIncluded === 1080,
      ),
    ).toBe(true);
    expect(
      clearing.buckets.some(
        (x) => x.ratePercent.eq(d("10")) && x.taxExcluded === 1000 && x.taxAmount === 100 && x.taxIncluded === 1100,
      ),
    ).toBe(true);
  });

  it("Exclusive_only_clearing_matches_legacy_tax_excluded_formula", () => {
    // 外税のみ＝旧仕様（税抜合算→税率％→発行日端数→清算額＝税抜＋税額）と同等であること
    const store = TestCatalog.create();
    const s = saleOf("2026-08-01", "S-202608-legacy", 1000, WELL.Standard, UnitPriceTaxMode.Exclusive, "10");
    s.lines[0].unitPrice = d("100");
    store.upsertSales(s);
    const unit = receivable("2026-08-01", "外税回帰", s.id);
    store.upsertSettlementUnit(unit);

    const clearing = computeClearing(store, store.findSettlementUnit(unit.id)!);

    expect(clearing.documentsTaxExcluded).toBe(1000);
    expect(clearing.taxAmountTotal).toBe(100);
    expect(clearing.clearingAmount).toBe(1100);
    expect(clearing.buckets.length).toBe(1);
    const bucket = clearing.buckets[0];
    expect(bucket.taxExcluded).toBe(1000);
    expect(bucket.taxAmount).toBe(100);
    expect(bucket.taxIncluded).toBe(1100);
  });

  it("Inclusive_clearing_extracts_tax_from_tax_included_amounts", () => {
    const store = TestCatalog.create();
    const s = saleOf("2026-08-01", "S-202608-201", 1100, WELL.Standard, UnitPriceTaxMode.Inclusive);
    store.upsertSales(s);
    const unit = receivable("2026-08-01", "内税請求", s.id);
    store.upsertSettlementUnit(unit);

    const clearing = computeClearing(store, store.findSettlementUnit(unit.id)!);

    expect(clearing.documentsTaxExcluded).toBe(1000);
    expect(clearing.taxAmountTotal).toBe(100);
    expect(clearing.clearingAmount).toBe(1100);
    expect(clearing.buckets.length).toBe(1);
    const bucket = clearing.buckets[0];
    expect(bucket.taxIncluded).toBe(1100);
    expect(bucket.taxExcluded).toBe(1000);
    expect(bucket.taxAmount).toBe(100);
  });

  it("Mixed_exclusive_and_inclusive_clearing_unifies_into_one_rate_bucket", () => {
    const store = TestCatalog.create();
    const exclusive = saleOf("2026-08-01", "S-202608-301", 1000, WELL.Standard);
    const inclusive = saleOf("2026-08-01", "S-202608-302", 1100, WELL.Standard, UnitPriceTaxMode.Inclusive);
    store.upsertSales(exclusive);
    store.upsertSales(inclusive);
    const unit = receivable("2026-08-01", "混在請求", exclusive.id, inclusive.id);
    store.upsertSettlementUnit(unit);

    const clearing = computeClearing(store, store.findSettlementUnit(unit.id)!);

    expect(clearing.documentsTaxExcluded).toBe(2000);
    expect(clearing.taxAmountTotal).toBe(200);
    expect(clearing.clearingAmount).toBe(2200);
    expect(clearing.buckets.length).toBe(1);
    const bucket = clearing.buckets[0];
    expect(bucket.taxExcluded).toBe(2000);
    expect(bucket.taxAmount).toBe(200);
    expect(bucket.taxIncluded).toBe(2200);
  });

  it("Mixed_fractional_amounts_round_tax_once_per_rate_bucket", () => {
    // 旧仕様なら外税・内税で端数2回（0+0）だが、統合後は税込11.6→消費税1（切捨）
    const store = TestCatalog.create();
    store.upsertRoundingRule(rule(RoundingTarget.Payable, RoundingMethod.Floor, "2026-01-01"));
    const exclusive = purchase(
      newId,
      "2026-08-01",
      TestCatalog.SupplierId,
      "P-202608-mix-ex",
      pLine(TestCatalog.PotatoSpecId, 6, WELL.Standard),
    );
    const inclusive = purchase(
      newId,
      "2026-08-01",
      TestCatalog.SupplierId,
      "P-202608-mix-in",
      pLine(TestCatalog.PotatoSpecId, 5, WELL.Standard, UnitPriceTaxMode.Inclusive),
    );
    store.upsertPurchase(exclusive);
    store.upsertPurchase(inclusive);
    const unit = payable("2026-08-01", "混在端数1回", exclusive.id, inclusive.id);
    store.upsertSettlementUnit(unit);

    const clearing = computeClearing(store, store.findSettlementUnit(unit.id)!);
    // 税込 = 5 + 6×1.1 = 11.6 → 表示用税込 Floor(11.6)=11、税 Floor(11.6×10/110)=1、税抜=10
    expect(clearing.taxAmountTotal).toBe(1);
    expect(clearing.clearingAmount).toBe(11);
    expect(clearing.documentsTaxExcluded).toBe(10);
    expect(clearing.buckets.length).toBe(1);
    const bucket = clearing.buckets[0];
    expect(bucket.taxIncluded).toBe(11);
    expect(bucket.taxExcluded).toBe(10);
    expect(bucket.taxAmount).toBe(1);
  });

  it("Receivable_clearing_tax_uses_ceiling", () => {
    const store = TestCatalog.create();
    store.upsertRoundingRule(rule(RoundingTarget.Receivable, RoundingMethod.Ceiling, "2026-01-01"));
    const s = saleOf("2026-08-01", "S-202608-101", 1001, WELL.Standard);
    store.upsertSales(s);
    const unit = receivable("2026-08-01", "請求切上", s.id);
    store.upsertSettlementUnit(unit);

    const clearing = computeClearing(store, store.findSettlementUnit(unit.id)!);
    expect(clearing.documentsTaxExcluded).toBe(1001);
    expect(clearing.taxAmountTotal).toBe(101);
    expect(clearing.clearingAmount).toBe(1102);
    expect(clearing.buckets.length).toBe(1);
    expect(clearing.buckets[0].taxAmount).toBe(101);
  });

  it("Payable_clearing_tax_uses_floor", () => {
    const store = TestCatalog.create();
    const p = purchase(
      newId,
      "2026-08-01",
      TestCatalog.SupplierId,
      "P-202608-101",
      pLine(TestCatalog.PotatoSpecId, 1001, WELL.Standard),
    );
    store.upsertPurchase(p);
    const unit = payable("2026-08-01", "支払切捨", p.id);
    store.upsertSettlementUnit(unit);

    const clearing = computeClearing(store, store.findSettlementUnit(unit.id)!);
    expect(clearing.documentsTaxExcluded).toBe(1001);
    expect(clearing.taxAmountTotal).toBe(100);
    expect(clearing.clearingAmount).toBe(1101);
    expect(clearing.buckets.length).toBe(1);
    expect(clearing.buckets[0].taxAmount).toBe(100);
  });

  it("Exclusive_fractional_tax_rounds_once_from_tax_excluded_total", () => {
    // 税抜合計で1回端数。明細ごとだと Floor(1.5)+Floor(1.5)=2 だがバケットは Floor(3.0)=3
    const store = TestCatalog.create();
    const saleA = saleOf("2026-08-01", "S-202608-frac-a", 15, WELL.Standard);
    const saleB = saleOf("2026-08-01", "S-202608-frac-b", 15, WELL.Standard);
    store.upsertSales(saleA);
    store.upsertSales(saleB);
    const unit = receivable("2026-08-01", "外税端数1回", saleA.id, saleB.id);
    store.upsertSettlementUnit(unit);

    const clearing = computeClearing(store, store.findSettlementUnit(unit.id)!);
    expect(clearing.taxAmountTotal).toBe(3);
    const perLineWrong =
      round(d("15").mul(d("0.1")), RoundingMethod.Floor) + round(d("15").mul(d("0.1")), RoundingMethod.Floor);
    expect(perLineWrong).toBe(2);
    expect(clearing.taxAmountTotal).not.toBe(perLineWrong);
  });

  it("Reduced_8_percent_only_bucket", () => {
    const store = TestCatalog.create();
    const s = saleOf("2026-08-01", "S-202608-8pct", 1000, WELL.Reduced);
    store.upsertSales(s);
    const unit = receivable("2026-08-01", "軽減のみ", s.id);
    store.upsertSettlementUnit(unit);

    const clearing = computeClearing(store, store.findSettlementUnit(unit.id)!);
    expect(clearing.buckets.length).toBe(1);
    const bucket = clearing.buckets[0];
    expect(bucket.ratePercent.eq(d("8"))).toBe(true);
    expect(bucket.taxAmount).toBe(80);
    expect(bucket.taxIncluded).toBe(1080);
  });

  it("Mixed_8_and_10_percent_buckets_round_independently", () => {
    const store = TestCatalog.create();
    store.upsertRoundingRule(rule(RoundingTarget.Receivable, RoundingMethod.Floor, "2026-01-01"));
    const reduced = saleOf("2026-08-01", "S-202608-r", 1001, WELL.Reduced);
    const standard = saleOf("2026-08-01", "S-202608-s", 1001, WELL.Standard);
    store.upsertSales(reduced);
    store.upsertSales(standard);
    const unit = receivable("2026-08-01", "8と10", reduced.id, standard.id);
    store.upsertSettlementUnit(unit);

    const clearing = computeClearing(store, store.findSettlementUnit(unit.id)!);
    // 8%: Floor(1001*0.08)=80、10%: Floor(1001*0.1)=100。合算してからだと Floor(180.18)=180 で同じだがバケットは独立
    expect(clearing.buckets.length).toBe(2);
    expect(clearing.buckets.some((b) => b.ratePercent.eq(d("8")) && b.taxAmount === 80)).toBe(true);
    expect(clearing.buckets.some((b) => b.ratePercent.eq(d("10")) && b.taxAmount === 100)).toBe(true);
    expect(clearing.taxAmountTotal).toBe(180);
  });

  it("Mixed_premature_exclusive_round_differs_from_unified_bucket", () => {
    // 外税税額を途中丸めしてから内税と合算すると税額がずれる境界
    const store = TestCatalog.create();
    store.upsertRoundingRule(rule(RoundingTarget.Payable, RoundingMethod.Floor, "2026-01-01"));
    const exclusive = purchase(
      newId,
      "2026-08-01",
      TestCatalog.SupplierId,
      "P-mix-ex2",
      pLine(TestCatalog.PotatoSpecId, 6, WELL.Standard),
    );
    const inclusive = purchase(
      newId,
      "2026-08-01",
      TestCatalog.SupplierId,
      "P-mix-in2",
      pLine(TestCatalog.PotatoSpecId, 5, WELL.Standard, UnitPriceTaxMode.Inclusive),
    );
    store.upsertPurchase(exclusive);
    store.upsertPurchase(inclusive);
    const unit = payable("2026-08-01", "混在途中丸め差", exclusive.id, inclusive.id);
    store.upsertSettlementUnit(unit);

    const clearing = computeClearing(store, store.findSettlementUnit(unit.id)!);
    // 正しい: 税込11.6 → Floor(11.6*10/110)=1
    expect(clearing.taxAmountTotal).toBe(1);
    // 禁止: Floor(6*0.1)=0 + Floor(5*10/110)=0 → 0（5×10÷110 は 5/11 なので 0 と同じ。C# は decimal の 0.4545… を Floor）
    const prematureExclusive = round(d("6").mul(d("0.1")), RoundingMethod.Floor);
    const prematureInclusive = round(d("0.45454545454545454545454545"), RoundingMethod.Floor);
    expect(prematureExclusive + prematureInclusive).toBe(0);
    expect(clearing.taxAmountTotal).not.toBe(prematureExclusive + prematureInclusive);
  });

  it("Clearing_uses_issue_date_rounding_history_not_current", () => {
    const store = TestCatalog.create();
    store.upsertRoundingRule(rule(RoundingTarget.Receivable, RoundingMethod.Floor, "2026-01-01"));
    store.upsertRoundingRule(rule(RoundingTarget.Receivable, RoundingMethod.Ceiling, "2026-09-01"));
    const s = saleOf("2026-08-01", "S-202608-hist", 1001, WELL.Standard);
    store.upsertSales(s);
    const unit = receivable("2026-08-15", "発行日端数歴代", s.id);
    store.upsertSettlementUnit(unit);

    const clearing = computeClearing(store, store.findSettlementUnit(unit.id)!);
    // 発行日 8/15 → Floor。Ceiling なら 101
    expect(clearing.taxAmountTotal).toBe(100);
  });

  it("Receivable_clearing_tax_uses_round_half_up_when_configured", () => {
    const store = TestCatalog.create();
    store.upsertRoundingRule(rule(RoundingTarget.Receivable, RoundingMethod.RoundHalfUp, "2026-01-01"));
    const s = saleOf("2026-08-01", "S-202608-half", 100005, WELL.Reduced);
    store.upsertSales(s);
    const unit = receivable("2026-08-01", "四捨五入", s.id);
    store.upsertSettlementUnit(unit);

    const clearing = computeClearing(store, store.findSettlementUnit(unit.id)!);
    // 8000.4 → RoundHalfUp = 8000
    expect(clearing.taxAmountTotal).toBe(8000);
  });

  it("ApplyDerivedAmounts_writes_tax_buckets_snapshot_on_unit", () => {
    const store = TestCatalog.create();
    const s = saleOf("2026-08-01", "S-202608-snap", 1000, WELL.Standard);
    store.upsertSales(s);
    const unit = receivable("2026-08-01", "Snapshot書込", s.id);
    store.upsertSettlementUnit(unit);

    const saved = store.findSettlementUnit(unit.id)!;
    expect(saved.taxBuckets.length).toBeGreaterThan(0);
    expect(saved.taxBuckets.reduce((sum, b) => sum + b.taxAmount, 0)).toBe(saved.taxTotal);
    expect(saved.taxBuckets.reduce((sum, b) => sum + b.taxIncluded, 0)).toBe(saved.clearingAmount);
  });

  it("Print_assembler_keeps_snapshot_tax_when_rounding_master_changes", () => {
    const store = TestCatalog.create();
    const s = saleOf("2026-08-01", "S-202608-print-snap", 1001, WELL.Standard);
    store.upsertSales(s);
    const unit = receivable("2026-08-01", "印刷Snapshot不変", s.id);
    store.upsertSettlementUnit(unit);

    const saved = store.findSettlementUnit(unit.id)!;
    expect(saved.taxTotal).toBe(100);
    const beforePrint = SettlementPrintAssembler.build(store, saved, "2026-08-28");
    expect(beforePrint.taxTotal).toBe(100);

    // 発行日以前に切上を追加（ライブ再計算は変わるが Snapshot 印刷は不変）
    store.upsertRoundingRule(
      createRoundingRule({
        id: newId(),
        target: RoundingTarget.Receivable,
        method: RoundingMethod.Ceiling,
        effectiveFrom: "2026-08-01",
      }),
    );

    const live = computeClearing(store, saved);
    expect(live.taxAmountTotal).toBe(101);
    const afterPrint = SettlementPrintAssembler.build(store, saved, "2026-08-28");
    expect(afterPrint.taxTotal).toBe(100);
    expect(afterPrint.clearingAmount).toBe(beforePrint.clearingAmount);
    expect(afterPrint.taxBuckets.length).toBe(saved.taxBuckets.length);
  });

  it("Inclusive_adjustment_line_joins_the_same_rate_bucket", () => {
    const store = TestCatalog.create();
    const s = saleOf("2026-08-01", "S-202608-adj-ex", 1000, WELL.Standard);
    store.upsertSales(s);
    const unit = receivable("2026-08-01", "内税調整", s.id);
    unit.lines = [
      createSettlementUnitLine({
        name: "運賃",
        quantity: d("1"),
        unitPrice: d("1100"),
        amountExcludingTax: 1100,
        unitPriceTaxMode: UnitPriceTaxMode.Inclusive,
        sign: SettlementUnitLineSign.Add,
        taxCategoryId: WELL.Standard,
      }),
    ];

    const clearing = computeClearing(store, unit);

    expect(clearing.documentsTaxExcluded).toBe(1000);
    expect(clearing.adjustmentsTaxExcluded).toBe(1000);
    expect(clearing.taxAmountTotal).toBe(200);
    expect(clearing.clearingAmount).toBe(2200);
    expect(clearing.buckets.length).toBe(1);
    const bucket = clearing.buckets[0];
    expect(bucket.taxExcluded).toBe(2000);
    expect(bucket.taxAmount).toBe(200);
    expect(bucket.taxIncluded).toBe(2200);
  });

  it("Inclusive_only_adjustment_extracts_tax_without_documents", () => {
    const store = TestCatalog.create();
    const unit = receivable("2026-08-01", "調整のみ内税");
    unit.lines = [
      createSettlementUnitLine({
        name: "手数料",
        quantity: d("1"),
        unitPrice: d("1100"),
        amountExcludingTax: 1100,
        unitPriceTaxMode: UnitPriceTaxMode.Inclusive,
        sign: SettlementUnitLineSign.Add,
        taxCategoryId: WELL.Standard,
      }),
    ];

    const clearing = computeClearing(store, unit);

    expect(clearing.documentsTaxExcluded).toBe(0);
    expect(clearing.adjustmentsTaxExcluded).toBe(1000);
    expect(clearing.taxAmountTotal).toBe(100);
    expect(clearing.clearingAmount).toBe(1100);
    expect(computeAdjustmentsTaxExcludedInStore(store, unit)).toBe(1000);
    expect(() => computeAdjustmentsTaxExcluded(unit)).toThrow();
  });

  it("Subtract_inclusive_adjustment_mixes_into_exclusive_documents", () => {
    const store = TestCatalog.create();
    const s = saleOf("2026-08-01", "S-202608-adj-sub", 2000, WELL.Standard);
    store.upsertSales(s);
    const unit = receivable("2026-08-01", "減算内税", s.id);
    unit.lines = [
      createSettlementUnitLine({
        name: "値引き",
        quantity: d("1"),
        unitPrice: d("1100"),
        amountExcludingTax: 1100,
        unitPriceTaxMode: UnitPriceTaxMode.Inclusive,
        sign: SettlementUnitLineSign.Subtract,
        taxCategoryId: WELL.Standard,
      }),
    ];

    const clearing = computeClearing(store, unit);

    expect(clearing.documentsTaxExcluded).toBe(2000);
    expect(clearing.adjustmentsTaxExcluded).toBe(-1000);
    expect(clearing.taxAmountTotal).toBe(100);
    expect(clearing.clearingAmount).toBe(1100);
    expect(clearing.buckets.length).toBe(1);
    const bucket = clearing.buckets[0];
    expect(bucket.taxExcluded).toBe(1000);
    expect(bucket.taxAmount).toBe(100);
    expect(bucket.taxIncluded).toBe(1100);
  });

  it("Payable_clearing_skips_weight_unconfirmed_lines", () => {
    const store = TestCatalog.create();
    const confirmedDoc = purchase(
      newId,
      "2026-08-01",
      TestCatalog.SupplierId,
      "P-202608-conf",
      pLine(TestCatalog.PotatoSpecId, 1000, WELL.Standard),
    );
    const unconfirmed = standardLine(newId, TestCatalog.WeightSpecId, TestCatalog.SupplierId, d("0"), 100, 10000);
    unconfirmed.taxCategoryId = WELL.Standard;
    unconfirmed.grossQuantity = d("40");
    unconfirmed.inboundQuantity = d("40");
    const unconfirmedDoc = purchase(newId, "2026-08-01", TestCatalog.SupplierId, "P-202608-unc", unconfirmed);
    store.upsertPurchase(confirmedDoc);
    store.upsertPurchase(unconfirmedDoc);
    const unit = payable("2026-08-01", "未確定除外", confirmedDoc.id, unconfirmedDoc.id);

    expect(isLineWeightUnconfirmedInStore(store, unconfirmed)).toBe(true);
    const clearing = computeClearing(store, unit);

    expect(clearing.documentsTaxExcluded).toBe(1000);
    expect(clearing.taxAmountTotal).toBe(100);
    expect(clearing.clearingAmount).toBe(1100);
    // 未確定行の税抜 10,000 を算入すると消費税は 1,100
    expect(clearing.taxAmountTotal).not.toBe(1100);
  });

  it("Zero_rate_bucket_has_no_tax_for_exclusive_and_inclusive", () => {
    const store = TestCatalog.create();
    const exclusive = saleOf("2026-08-01", "S-202608-zero-ex", 1000, WELL.NonTaxable);
    const inclusive = saleOf("2026-08-01", "S-202608-zero-in", 200, WELL.NonTaxable, UnitPriceTaxMode.Inclusive);
    store.upsertSales(exclusive);
    store.upsertSales(inclusive);
    const unit = receivable("2026-08-01", "非課税混在", exclusive.id, inclusive.id);

    const clearing = computeClearing(store, unit);

    expect(clearing.taxAmountTotal).toBe(0);
    expect(clearing.clearingAmount).toBe(1200);
    expect(clearing.documentsTaxExcluded).toBe(1200);
    expect(clearing.buckets.length).toBe(1);
    const bucket = clearing.buckets[0];
    expect(bucket.ratePercent.eq(d("0"))).toBe(true);
    expect(bucket.taxAmount).toBe(0);
    expect(bucket.taxIncluded).toBe(1200);
    expect(bucket.taxExcluded).toBe(1200);
  });

  describe("Web 版のみ", () => {
    it("bucket_amounts_rounding_to_zero_are_positive_zero", () => {
      // 同じ 8% のバケットに内税 +1 円と外税 -1 円 → n = 100 - 108 = -8。丸めると 0 だが符号は負。C# の int に -0 は無い
      const b = computeBucketAmounts(-1, 1, d("8"), RoundingMethod.RoundHalfUp);
      expect(Object.is(b.taxAmount, 0)).toBe(true);
      expect(Object.is(b.taxIncluded, 0)).toBe(true);
      expect(Object.is(b.taxExcluded, 0)).toBe(true);
    });
  });
});
