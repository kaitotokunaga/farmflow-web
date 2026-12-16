import { describe, expect, it } from "vitest";

import { deriveSettlementState } from "./settlement-close";
import { detailCashLabel } from "./settlement-text";
import {
  applyBalanceCopy,
  asksAboutRefunds,
  cancelBlockedMessage,
  cancelConfirmCopy,
  cashEditCopy,
  cashEntryBreakdownLines,
  cashEntryBreakdownRows,
  cashEntryKindLabel,
  cashSummaryTitle,
  CancelCashEntryInput,
  keptRefunds,
  planReapply,
  refundBusy,
  refundCopy,
  refundLabel,
  RefundPartnerBalanceInput,
  relatedRefundCopy,
  replaceShortage,
  ReplaceCashEntryInput,
  shortageMessage,
  yenPhrase,
  defaultRefundMemo,
  refundDateRequiredMessage,
  CASH_BUSY,
  ApplyPartnerBalanceInput,
  balanceApplyAmount,
  balanceBandCopy,
  canApplyBalance,
  CASH_MESSAGES,
  cashCardCopy,
  cashClosedCopy,
  cashEntryRowText,
  cashAmountFromField,
  cashErrorCopy,
  cashEntrySeen,
  defaultCashAmount,
  isCashClosed,
  listCashBlocked,
  needsSettlementText,
  planFifo,
  planUnallocation,
  PostCashInput,
  postCashAllocation,
  registerCashCopy,
  settleWithCash,
  type FifoSource,
  type UnitAllocation,
} from "./cash";

const UNIT = "aaaaaaaa-0000-4000-8000-000000000001";
const alloc = (over: Partial<UnitAllocation> & { id: string }): UnitAllocation => ({
  cashEntryId: `entry-${over.id}`,
  entryDate: "2098-08-20",
  entryCreatedAt: "2098-08-20T00:00:00.000Z",
  createdAt: "2098-08-20T00:00:00.000Z",
  amount: 0,
  allocationDate: "2098-08-20",
  entryAmount: 0,
  entryCancelled: false,
  ...over,
});
const base = { amountUnconfirmed: false, hasBeenFullySettled: false };

describe("settleWithCash（2 回の計算）", () => {
  it("Partial_receipt_then_invoice_decrease_auto_deposits: 一部入金の後に減額すると超過を未充当にして決済済み", () => {
    const a = alloc({ id: "a", amount: 500000 });
    // 減額の前: 700000 に 500000 入金（一部・旗 false・要精算でない）
    expect(deriveSettlementState({ ...base, targetAmount: 700000, allocations: [a] })).toMatchObject({
      cashProgress: "partial",
      hasBeenFullySettled: false,
      needsSettlement: false,
    });
    const r = settleWithCash({ ...base, targetAmount: 400000, allocations: [a] });
    expect(r.released).toBe(100000);
    expect(r.state).toMatchObject({ difference: 0, cashProgress: "paid", needsSettlement: false });
    expect(r.cancelIds).toEqual(["a"]);
    expect(r.keep).toEqual([{ cashEntryId: a.cashEntryId, amount: 400000, allocationDate: a.allocationDate }]);
  });

  it("Transfer_overpay_to_deposit_clears_difference_without_cash_move: 全額入金の後の減額は超過だけ外す", () => {
    const a = alloc({ id: "a", amount: 700000, allocationDate: "2098-08-21" });
    // 元の筋: 700000 の全額入金（旗 true）の後に 500000 へ減額
    const r = settleWithCash({
      targetAmount: 500000,
      amountUnconfirmed: false,
      hasBeenFullySettled: true,
      allocations: [a],
    });
    expect(r.released).toBe(200000);
    expect(r.cancelIds).toEqual(["a"]);
    expect(r.keep).toEqual([{ cashEntryId: a.cashEntryId, amount: 500000, allocationDate: "2098-08-21" }]);
    expect(r.state).toMatchObject({
      allocatedTotal: 500000,
      difference: 0,
      cashProgress: "paid",
      needsSettlement: false,
    });
  });

  it("Recalc_unallocates_existing_overpay_to_deposit: 締め直しでも同じ（充当 700000 → 対象 500000）", () => {
    const r = settleWithCash({ ...base, targetAmount: 500000, allocations: [alloc({ id: "a", amount: 700000 })] });
    expect(r.released).toBe(200000);
    expect(r.state).toMatchObject({ allocatedTotal: 500000, difference: 0, cashProgress: "paid" });
  });

  it("S1: 対象 5000・充当 7000 → 2000 を外して決済済み", () => {
    const r = settleWithCash({ ...base, targetAmount: 5000, allocations: [alloc({ id: "a", amount: 7000 })] });
    expect(r.released).toBe(2000);
    expect(r.state.cashProgress).toBe("paid");
  });

  it("S4: 対象 10000 に 4000 入金 → 3000 に減額 → 1000 を外す", () => {
    const r = settleWithCash({ ...base, targetAmount: 3000, allocations: [alloc({ id: "a", amount: 4000 })] });
    expect(r.released).toBe(1000);
    expect(r.state).toMatchObject({ allocatedTotal: 3000, cashProgress: "paid" });
  });

  it("Settled_unit_can_enter_needs_settlement（S3）: 決済済みの後の増額は外さず要精算", () => {
    const r = settleWithCash({
      targetAmount: 1500,
      amountUnconfirmed: false,
      hasBeenFullySettled: true,
      allocations: [alloc({ id: "a", amount: 1000 })],
    });
    expect(r.released).toBe(0);
    expect(r.cancelIds).toEqual([]);
    expect(r.keep).toEqual([]);
    expect(r.state).toMatchObject({
      cashProgress: "partial",
      needsSettlement: true,
      hasBeenFullySettled: true,
      difference: 500,
    });
  });

  it("Payable_with_disbursement_resets_delivery_when_weight_becomes_unconfirmed: 未確定に戻すと全部外し、交付の戻しは残る", () => {
    const r = settleWithCash({
      targetAmount: 0,
      amountUnconfirmed: true,
      hasBeenFullySettled: true,
      allocations: [alloc({ id: "a", amount: 3200 })],
    });
    expect(r.released).toBe(3200);
    expect(r.state).toMatchObject({
      resetsDelivery: true,
      allocatedTotal: 0,
      cashProgress: "unpaid",
      needsSettlement: false,
      hasBeenFullySettled: false,
    });
  });

  it("超過が無ければ 1 回で終わる", () => {
    const r = settleWithCash({ ...base, targetAmount: 1000, allocations: [alloc({ id: "a", amount: 400 })] });
    expect(r).toMatchObject({ released: 0, cancelIds: [], keep: [] });
    expect(r.state.difference).toBe(600);
  });
});

