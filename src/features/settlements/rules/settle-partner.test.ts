import { describe, expect, it } from "vitest";

import type { DateOnly } from "@/core/primitives";

import {
  NEW_CASH_ENTRY,
  noRemainingMessage,
  parseSettleQuery,
  planSettlementCash,
  planSettlementConfirm,
  planSettlementOffsets,
  previewSettlement,
  SettlePartnerInput,
  settleCashRowText,
  settleDoneText,
  settleOffsetRowText,
  settlePreviewText,
  type SettleUnit,
} from "./settle-partner";

const d = (s: string) => s as DateOnly;
const u = (id: string, issueDate: string, unitNumber: string, room: number): SettleUnit => ({
  id,
  issueDate: d(issueDate),
  unitNumber,
  room,
});
const src = (id: string, entryDate: string, unallocated: number) => ({
  id,
  entryDate: d(entryDate),
  createdAt: `${entryDate}T00:00:00.000Z`,
  unallocated,
});

// 4c-1 の R1・R2・P1
const R1 = u("R1", "2026-07-31", "R-0008", 3500);
const R2 = u("R2", "2026-08-31", "R-0012", 11500);
const P1 = u("P1", "2026-08-15", "P-0031", 6000);

describe("planSettlementOffsets・previewSettlement（設計 §7.5 の 4c）", () => {
  it("4c-1: 請求の古い順 × 支払の古い順、余地の min", () => {
    const i = { receivables: [R2, R1], payables: [P1], linked: [] };
    expect(planSettlementOffsets(i)).toEqual([
      { receivableId: "R1", payableId: "P1", amount: 3500 },
      { receivableId: "R2", payableId: "P1", amount: 2500 },
    ]);
    const p = previewSettlement(i);
    expect(p.remaining).toEqual({ receivable: 9000, payable: 0 });
    expect(p.cashSide).toBe("receivable");
    expect(p.defaultAmount).toBe(9000);
  });

  it("4c-3: 請求 2,000・支払 4,000 → 相殺 2,000、出金の側 2,000", () => {
    const i = {
      receivables: [u("R", "2026-07-01", "R-0001", 2000)],
      payables: [u("P", "2026-07-01", "P-0001", 4000)],
      linked: [],
    };
    expect(planSettlementOffsets(i)).toEqual([{ receivableId: "R", payableId: "P", amount: 2000 }]);
    const p = previewSettlement(i);
    expect(p.cashSide).toBe("payable");
    expect(p.defaultAmount).toBe(2000);
  });

  it("発行日が同じなら番号の Ordinal（R-10 が R-9 より先）", () => {
    const i = {
      receivables: [u("R9", "2026-07-31", "R-9", 1000), u("R10", "2026-07-31", "R-10", 1000)],
      payables: [u("P", "2026-07-31", "P-0001", 1500)],
      linked: [],
    };
    expect(planSettlementOffsets(i)).toEqual([
      { receivableId: "R10", payableId: "P", amount: 1000 },
      { receivableId: "R9", payableId: "P", amount: 500 },
    ]);
  });

  it("支払も古い順（新しい順で渡しても古いほうから相殺）", () => {
    expect(
      planSettlementOffsets({
        receivables: [u("R", "2026-07-01", "R-0001", 1500)],
        payables: [u("P2", "2026-08-01", "P-0002", 1000), u("P1", "2026-07-15", "P-0001", 1000)],
        linked: [],
      }),
    ).toEqual([
      { receivableId: "R", payableId: "P1", amount: 1000 },
      { receivableId: "R", payableId: "P2", amount: 500 },
    ]);
  });

  it("4c-6（Review Focus 4）: 余地 2,000 × 3,000 → 2,000、残り payable 1,000", () => {
    const r = u("R1", "2026-07-31", "R-0001", 2000);
    const p = u("P1", "2026-08-10", "P-0001", 3000);
    const i = { receivables: [r], payables: [p], linked: [] };
    expect(planSettlementOffsets(i)).toEqual([{ receivableId: "R1", payableId: "P1", amount: 2000 }]);
    expect(previewSettlement(i).remaining).toEqual({ receivable: 0, payable: 1000 });
  });

  it("既に結んでいる組は 2 本目を作らない。余地 0 の請求は組を作らない", () => {
    const r = u("R", "2026-07-31", "R-0001", 2000);
    const p = u("P", "2026-08-10", "P-0001", 3000);
    expect(
      planSettlementOffsets({ receivables: [r], payables: [p], linked: [{ receivableId: "R", payableId: "P" }] }),
    ).toEqual([]);
    expect(
      planSettlementOffsets({ receivables: [u("R0", "2026-07-01", "R-0000", 0), r], payables: [p], linked: [] }),
    ).toEqual([{ receivableId: "R", payableId: "P", amount: 2000 }]);
  });

  it("古い列の見込み: 結んだ組を飛ばして次の支払へ、現金の側は残りの差の符号", () => {
    const i = {
      receivables: [u("R", "2026-07-01", "R-0001", 5000)],
      payables: [u("P1", "2026-07-02", "P-0001", 4000), u("P2", "2026-07-03", "P-0002", 3000)],
      linked: [{ receivableId: "R", payableId: "P1" }],
    };
    const p = previewSettlement(i);
    expect(p.offsets).toEqual([{ receivableId: "R", payableId: "P2", amount: 3000 }]);
    expect(p.remaining).toEqual({ receivable: 2000, payable: 4000 });
    expect(p.cashSide).toBe("payable");
    expect(p.defaultAmount).toBe(2000);
  });

  it("残りが釣り合えば現金の側は null", () => {
    const p = previewSettlement({
      receivables: [u("R", "2026-07-01", "R-0001", 1000)],
      payables: [u("P", "2026-07-01", "P-0001", 1000)],
      linked: [],
    });
    expect(p.cashSide).toBeNull();
    expect(p.defaultAmount).toBe(0);
  });
});

