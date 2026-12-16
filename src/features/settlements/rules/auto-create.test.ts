import { describe, expect, it } from "vitest";

import type { DateOnly } from "@/core/primitives";

import {
  AutoCreateInput,
  autoCreateConfirmCopy,
  autoCreateErrorCopy,
  autoCreateName,
  autoCreateResultText,
  IMPORT_CARRYOVERS_LABEL,
  beforePeriodText,
  bundleForAutoCreate,
  closingHref,
  parseClosingQuery,
  pendingRowText,
  toSelections,
  type PendingDocument,
} from "./auto-create";

const d = (s: string) => s as DateOnly;
const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const P1 = "11111111-1111-4111-8111-111111111111";
const P2 = "22222222-2222-4222-8222-222222222222";

describe("autoCreateName", () => {
  const n = (side: "receivable" | "payable", name: string, from: string, to: string) =>
    autoCreateName(side, name, d(from), d(to));
  it("同じ月の 1 日〜末日は月の形", () => {
    expect(n("receivable", "山田商店", "2026-12-01", "2026-12-31")).toBe("山田商店 12月分請求");
    expect(n("receivable", "山田商店", "2026-11-01", "2026-11-30")).toBe("山田商店 11月分請求");
    expect(n("payable", "佐藤農園", "2028-02-01", "2028-02-29")).toBe("佐藤農園 2月分支払");
    expect(n("payable", "佐藤農園", "2027-02-01", "2027-02-28")).toBe("佐藤農園 2月分支払");
    expect(n("payable", "佐藤農園", "2027-01-01", "2027-01-31")).toBe("佐藤農園 1月分支払");
  });
  it("それ以外は範囲の形", () => {
    expect(n("receivable", "山田商店", "2026-11-01", "2026-12-31")).toBe("山田商店 2026/11/01〜2026/12/31分請求");
    expect(n("receivable", "山田商店", "2026-12-01", "2026-12-14")).toBe("山田商店 2026/12/01〜2026/12/14分請求");
    expect(n("receivable", "山田商店", "2026-12-02", "2026-12-31")).toBe("山田商店 2026/12/02〜2026/12/31分請求");
    expect(n("payable", "佐藤農園", "2028-02-01", "2028-02-28")).toBe("佐藤農園 2028/02/01〜2028/02/28分支払");
    expect(n("payable", "佐藤農園", "2026-12-01", "2027-01-31")).toBe("佐藤農園 2026/12/01〜2027/01/31分支払");
  });
});

describe("AutoCreateInput", () => {
  const ok = {
    side: "receivable",
    from: "2026-12-01",
    to: "2026-12-31",
    selections: [{ partnerId: P1, categoryIds: [A] }],
  };
  const msg = (v: unknown) => {
    const r = AutoCreateInput.safeParse(v);
    return r.success ? null : { message: r.error.issues[0].message, path: r.error.issues[0].path };
  };
  it("期間・順・区分・取引先の順に最初の誤り", () => {
    expect(msg({ ...ok, from: "" })).toEqual({ message: "開始日・終了日を選んでください。", path: [] });
    expect(msg({ ...ok, from: "2026-13-01" })?.message).toBe("開始日・終了日を選んでください。");
    expect(msg({ ...ok, from: "2027-01-01" })).toEqual({ message: "開始日は終了日以前にしてください。", path: [] });
    expect(msg({ ...ok, selections: [{ partnerId: P1, categoryIds: [] }] })).toEqual({
      message: "区分を1件以上選んでください。",
      path: [],
    });
    expect(msg({ ...ok, selections: [] })?.message).toBe("得意先を1件以上選んでください。");
    expect(msg({ ...ok, side: "payable", selections: [] })?.message).toBe("仕入先を1件以上選んでください。");
    expect(msg({ ...ok, from: "2027-01-01", selections: [] })?.message).toBe("開始日は終了日以前にしてください。");
  });
  it("同じ取引先は和集合に 1 つにまとめ、区分の重複も除く", () => {
    const r = AutoCreateInput.parse({
      ...ok,
      selections: [
        { partnerId: P1, categoryIds: [A, A] },
        { partnerId: P1, categoryIds: [B, A] },
      ],
    });
    expect(r.selections).toEqual([{ partnerId: P1, categoryIds: [A, B] }]);
    expect(r.from).toBe("2026-12-01");
  });
  it("繰越の取り込みは省略すると true、false はそのまま", () => {
    expect(AutoCreateInput.parse(ok).importCarryovers).toBe(true);
    expect(AutoCreateInput.parse({ ...ok, importCarryovers: false }).importCarryovers).toBe(false);
  });
});

