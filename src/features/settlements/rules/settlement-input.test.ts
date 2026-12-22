import { describe, expect, it } from "vitest";

import { Decimal } from "@/core/decimal";
import { REDUCED_TAX_CATEGORY_ID } from "@/core/tax-categories";

import {
  adjustmentAmount,
  editedAdjustmentAmount,
  firstSaveIssue,
  newSettlementDefaults,
  normalizeTransferDueDate,
  partnerLockedMessage,
  payableWeightBlocked,
  SavePrintLayoutInput,
  SaveSettlementUnitInput,
  SELECTION_CHANGED_MESSAGE,
} from "./settlement-input";

const d = Decimal.parse;
const PARTNER = "aaaaaaaa-0000-4000-8000-000000000010";
const SPEC = "aaaaaaaa-0000-4000-8000-000000000001";
const DOC = "aaaaaaaa-0000-4000-8000-000000000020";

const empty = (side: "receivable" | "payable") => ({
  id: null,
  version: null,
  side,
  partnerId: "",
  name: "",
  issueDate: "",
  transferDueDate: "",
  sealChoice: "round",
  memo: "",
  internalMemo: "",
  documentIds: [] as string[],
  adjustments: [] as unknown[],
  renumberConfirmed: false,
});
const adjustmentRow = (over: Record<string, unknown> = {}) => ({
  specId: SPEC,
  quantity: "1",
  unitPrice: "100",
  unitPriceTaxMode: "exclusive",
  taxCategoryId: null,
  ...over,
});
const filled = (side: "receivable" | "payable" = "receivable") => ({
  ...empty(side),
  partnerId: PARTNER,
  name: "8月分",
  issueDate: "2026-08-20",
  transferDueDate: side === "receivable" ? "2026-09-05" : "",
});

describe("調整行の金額（adjustmentAmount）", () => {
  it("数量 × 単価を端数処理し、負なら減算に寄せる", () => {
    expect(adjustmentAmount(d("-1.5"), d("3"), "floor")).toEqual({ sign: "subtract", amount: 5 });
    expect(adjustmentAmount(d("-1.5"), d("3"), "ceiling")).toEqual({ sign: "subtract", amount: 4 });
    expect(adjustmentAmount(d("1"), d("0"), "floor")).toEqual({ sign: "add", amount: 0 });
    expect(adjustmentAmount(d("2"), d("1.5"), "round_half_up")).toEqual({ sign: "add", amount: 3 });
  });
});

describe("入力中の調整行の金額（editedAdjustmentAmount）", () => {
  const stored = { specId: SPEC, quantity: "1.5000", unitPrice: "3.0000", sign: "add" as const, amount: 4 };
  const row = (specId: string, quantity: string) => ({ specId, quantity: d(quantity), unitPrice: d("3") });
  it("保存済みの行で規格・数量・単価が読んだときのままなら保存済みの金額（サーバーの保存と同じ判定）", () => {
    expect(editedAdjustmentAmount(row(SPEC, "1.5"), stored, "ceiling")).toEqual({ sign: "add", amount: 4 });
  });
  it("変えた行・新しい行は発行日の端数処理で計算し直す", () => {
    expect(editedAdjustmentAmount(row(SPEC, "-1.5"), stored, "floor")).toEqual({ sign: "subtract", amount: 5 });
    expect(editedAdjustmentAmount(row(DOC, "1.5"), stored, "ceiling")).toEqual({ sign: "add", amount: 5 });
    expect(editedAdjustmentAmount(row(SPEC, "1.5"), null, "ceiling")).toEqual({ sign: "add", amount: 5 });
  });
});

describe("SettlementTransferDueDateTests", () => {
  it("請求で期日が無ければ発行日（Receivable_defaults_missing_due_date_to_issue_date）", () => {
    expect(normalizeTransferDueDate("receivable", "2026-08-20", null)).toBe("2026-08-20");
  });
  it("請求で期日が発行日より前なら発行日（Receivable_clamps_due_date_before_issue_date）", () => {
    expect(normalizeTransferDueDate("receivable", "2026-08-20", "2026-08-10")).toBe("2026-08-20");
  });
  it("請求で期日が発行日以後ならそのまま（Receivable_keeps_due_date_on_or_after_issue_date）", () => {
    expect(normalizeTransferDueDate("receivable", "2026-08-20", "2026-09-05")).toBe("2026-09-05");
  });
  it("支払は期日を持たない（Payable_does_not_keep_transfer_due_date）", () => {
    expect(normalizeTransferDueDate("payable", "2026-08-20", "2026-09-05")).toBeNull();
  });
  it("新規の既定は発行日・振込期日とも今日、印鑑は丸印（未設定の発行日は today・Settlement_unit_defaults_seal_choice_to_round）", () => {
    expect(newSettlementDefaults("2026-08-28")).toEqual({
      issueDate: "2026-08-28",
      transferDueDate: "2026-08-28",
      sealChoice: "round",
    });
  });
});