describe("planSettlementCash（設計 §7.5 の 4c）", () => {
  const cu = (id: string, issueDate: string, unitNumber: string, difference: number) => ({
    id,
    issueDate: d(issueDate),
    unitNumber,
    difference,
  });
  const C1 = cu("R1", "2026-07-31", "R-0008", 3500);
  const C2 = cu("R2", "2026-08-31", "R-0012", 11500);

  it("4c-1: 相殺の後 R1 の差額 0・R2 の差額 9,000 → R2 に直接 9,000", () => {
    expect(
      planSettlementCash({
        units: [cu("R1", "2026-07-31", "R-0008", 0), cu("R2", "2026-08-31", "R-0012", 9000)],
        amount: 9000,
        entryDate: d("2026-12-16"),
        sources: [],
        balance: 0,
      }),
    ).toEqual({ direct: { unitId: "R2", amount: 9000 }, applied: [], rest: 0 });
  });

  it("4c-3: 相殺の後 P の差額 2,000 に出金 2,000 → P に直接 2,000", () => {
    expect(
      planSettlementCash({
        units: [cu("P", "2026-07-01", "P-0001", 2000)],
        amount: 2000,
        entryDate: d("2026-12-16"),
        sources: [],
        balance: 0,
      }),
    ).toEqual({ direct: { unitId: "P", amount: 2000 }, applied: [], rest: 0 });
  });

  it("4c-2: R1 へ 3,500、R2 へ 前からの 1,000 → 今回の余り 8,500", () => {
    expect(
      planSettlementCash({
        units: [C2, C1],
        amount: 12000,
        entryDate: d("2026-12-16"),
        sources: [src("U", "2026-08-01", 1000)],
        balance: 1000,
      }),
    ).toEqual({
      direct: { unitId: "R1", amount: 3500 },
      applied: [
        {
          unitId: "R2",
          allocations: [
            { cashEntryId: "U", amount: 1000 },
            { cashEntryId: NEW_CASH_ENTRY, amount: 8500 },
          ],
        },
      ],
      rest: 0,
    });
  });

  it("4c-4（Review Focus 2）: 入金日より新しい U2 は使わない", () => {
    expect(
      planSettlementCash({
        units: [C1, C2],
        amount: 5000,
        entryDate: d("2026-10-31"),
        sources: [src("U1", "2026-08-01", 1000), src("U2", "2026-11-20", 2000)],
        balance: 3000,
      }),
    ).toEqual({
      direct: { unitId: "R1", amount: 3500 },
      applied: [
        {
          unitId: "R2",
          allocations: [
            { cashEntryId: "U1", amount: 1000 },
            { cashEntryId: NEW_CASH_ENTRY, amount: 1500 },
          ],
        },
      ],
      rest: 0,
    });
  });

  it("4c-5: 1 件目に前からの未充当は充てない", () => {
    expect(
      planSettlementCash({
        units: [C1, C2],
        amount: 2000,
        entryDate: d("2026-12-16"),
        sources: [src("U1", "2026-08-01", 1000)],
        balance: 1000,
      }),
    ).toEqual({
      direct: { unitId: "R1", amount: 2000 },
      applied: [{ unitId: "R2", allocations: [{ cashEntryId: "U1", amount: 1000 }] }],
      rest: 0,
    });
  });

  it("余りは今回の入金の未充当。差額 > 0 の件が無ければ direct null", () => {
    expect(
      planSettlementCash({ units: [C1], amount: 5000, entryDate: d("2026-12-16"), sources: [], balance: 0 }),
    ).toEqual({ direct: { unitId: "R1", amount: 3500 }, applied: [], rest: 1500 });
    expect(
      planSettlementCash({
        units: [cu("R0", "2026-07-01", "R-0000", 0)],
        amount: 3000,
        entryDate: d("2026-12-16"),
        sources: [],
        balance: 0,
      }),
    ).toEqual({ direct: null, applied: [], rest: 3000 });
  });

  it("上限: 取引先の未充当（未リンクの返金で 400）を超えて充てない", () => {
    expect(
      planSettlementCash({
        units: [C1, C2],
        amount: 3500,
        entryDate: d("2026-12-16"),
        sources: [src("U1", "2026-08-01", 1000)],
        balance: 400,
      }).applied,
    ).toEqual([{ unitId: "R2", allocations: [{ cashEntryId: "U1", amount: 400 }] }]);
  });

  it("同じ入金日: 今回の入金はその日の中で最後。原資が尽きた件は出ない", () => {
    const r = planSettlementCash({
      units: [
        cu("R1", "2026-07-01", "R-0001", 1000),
        cu("R2", "2026-07-02", "R-0002", 5000),
        cu("R3", "2026-07-03", "R-0003", 2000),
      ],
      amount: 3000,
      entryDate: d("2026-12-16"),
      sources: [{ id: "U", entryDate: d("2026-12-16"), createdAt: "2026-12-16T23:59:59.999Z", unallocated: 500 }],
      balance: 500,
    });
    expect(r.direct).toEqual({ unitId: "R1", amount: 1000 });
    expect(r.applied).toEqual([
      {
        unitId: "R2",
        allocations: [
          { cashEntryId: "U", amount: 500 },
          { cashEntryId: NEW_CASH_ENTRY, amount: 2000 },
        ],
      },
    ]);
    expect(r.rest).toBe(0);
  });
});

