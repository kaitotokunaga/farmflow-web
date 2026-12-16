import { describe, expect, it } from "vitest";

import {
  cashLogTitle,
  comparePartnerLogs,
  documentTotalsText,
  isAlertAmount,
  logDeliveryDate,
  logDetailTitle,
  logHref,
  logTitle,
  parsePartnerListFilter,
  parsePartnerLogFilter,
  PARTNER_DETAIL_COPY,
  PARTNER_LIST_COPY,
  PARTNER_LOG_KINDS,
  purchaseActivityText,
  purchaseLogAmountText,
  salesActivityText,
  toPartnerListQuery,
  toPartnerLogQuery,
  type PartnerLogKind,
} from "./partner-activity";

const log = (kind: PartnerLogKind, over: { date?: string; createdAt?: string; id?: string } = {}) => ({
  kind,
  date: "2098-08-20",
  createdAt: "2098-08-20T00:00:00.000Z",
  id: "a",
  ...over,
});
const sorted = (rows: ReturnType<typeof log>[]) => [...rows].sort(comparePartnerLogs).map((r) => r.kind);

describe("PartnerActivityServiceTests", () => {
  it("Same_day_logs_put_disbursement_above_payable_above_purchase", () => {
    const rows = [log("purchase", { id: "1" }), log("purchase", { id: "2" }), log("payable"), log("disbursement")];
    expect(sorted(rows)).toEqual(["disbursement", "payable", "purchase", "purchase"]);
    expect(sorted([...rows].reverse())).toEqual(["disbursement", "payable", "purchase", "purchase"]);
  });

  it("Same_day_logs_put_receipt_above_receivable_above_sales", () => {
    const rows = [log("sales"), log("receivable"), log("receipt")];
    expect(sorted(rows)).toEqual(["receipt", "receivable", "sales"]);
    expect(sorted([...rows].reverse())).toEqual(["receipt", "receivable", "sales"]);
  });

  it("Refund_log_title_says_refund_not_receipt", () => {
    expect(cashLogTitle("receivable", 1500, false)).toBe("入金");
    expect(cashLogTitle("receivable", -500, false)).toBe("返金");
    expect(cashLogTitle("payable", -500, true)).toBe("返還（取消済）");
    expect(logTitle("offset", false)).toBe("相殺");
    expect(logTitle("offset", true)).toBe("相殺（取消済）");
  });
});

describe("Web 版のみ（取引先のログ・一覧の規則）", () => {
  it("並び: 日付の降順 → 順位 → 相殺・繰越は請求の上 → 作成時刻 → id の降順", () => {
    expect(
      sorted([log("receipt", { date: "2098-08-19" }), log("sales", { date: "2098-08-21" }), log("issue")]),
    ).toEqual(["sales", "issue", "receipt"]);
    expect(sorted([log("receivable"), log("offset"), log("carryover"), log("receipt")])).toEqual([
      "receipt",
      "offset",
      "carryover",
      "receivable",
    ]);
    const a = log("receipt", { id: "a", createdAt: "2098-08-20T00:00:01.000Z" });
    const b = log("receipt", { id: "b", createdAt: "2098-08-20T00:00:01.000Z" });
    const c = log("receipt", { id: "c", createdAt: "2098-08-20T00:00:02.000Z" });
    expect([a, b, c].sort(comparePartnerLogs).map((r) => r.id)).toEqual(["c", "b", "a"]);
  });

  it("documentTotalsText・purchaseLogAmountText・isAlertAmount", () => {
    expect(documentTotalsText(0, 800)).toBe("内税 800 円");
    expect(documentTotalsText(500, 300)).toBe("外税 500 円／内税 300 円");
    expect(documentTotalsText(0, 0)).toBe("外税 0 円");
    expect(purchaseLogAmountText({ ex: 0, inc: 0, unconfirmed: true })).toBe("未確定");
    expect(purchaseLogAmountText({ ex: 1000, inc: 0, unconfirmed: true })).toBe("外税 1,000 円");
    expect(purchaseLogAmountText({ ex: 0, inc: 0, unconfirmed: false })).toBe("外税 0 円");
    expect(isAlertAmount(0, 0)).toBe(false);
    expect(isAlertAmount(0, 1)).toBe(true);
    expect(isAlertAmount(-500)).toBe(false);
    expect(isAlertAmount(1)).toBe(true);
  });

  it("purchaseActivityText・salesActivityText（円の前に空白なし）", () => {
    expect(purchaseActivityText(12, 900000)).toBe("仕入 12件 / 支払 900,000円");
    expect(salesActivityText(1200, 0)).toBe("販売 1,200件 / 請求 0円");
  });

  it("画面の語", () => {
    expect(PARTNER_LIST_COPY.title).toBe("取引先一覧");
    expect(PARTNER_LIST_COPY.empty).toBe("該当する取引先はありません");
    expect(PARTNER_DETAIL_COPY.empty).toBe("この期間の履歴はありません");
    expect(PARTNER_DETAIL_COPY.backLabel).toBe("一覧へ");
    expect(PARTNER_DETAIL_COPY.columns).toEqual(["日付", "種別", "番号", "納品日", "詳細", "金額", "メモ"]);
    expect(PARTNER_LOG_KINDS).toHaveLength(9);
  });

  it("parsePartnerListFilter・toPartnerListQuery", () => {
    const id = "aaaaaaaa-0000-4000-8000-000000000001";
    expect(parsePartnerListFilter({ purchase: "needs", q: " 山田 " })).toEqual({
      partnerId: null,
      purchase: "needs",
      sales: "all",
      q: "山田",
    });
    expect(parsePartnerListFilter({ partner: "x", sales: "bad" }).partnerId).toBeNull();
    expect(parsePartnerListFilter({ partner: id }).partnerId).toBe(id);
    expect(toPartnerListQuery(parsePartnerListFilter({}))).toBe("");
    expect(toPartnerListQuery(parsePartnerListFilter({ partner: id, sales: "needs", q: "山田" }))).toBe(
      `partner=${id}&sales=needs&q=${encodeURIComponent("山田")}`,
    );
  });

  it("parsePartnerLogFilter・toPartnerLogQuery", () => {
    expect(parsePartnerLogFilter({ kinds: "receipt,disbursement,x" }).kinds).toEqual(["receipt", "disbursement"]);
    expect(parsePartnerLogFilter({ kinds: "x" }).kinds).toEqual([...PARTNER_LOG_KINDS]);
    expect(parsePartnerLogFilter({})).toEqual({ kinds: [...PARTNER_LOG_KINDS], from: null, to: null, page: 1 });
    expect(parsePartnerLogFilter({ from: "2098-08-31", to: "2098-08-01" })).toMatchObject({
      from: "2098-08-31",
      to: "2098-08-01",
    });
    expect(parsePartnerLogFilter({ from: "2098-08-05" })).toMatchObject({ from: "2098-08-05", to: null });
    expect(parsePartnerLogFilter({ to: "2098-13-45" })).toMatchObject({ to: null });
    expect(parsePartnerLogFilter({ page: "3" }).page).toBe(3);
    expect(toPartnerLogQuery(parsePartnerLogFilter({}))).toBe("");
    expect(toPartnerLogQuery(parsePartnerLogFilter({ kinds: "receipt" }), { entry: "E" })).toBe(
      "kinds=receipt&entry=E",
    );
    expect(toPartnerLogQuery(parsePartnerLogFilter({ kinds: "receipt,payable" }))).toBe("kinds=payable,receipt");
    expect(toPartnerLogQuery(parsePartnerLogFilter({ from: "2098-08-01", page: "2" }), { refund: "payable" })).toBe(
      "from=2098-08-01&page=2&refund=payable",
    );
    // entry・refund は条件に入れない
    expect(parsePartnerLogFilter({ entry: "E", refund: "payable" })).toEqual(parsePartnerLogFilter({}));
  });
});

