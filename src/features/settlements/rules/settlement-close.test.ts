import { describe, expect, it } from "vitest";

import { Decimal } from "@/core/decimal";
import { needsRenumber } from "@/core/document-number";
import type { TaxMode } from "@/core/document-amounts";
import type { RoundingMethod } from "@/core/money-rounding";
import { NON_TAXABLE_TAX_CATEGORY_ID, REDUCED_TAX_CATEGORY_ID } from "@/core/tax-categories";

import {
  closeAmounts,
  closeSettlement,
  computeBucketAmounts,
  deriveCashProgress,
  deriveSettlementState,
  formatUnitNumber,
  needsStatusResetWarning,
  type CloseInput,
  type RoundingRuleRow,
  type TaxCategoryRates,
} from "./settlement-close";

const d = Decimal.parse;
const NON = NON_TAXABLE_TAX_CATEGORY_ID;
const RED = REDUCED_TAX_CATEGORY_ID;
const STD = "12121212-1212-1212-1212-121212121203";

// legacy の TestCatalog と同じ種: 非課税 0%・軽減 8%・標準 10%（2019-10-01 から）、端数は請求・支払とも 2000-01-01 から切捨
const catalog = (standardRates: TaxCategoryRates["rates"] = []): TaxCategoryRates[] => [
  { id: NON, name: "非課税", isZeroRate: true, rates: [] },
  { id: RED, name: "軽減税率", isZeroRate: false, rates: [{ effectiveFrom: "2019-10-01", ratePercent: "8" }] },
  {
    id: STD,
    name: "標準税率",
    isZeroRate: false,
    rates: [{ effectiveFrom: "2019-10-01", ratePercent: "10" }, ...standardRates],
  },
];
const floorRules: RoundingRuleRow[] = [
  { target: "receivable", effectiveFrom: "2000-01-01", method: "floor" },
  { target: "payable", effectiveFrom: "2000-01-01", method: "floor" },
];
const rule = (target: "receivable" | "payable", method: RoundingMethod, effectiveFrom: string): RoundingRuleRow => ({
  target,
  effectiveFrom,
  method,
});

type Line = CloseInput["documents"][number]["lines"][number];
const line = (lineAmount: number | null, taxCategoryId = STD, unitPriceTaxMode: TaxMode = "exclusive"): Line => ({
  taxCategoryId,
  unitPriceTaxMode,
  lineAmount,
});
const doc = (date: string, ...lines: Line[]) => ({ date, lines });
const adj = (sign: "add" | "subtract", amount: number, unitPriceTaxMode: TaxMode, taxCategoryId = STD) => ({
  taxCategoryId,
  unitPriceTaxMode,
  sign,
  amount,
});

const input = (over: Partial<CloseInput>): CloseInput => ({
  side: "receivable",
  issueDate: "2026-08-01",
  roundingRules: floorRules,
  taxCategories: catalog(),
  documents: [],
  adjustments: [],
  allocations: [],
  offsets: [],
  carryovers: [],
  hasBeenFullySettled: false,
  ...over,
});

