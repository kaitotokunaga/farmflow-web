import { describe, expect, it } from "vitest";

import {
  carryoverAccepted,
  carryoverBandText,
  carryoverCardText,
  carryoverDoneText,
  carryoverErrorCopy,
  carryoverRowText,
  carryoverSummaryLines,
  cashCarryoverApplied,
  compareCarryoverSources,
  ImportCarryoversInput,
  isCarryoverCandidate,
  type CarryoverLink,
  type CarryoverSourceUnit,
} from "./carryover";

const a = (o: {
  entryDate: string;
  allocationDate: string;
  amount: number;
  entryAmount?: number;
  entryCancelled?: boolean;
}) => ({
  entryAmount: 1000,
  entryCancelled: false,
  ...o,
});

describe("SettlementBalanceServiceTests", () => {
  it("Cash_carryover_applied_counts_only_later_allocations", () => {
    expect(
      cashCarryoverApplied([
        a({ entryDate: "2098-08-15", allocationDate: "2098-08-20", amount: 700, entryAmount: 1000 }),
        a({ entryDate: "2098-08-20", allocationDate: "2098-08-20", amount: 300, entryAmount: 500 }),
      ]),
    ).toBe(700);
  });

  it("Web 版のみ: 取り消した入金・負の入金の充当は数えない", () => {
    expect(
      cashCarryoverApplied([
        a({ entryDate: "2098-08-15", allocationDate: "2098-08-20", amount: 700, entryCancelled: true }),
        a({ entryDate: "2098-08-15", allocationDate: "2098-08-20", amount: 200, entryAmount: -500 }),
        a({ entryDate: "2098-08-15", allocationDate: "2098-08-20", amount: 100, entryAmount: 0 }),
      ]),
    ).toBe(0);
  });
});

const link = (id: string, from: string, to: string, amount: number, date = "2026-08-10"): CarryoverLink => ({
  id,
  fromUnitId: from,
  toUnitId: to,
  amount,
  date,
});
const numbers = (m: Record<string, string>) => (id: string) => m[id] ?? null;