describe("planUnallocation", () => {
  const A = alloc({ id: "A", entryDate: "2098-08-01", entryCreatedAt: "2098-08-01T00:00:00Z", amount: 300 });
  const B = alloc({
    id: "B",
    entryDate: "2098-08-05",
    entryCreatedAt: "2098-08-05T01:00:00Z",
    amount: 500,
    allocationDate: "2098-08-07",
  });
  const C = alloc({ id: "C", entryDate: "2098-08-05", entryCreatedAt: "2098-08-05T02:00:00Z", amount: 200 });
  const all = [A, B, C];

  it("入金日の新しい順に外し、一部なら取消と残す行（充当日は元のまま）", () => {
    expect(planUnallocation(all, 600)).toEqual({
      cancelIds: ["C", "B"],
      keep: [{ cashEntryId: B.cashEntryId, amount: 100, allocationDate: "2098-08-07" }],
    });
  });

  it("ちょうどで外す", () => {
    expect(planUnallocation(all, 200)).toEqual({ cancelIds: ["C"], keep: [] });
  });

  it("全部外す（超過が合計以上でも）", () => {
    expect(planUnallocation(all, 1000)).toEqual({ cancelIds: ["C", "B", "A"], keep: [] });
    expect(planUnallocation(all, 5000).cancelIds).toEqual(["C", "B", "A"]);
  });

  it("入金日と入金の作成時刻が同じなら充当の作成時刻の新しい順、さらに同じなら id の降順", () => {
    const x = alloc({ id: "x", amount: 100, createdAt: "2098-08-20T01:00:00Z" });
    const y = alloc({ id: "y", amount: 100, createdAt: "2098-08-20T02:00:00Z" });
    expect(planUnallocation([x, y], 100).cancelIds).toEqual(["y"]);
    const p = alloc({ id: "p", amount: 100 });
    const q = alloc({ id: "q", amount: 100 });
    expect(planUnallocation([p, q], 100).cancelIds).toEqual(["q"]);
  });

  it("超過 0 なら何もしない", () => {
    expect(planUnallocation(all, 0)).toEqual({ cancelIds: [], keep: [] });
  });
});

describe("planFifo", () => {
  const E1: FifoSource = { id: "E1", entryDate: "2098-09-01", createdAt: "2098-09-01T00:00:00Z", unallocated: 300 };
  const E2: FifoSource = { id: "E2", entryDate: "2098-09-03", createdAt: "2098-09-03T00:00:00Z", unallocated: 500 };
  const E3: FifoSource = { id: "E3", entryDate: "2098-09-10", createdAt: "2098-09-10T00:00:00Z", unallocated: 1000 };

  it("入金日の古い順に未充当から取る", () => {
    expect(planFifo([E3, E2, E1], 600, "2098-09-05")).toEqual({
      allocations: [
        { cashEntryId: "E1", amount: 300 },
        { cashEntryId: "E2", amount: 300 },
      ],
      remaining: 0,
    });
  });

  it("充当日より後の入金日は飛ばし、足りなければ残りを返す", () => {
    expect(planFifo([E1, E2, E3], 1000, "2098-09-05")).toEqual({
      allocations: [
        { cashEntryId: "E1", amount: 300 },
        { cashEntryId: "E2", amount: 500 },
      ],
      remaining: 200,
    });
    expect(planFifo([E1, E2, E3], 600, "2098-08-31")).toEqual({ allocations: [], remaining: 600 });
  });

  it("未充当 0 の行は飛ばす", () => {
    expect(planFifo([{ ...E1, unallocated: 0 }, E2], 100, "2098-09-05").allocations).toEqual([
      { cashEntryId: "E2", amount: 100 },
    ]);
  });

  it("同じ入金日は作成時刻 → id の順", () => {
    const a: FifoSource = { id: "b", entryDate: "2098-09-01", createdAt: "2098-09-01T02:00:00Z", unallocated: 100 };
    const b: FifoSource = { id: "a", entryDate: "2098-09-01", createdAt: "2098-09-01T01:00:00Z", unallocated: 100 };
    expect(planFifo([a, b], 100, "2098-09-05").allocations).toEqual([{ cashEntryId: "a", amount: 100 }]);
    const c: FifoSource = { ...a, id: "d", createdAt: "2098-09-01T01:00:00Z" };
    expect(planFifo([c, b], 100, "2098-09-05").allocations).toEqual([{ cashEntryId: "a", amount: 100 }]);
  });
});