describe("bundleForAutoCreate (SettlementAutoCreateService)", () => {
  const doc = (
    id: string,
    partnerId: string,
    partnerName: string,
    date: string,
    categoryIds: string[],
  ): PendingDocument => ({
    id,
    partnerId,
    partnerName,
    date: d(date),
    categoryIds,
  });
  const POTATO = "potato";
  const WEIGHT = "weight";
  it("選んだ区分を持つ伝票だけ。伝票全体が入る", () => {
    const docs = [doc("d1", P1, "S", "2026-12-01", [POTATO]), doc("d2", P1, "S", "2026-12-02", [WEIGHT])];
    expect(bundleForAutoCreate(docs, [{ partnerId: P1, categoryIds: [POTATO] }])).toEqual([
      { partnerId: P1, partnerName: "S", documentIds: ["d1"] },
    ]);
    expect(bundleForAutoCreate(docs, [{ partnerId: P1, categoryIds: [POTATO, WEIGHT] }])[0].documentIds).toEqual([
      "d1",
      "d2",
    ]);
    const mixed = [doc("d3", P1, "S", "2026-12-01", [POTATO, WEIGHT])];
    expect(bundleForAutoCreate(mixed, [{ partnerId: P1, categoryIds: [POTATO] }])[0].documentIds).toEqual(["d3"]);
  });
  it("選んでいない取引先・伝票の無い取引先は出ない", () => {
    const docs = [doc("d1", P1, "S", "2026-12-01", [POTATO]), doc("d2", P2, "T", "2026-12-01", [POTATO])];
    expect(bundleForAutoCreate(docs, [{ partnerId: P1, categoryIds: [POTATO] }]).map((b) => b.partnerId)).toEqual([P1]);
    expect(bundleForAutoCreate(docs, [{ partnerId: P1, categoryIds: [WEIGHT] }])).toEqual([]);
  });
  it("並びは束の最古の日付 → 取引先名 → ID", () => {
    const docs = [
      doc("a", P1, "S", "2026-12-05", [POTATO]),
      doc("b", P1, "S", "2026-12-01", [WEIGHT]),
      doc("c", P2, "T", "2026-12-03", [POTATO]),
    ];
    const sel = [
      { partnerId: P1, categoryIds: [POTATO] },
      { partnerId: P2, categoryIds: [POTATO] },
    ];
    expect(bundleForAutoCreate(docs, sel).map((b) => b.partnerId)).toEqual([P2, P1]);
    const tie = [doc("a", P2, "同名", "2026-12-01", [POTATO]), doc("b", P1, "同名", "2026-12-01", [POTATO])];
    expect(bundleForAutoCreate(tie, sel).map((b) => b.partnerId)).toEqual([P1, P2]);
    const tie2 = [doc("a", P2, "あ", "2026-12-01", [POTATO]), doc("b", P1, "い", "2026-12-01", [POTATO])];
    expect(bundleForAutoCreate(tie2, sel).map((b) => b.partnerId)).toEqual([P2, P1]);
  });
});

describe("toSelections", () => {
  const rows = [
    { partnerId: "P1", categoryId: "A" },
    { partnerId: "P1", categoryId: "B" },
    { partnerId: "P2", categoryId: "C" },
  ];
  it("外した行を除き、区分が 0 の取引先は出さない", () => {
    expect(toSelections(rows, new Set(["P1\u0000B"]))).toEqual([
      { partnerId: "P1", categoryIds: ["A"] },
      { partnerId: "P2", categoryIds: ["C"] },
    ]);
    expect(toSelections(rows, new Set(["P1\u0000B", "P2\u0000C"]))).toEqual([{ partnerId: "P1", categoryIds: ["A"] }]);
  });
});