describe("planSettlementConfirm（確認の行）", () => {
  const cu = (id: string, issueDate: string, unitNumber: string, difference: number) => ({
    id,
    issueDate: d(issueDate),
    unitNumber,
    difference,
  });
  const C1 = cu("R1", "2026-07-31", "R-0008", 3500);
  const C2 = cu("R2", "2026-08-31", "R-0012", 11500);
  const CP1 = cu("P1", "2026-08-15", "P-0031", 6000);
  const none = { sources: [], balance: 0 };
  const base = { payables: [], offsets: [], entryDate: d("2026-12-16"), sources: { receivable: none, payable: none } };

  it("4c-2: 08-01 の未充当 1,000、入金 12,000 → R1 に 3,500、R2 に 9,500（うち前からの未充当 1,000）", () => {
    expect(
      planSettlementConfirm({
        ...base,
        receivables: [C1, C2],
        cashSide: "receivable",
        amount: 12000,
        sources: { receivable: { sources: [src("U", "2026-08-01", 1000)], balance: 1000 }, payable: none },
      }),
    ).toEqual({
      offsets: [],
      cash: [
        { unitNumber: "R-0008", amount: 3500, fromBalance: 0 },
        { unitNumber: "R-0012", amount: 9500, fromBalance: 1000 },
      ],
    });
  });

  it("4c-5: 未充当 U1 1,000、入金 2,000 → R1 に 2,000、R2 に 1,000（うち前からの未充当 1,000）", () => {
    expect(
      planSettlementConfirm({
        ...base,
        receivables: [C1, C2],
        cashSide: "receivable",
        amount: 2000,
        sources: { receivable: { sources: [src("U1", "2026-08-01", 1000)], balance: 1000 }, payable: none },
      }).cash,
    ).toEqual([
      { unitNumber: "R-0008", amount: 2000, fromBalance: 0 },
      { unitNumber: "R-0012", amount: 1000, fromBalance: 1000 },
    ]);
  });

  it("4c-1: 相殺の行 2 つ（R1×P1 3,500・R2×P1 2,500）と、相殺を引いた R2 に 9,000", () => {
    expect(
      planSettlementConfirm({
        ...base,
        receivables: [C1, C2],
        payables: [CP1],
        offsets: planSettlementOffsets({ receivables: [R1, R2], payables: [P1], linked: [] }),
        cashSide: "receivable",
        amount: 9000,
      }),
    ).toEqual({
      offsets: [
        { receivableNumber: "R-0008", payableNumber: "P-0031", amount: 3500 },
        { receivableNumber: "R-0012", payableNumber: "P-0031", amount: 2500 },
      ],
      cash: [{ unitNumber: "R-0012", amount: 9000, fromBalance: 0 }],
    });
  });

  it("額 0 → 現金の行は無い（側があっても無くても）", () => {
    const i = {
      ...base,
      receivables: [C1],
      payables: [CP1],
      offsets: [{ receivableId: "R1", payableId: "P1", amount: 3500 }],
    };
    const rows = { offsets: [{ receivableNumber: "R-0008", payableNumber: "P-0031", amount: 3500 }], cash: [] };
    expect(planSettlementConfirm({ ...i, cashSide: "payable", amount: 0 })).toEqual(rows);
    expect(planSettlementConfirm({ ...i, cashSide: null, amount: 0 })).toEqual(rows);
  });
});