describe("登録の充当・既定の金額・出せる条件", () => {
  it("Receipt_over_target_is_absorbed_on_save: 登録の充当は差額まで、余りは未充当", () => {
    expect(postCashAllocation(700000, 500000)).toBe(500000);
    expect(postCashAllocation(1000, -200)).toBe(0);
    expect(postCashAllocation(300, 500)).toBe(300);
  });

  it("balanceApplyAmount は min(未充当, 差額)", () => {
    expect(balanceApplyAmount(2000, 3000)).toBe(2000);
    expect(balanceApplyAmount(5000, 3000)).toBe(3000);
    expect(balanceApplyAmount(5000, -1)).toBe(0);
  });

  it("defaultCashAmount: max(1, 差額 > 0 ? 差額 : 対象額)", () => {
    expect(defaultCashAmount({ difference: 3000, targetAmount: 5000 })).toBe(3000);
    expect(defaultCashAmount({ difference: 0, targetAmount: 5000 })).toBe(5000);
    expect(defaultCashAmount({ difference: 0, targetAmount: 0 })).toBe(1);
    expect(defaultCashAmount({ difference: -200, targetAmount: -500 })).toBe(1);
  });

  it("isCashClosed: 決済済みで要精算でないときだけ（対象 0 の請求は決済済みなので閉じる）", () => {
    expect(isCashClosed({ cashProgress: "paid", needsSettlement: false })).toBe(true);
    expect(isCashClosed({ cashProgress: "paid", needsSettlement: true })).toBe(false);
    expect(isCashClosed({ cashProgress: "partial", needsSettlement: false })).toBe(false);
    expect(isCashClosed({ cashProgress: "unpaid", needsSettlement: false })).toBe(false);
  });

  it("listCashBlocked: 一覧の登録は 未確定の支払 → クローズ扱い の順に止める（List.xaml.cs:827-854）", () => {
    const paid = { cashProgress: "paid", needsSettlement: false } as const;
    expect(listCashBlocked("payable", { ...paid, amountUnconfirmed: true })?.title).toBe("清算重量未確定");
    expect(listCashBlocked("payable", { ...paid, amountUnconfirmed: false })).toEqual(cashClosedCopy("payable"));
    expect(listCashBlocked("receivable", { ...paid, amountUnconfirmed: true })).toEqual(cashClosedCopy("receivable"));
    expect(listCashBlocked("receivable", { ...paid, needsSettlement: true, amountUnconfirmed: false })).toBeNull();
    expect(
      listCashBlocked("payable", { cashProgress: "partial", needsSettlement: false, amountUnconfirmed: false }),
    ).toBeNull();
  });

  it("canApplyBalance: 請求は未充当 > 0 かつ差額 > 0、支払は決済済みでないことも見る", () => {
    expect(canApplyBalance("receivable", { balance: 1, difference: 1, cashProgress: "paid" })).toBe(true);
    expect(canApplyBalance("receivable", { balance: 0, difference: 1, cashProgress: "unpaid" })).toBe(false);
    expect(canApplyBalance("receivable", { balance: 1, difference: 0, cashProgress: "unpaid" })).toBe(false);
    expect(canApplyBalance("payable", { balance: 1, difference: 1, cashProgress: "partial" })).toBe(true);
    expect(canApplyBalance("payable", { balance: 1, difference: 1, cashProgress: "paid" })).toBe(false);
  });
});

describe("PostCashInput", () => {
  const ok = { unitId: UNIT, side: "receivable", amount: 1000, entryDate: "2098-08-20" };
  const first = (v: unknown) => {
    const r = PostCashInput.safeParse(v);
    return r.success ? null : { message: r.error.issues[0].message, path: r.error.issues[0].path };
  };

  it("負は side ごとの文言", () => {
    expect(first({ ...ok, amount: -1 })?.message).toBe("お金を返す操作は、取引先詳細の返金から行ってください。");
    expect(first({ ...ok, side: "payable", amount: -1 })?.message).toBe(
      "お金を戻してもらう操作は、取引先詳細の返還から行ってください。",
    );
    expect(first({ ...ok, amount: -1 })?.path).toEqual([]);
  });

  it("0・小数・NaN は 0 の文言、int32 超えは大きすぎる", () => {
    for (const amount of [0, 1.5, Number.NaN]) expect(first({ ...ok, amount })?.message).toBe(CASH_MESSAGES.zeroAmount);
    // 入出金の場面は数量・単価に触れない文言（伝票の AMOUNT_TOO_LARGE_MESSAGE とは別）
    expect(first({ ...ok, amount: 2147483648 })?.message).toBe("金額が大きすぎます。");
    expect(CASH_MESSAGES.amountTooLarge).toBe("金額が大きすぎます。");
  });

  it("日付は side ごとの文言。負かつ日付なしは負が先", () => {
    expect(first({ ...ok, entryDate: "" })?.message).toBe("入金日を入力してください。");
    expect(first({ ...ok, side: "payable", entryDate: "" })?.message).toBe("出金日を入力してください。");
    expect(first({ ...ok, amount: -5, entryDate: "" })?.message).toBe(
      "お金を返す操作は、取引先詳細の返金から行ってください。",
    );
  });

  it("memo は trim、空は null", () => {
    expect(PostCashInput.parse({ ...ok, memo: "  振込 " }).memo).toBe("振込");
    expect(PostCashInput.parse({ ...ok, memo: "" }).memo).toBeNull();
    expect(PostCashInput.parse(ok).memo).toBeNull();
    expect(PostCashInput.parse(ok).entryDate).toBe("2098-08-20");
  });
});

describe("ApplyPartnerBalanceInput", () => {
  const ok = { unitId: UNIT, side: "payable", amount: 500, allocationDate: "2098-08-20" };
  const first = (v: unknown) => {
    const r = ApplyPartnerBalanceInput.safeParse(v);
    return r.success ? null : r.error.issues[0].message;
  };
  it("検証の順", () => {
    expect(ApplyPartnerBalanceInput.safeParse(ok).success).toBe(true);
    expect(first({ ...ok, amount: 0 })).toBe("充てる金額は0より大きくしてください。");
    expect(first({ ...ok, amount: 1.5 })).toBe("充てる金額は0より大きくしてください。");
    expect(first({ ...ok, allocationDate: "" })).toBe("充当日を入力してください。");
    expect(first({ ...ok, amount: 0, allocationDate: "" })).toBe("充てる金額は0より大きくしてください。");
  });
});