describe("ログの行の文と行き先（Web 版のみ）", () => {
  it("納品日は yyyy/MM/dd、無ければ —", () => {
    expect(logDeliveryDate("2098-08-03")).toBe("2098/08/03");
    expect(logDeliveryDate(null)).toBe("—");
  });
  it("品目の行の頭は取引先名（重複は 1 つ、無ければ -）（WinUI DocumentLineDetailDisplay.FormatSalesLine）", () => {
    expect(logDetailTitle(["山田"], "トマト")).toBe("山田 トマト");
    expect(logDetailTitle(["山田", "佐藤", "山田"], "トマト")).toBe("山田、佐藤 トマト");
    expect(logDetailTitle([], "トマト")).toBe("- トマト");
  });
  it("行き先: 仕入は区分つき、販売・出庫は販売、請求・支払はその詳細、入出金は充当先（無ければ null）", () => {
    const id = "i";
    expect(logHref({ kind: "purchase", id, categoryId: "c" })).toBe("/purchases/c/i");
    expect(logHref({ kind: "purchase", id, categoryId: null })).toBeNull();
    expect(logHref({ kind: "sales", id })).toBe("/sales/i");
    expect(logHref({ kind: "issue", id })).toBe("/sales/i");
    expect(logHref({ kind: "receivable", id })).toBe("/invoices/i");
    expect(logHref({ kind: "payable", id })).toBe("/payments/i");
    expect(logHref({ kind: "receipt", id, unitId: "u" })).toBe("/invoices/u");
    expect(logHref({ kind: "disbursement", id, unitId: "u" })).toBe("/payments/u");
    expect(logHref({ kind: "receipt", id, unitId: null })).toBeNull();
    expect(logHref({ kind: "offset", id, unitId: "u" })).toBe("/invoices/u");
    expect(logHref({ kind: "offset", id, unitId: null })).toBeNull();
  });
  it("行き先: 繰越は先の請求／支払（side で選ぶ。先が無ければ null）", () => {
    const id = "i";
    expect(logHref({ kind: "carryover", id, unitId: "u", side: "payable" })).toBe("/payments/u");
    expect(logHref({ kind: "carryover", id, unitId: "u", side: "receivable" })).toBe("/invoices/u");
    expect(logHref({ kind: "carryover", id, unitId: null, side: "payable" })).toBeNull();
    expect(logHref({ kind: "carryover", id, unitId: "u", side: null })).toBeNull();
  });
});
