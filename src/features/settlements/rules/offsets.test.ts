import { describe, expect, it } from "vitest";

import {
  CancelOffsetInput,
  counterpartDetailHref,
  offsetCapacity,
  offsetDetailLines,
  offsetDialogCopy,
  offsetErrorCopy,
  offsetHeaderText,
  offsetRoom,
  offsetRowText,
  offsetSelectionTotals,
  planOffsetSelection,
  rebalanceOffsets,
  rebalanceOffsetsWithRounds,
  SelectOffsetsInput,
  type OffsetLink,
} from "./offsets";

describe("offsetCapacity", () => {
  it("清算額 + 繰越 − 充当累計を 0 で切る", () => {
    expect(offsetCapacity({ clearingAmount: 10000, carryover: 0, allocatedTotal: 8000 })).toBe(2000);
    expect(offsetCapacity({ clearingAmount: 10000, carryover: 500, allocatedTotal: 0 })).toBe(10500);
    expect(offsetCapacity({ clearingAmount: 10000, carryover: -500, allocatedTotal: 0 })).toBe(9500);
    expect(offsetCapacity({ clearingAmount: 1000, carryover: 0, allocatedTotal: 3000 })).toBe(0);
  });
});

describe("offsetRoom", () => {
  const offsets = [
    { counterpartId: "P31", amount: 2500 },
    { counterpartId: "P29", amount: 1000 },
  ];
  it("上限 − 相殺合計（除く相手の分は数えない）", () => {
    expect(offsetRoom({ capacity: 9000, offsets })).toBe(5500);
    expect(offsetRoom({ capacity: 9000, offsets, excludeCounterpartId: "P31" })).toBe(8000);
    expect(offsetRoom({ capacity: 1000, offsets: [{ counterpartId: "P1", amount: 3000 }] })).toBe(0);
  });
});

const link = (id: string, r: string, p: string, amount: number, date = "2026-08-01"): OffsetLink => ({
  id,
  receivableId: r,
  payableId: p,
  amount,
  date: date as OffsetLink["date"],
});
const caps = (o: Record<string, number>) => new Map(Object.entries(o));

describe("rebalanceOffsets", () => {
  it("同じ日は id の順: o1 が先に取る", () => {
    const r = rebalanceOffsets({
      capacity: caps({ R: 3000, P1: 4000, P2: 4000 }),
      offsets: [link("o1", "R", "P1", 4000), link("o2", "R", "P2", 1000)],
    });
    expect(r).toEqual([{ id: "o1", next: 2000 }]);
  });
  it("o2 の日付が前なら o2 が先に見られる", () => {
    const r = rebalanceOffsets({
      capacity: caps({ R: 3000, P1: 4000, P2: 4000 }),
      offsets: [link("o1", "R", "P1", 4000), link("o2", "R", "P2", 1000, "2026-07-01")],
    });
    expect(r).toEqual([
      { id: "o1", next: 3000 },
      { id: "o2", next: 0 },
    ]);
  });
  it("増える", () => {
    expect(rebalanceOffsets({ capacity: caps({ R: 6000, P: 4000 }), offsets: [link("o1", "R", "P", 2000)] })).toEqual([
      { id: "o1", next: 4000 },
    ]);
  });
  it("2 巡目で拾う", () => {
    const r = rebalanceOffsets({
      capacity: caps({ R: 5000, P1: 5000, P2: 1000 }),
      offsets: [link("o1", "R", "P1", 0), link("o2", "R", "P2", 5000)],
    });
    expect(r).toEqual([
      { id: "o1", next: 4000 },
      { id: "o2", next: 1000 },
    ]);
  });
  it("成分が 2 つに分かれていても互いに触らない", () => {
    const r = rebalanceOffsets({
      capacity: caps({ R1: 1000, P1: 5000, R2: 5000, P2: 5000 }),
      offsets: [link("a", "R1", "P1", 3000), link("b", "R2", "P2", 5000)],
    });
    expect(r).toEqual([{ id: "a", next: 1000 }]);
  });
  it("変わらなければ []", () => {
    expect(rebalanceOffsets({ capacity: caps({ R: 4000, P: 4000 }), offsets: [link("o1", "R", "P", 4000)] })).toEqual(
      [],
    );
  });
});

// 乱数の種を固定した PRNG（mulberry32）
const prng = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

describe("rebalanceOffsets の性質", () => {
  it("200 組: 3 巡以内で止まり、当て直すと [] で、相殺合計 ≤ 上限", () => {
    const rnd = prng(20261216);
    const int = (lo: number, hi: number) => lo + Math.floor(rnd() * (hi - lo + 1));
    const dates = ["2026-08-01", "2026-08-02", "2026-08-03"] as const;
    for (let n = 0; n < 200; n++) {
      const nR = int(1, 4);
      const nP = int(1, 4);
      const capacity = new Map<string, number>();
      for (let i = 0; i < nR; i++) capacity.set(`R${i}`, int(0, 10000));
      for (let i = 0; i < nP; i++) capacity.set(`P${i}`, int(0, 10000));
      const offsets: OffsetLink[] = Array.from({ length: int(1, 15) }, (_, i) =>
        link(
          `o${String(i).padStart(2, "0")}`,
          `R${int(0, nR - 1)}`,
          `P${int(0, nP - 1)}`,
          int(0, 10000),
          dates[int(0, 2)],
        ),
      );
      const { changes, rounds } = rebalanceOffsetsWithRounds({ capacity, offsets });
      expect(rounds).toBeLessThanOrEqual(3);
      const next = offsets.map((o) => ({ ...o, amount: changes.find((c) => c.id === o.id)?.next ?? o.amount }));
      expect(rebalanceOffsets({ capacity, offsets: next })).toEqual([]);
      const sums = new Map<string, number>();
      for (const o of next) {
        sums.set(o.receivableId, (sums.get(o.receivableId) ?? 0) + o.amount);
        sums.set(o.payableId, (sums.get(o.payableId) ?? 0) + o.amount);
      }
      for (const [id, s] of sums) expect(s).toBeLessThanOrEqual(capacity.get(id)!);
    }
  });
});