describe("文言", () => {
  it("registerCashCopy", () => {
    expect(registerCashCopy("payable")).toEqual({
      title: "出金の登録",
      fact: "この支払に出金を登録します。",
      caption: "出金日は実際に払った日です。この支払へ充当します。余った額は未充当出金になります。",
      prompt: "この内容で登録しますか？",
      dateLabel: "出金日 *",
      amountLabel: "出金額（円）",
      confirmLabel: "登録",
      cancelLabel: "キャンセル",
    });
    expect(registerCashCopy("receivable").caption).toBe(
      "入金日は実際に受け取った日です。この請求へ充当します。余った額は未充当入金になります。",
    );
  });

  it("applyBalanceCopy", () => {
    const c = applyBalanceCopy("receivable", { unitNumber: "INV-209808-001", balance: 2000, room: 3000, amount: 2000 });
    expect(c.title).toBe("未充当入金の充当");
    expect(c.fact).toBe("未充当入金 2,000 円を、この請求の未入金に充てます。");
    expect(c.detail).toBe(
      "対象：INV-209808-001\n未充当入金：2,000 円\nまだ入金されていない額：3,000 円\n充てる額：2,000 円",
    );
    expect(c.caption).toBe("いま現金は動きません。すでに受け取っている入金を、この請求に割り当てます。");
  });

  it("要精算と充当の帯", () => {
    expect(needsSettlementText("payable", 3000)).toBe(
      "出金済のあとに金額が更新され、追加で支払う差額が 3,000 円あります。",
    );
    expect(needsSettlementText("receivable", 3000)).toBe(
      "入金済のあとに金額が更新され、追加で受け取る差額が 3,000 円あります。",
    );
    expect(balanceBandCopy("payable", 2000, 1500).text).toBe(
      "未決済の支払です。未充当出金が 2,000 円あり、今回の支払へ 1,500 円まで充当できます。",
    );
    expect(balanceBandCopy("receivable", 2000, 1500).text).toBe(
      "未充当入金が 2,000 円あります。今回の請求へ 1,500 円まで充当できます。",
    );
  });

  it("カード・行・クローズ扱い", () => {
    expect(cashCardCopy("receivable")).toEqual({
      title: "入金情報",
      balanceLabel: "未充当入金",
      applyLabel: "充当",
      newUnit: "保存後にヘッダの登録ボタンから追加できます。",
      empty: "登録はありません",
    });
    expect(cashEntryRowText({ entryDate: "2098-12-12", amount: 1000, cancelled: true })).toEqual({
      dateText: "2098/12/12",
      amountText: "1,000 円（取消済）",
    });
    expect(cashEntryRowText({ entryDate: "2098-12-12", amount: 1000, cancelled: false }).amountText).toBe("1,000 円");
    expect(cashClosedCopy("receivable")).toEqual({
      title: "登録できません",
      fact: "入金済のため、追加の入金は登録できません。",
      caption: "金額を変えるときは、取引先詳細から打ち間違いの修正をします。",
    });
  });

  it("cashErrorCopy の 3 つの題", () => {
    const caption = "入力を直してから、もう一度操作してください。";
    expect(cashErrorCopy("receivable", { code: "invalid_input", message: CASH_MESSAGES.zeroAmount })).toEqual({
      title: "入力不足",
      description: `${CASH_MESSAGES.zeroAmount}\n${caption}`,
    });
    expect(cashErrorCopy("payable", { code: "invalid_input", message: "出金日を入力してください。" }).title).toBe(
      "入力不足",
    );
    const neg = cashErrorCopy("receivable", {
      code: "invalid_input",
      message: "お金を返す操作は、取引先詳細の返金から行ってください。",
    });
    expect(neg.title).toBe("登録できません");
    expect(neg.description.endsWith(caption)).toBe(true);
    expect(cashErrorCopy("receivable", { code: "invalid_input", message: CASH_MESSAGES.amountTooLarge })).toEqual({
      title: "登録できません",
      description: `${CASH_MESSAGES.amountTooLarge}\n${caption}`,
    });
    expect(cashErrorCopy("receivable", { code: "rule_violation", message: CASH_MESSAGES.overBalance })).toEqual({
      title: "登録できません",
      description: `${CASH_MESSAGES.overBalance}\n内容を確認して、もう一度操作してください。`,
    });
  });
});

describe("cashAmountFromField", () => {
  it("小数は偶数丸めで整数に（WinUI (int)Math.Round）。カンマ区切りは受ける", () => {
    expect(cashAmountFromField("1000.5")).toBe(1000);
    expect(cashAmountFromField("1.5")).toBe(2);
    expect(cashAmountFromField("2.5")).toBe(2);
    expect(cashAmountFromField("3000.00")).toBe(3000);
    expect(cashAmountFromField("3,000")).toBe(3000);
    expect(cashAmountFromField(" 500 ")).toBe(500);
  });

  it("空・読めないもの（全角も、ほかの数値の欄と同じく）は NaN で 0 の文言、0 と負は今までどおり止まる", () => {
    const message = (text: string) =>
      PostCashInput.safeParse({
        unitId: UNIT,
        side: "receivable",
        amount: cashAmountFromField(text),
        entryDate: "2098-08-20",
      }).error?.issues[0].message;
    expect(cashAmountFromField("")).toBeNaN();
    expect(cashAmountFromField("１０００")).toBeNaN();
    expect(cashAmountFromField("1e3")).toBeNaN();
    expect(message("")).toBe(CASH_MESSAGES.zeroAmount);
    expect(message("0")).toBe(CASH_MESSAGES.zeroAmount);
    expect(message("0.4")).toBe(CASH_MESSAGES.zeroAmount);
    expect(message("-200")).toBe("お金を返す操作は、取引先詳細の返金から行ってください。");
    expect(message("1000.5")).toBeUndefined();
  });
});