describe("SettlementBalanceTests", () => {
  it("Compute_carryover_receive_lines_returns_source_numbers_and_amounts", () => {
    // 取り消した 500 は links に入れない
    const lines = carryoverSummaryLines(
      "NEW",
      [link("1", "OLD", "NEW", 1200)],
      numbers({ OLD: "R-OLD", NEW: "R-NEW" }),
    );
    expect(lines.receive).toEqual([{ label: "R-OLD からの繰越額", amount: 1200 }]);
  });

  it("Compute_carryover_payout_lines_returns_destination_numbers_and_amounts", () => {
    const lines = carryoverSummaryLines(
      "OLD",
      [link("1", "OLD", "NEW", 2300)],
      numbers({ OLD: "R-OLD", NEW: "R-NEW" }),
    );
    expect(lines.payout).toEqual([{ label: "R-NEW への繰越額", amount: 2300 }]);
  });

  it("Compute_carryover_receive_lines_support_multiple_sources", () => {
    const links = [link("2", "B", "D", 900, "2026-08-11"), link("1", "A", "D", 700, "2026-08-10")];
    expect(carryoverSummaryLines("D", links, numbers({ A: "R-A", B: "R-B" })).receive).toEqual([
      { label: "R-A からの繰越額", amount: 700 },
      { label: "R-B からの繰越額", amount: 900 },
    ]);
  });

  it("Web 版のみ: 同じ日の繰越は id の順", () => {
    const links = [link("b", "B", "D", 900), link("a", "A", "D", 700)];
    expect(carryoverSummaryLines("D", links, numbers({ A: "R-A", B: "R-B" })).receive.map((l) => l.amount)).toEqual([
      700, 900,
    ]);
  });

  it("Compute_carryover_payout_lines_support_multiple_destinations_and_ignore_cancelled", () => {
    // 取り消した 400 は links に入れない
    const links = [link("1", "S", "A", 1000, "2026-08-10"), link("2", "S", "B", 1500, "2026-08-11")];
    expect(carryoverSummaryLines("S", links, numbers({ A: "R-A", B: "R-B" })).payout).toEqual([
      { label: "R-A への繰越額", amount: 1000 },
      { label: "R-B への繰越額", amount: 1500 },
    ]);
  });

  it("Compute_carryover_accepted_returns_incoming_minus_outgoing", () => {
    expect(carryoverAccepted("P", [link("1", "A", "P", 3000), link("2", "P", "D", 1200)])).toBe(1800);
  });

  it("Compute_carryover_accepted_can_be_negative_when_outgoing_exceeds_incoming", () => {
    expect(carryoverAccepted("P", [link("1", "A", "P", 500), link("2", "P", "D", 1200)])).toBe(-700);
  });

  it("Compute_carryover_accepted_ignores_cancelled_and_non_carryover_entries", () => {
    expect(carryoverAccepted("U", [])).toBe(0);
  });

  it("Compute_carryover_receive_lines_uses_fallback_label_when_source_missing", () => {
    expect(carryoverSummaryLines("T", [link("1", "X", "T", 800)], numbers({ T: "R-T" })).receive).toEqual([
      { label: "— からの繰越額", amount: 800 },
    ]);
  });

  it("Compute_carryover_payout_lines_uses_fallback_label_when_destination_missing", () => {
    expect(carryoverSummaryLines("S", [link("1", "S", "X", 600)], numbers({ S: "R-S" })).payout).toEqual([
      { label: "— への繰越額", amount: 600 },
    ]);
  });

  it("Compute_carryover_lines_ignore_non_carryover_and_unrelated_entries", () => {
    // 関係ない請求（OTHER）には出ず、DST の受入は SRC だけ
    const links = [link("1", "SRC", "DST", 1400)];
    const n = numbers({ SRC: "R-SRC", DST: "R-DST", OTHER: "R-OTHER" });
    expect(carryoverSummaryLines("DST", links, n).receive).toEqual([{ label: "R-SRC からの繰越額", amount: 1400 }]);
    expect(carryoverSummaryLines("SRC", links, n).payout).toEqual([{ label: "R-DST への繰越額", amount: 1400 }]);
    expect(carryoverSummaryLines("OTHER", links, n)).toEqual({ receive: [], payout: [] });
  });

  const to = { id: "TO", side: "receivable", partnerId: "P1", issueDate: "2026-08-10" } as const;
  const src = (o: Partial<CarryoverSourceUnit> = {}): CarryoverSourceUnit => ({
    id: "SRC",
    side: "receivable",
    partnerId: "P1",
    issueDate: "2026-07-01",
    unitNumber: "R-1",
    voided: false,
    amountUnconfirmed: false,
    difference: 5000,
    ...o,
  });

  it("Carryover_source_requires_earlier_issue_and_no_outgoing", () => {
    expect(isCarryoverCandidate(to, src({ issueDate: "2026-08-10" }), [])).toBe(false);
    // 交付済かどうかは条件でない（入力に無い）
    expect(isCarryoverCandidate(to, src(), [])).toBe(true);
    expect(isCarryoverCandidate(to, src(), [link("1", "SRC", "OTHER", 100)])).toBe(false);
  });

  it("Carryover_rejects_circular_and_duplicate_outgoing", () => {
    const a = src({ id: "A", issueDate: "2026-06-01" });
    const b = src({ id: "B", issueDate: "2026-07-10" });
    const links = [link("1", "A", "B", 100)];
    expect(isCarryoverCandidate({ ...to, id: "A", issueDate: "2026-06-01" }, b, links)).toBe(false);
    expect(isCarryoverCandidate({ ...to, id: "B", issueDate: "2026-07-10" }, a, links)).toBe(false);
    // 先 B の発行日を元 A より前に直した形でも、A の帯から B は循環で止まる
    const b2 = src({ id: "B", issueDate: "2026-05-01" });
    expect(isCarryoverCandidate({ ...to, id: "A", issueDate: "2026-06-01" }, b2, links)).toBe(false);
  });

  it("Carryover_sources_are_positive_difference_only", () => {
    expect(isCarryoverCandidate(to, src({ difference: -10000 }), [])).toBe(false);
    expect(isCarryoverCandidate(to, src({ difference: 5000 }), [])).toBe(true);
    expect(isCarryoverCandidate(to, src({ difference: 0 }), [])).toBe(false);
  });

  it("Web 版のみ: 鎖の奥の祖先が先でも循環で止まる", () => {
    const links = [link("1", "TO", "M", 100), link("2", "M", "SRC", 100)];
    expect(isCarryoverCandidate(to, src(), links)).toBe(false);
  });

  it("Web 版のみ: 別の取引先・別の side・削除済み・自分自身は候補でない", () => {
    expect(isCarryoverCandidate(to, src({ partnerId: "P2" }), [])).toBe(false);
    expect(isCarryoverCandidate(to, src({ side: "payable" }), [])).toBe(false);
    expect(isCarryoverCandidate(to, src({ voided: true }), [])).toBe(false);
    expect(isCarryoverCandidate(to, src({ id: "TO", issueDate: "2026-07-01" }), [])).toBe(false);
  });

  it("Web 版のみ: 清算重量未確定の支払の元は候補でない（仮決定 42）", () => {
    const payTo = { ...to, side: "payable" } as const;
    expect(isCarryoverCandidate(payTo, src({ side: "payable", amountUnconfirmed: true }), [])).toBe(false);
    expect(isCarryoverCandidate(payTo, src({ side: "payable" }), [])).toBe(true);
  });

  it("Web 版のみ: 並びは発行日 → 番号（Ordinal。R-10 が R-9 より先）", () => {
    const a = { issueDate: "2026-07-01", unitNumber: "R-10" };
    const b = { issueDate: "2026-07-01", unitNumber: "R-9" };
    expect(compareCarryoverSources(a, b)).toBeLessThan(0);
    expect(compareCarryoverSources({ ...b, issueDate: "2026-06-30" }, a)).toBeLessThan(0);
    expect(compareCarryoverSources(a, a)).toBe(0);
  });
});