describe("SettlementTaxServiceTests", () => {
  it("税は発行日でなく取引日の率で、後から足した率は効かない（Clearing_tax_uses_transaction_date_rate_not_issue_date）", () => {
    const base = { issueDate: "2026-08-31", documents: [doc("2026-08-01", line(1000))] };
    const before = closeSettlement(input(base));
    expect(before.amounts.taxTotal).toBe(100);
    const after = closeSettlement(
      input({ ...base, taxCategories: catalog([{ effectiveFrom: "2026-08-02", ratePercent: "99" }]) }),
    );
    expect(after.amounts.taxTotal).toBe(100);
    expect(after.amounts.clearingAmount).toBe(before.amounts.clearingAmount);
  });

  it("同じ税率区分でも取引日の率が違えば別のバケット（Clearing_tax_splits_same_tax_category_by_transaction_date_rate）", () => {
    const r = closeSettlement(
      input({
        issueDate: "2026-08-20",
        taxCategories: catalog([
          { effectiveFrom: "2026-01-01", ratePercent: "8" },
          { effectiveFrom: "2026-08-01", ratePercent: "10" },
        ]),
        documents: [doc("2026-07-31", line(1000)), doc("2026-08-01", line(1000))],
      }),
    );
    expect(r.amounts.taxTotal).toBe(180);
    expect(r.amounts.clearingAmount).toBe(2180);
    expect(r.taxBuckets).toHaveLength(2);
    expect(
      r.taxBuckets.some(
        (b) => b.ratePercent.eq(d("8")) && b.taxExcluded === 1000 && b.taxAmount === 80 && b.taxIncluded === 1080,
      ),
    ).toBe(true);
    expect(
      r.taxBuckets.some(
        (b) => b.ratePercent.eq(d("10")) && b.taxExcluded === 1000 && b.taxAmount === 100 && b.taxIncluded === 1100,
      ),
    ).toBe(true);
  });

  it("外税だけなら税抜×率と同じ（Exclusive_only_clearing_matches_legacy_tax_excluded_formula）", () => {
    const r = closeSettlement(input({ documents: [doc("2026-08-01", line(1000))] }));
    expect(r.amounts.documentsTotal).toBe(1000);
    expect(r.amounts.taxTotal).toBe(100);
    expect(r.amounts.clearingAmount).toBe(1100);
    expect(r.taxBuckets).toHaveLength(1);
    expect(r.taxBuckets[0]).toMatchObject({ taxExcluded: 1000, taxAmount: 100, taxIncluded: 1100 });
  });

  it("内税は税込から税を抜き出す（Inclusive_clearing_extracts_tax_from_tax_included_amounts）", () => {
    const r = closeSettlement(input({ documents: [doc("2026-08-01", line(1100, STD, "inclusive"))] }));
    expect(r.amounts.documentsTotal).toBe(1000);
    expect(r.amounts.taxTotal).toBe(100);
    expect(r.amounts.clearingAmount).toBe(1100);
    expect(r.taxBuckets).toHaveLength(1);
    expect(r.taxBuckets[0]).toMatchObject({ taxExcluded: 1000, taxAmount: 100, taxIncluded: 1100 });
  });

  it("外税と内税は同じ率のバケットにまとまる（Mixed_exclusive_and_inclusive_clearing_unifies_into_one_rate_bucket）", () => {
    const r = closeSettlement(
      input({ documents: [doc("2026-08-01", line(1000)), doc("2026-08-01", line(1100, STD, "inclusive"))] }),
    );
    expect(r.amounts.documentsTotal).toBe(2000);
    expect(r.amounts.taxTotal).toBe(200);
    expect(r.amounts.clearingAmount).toBe(2200);
    expect(r.taxBuckets).toHaveLength(1);
    expect(r.taxBuckets[0]).toMatchObject({ taxExcluded: 2000, taxAmount: 200, taxIncluded: 2200 });
  });

  it("外税 6 と内税 5 の支払は端数を 1 回だけ切り捨てる（Mixed_fractional_amounts_round_tax_once_per_rate_bucket）", () => {
    // 税込 = 5 + 6×1.1 = 11.6 → 税込 11、税 Floor(11.6×10/110)=1、税抜 10
    const r = closeSettlement(
      input({
        side: "payable",
        roundingRules: [...floorRules, rule("payable", "floor", "2026-01-01")],
        documents: [doc("2026-08-01", line(6)), doc("2026-08-01", line(5, STD, "inclusive"))],
      }),
    );
    expect(r.amounts.taxTotal).toBe(1);
    expect(r.amounts.clearingAmount).toBe(11);
    expect(r.amounts.documentsTotal).toBe(10);
    expect(r.taxBuckets).toHaveLength(1);
    expect(r.taxBuckets[0]).toMatchObject({ taxExcluded: 10, taxAmount: 1, taxIncluded: 11 });
  });

  it("請求の切上（Receivable_clearing_tax_uses_ceiling）", () => {
    const r = closeSettlement(
      input({
        roundingRules: [...floorRules, rule("receivable", "ceiling", "2026-01-01")],
        documents: [doc("2026-08-01", line(1001))],
      }),
    );
    expect(r.amounts.documentsTotal).toBe(1001);
    expect(r.amounts.taxTotal).toBe(101);
    expect(r.amounts.clearingAmount).toBe(1102);
    expect(r.taxBuckets).toHaveLength(1);
    expect(r.taxBuckets[0].taxAmount).toBe(101);
  });

  it("支払の切捨（Payable_clearing_tax_uses_floor）", () => {
    const r = closeSettlement(input({ side: "payable", documents: [doc("2026-08-01", line(1001))] }));
    expect(r.amounts.documentsTotal).toBe(1001);
    expect(r.amounts.taxTotal).toBe(100);
    expect(r.amounts.clearingAmount).toBe(1101);
    expect(r.taxBuckets).toHaveLength(1);
    expect(r.taxBuckets[0].taxAmount).toBe(100);
  });

  it("外税の端数は税抜の合計で 1 回（Exclusive_fractional_tax_rounds_once_from_tax_excluded_total）", () => {
    // 明細ごとだと Floor(1.5)+Floor(1.5)=2、バケットは Floor(3.0)=3
    const r = closeSettlement(input({ documents: [doc("2026-08-01", line(15)), doc("2026-08-01", line(15))] }));
    expect(r.amounts.taxTotal).toBe(3);
  });

  it("軽減 8% だけのバケット（Reduced_8_percent_only_bucket）", () => {
    const r = closeSettlement(input({ documents: [doc("2026-08-01", line(1000, RED))] }));
    expect(r.taxBuckets).toHaveLength(1);
    expect(r.taxBuckets[0].ratePercent.eq(d("8"))).toBe(true);
    expect(r.taxBuckets[0].taxAmount).toBe(80);
    expect(r.taxBuckets[0].taxIncluded).toBe(1080);
  });

  it("8% と 10% は別々に丸める（Mixed_8_and_10_percent_buckets_round_independently）", () => {
    const r = closeSettlement(
      input({
        roundingRules: [...floorRules, rule("receivable", "floor", "2026-01-01")],
        documents: [doc("2026-08-01", line(1001, RED)), doc("2026-08-01", line(1001, STD))],
      }),
    );
    expect(r.taxBuckets).toHaveLength(2);
    expect(r.taxBuckets.some((b) => b.ratePercent.eq(d("8")) && b.taxAmount === 80)).toBe(true);
    expect(r.taxBuckets.some((b) => b.ratePercent.eq(d("10")) && b.taxAmount === 100)).toBe(true);
    expect(r.amounts.taxTotal).toBe(180);
  });

  it("外税を途中で丸めてから内税と足さない（Mixed_premature_exclusive_round_differs_from_unified_bucket）", () => {
    // 正しい: 税込 11.6 → Floor(11.6×10/110)=1。途中で丸めると 0+0=0
    const r = closeSettlement(
      input({
        side: "payable",
        roundingRules: [...floorRules, rule("payable", "floor", "2026-01-01")],
        documents: [doc("2026-08-01", line(6)), doc("2026-08-01", line(5, STD, "inclusive"))],
      }),
    );
    expect(r.amounts.taxTotal).toBe(1);
  });

  it("端数処理は発行日の歴代を使う（Clearing_uses_issue_date_rounding_history_not_current）", () => {
    const r = closeSettlement(
      input({
        issueDate: "2026-08-15",
        roundingRules: [
          ...floorRules,
          rule("receivable", "floor", "2026-01-01"),
          rule("receivable", "ceiling", "2026-09-01"),
        ],
        documents: [doc("2026-08-01", line(1001))],
      }),
    );
    expect(r.amounts.taxTotal).toBe(100);
  });

  it("四捨五入（Receivable_clearing_tax_uses_round_half_up_when_configured）", () => {
    // 8000.4 → 8000
    const r = closeSettlement(
      input({
        roundingRules: [...floorRules, rule("receivable", "round_half_up", "2026-01-01")],
        documents: [doc("2026-08-01", line(100005, RED))],
      }),
    );
    expect(r.amounts.taxTotal).toBe(8000);
  });

  it("バケットの税の合計は税額合計、税込の合計は清算額（ApplyDerivedAmounts_writes_tax_buckets_snapshot_on_unit）", () => {
    const r = closeSettlement(input({ documents: [doc("2026-08-01", line(1000))] }));
    expect(r.taxBuckets.length).toBeGreaterThan(0);
    expect(r.taxBuckets.reduce((s, b) => s + b.taxAmount, 0)).toBe(r.amounts.taxTotal);
    expect(r.taxBuckets.reduce((s, b) => s + b.taxIncluded, 0)).toBe(r.amounts.clearingAmount);
  });

  it("発行日以前に切上を足すと締め直しの税が変わる（Print_assembler_keeps_snapshot_tax_when_rounding_master_changes の純関数の部分）", () => {
    const base = { documents: [doc("2026-08-01", line(1001))] };
    expect(closeSettlement(input(base)).amounts.taxTotal).toBe(100);
    const live = closeSettlement(
      input({ ...base, roundingRules: [...floorRules, rule("receivable", "ceiling", "2026-08-01")] }),
    );
    expect(live.amounts.taxTotal).toBe(101);
  });

  it("内税の調整行は同じ率のバケットに入る（Inclusive_adjustment_line_joins_the_same_rate_bucket）", () => {
    const r = closeSettlement(
      input({ documents: [doc("2026-08-01", line(1000))], adjustments: [adj("add", 1100, "inclusive")] }),
    );
    expect(r.amounts.documentsTotal).toBe(1000);
    expect(r.amounts.adjustmentsTotal).toBe(1000);
    expect(r.amounts.taxTotal).toBe(200);
    expect(r.amounts.clearingAmount).toBe(2200);
    expect(r.taxBuckets).toHaveLength(1);
    expect(r.taxBuckets[0]).toMatchObject({ taxExcluded: 2000, taxAmount: 200, taxIncluded: 2200 });
  });

  it("内税の調整行だけでも税を抜き出す（Inclusive_only_adjustment_extracts_tax_without_documents）", () => {
    const r = closeSettlement(input({ adjustments: [adj("add", 1100, "inclusive")] }));
    expect(r.amounts.documentsTotal).toBe(0);
    expect(r.amounts.adjustmentsTotal).toBe(1000);
    expect(r.amounts.taxTotal).toBe(100);
    expect(r.amounts.clearingAmount).toBe(1100);
  });

  it("減算の内税の調整行が外税の取引と混ざる（Subtract_inclusive_adjustment_mixes_into_exclusive_documents）", () => {
    const r = closeSettlement(
      input({ documents: [doc("2026-08-01", line(2000))], adjustments: [adj("subtract", 1100, "inclusive")] }),
    );
    expect(r.amounts.documentsTotal).toBe(2000);
    expect(r.amounts.adjustmentsTotal).toBe(-1000);
    expect(r.amounts.taxTotal).toBe(100);
    expect(r.amounts.clearingAmount).toBe(1100);
    expect(r.taxBuckets).toHaveLength(1);
    expect(r.taxBuckets[0]).toMatchObject({ taxExcluded: 1000, taxAmount: 100, taxIncluded: 1100 });
  });

  it("支払の未確定の行は除く（Payable_clearing_skips_weight_unconfirmed_lines）", () => {
    const r = closeSettlement(
      input({ side: "payable", documents: [doc("2026-08-01", line(1000)), doc("2026-08-01", line(null))] }),
    );
    expect(r.amounts.documentsTotal).toBe(1000);
    expect(r.amounts.taxTotal).toBe(100);
    expect(r.amounts.clearingAmount).toBe(1100);
    expect(r.amounts.amountUnconfirmed).toBe(true);
  });

  it("非課税は外税・内税とも税 0（Zero_rate_bucket_has_no_tax_for_exclusive_and_inclusive）", () => {
    const r = closeSettlement(
      input({ documents: [doc("2026-08-01", line(1000, NON)), doc("2026-08-01", line(200, NON, "inclusive"))] }),
    );
    expect(r.amounts.taxTotal).toBe(0);
    expect(r.amounts.clearingAmount).toBe(1200);
    expect(r.amounts.documentsTotal).toBe(1200);
    expect(r.taxBuckets).toHaveLength(1);
    expect(r.taxBuckets[0].ratePercent.eq(d("0"))).toBe(true);
    expect(r.taxBuckets[0]).toMatchObject({ taxExcluded: 1200, taxAmount: 0, taxIncluded: 1200 });
  });

  it("0 に丸まるバケットの金額は +0（Web 版のみ bucket_amounts_rounding_to_zero_are_positive_zero）", () => {
    // 内税 +1 と外税 -1 → n = 100 - 108 = -8。丸めると 0 だが符号は負。C# の int に -0 は無い
    const b = computeBucketAmounts(-1, 1, d("8"), "round_half_up");
    expect(Object.is(b.taxAmount, 0)).toBe(true);
    expect(Object.is(b.taxIncluded, 0)).toBe(true);
    expect(Object.is(b.taxExcluded, 0)).toBe(true);
  });
});