describe("planOffsetSelection", () => {
  const amounts = (r: { amount: number }[]) => r.map((x) => x.amount);
  it("選んだ順に min(残り, room)", () => {
    const a = { unitId: "P31", room: 2500 };
    const b = { unitId: "P29", room: 8000 };
    expect(amounts(planOffsetSelection({ ownRoom: 9000, picked: [a, b] }))).toEqual([2500, 6500]);
    expect(amounts(planOffsetSelection({ ownRoom: 9000, picked: [b, a] }))).toEqual([8000, 1000]);
    expect(amounts(planOffsetSelection({ ownRoom: 0, picked: [a, b] }))).toEqual([0, 0]);
  });
  it("room 0 の相手は 0 で次へ", () => {
    const r = planOffsetSelection({
      ownRoom: 5000,
      picked: [
        { unitId: "X", room: 0 },
        { unitId: "Y", room: 3000 },
      ],
    });
    expect(r).toEqual([
      { unitId: "X", amount: 0 },
      { unitId: "Y", amount: 3000 },
    ]);
  });
});

describe("文言", () => {
  it("ヘッダ・行・ダイアログ・内訳", () => {
    expect(offsetHeaderText(12000, 9000)).toBe("清算額：12,000 円　／　いま相殺に回せる額：9,000 円");
    expect(offsetRowText({ unitNumber: "P-0031", name: "○○農園", room: 2500 })).toBe(
      "P-0031  ○○農園（いま相殺に回せる額 2,500 円）",
    );
    expect(offsetDialogCopy("receivable").noCounterpart).toBe("相殺可能な支払がありません。");
    expect(offsetDialogCopy("payable").noCounterpart).toBe("相殺可能な請求がありません。");
    expect(
      offsetDetailLines("receivable", { counterpartTargetBefore: 6000, amount: 2500, ownClearingAmount: 12000 }).map(
        (l) => `${l.label} ${l.value}`,
      ),
    ).toEqual([
      "相手の支払対象額（相殺前） 6,000 円",
      "相殺額 2,500 円",
      "相殺後の相手支払対象額 3,500 円",
      "相殺後の請求対象額 9,500 円",
    ]);
  });

  it("支払側: 相手は請求", () => {
    expect(
      offsetDetailLines("payable", { counterpartTargetBefore: 12000, amount: 2500, ownClearingAmount: 6000 }).map(
        (l) => `${l.label} ${l.value}`,
      ),
    ).toEqual([
      "相手の請求対象額（相殺前） 12,000 円",
      "相殺額 2,500 円",
      "相殺後の相手請求対象額 9,500 円",
      "相殺後の支払対象額 3,500 円",
    ]);
  });
});

describe("offsetSelectionTotals", () => {
  it("選んだ順に min で足し、残枠 = 自分の残枠 − 合計", () => {
    const picked = [
      { unitId: "a", room: 6000 },
      { unitId: "b", room: 8000 },
    ];
    expect(offsetSelectionTotals({ ownRoom: 9000, picked })).toEqual({ total: 9000, remaining: 0 });
    expect(offsetSelectionTotals({ ownRoom: 9000, picked: picked.slice(0, 1) })).toEqual({
      total: 6000,
      remaining: 3000,
    });
    expect(offsetSelectionTotals({ ownRoom: 9000, picked: [] })).toEqual({ total: 0, remaining: 9000 });
  });
});

describe("offsetErrorCopy", () => {
  it("全部 0 は「相殺できません」、ほかは選択「保存に失敗しました」・取消「削除できません」", () => {
    expect(offsetErrorCopy("select", { message: "相殺額は0より大きい必要があります。" })).toEqual({
      title: "相殺できません",
      description: "相殺額は0より大きい必要があります。",
    });
    expect(offsetErrorCopy("select", { message: "x" })).toEqual({
      title: "保存に失敗しました",
      description: "x\n内容を確認して、もう一度操作してください。",
    });
    expect(offsetErrorCopy("cancel", { message: "x" }).title).toBe("削除できません");
  });
});

describe("SelectOffsetsInput・CancelOffsetInput", () => {
  const U = "11111111-1111-4111-8111-111111111111";
  const P = "22222222-2222-4222-8222-222222222222";
  const base = { unitId: U, side: "receivable", version: 1, picked: [P], memo: null, seenOffsetIds: [] };
  it("picked の重複は通さない。空は通す", () => {
    expect(SelectOffsetsInput.safeParse({ ...base, picked: [P, P] }).success).toBe(false);
    expect(SelectOffsetsInput.parse({ ...base, picked: [] }).picked).toEqual([]);
  });
  it("memo は前後の空白を落とし、空なら null", () => {
    expect(SelectOffsetsInput.parse({ ...base, memo: "  " }).memo).toBeNull();
    expect(SelectOffsetsInput.parse({ ...base, memo: " 更新 " }).memo).toBe("更新");
  });
  it("取消の入力", () => {
    const input = { offsetId: P, unitId: U, side: "payable", version: 2 };
    expect(CancelOffsetInput.parse(input)).toEqual(input);
  });
});

describe("counterpartDetailHref", () => {
  it("請求の行の相手は支払の詳細、支払の行の相手は請求の詳細", () => {
    expect(counterpartDetailHref("receivable", "x")).toBe("/payments/x");
    expect(counterpartDetailHref("payable", "y")).toBe("/invoices/y");
  });
});