describe("繰越の文言", () => {
  it("帯・行・完了・誤り・カード", () => {
    expect(carryoverBandText("receivable", 2, 3500)).toBe(
      "同取引先に繰り越せる未入金が 2 件（合計 3,500 円）あります。全部取り込むと元の要精算が解消されます。",
    );
    expect(carryoverBandText("payable", 1, 100)).toContain("未出金が 1 件");
    expect(carryoverRowText("payable", { unitNumber: "P-0008", name: "○○農園 7月分支払", difference: 1200 })).toBe(
      "P-0008  ○○農園 7月分支払（未出金 1,200 円）",
    );
    expect(carryoverDoneText(3)).toBe("3 件を取り込みました。");
    expect(carryoverErrorCopy({ message: "x" })).toEqual({
      title: "繰越エラー",
      description: "x\n内容を確認して、もう一度操作してください。",
    });
    expect(
      carryoverCardText("receivable", {
        direction: "in",
        date: "2026-08-20",
        amount: 1200,
        counterpartNumber: "R-0008",
        counterpartName: "7月分",
      }),
    ).toEqual({ head: "2026/08/20  受入 · 未入金  1,200 円", party: "元: R-0008  7月分" });
    expect(
      carryoverCardText("payable", {
        direction: "out",
        date: "2026-08-21",
        amount: 50,
        counterpartNumber: "P-1",
        counterpartName: "n",
      }),
    ).toEqual({ head: "2026/08/21  送出 · 未出金  50 円", party: "先: P-1  n" });
  });
});

describe("ImportCarryoversInput", () => {
  const A = "11111111-1111-4111-8111-111111111111";
  const B = "22222222-2222-4222-8222-222222222222";
  const base = { unitId: A, side: "receivable", version: 1, fromUnitIds: [B] };
  it("1 件以上・重複なし", () => {
    expect(ImportCarryoversInput.parse(base).fromUnitIds).toEqual([B]);
    const empty = ImportCarryoversInput.safeParse({ ...base, fromUnitIds: [] });
    expect(empty.success).toBe(false);
    expect(empty.error?.issues[0].message).toBe("取り込む元を選んでください。");
    expect(ImportCarryoversInput.safeParse({ ...base, fromUnitIds: [B, B] }).success).toBe(false);
  });
});