describe("直しかけのバッジ（プレビューの settleWithCash の cashProgress。設計 §5.2）", () => {
  const paid = [alloc({ id: "a", amount: 5000 })];
  it("請求 5,000・入金 5,000 を 8,000 に増やすと未決済", () => {
    const s = settleWithCash({
      targetAmount: 8000,
      amountUnconfirmed: false,
      hasBeenFullySettled: true,
      allocations: paid,
    }).state;
    expect(s.cashProgress).toBe("partial");
    expect(detailCashLabel(s.cashProgress)).toBe("未決済");
    expect(s.difference).toBe(3000);
  });
  it("請求 5,000・入金 3,000 を 3,000 に減らすと決済済み", () => {
    const s = settleWithCash({
      targetAmount: 3000,
      amountUnconfirmed: false,
      hasBeenFullySettled: false,
      allocations: [alloc({ id: "a", amount: 3000 })],
    }).state;
    expect(detailCashLabel(s.cashProgress)).toBe("決済済み");
    expect(s.difference).toBe(0);
  });
});

const E1 = "bbbbbbbb-0000-4000-8000-000000000001";
const R1 = "cccccccc-0000-4000-8000-000000000001";
const U1 = "dddddddd-0000-4000-8000-000000000001";
const U2 = "dddddddd-0000-4000-8000-000000000002";
const R2 = "cccccccc-0000-4000-8000-000000000002";

describe("SettlementBalanceTests", () => {
  it("Refund_fifo_links_multiple_sources_in_full", () => {
    const plan = planFifo(
      [
        { id: "E1", entryDate: "2098-08-01", createdAt: "2098-08-01T00:00:00.000Z", unallocated: 30000 },
        { id: "E2", entryDate: "2098-08-02", createdAt: "2098-08-02T00:00:00.000Z", unallocated: 20000 },
      ],
      50000,
      "2098-08-10",
    );
    expect(plan.allocations).toEqual([
      { cashEntryId: "E1", amount: 30000 },
      { cashEntryId: "E2", amount: 20000 },
    ]);
    expect(plan.remaining).toBe(0);
  });

  it("Cash_entry_breakdown_includes_claim_refund_and_unallocated", () => {
    const rows = cashEntryBreakdownRows(
      { side: "receivable", amount: 700000, entryDate: "2098-08-20", cancelled: false },
      [{ unitNumber: "INV-209808-001", amount: 500000, allocationDate: "2098-08-20" }],
      [{ amount: 200000, refundDate: "2098-08-21" }],
    );
    expect(rows).toHaveLength(4);
    expect(rows[0]).toMatchObject({ kind: "entry", amount: 700000, date: "2098-08-20" });
    expect(rows[1]).toMatchObject({ kind: "claim", amount: 500000, date: "2098-08-20" });
    expect(rows[2]).toMatchObject({ kind: "refund", amount: 200000, date: "2098-08-21" });
    expect(rows[3]).toEqual({ kind: "unallocated", amount: 0 });
  });
});