describe("保存の検証（firstSaveIssue）", () => {
  it("取引先の文言は side で選ぶ", () => {
    expect(firstSaveIssue(empty("receivable"))).toEqual({ title: "入力不足", message: "得意先は必須です。" });
    expect(firstSaveIssue(empty("payable"))).toEqual({ title: "入力不足", message: "仕入先は必須です。" });
  });

  it("WinUI の順に最初の 1 つ", () => {
    const base = { ...empty("receivable"), partnerId: PARTNER };
    expect(firstSaveIssue(base)).toEqual({ title: "入力不足", message: "名称は必須です。" });
    const named = { ...base, name: "8月分", adjustments: [adjustmentRow({ quantity: "0" })] };
    expect(firstSaveIssue(named)).toEqual({
      title: "入力不足",
      message: "調整明細の数量は0以外を入力してください。",
    });
    expect(firstSaveIssue({ ...named, adjustments: [] })).toEqual({ title: "入力不足", message: "発行日は必須です。" });
    expect(firstSaveIssue({ ...named, adjustments: [], issueDate: "2026-08-20" })).toEqual({
      title: "入力不足",
      message: "振込期日は必須です。",
    });
    expect(
      firstSaveIssue({ ...named, adjustments: [], issueDate: "2026-08-20", transferDueDate: "2026-08-10" }),
    ).toEqual({ title: "入力エラー", message: "振込期日は発行日以降を選んでください。" });
  });

  it("支払は期日が空でも通り、変換後は null", () => {
    expect(firstSaveIssue(filled("payable"))).toBeNull();
    expect(SaveSettlementUnitInput.parse(filled("payable")).transferDueDate).toBeNull();
  });

  it("そろった請求は通る", () => {
    expect(firstSaveIssue(filled())).toBeNull();
  });
});

describe("保存の入力の変換（SaveSettlementUnitInput）", () => {
  it("調整行の税率区分が無ければ軽減税率、単価 0 は通る", () => {
    const r = SaveSettlementUnitInput.parse({ ...filled(), adjustments: [adjustmentRow({ unitPrice: "0" })] });
    expect(r.adjustments[0].taxCategoryId).toBe(REDUCED_TAX_CATEGORY_ID);
    expect(r.adjustments[0].unitPrice.isZero()).toBe(true);
  });

  it("調整行の id は省けば null（新しい行）、保存済みの行は id を持つ", () => {
    const id = "00000000-0000-4000-8000-0000000000a1";
    const r = SaveSettlementUnitInput.parse({ ...filled(), adjustments: [adjustmentRow({}), adjustmentRow({ id })] });
    expect(r.adjustments.map((a) => a.id)).toEqual([null, id]);
  });

  it("対象取引の重複は選び直しの誤り", () => {
    const r = SaveSettlementUnitInput.safeParse({ ...filled(), documentIds: [DOC, DOC] });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0].message).toBe(SELECTION_CHANGED_MESSAGE);
  });

  it("名称・メモを trim し、空のメモは null", () => {
    const r = SaveSettlementUnitInput.parse({ ...filled(), name: " 8月分 ", memo: "  ", internalMemo: " 社内 " });
    expect(r.name).toBe("8月分");
    expect(r.memo).toBeNull();
    expect(r.internalMemo).toBe("社内");
  });

  it("取引先の id は小文字にそろえる（DB の値と比べるため。F-072）", () => {
    const r = SaveSettlementUnitInput.parse({ ...filled(), partnerId: PARTNER.toUpperCase() });
    expect(r.partnerId).toBe(PARTNER.toLowerCase());
  });
});

describe("保存の入力の細部", () => {
  it("空の単価は 0（WinUI と同じ）", () => {
    const r = SaveSettlementUnitInput.parse({ ...filled(), adjustments: [adjustmentRow({ unitPrice: "" })] });
    expect(r.adjustments[0].unitPrice.isZero()).toBe(true);
  });

  it("欄の形の誤り（数値でない数量）は WinUI の順の検証より先に出る（画面は未完成の行を除いてから送る）", () => {
    expect(firstSaveIssue({ ...empty("receivable"), adjustments: [adjustmentRow({ quantity: "abc" })] })).toEqual({
      title: "入力エラー",
      message: "数値で入力してください。",
    });
  });
});