describe("SettlementBalanceTests", () => {
  it("対象額 = 清算額 − 相殺 + 繰越（Target_amount_is_clearing_minus_offset_plus_carryover）", () => {
    const r = closeSettlement(
      input({
        documents: [doc("2026-08-01", line(10000, NON))],
        offsets: [{ latestAmount: 2000 }],
        carryovers: [{ amount: 500, direction: "in" }],
      }),
    );
    expect(r.amounts).toMatchObject({
      clearingAmount: 10000,
      offsetAmount: 2000,
      carryoverAmount: 500,
      targetAmount: 8500,
    });
    expect(r.state.difference).toBe(8500);
    expect(r.state.cashProgress).toBe("unpaid");
  });

  it("払い出した繰越は対象額から引く", () => {
    const r = closeSettlement(
      input({ documents: [doc("2026-08-01", line(10000, NON))], carryovers: [{ amount: 500, direction: "out" }] }),
    );
    expect(r.amounts.carryoverAmount).toBe(-500);
    expect(r.amounts.targetAmount).toBe(9500);
  });

  it("未確定の支払は旗が立っていても未決済で、確定して入出金が無ければ未決済のまま（Unconfirmed_payable_stays_unpaid_after_weight_confirmed_without_cash）", () => {
    const polluted = closeSettlement(
      input({ side: "payable", documents: [doc("2026-08-01", line(null, NON))], hasBeenFullySettled: true }),
    );
    expect(polluted.amounts.amountUnconfirmed).toBe(true);
    expect(polluted.state.cashProgress).toBe("unpaid");
    expect(polluted.state.hasBeenFullySettled).toBe(false);

    const confirmed = closeSettlement(
      input({ side: "payable", documents: [doc("2026-08-01", line(3200))], hasBeenFullySettled: false }),
    );
    expect(confirmed.amounts.amountUnconfirmed).toBe(false);
    expect(confirmed.amounts.targetAmount).toBe(3520);
    expect(confirmed.state.cashProgress).toBe("unpaid");
    expect(confirmed.state.needsSettlement).toBe(false);
  });

  it.each([
    [0, 0, false, false, "paid"],
    [0, 0, false, true, "unpaid"],
    [1000, 0, false, true, "unpaid"],
    [1000, 500, false, true, "partial"],
    [1000, 0, false, false, "unpaid"],
    [1000, 1000, false, false, "paid"],
  ] as const)(
    "DeriveCashProgress_respects_amount_unconfirmed(%s, %s, %s, %s) → %s",
    (target, cash, settled, unconfirmed, expected) => {
      expect(deriveCashProgress(target, cash, settled, unconfirmed)).toBe(expected);
    },
  );

  it("deriveSettlementState は closeSettlement の state と同じ", () => {
    for (const [side, line_, allocations, hasBeenFullySettled] of [
      ["receivable", line(1000, NON), [{ amount: 400 }], true],
      ["payable", line(null, NON), [{ amount: 100 }], false],
    ] as const) {
      const r = closeSettlement(
        input({ side, documents: [doc("2026-08-01", line_)], allocations: [...allocations], hasBeenFullySettled }),
      );
      expect(
        deriveSettlementState({
          targetAmount: r.amounts.targetAmount,
          amountUnconfirmed: r.amounts.amountUnconfirmed,
          allocations,
          hasBeenFullySettled,
        }),
      ).toEqual(r.state);
    }
  });

  it("取引が無ければ決済済みになり旗が立つ", () => {
    const r = closeSettlement(input({}));
    expect(r.state.cashProgress).toBe("paid");
    expect(r.state.hasBeenFullySettled).toBe(true);
    expect(r.state.needsSettlement).toBe(false);
  });

  it("旗が立ったまま取引を足すと要精算（WinUI の結果に合わせる）", () => {
    const r = closeSettlement(input({ documents: [doc("2026-08-01", line(1000))], hasBeenFullySettled: true }));
    expect(r.state.cashProgress).toBe("unpaid");
    expect(r.state.needsSettlement).toBe(true);
  });

  it("未確定で充当があれば一部決済で、交付を未交付に戻す", () => {
    const r = closeSettlement(
      input({ side: "payable", documents: [doc("2026-08-01", line(null))], allocations: [{ amount: 100 }] }),
    );
    expect(r.state.cashProgress).toBe("partial");
    expect(r.state.resetsDelivery).toBe(true);
  });
});