describe("Web 版のみ（入出金の内訳・返金・取消・修正）", () => {
  it("cash_entry_breakdown_rows_carry_label_amount_date", () => {
    const rows = cashEntryBreakdownRows(
      { side: "receivable", amount: 700000, entryDate: "2098-08-20", cancelled: false },
      [{ unitNumber: "INV-209808-001", amount: 500000, allocationDate: "2098-08-20" }],
      [{ amount: 200000, refundDate: "2098-08-21" }],
    );
    expect(rows).toEqual([
      { kind: "entry", label: "入金", amount: 700000, date: "2098-08-20" },
      { kind: "claim", label: "請求", unitNumber: "INV-209808-001", amount: 500000, date: "2098-08-20" },
      { kind: "refund", label: "返金", amount: 200000, date: "2098-08-21" },
      { kind: "unallocated", amount: 0 },
    ]);
    expect(cashEntryBreakdownLines("receivable", rows)).toEqual([
      "入金 700,000 円　2098/08/20",
      "充当（請求）",
      "  INV-209808-001  500,000 円  2098/08/20",
      "返金",
      "  200,000 円  2098/08/21",
      "未充当  0 円",
    ]);
  });

  it("内訳: 充当・返金が無い支払の返還（負）。未充当は負なら 0、正なら 額 − 充当 − 返金", () => {
    const rows = cashEntryBreakdownRows(
      { side: "payable", amount: -2000, entryDate: "2098-08-20", cancelled: false },
      [],
      [],
    );
    expect(cashEntryBreakdownLines("payable", rows)).toEqual([
      "返還 -2,000 円　2098/08/20",
      "充当（支払） なし",
      "返還 なし",
      "未充当  0 円",
    ]);
    const pos = cashEntryBreakdownRows(
      { side: "payable", amount: 1000, entryDate: "2098-08-20", cancelled: false },
      [{ unitNumber: "PAY-1", amount: 300, allocationDate: "2098-08-20" }],
      [],
    );
    expect(pos[pos.length - 1]).toEqual({ kind: "unallocated", amount: 700 });
  });

  it("内訳: 取り消した入金の未充当は 0（WinUI UnallocatedOf）", () => {
    const rows = cashEntryBreakdownRows(
      { side: "receivable", amount: 700000, entryDate: "2098-08-20", cancelled: true },
      [],
      [],
    );
    expect(rows[rows.length - 1]).toEqual({ kind: "unallocated", amount: 0 });
    expect(cashEntryBreakdownLines("receivable", rows)).toContain("未充当  0 円");
  });

  it("yenPhrase: 1 万の倍数（0 を含む）は万、ほかは円", () => {
    expect(yenPhrase(600000)).toBe("60万");
    expect(yenPhrase(0)).toBe("0万");
    expect(yenPhrase(1500)).toBe("1,500円");
    expect(yenPhrase(-1500)).toBe("-1,500円");
    expect(yenPhrase(10000000)).toBe("1,000万");
  });

  it("shortageMessage・cancelBlockedMessage", () => {
    expect(shortageMessage("receivable", 600000, 500000, 200000)).toBe(
      "入金60万では請求へ50万・返金20万と記録されていて10万足りません",
    );
    expect(shortageMessage("receivable", 500000, 500000, 200000)).toBe(
      "入金50万では請求へ50万・返金20万と記録されていて20万足りません",
    );
    expect(shortageMessage("receivable", -1500, 0, 0)).toBe(
      "入金-1,500円では請求へ0万・返金0万と記録されていて1,500円足りません",
    );
    expect(shortageMessage("payable", 100000, 100000, 30000)).toBe(
      "出金10万では支払へ10万・返還3万と記録されていて3万足りません",
    );
    expect(cancelBlockedMessage("receivable", 200000)).toBe(
      "実際に返した返金20万が残っているときは、この入金を取り消せません。",
    );
    expect(cancelBlockedMessage("payable", 200000)).toBe(
      "実際に戻した返還20万が残っているときは、この出金を取り消せません。",
    );
  });

  it("keptRefunds: 取り消すと答えたもの以外は残す", () => {
    const related = [{ id: R1 }, { id: R2 }];
    expect(keptRefunds(related, [R1])).toEqual([{ id: R2 }]);
    expect(keptRefunds(related, [])).toEqual(related);
    expect(keptRefunds(related, ["dddddddd-0000-4000-8000-000000000009"])).toEqual(related);
    expect(keptRefunds(related, [R1, R2])).toEqual([]);
  });

  it("asksAboutRefunds: 正の入金で関連が 1 件以上、かつ取消か減額のときだけ", () => {
    expect(asksAboutRefunds({ amount: 7000, newAmount: 5000, relatedCount: 1 })).toBe(true);
    expect(asksAboutRefunds({ amount: 7000, newAmount: 7000, relatedCount: 1 })).toBe(false);
    expect(asksAboutRefunds({ amount: 7000, newAmount: 8000, relatedCount: 1 })).toBe(false);
    expect(asksAboutRefunds({ amount: 7000, newAmount: null, relatedCount: 1 })).toBe(true);
    expect(asksAboutRefunds({ amount: 7000, newAmount: null, relatedCount: 0 })).toBe(false);
    expect(asksAboutRefunds({ amount: 7000, newAmount: 5000, relatedCount: 0 })).toBe(false);
    expect(asksAboutRefunds({ amount: -500, newAmount: null, relatedCount: 1 })).toBe(false);
    expect(asksAboutRefunds({ amount: -500, newAmount: -300, relatedCount: 1 })).toBe(false);
  });

  const claim = (over: { id: string; unitId: string; amount: number; allocationDate: string; createdAt?: string }) => ({
    createdAt: "2098-08-20T00:00:00.000Z",
    ...over,
  });

  it("planReapply: 充当日の古い順に、新しい額の範囲で付け直す", () => {
    const claims = [
      claim({ id: "a2", unitId: "U2", amount: 800, allocationDate: "2098-09-05" }),
      claim({ id: "a1", unitId: "U1", amount: 1000, allocationDate: "2098-08-20" }),
    ];
    expect(planReapply(claims, 1500, "2098-08-01", { U1: 1000, U2: 800 })).toEqual([
      { unitId: "U1", amount: 1000, allocationDate: "2098-08-20" },
      { unitId: "U2", amount: 500, allocationDate: "2098-09-05" },
    ]);
  });

  it("planReapply: 同じ請求への 2 行は部屋を使った分だけ減らす", () => {
    const claims = [
      claim({ id: "a1", unitId: "U", amount: 2000, allocationDate: "2098-09-01" }),
      claim({ id: "a2", unitId: "U", amount: 3000, allocationDate: "2098-09-02" }),
    ];
    expect(planReapply(claims, 4000, "2098-08-01", { U: 5000 })).toEqual([
      { unitId: "U", amount: 2000, allocationDate: "2098-09-01" },
      { unitId: "U", amount: 2000, allocationDate: "2098-09-02" },
    ]);
    expect(planReapply(claims, 4000, "2098-08-01", { U: 2500 })).toEqual([
      { unitId: "U", amount: 2000, allocationDate: "2098-09-01" },
      { unitId: "U", amount: 500, allocationDate: "2098-09-02" },
    ]);
  });

  it("planReapply: 充当日は元と入金日の遅い方・部屋 0 は行を作らない・作成時刻 → id の順", () => {
    expect(
      planReapply([claim({ id: "a", unitId: "U", amount: 1000, allocationDate: "2098-09-01" })], 1000, "2098-09-03", {
        U: 1000,
      }),
    ).toEqual([{ unitId: "U", amount: 1000, allocationDate: "2098-09-03" }]);
    expect(
      planReapply([claim({ id: "a", unitId: "U", amount: 1000, allocationDate: "2098-09-01" })], 1000, "2098-08-01", {
        U: 0,
      }),
    ).toEqual([]);
    const same = [
      claim({
        id: "b",
        unitId: "U",
        amount: 1000,
        allocationDate: "2098-09-01",
        createdAt: "2098-08-20T00:00:02.000Z",
      }),
      claim({
        id: "a",
        unitId: "V",
        amount: 1000,
        allocationDate: "2098-09-01",
        createdAt: "2098-08-20T00:00:03.000Z",
      }),
      claim({
        id: "c",
        unitId: "W",
        amount: 1000,
        allocationDate: "2098-09-01",
        createdAt: "2098-08-20T00:00:01.000Z",
      }),
    ];
    expect(
      planReapply(same, 2500, "2098-08-01", { U: 1000, V: 1000, W: 1000 }).map((r) => [r.unitId, r.amount]),
    ).toEqual([
      ["W", 1000],
      ["U", 1000],
      ["V", 500],
    ]);
    expect(planReapply(same, -100, "2098-08-01", { U: 1000, V: 1000, W: 1000 })).toEqual([]);
  });

  it("replaceShortage: 試算は部屋を見ない。足りなければ文言、足りれば null", () => {
    const claims = [claim({ id: "a", unitId: "U", amount: 500000, allocationDate: "2098-08-20" })];
    expect(replaceShortage("receivable", 500000, claims, 200000)).toBe(
      "入金50万では請求へ50万・返金20万と記録されていて20万足りません",
    );
    expect(replaceShortage("receivable", 700000, claims, 200000)).toBeNull();
    expect(replaceShortage("receivable", -1500, [], 0)).toBe(
      "入金-1,500円では請求へ0万・返金0万と記録されていて1,500円足りません",
    );
  });
});