describe("pendingRowText", () => {
  it("語を前に付ける", () => {
    expect(
      pendingRowText("payable", { documentCount: 9, taxExcluded: 320000, taxIncluded: 0, unconfirmedCount: 1 }),
    ).toBe("仕入 9 件 / 外税 320,000 円（うち未確定 1 件）");
    expect(
      pendingRowText("receivable", { documentCount: 2, taxExcluded: 8000, taxIncluded: 1100, unconfirmedCount: 0 }),
    ).toBe("販売 2 件 / 外税 8,000 円／内税 1,100 円");
    expect(pendingRowText("payable", { documentCount: 1, taxExcluded: 0, taxIncluded: 0, unconfirmedCount: 1 })).toBe(
      "仕入 1 件 / 外税 0 円（うち未確定 1 件）",
    );
  });
});

describe("parseClosingQuery / closingHref", () => {
  const today = d("2026-12-14");
  it("既定・側・期間", () => {
    expect(parseClosingQuery({}, today)).toEqual({ side: "receivable", from: "2026-12-01", to: "2026-12-31" });
    expect(parseClosingQuery({ side: "payable" }, today).side).toBe("payable");
    expect(parseClosingQuery({ side: "x" }, today).side).toBe("receivable");
    const r = parseClosingQuery({ from: "2026-12-20", to: "2026-12-05" }, today);
    expect([r.from, r.to]).toEqual(["2026-12-05", "2026-12-20"]);
  });
  it("渡したキーだけ", () => {
    expect(closingHref({})).toBe("/closing");
    expect(closingHref({ side: "payable", from: d("2026-12-01"), to: d("2026-12-31") })).toBe(
      "/closing?side=payable&from=2026-12-01&to=2026-12-31",
    );
    expect(closingHref({ side: "payable" })).toBe("/closing?side=payable");
  });
});

describe("文言", () => {
  it("確認・結果・帯", () => {
    expect(autoCreateConfirmCopy("payable", 2, 1)).toEqual({
      title: "支払の自動作成",
      fact: "仕入先 2 件に支払を作成します。",
      caption: "単価未入力が 1 件あります",
      confirmLabel: "実行",
      cancelLabel: "キャンセル",
    });
    expect(autoCreateConfirmCopy("payable", 2, 0).caption).toBeUndefined();
    expect(autoCreateResultText("receivable", 0)).toBe("作成対象はありませんでした。");
    expect(autoCreateResultText("receivable", 3)).toBe("3 件の請求を作成しました。");
    expect(autoCreateResultText("receivable", 1, 1)).toBe("1 件の請求を作成しました。\n繰越取込 1 件。");
    expect(autoCreateResultText("receivable", 1, 0)).toBe("1 件の請求を作成しました。");
    expect(IMPORT_CARRYOVERS_LABEL).toBe("未解消の差額を繰越として取り込む（既定オン）");
    expect(beforePeriodText("receivable", 3, d("2026-10-02"))).toBe(
      "期間より前に未算入の販売が 3 件あります（最古 2026/10/02）。",
    );
  });
  it("誤りの題", () => {
    const e = (side: "receivable" | "payable", message: string, code: "invalid_input" | "conflict" = "invalid_input") =>
      autoCreateErrorCopy(side, { code, message });
    expect(e("receivable", "区分を1件以上選んでください。")).toEqual({
      title: "入力不足",
      description: "区分を1件以上選んでください。\n入力を直してから、もう一度操作してください。",
    });
    expect(e("receivable", "得意先を1件以上選んでください。")).toEqual({
      title: "自動作成",
      description: "得意先を1件以上選んでください。",
    });
    expect(e("receivable", "x", "conflict")).toEqual({
      title: "自動作成に失敗しました",
      description: "x\n内容を確認して、もう一度操作してください。",
    });
  });
});