describe("調整行の品目と数量（WinUI IsCompleteLine・Detail.xaml.cs:3480）", () => {
  const ROW = "aaaaaaaa-0000-4000-8000-000000000030";
  it("品目のある行で数量が空なら「調整明細の数量は0以外を入力してください。」で止める", () => {
    expect(firstSaveIssue({ ...filled(), adjustments: [adjustmentRow({ quantity: "" })] })).toEqual({
      title: "入力不足",
      message: "調整明細の数量は0以外を入力してください。",
    });
  });
  it("品目の無い新しい行は日本語の文言で止める（画面は送らない）", () => {
    expect(firstSaveIssue({ ...filled(), adjustments: [adjustmentRow({ specId: "" })] })).toEqual({
      title: "入力不足",
      message: "調整明細の品目を選んでください。",
    });
    expect(firstSaveIssue({ ...filled(), adjustments: [adjustmentRow({ specId: null })] })?.message).toBe(
      "調整明細の品目を選んでください。",
    );
  });
  it("品目の無い保存済みの行（spec_id NULL）は通り、specId は null", () => {
    const r = SaveSettlementUnitInput.parse({ ...filled(), adjustments: [adjustmentRow({ id: ROW, specId: "" })] });
    expect(r.adjustments[0].specId).toBeNull();
  });
  it("品目の無い保存済みの行は、数量・単価が同じなら保存済みの符号つきの金額のまま（区分を変えて品目が外れても）", () => {
    const stored = { quantity: "1.0000", unitPrice: "-500.5000", sign: "subtract" as const, amount: 500 };
    const row = { specId: null, quantity: d("1"), unitPrice: d("-500.5") };
    expect(editedAdjustmentAmount(row, { ...stored, specId: null }, "floor")).toEqual({
      sign: "subtract",
      amount: 500,
    });
    expect(editedAdjustmentAmount(row, { ...stored, specId: SPEC }, "floor")).toEqual({
      sign: "subtract",
      amount: 500,
    });
    expect(editedAdjustmentAmount({ ...row, quantity: d("2") }, { ...stored, specId: null }, "floor")).toEqual({
      sign: "subtract",
      amount: 1001,
    });
  });
});

describe("入出金まわりの文言", () => {
  it("payableWeightBlocked は動作の語を差し込む", () => {
    expect(payableWeightBlocked("出金")).toEqual({
      title: "清算重量未確定",
      fact: "所属の仕入に清算重量未確定の明細があるため、出金できません。",
      caption: "仕入詳細で清算重量を入力し、重量を確定してから操作してください。",
    });
    expect(payableWeightBlocked("交付").fact).toBe("所属の仕入に清算重量未確定の明細があるため、交付できません。");
  });

  it("partnerLockedMessage は取引先を変えられない", () => {
    expect(partnerLockedMessage("receivable")).toBe("入金・相殺・繰越のある請求は、得意先を変えられません。");
    expect(partnerLockedMessage("payable")).toBe("出金・相殺・繰越のある支払は、仕入先を変えられません。");
  });
});

describe("印刷内容調整の入力の上限（SavePrintLayoutInput）", () => {
  let seq = 0;
  const id = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`;
  const memberOf = () => ({ documentId: DOC, lineId: id(), specId: SPEC, sourcePartnerId: null });
  const group = (members: number) => ({
    id: id(),
    sortOrder: 0,
    displayDate: null,
    displayItemId: null,
    displayPartnerId: null,
    memo: null,
    showSpec: false,
    members: Array.from({ length: members }, memberOf),
  });
  const input = (mergeGroups: ReturnType<typeof group>[], lineSpecs = 0) => ({
    id: PARTNER,
    version: 1,
    layout: {
      mergeGroups,
      lineSpecs: Array.from({ length: lineSpecs }, () => ({ documentId: DOC, lineId: id(), showSpec: false })),
    },
  });
  it("グループ 500・メンバー 500・規格表示 5000 までは通り、超えると落ちる", () => {
    expect(SavePrintLayoutInput.safeParse(input([group(500)], 5000)).success).toBe(true);
    expect(SavePrintLayoutInput.safeParse(input(Array.from({ length: 500 }, () => group(2)))).success).toBe(true);
    expect(SavePrintLayoutInput.safeParse(input(Array.from({ length: 501 }, () => group(2)))).success).toBe(false);
    expect(SavePrintLayoutInput.safeParse(input([group(501)])).success).toBe(false);
    expect(SavePrintLayoutInput.safeParse(input([], 5001)).success).toBe(false);
  });
});