describe("税率バケットの並び", () => {
  it("率の降順（10 → 8 → 0）", () => {
    const r = closeSettlement(
      input({
        documents: [doc("2026-08-01", line(100, NON), line(100, RED), line(100, STD))],
      }),
    );
    expect(r.taxBuckets.map((b) => b.ratePercent.toKey())).toEqual(["10", "8", "0"]);
    expect(r.taxBuckets.map((b) => b.name)).toEqual(["標準税率", "軽減税率", "非課税"]);
  });

  it("同じ率は名前の序数順（WinUI の StringComparer.Ordinal。ja の照合なら a が先）", () => {
    const A = "aaaaaaaa-0000-4000-8000-0000000000a1";
    const B = "aaaaaaaa-0000-4000-8000-0000000000b1";
    const rates = [{ effectiveFrom: "2019-10-01", ratePercent: "10" }];
    const r = closeSettlement(
      input({
        taxCategories: [
          { id: A, name: "a", isZeroRate: false, rates },
          { id: B, name: "B", isZeroRate: false, rates },
        ],
        documents: [doc("2026-08-01", line(100, A), line(100, B))],
      }),
    );
    expect(r.taxBuckets.map((b) => b.name)).toEqual(["B", "a"]);
  });
});

describe("番号", () => {
  it("INV／PAY + 年月 + 3 桁", () => {
    expect(formatUnitNumber("receivable", "2026-08-15", 1)).toBe("INV-202608-001");
    expect(formatUnitNumber("payable", "2026-09-01", 12)).toBe("PAY-202609-012");
  });

  it("core の付け直しの判定が INV／PAY にも効く", () => {
    expect(needsRenumber("INV-202608-001", "2026-09-15")).toBe(true);
    expect(needsRenumber("INV-202608-001", "2026-08-31")).toBe(false);
  });
});