describe("RefundPartnerBalanceInput", () => {
  const ok = { partnerId: E1, side: "receivable", amount: 1000, refundDate: "2098-08-20" };
  const first = (v: unknown) => {
    const r = RefundPartnerBalanceInput.safeParse(v);
    return r.success ? null : r.error.issues[0].message;
  };
  it("検証の順", () => {
    expect(RefundPartnerBalanceInput.safeParse(ok).success).toBe(true);
    expect(first({ ...ok, amount: 0 })).toBe("返す金額は0より大きくしてください。");
    expect(first({ ...ok, amount: 1.5 })).toBe("返す金額は0より大きくしてください。");
    expect(first({ ...ok, amount: 2147483648 })).toBe("金額が大きすぎます。");
    expect(first({ ...ok, refundDate: "" })).toBe("返金日を入力してください。");
    expect(first({ ...ok, side: "payable", refundDate: "" })).toBe("返還日を入力してください。");
    expect(first({ ...ok, amount: 0, refundDate: "" })).toBe("返金日を入力してください。");
    expect(RefundPartnerBalanceInput.parse({ ...ok, memo: "  " }).memo).toBeNull();
    expect(RefundPartnerBalanceInput.parse({ ...ok, memo: " 現金 " }).memo).toBe("現金");
  });
});

describe("CancelCashEntryInput・ReplaceCashEntryInput", () => {
  const seen = { seenUnitIds: [U1], seenRefundIds: [R1] };
  it("CancelCashEntryInput（画面が見た充当先と関連の返金は必須）", () => {
    expect(CancelCashEntryInput.safeParse({ entryId: E1, cancelRefundIds: [R1], ...seen }).success).toBe(true);
    expect(CancelCashEntryInput.safeParse({ entryId: "x", cancelRefundIds: [], ...seen }).success).toBe(false);
    expect(CancelCashEntryInput.safeParse({ entryId: E1, cancelRefundIds: [] }).success).toBe(false);
    expect(
      CancelCashEntryInput.safeParse({ entryId: E1, cancelRefundIds: [], ...seen, seenUnitIds: ["x"] }).success,
    ).toBe(false);
  });
  it("ReplaceCashEntryInput も見たものが必須", () => {
    expect(ReplaceCashEntryInput.safeParse({ ...ok, seenRefundIds: undefined }).success).toBe(false);
    expect(ReplaceCashEntryInput.parse(ok)).toMatchObject(seen);
  });
  it("cashEntrySeen: 生きている充当の先（重ねない）と関連の返金の id", () => {
    expect(
      cashEntrySeen({
        claims: [{ unitId: U1 }, { unitId: U2 }, { unitId: U1 }],
        related: [{ id: R1 }],
      }),
    ).toEqual({ seenUnitIds: [U1, U2], seenRefundIds: [R1] });
    expect(cashEntrySeen({ claims: [], related: [] })).toEqual({ seenUnitIds: [], seenRefundIds: [] });
  });
  const ok = { entryId: E1, side: "receivable", amount: 1000, entryDate: "2098-08-20", cancelRefundIds: [], ...seen };
  const first = (v: unknown) => {
    const r = ReplaceCashEntryInput.safeParse(v);
    return r.success ? null : r.error.issues[0].message;
  };
  it("検証の順（負は通す）", () => {
    expect(ReplaceCashEntryInput.safeParse(ok).success).toBe(true);
    expect(first({ ...ok, amount: 0 })).toBe("金額は0より大きい値を入力してください。");
    expect(first({ ...ok, amount: 0, entryDate: "" })).toBe("入金日を入力してください。");
    expect(first({ ...ok, amount: NaN })).toBe("金額は0より大きい値を入力してください。");
    expect(first({ ...ok, amount: 1.5 })).toBe("金額は0より大きい値を入力してください。");
    expect(ReplaceCashEntryInput.safeParse({ ...ok, amount: -1500 }).success).toBe(true);
    expect(first({ ...ok, amount: -2147483649 })).toBe("金額が大きすぎます。");
    expect(first({ ...ok, entryDate: "" })).toBe("入金日を入力してください。");
    expect(first({ ...ok, side: "payable", entryDate: "" })).toBe("出金日を入力してください。");
    expect(ReplaceCashEntryInput.parse({ ...ok, memo: " " }).memo).toBeNull();
  });
});

