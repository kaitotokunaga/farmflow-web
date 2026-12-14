import { describe, expect, it } from "vitest";

import { canTransition, deliveryAfterClose, printContentChanged, type PrintContent } from "./delivery-status";
import type { AdjustmentLine } from "./settlement-input";

const adjustment = (over: Partial<AdjustmentLine> = {}): AdjustmentLine => ({
  specId: "aaaaaaaa-0000-4000-8000-000000000001",
  name: "運賃",
  quantity: "1",
  unitName: "式",
  unitPrice: "1000",
  unitPriceTaxMode: "exclusive",
  sign: "add",
  amount: 1000,
  taxCategoryId: "12121212-1212-1212-1212-121212121203",
  memo: null,
  ...over,
});

const content = (over: Partial<PrintContent> = {}): PrintContent => ({
  name: "8月分",
  issueDate: "2026-08-01",
  transferDueDate: "2026-08-01",
  memo: "out",
  sealChoice: "round",
  partnerId: "aaaaaaaa-0000-4000-8000-000000000010",
  documentIds: ["aaaaaaaa-0000-4000-8000-000000000020", "aaaaaaaa-0000-4000-8000-000000000021"],
  amounts: {
    documentsTotal: 1000,
    adjustmentsTotal: 0,
    taxTotal: 100,
    clearingAmount: 1100,
    offsetAmount: 0,
    carryoverAmount: 0,
    targetAmount: 1100,
  },
  adjustments: [],
  printLayout: { mergeGroups: [], lineSpecs: [] },
  ...over,
});

const quiet = { reclosedByDocument: false, printChanged: false, resetsDelivery: false };

describe("DeliveryStatusRulesTests", () => {
  it("未交付と再交付必要から交付済にできる（Delivered_from_undelivered_and_needs_redelivery）", () => {
    expect(canTransition("undelivered", "delivered")).toBe(true);
    expect(canTransition("needs_redelivery", "delivered")).toBe(true);
  });

  it("再交付必要から未交付には戻せない（Needs_redelivery_cannot_go_undelivered）", () => {
    expect(canTransition("needs_redelivery", "undelivered")).toBe(false);
  });

  it("未交付は締め直しても再交付必要にならない（Undelivered_does_not_become_needs_redelivery）", () => {
    expect(deliveryAfterClose("undelivered", { ...quiet, reclosedByDocument: true })).toBe("undelivered");
    expect(deliveryAfterClose("undelivered", { ...quiet, printChanged: true })).toBe("undelivered");
  });

  it("交付済は伝票からの締め直しで再交付必要になる（Delivered_becomes_needs_redelivery）", () => {
    expect(deliveryAfterClose("delivered", { ...quiet, reclosedByDocument: true })).toBe("needs_redelivery");
    expect(deliveryAfterClose("delivered", { ...quiet, printChanged: true })).toBe("needs_redelivery");
    expect(deliveryAfterClose("delivered", quiet)).toBe("delivered");
  });

  it("システムの戻しは再交付必要も未交付にする（System_reset_allows_needs_redelivery_to_undelivered）", () => {
    expect(deliveryAfterClose("needs_redelivery", { ...quiet, resetsDelivery: true })).toBe("undelivered");
    expect(deliveryAfterClose("delivered", { ...quiet, reclosedByDocument: true, resetsDelivery: true })).toBe(
      "undelivered",
    );
  });

  it("内部メモ・充当の違いは見ず、メモの違いは見る（Print_content_ignores_internal_memo_and_cash）", () => {
    // 内部メモ・充当は PrintContent に入らない
    expect(printContentChanged(content(), content())).toBe(false);
    expect(printContentChanged(content(), content({ memo: "changed" }))).toBe(true);
  });

  it("印鑑の違いを見る（Print_content_detects_seal_choice_change）", () => {
    expect(printContentChanged(content({ sealChoice: "round" }), content({ sealChoice: "square" }))).toBe(true);
  });

  it("調整行の単価税区分の違いを見て、戻せば同じ（Print_content_detects_adjustment_line_tax_mode_change）", () => {
    const before = content({ adjustments: [adjustment({ unitPriceTaxMode: "exclusive" })] });
    expect(printContentChanged(before, content({ adjustments: [adjustment({ unitPriceTaxMode: "inclusive" })] }))).toBe(
      true,
    );
    expect(printContentChanged(before, content({ adjustments: [adjustment({ unitPriceTaxMode: "exclusive" })] }))).toBe(
      false,
    );
  });
});

describe("printContentChanged（Web 版）", () => {
  it("前が無ければ変わっていない", () => {
    expect(printContentChanged(null, content())).toBe(false);
  });

  it("対象取引は集合で比べる（並びだけの違いは見ない）", () => {
    const before = content();
    expect(printContentChanged(before, content({ documentIds: [...before.documentIds].reverse() }))).toBe(false);
    expect(printContentChanged(before, content({ documentIds: [before.documentIds[0]] }))).toBe(true);
  });

  it("調整行は中身で比べる（数量の書き方の違いは見ない）", () => {
    const before = content({ adjustments: [adjustment({ quantity: "1" })] });
    expect(printContentChanged(before, content({ adjustments: [adjustment({ quantity: "1.0000" })] }))).toBe(false);
    expect(printContentChanged(before, content({ adjustments: [adjustment({ quantity: "2" })] }))).toBe(true);
  });

  it("締めた金額・印字の配置の違いを見る", () => {
    expect(printContentChanged(content(), content({ amounts: { ...content().amounts, targetAmount: 1200 } }))).toBe(
      true,
    );
    expect(
      printContentChanged(
        content(),
        content({
          printLayout: {
            mergeGroups: [],
            lineSpecs: [
              {
                documentId: "aaaaaaaa-0000-4000-8000-000000000020",
                lineId: "aaaaaaaa-0000-4000-8000-000000000030",
                showSpec: true,
              },
            ],
          },
        }),
      ),
    ).toBe(true);
  });
});

describe("SettlementBalanceTests", () => {
  it("交付済の請求のメモを変えて保存すると再交付必要（Print_memo_change_marks_needs_redelivery）", () => {
    const printChanged = printContentChanged(content(), content({ memo: "印字メモ変更" }));
    expect(deliveryAfterClose("delivered", { ...quiet, printChanged })).toBe("needs_redelivery");
  });
});