describe("SettlePartnerInput", () => {
  const A = "11111111-1111-4111-8111-111111111111";
  const B = "22222222-2222-4222-8222-222222222222";
  const base = {
    partnerId: A,
    receivables: [{ id: B, version: 1 }],
    payables: [],
    amount: 0,
    cashSide: null,
    entryDate: "2026-12-16",
    memo: null,
  };
  const message = (o: object) => SettlePartnerInput.safeParse({ ...base, ...o }).error?.issues.map((i) => i.message);

  it("額 0・cashSide null は valid。memo は空白なら null", () => {
    expect(SettlePartnerInput.safeParse(base).success).toBe(true);
    expect(SettlePartnerInput.parse({ ...base, memo: "  " }).memo).toBeNull();
    expect(SettlePartnerInput.parse({ ...base, memo: " 月末 " }).memo).toBe("月末");
  });

  it("誤りは 1 つだけ", () => {
    expect(message({ receivables: [], payables: [] })).toEqual(["精算する請求／支払を選んでください。"]);
    expect(message({ payables: [{ id: B, version: 1 }] })).toEqual(["同じ請求／支払が 2 回選ばれています。"]);
    expect(message({ amount: -1 })).toEqual(["金額は0以上で入力してください。"]);
    expect(message({ amount: 1.5 })).toEqual(["金額は0以上で入力してください。"]);
    expect(message({ amount: NaN })).toEqual(["金額は0以上で入力してください。"]);
    expect(message({ amount: 2147483648, cashSide: "receivable" })).toEqual(["金額が大きすぎます。"]);
    expect(SettlePartnerInput.safeParse({ ...base, amount: 2147483647, cashSide: "receivable" }).success).toBe(true);
    expect(message({ amount: 100 })).toEqual(["入金か出金かが決まっていません。"]);
    expect(SettlePartnerInput.safeParse({ ...base, amount: 100, cashSide: "receivable" }).success).toBe(true);
    expect(message({ entryDate: "" })).toEqual(["日付を入力してください。"]);
  });
});

describe("文言", () => {
  it("見込み・行・完了", () => {
    expect(settlePreviewText({ offsetTotal: 6000, remaining: 9000, cashSide: "receivable" })).toBe(
      "相殺 6,000 円 → 残り 9,000 円（受取）",
    );
    expect(settlePreviewText({ offsetTotal: 6000, remaining: 9000, cashSide: "payable" })).toBe(
      "相殺 6,000 円 → 残り 9,000 円（支払）",
    );
    expect(settlePreviewText({ offsetTotal: 2000, remaining: 0, cashSide: null })).toBe("相殺 2,000 円 → 残り 0 円");
    expect(noRemainingMessage("payable")).toBe("出金する残額がありません。");
    expect(noRemainingMessage("receivable")).toBe("入金する残額がありません。");
    expect(settleOffsetRowText({ receivableNumber: "R-0008", payableNumber: "P-0031", amount: 3500 })).toBe(
      "R-0008 × P-0031  3,500 円",
    );
    expect(settleCashRowText("receivable", { unitNumber: "R-0012", amount: 9500, fromBalance: 1000 })).toBe(
      "R-0012 に入金 9,500 円（うち前からの未充当 1,000 円）",
    );
    expect(settleCashRowText("payable", { unitNumber: "P-0031", amount: 1000, fromBalance: 0 })).toBe(
      "P-0031 に出金 1,000 円",
    );
    const cash = { side: "receivable" as const, amount: 9000, appliedTotal: 9000 };
    expect(settleDoneText({ offsetCount: 2, offsetTotal: 6000, cash, overpay: null })).toBe(
      "相殺 2 件（6,000 円）、入金 9,000 円。",
    );
    expect(settleDoneText({ offsetCount: 1, offsetTotal: 2000, cash: null, overpay: null })).toBe(
      "相殺 1 件（2,000 円）。",
    );
    expect(settleDoneText({ offsetCount: 0, offsetTotal: 0, cash: { ...cash, amount: 12000 }, overpay: null })).toBe(
      "入金 12,000 円。",
    );
  });

  it("parseSettleQuery: partner が Id でなければ null", () => {
    const A = "11111111-1111-4111-8111-111111111111";
    expect(parseSettleQuery({ partner: "x" })).toEqual({ partnerId: null });
    expect(parseSettleQuery({})).toEqual({ partnerId: null });
    // 配列（?partner=a&partner=b）は Id でないので null
    expect(parseSettleQuery({ partner: [A, A] })).toEqual({ partnerId: null });
    expect(parseSettleQuery({ partner: A })).toEqual({ partnerId: A });
  });
});