describe("Web 版のみ（返金・取消・修正の文言）", () => {
  it("cashEditCopy・cashEntryKindLabel・refundLabel・cashSummaryTitle", () => {
    const c = cashEditCopy("payable");
    expect(c.title).toBe("出金の修正");
    expect(c.fact).toBe("金額・日付の打ち間違いを直します。現金を返す操作ではありません。");
    expect(c.caption).toBe(
      "現金を返すときは出金を減らさず、未充当の返還を使います。この出金自体が無かったときは取り消します。",
    );
    expect([c.dateLabel, c.amountLabel, c.memoLabel]).toEqual(["出金日 *", "出金額（円）", "メモ"]);
    expect([c.confirmLabel, c.cancelEntryLabel, c.cancelLabel]).toEqual(["修正", "この出金を取り消す", "キャンセル"]);
    expect(c.closeLabel).toBe("閉じる");
    expect(CASH_BUSY.replace).toBe("修正しています…");
    expect(CASH_BUSY.cancel).toBe("取り消しています…");
    expect(refundBusy("receivable")).toBe("返金しています…");
    expect(refundBusy("payable")).toBe("返還しています…");
    expect(refundLabel("receivable")).toBe("返金");
    expect(refundLabel("payable")).toBe("返還");
    expect(defaultRefundMemo("receivable")).toBe("未充当入金の返金");
    expect(defaultRefundMemo("payable")).toBe("未充当出金の返還");
    expect(refundDateRequiredMessage("payable")).toBe("返還日を入力してください。");
    expect([1, -1].map((n) => cashEntryKindLabel("receivable", n))).toEqual(["入金", "返金"]);
    expect([1, -1].map((n) => cashEntryKindLabel("payable", n))).toEqual(["出金", "返還"]);
    expect(cashSummaryTitle("receivable", -5)).toBe("返金の内容");
    expect(cashSummaryTitle("payable", 5)).toBe("出金の内容");
  });

  it("relatedRefundCopy", () => {
    const rep = relatedRefundCopy("receivable", {
      forCancel: false,
      originalAmount: 700000,
      newAmount: 500000,
      refundTotal: 200000,
      count: 1,
    });
    expect(rep.title).toBe("入金の修正");
    expect(rep.fact).toBe("入金額を 700,000円 → 500,000円 に変更します。");
    expect(rep.detail).toBe("この入金には、200,000円の返金記録があります。");
    expect(rep.heading).toBe("返金について");
    expect(rep.question).toBe("この200,000円は、実際に相手へ返しましたか？");
    expect(rep.yesLabel).toBe("はい、実際に返した");
    expect(rep.yesCaption).toBe(
      "返金記録が残っているため、この入金は現在のままでは修正できません。先に返金を取り消す必要があります。",
    );
    expect(rep.noLabel).toBe("いいえ、返していない");
    expect(rep.noCaption).toBe("返金記録を取り消したうえで、入金を 500,000円 に修正します。");
    expect(rep.noChoice).toBe(
      "どちらかを選んでください。実際に返しているときは、先に返金／返還を取り消す必要があります。",
    );
    expect(rep.noPicked).toBe("「いいえ」を選んだので、下のボタンで進めます。");
    expect([rep.confirmLabel, rep.cancelLabel]).toEqual(["修正する", "キャンセル"]);
    const many = relatedRefundCopy("payable", {
      forCancel: true,
      originalAmount: 7000,
      newAmount: 0,
      refundTotal: 3000,
      count: 2,
    });
    expect(many.title).toBe("出金の取消");
    expect(many.fact).toBe("この出金を取り消します。");
    expect(many.detail).toBe("この出金には、合計 3,000円の返還記録があります。");
    expect(many.yesCaption).toBe(
      "返還記録が残っているため、この出金は現在のままでは取り消せません。先に返還を取り消す必要があります。",
    );
    expect(many.noCaption).toBe("返還記録を取り消したうえで、出金を取り消します。");
    expect(many.confirmLabel).toBe("取り消す");
  });

  it("cancelConfirmCopy・refundCopy", () => {
    expect(cancelConfirmCopy("receivable", 1000)).toMatchObject({
      title: "入金の取消",
      fact: "この入金を取り消します。",
      confirmLabel: "取り消す",
    });
    expect(cancelConfirmCopy("payable", -500).fact).toBe("この返還を取り消します。");
    const r = refundCopy("payable", { partnerName: "山田商店", balance: 2000 });
    expect(r.detail).toBe("取引先：山田商店\n現在の未充当出金：2,000 円");
    expect(r.title).toBe("未充当出金の返還");
    expect(r.fact).toBe("未充当出金を現金で返還します。");
    expect(r.caption).toBe("戻す額は下で変えられます。返還すると、未充当出金の残高から減ります。");
    expect(refundCopy("receivable", { partnerName: "A", balance: 1 }).caption).toBe(
      "返す額は下で変えられます。返金すると、未充当入金の残高から減ります。",
    );
    expect(r.prompt).toBe("この内容で実行しますか？");
    expect([r.dateLabel, r.amountLabel, r.confirmLabel, r.cancelLabel]).toEqual([
      "返還日 *",
      "返還する金額（円）",
      "返還",
      "キャンセル",
    ]);
    expect(r.empty).toBe("未充当出金はありません。");
    expect(refundCopy("receivable", { partnerName: "A", balance: 0 }).empty).toBe("未充当入金はありません。");
  });

  it("cashErrorCopy: 返金日の不足は入力不足", () => {
    expect(cashErrorCopy("receivable", { code: "invalid_input", message: "返金日を入力してください。" }).title).toBe(
      "入力不足",
    );
  });
});