describe("要精算の確認（needsStatusResetWarning）", () => {
  const w = (
    side: "receivable" | "payable",
    deliveryStatus: "undelivered" | "delivered" | "needs_redelivery",
    cashProgress: "unpaid" | "partial" | "paid",
    hasCashOrOffset = false,
  ) => needsStatusResetWarning({ side, deliveryStatus, cashProgress, hasCashOrOffset });

  it("請求は交付済・再交付必要で出す", () => {
    expect(w("receivable", "delivered", "unpaid")).toBe(true);
    expect(w("receivable", "needs_redelivery", "unpaid")).toBe(true);
  });
  it("支払は交付済でも未決済なら出さず、決済済みなら出す", () => {
    expect(w("payable", "delivered", "unpaid")).toBe(false);
    expect(w("payable", "undelivered", "paid")).toBe(true);
  });
  it("入出金・相殺があればどちらも出す", () => {
    expect(w("receivable", "undelivered", "unpaid", true)).toBe(true);
    expect(w("payable", "undelivered", "unpaid", true)).toBe(true);
  });
  it("請求で未交付・未決済・入出金なしなら出さない", () => {
    expect(w("receivable", "undelivered", "unpaid")).toBe(false);
  });
});

describe("closeAmounts", () => {
  it("相殺額 = 相殺の合計、繰越額 = 受入 − 払出、対象額 = 清算額 − 相殺 + 繰越", () => {
    expect(
      closeAmounts({
        clearingAmount: 10000,
        offsets: [{ latestAmount: 2500 }, { latestAmount: 1000 }],
        carryovers: [
          { amount: 500, direction: "in" },
          { amount: 200, direction: "out" },
        ],
      }),
    ).toEqual({ offsetAmount: 3500, carryoverAmount: 300, targetAmount: 6800 });
  });

  it("相殺も繰越も無ければ対象額 = 清算額", () => {
    expect(closeAmounts({ clearingAmount: 10000, offsets: [], carryovers: [] })).toEqual({
      offsetAmount: 0,
      carryoverAmount: 0,
      targetAmount: 10000,
    });
  });
});
