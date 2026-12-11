import { describe, expect, it } from "vitest";
import { Decimal } from "@/core/decimal";
import type { DateOnly } from "@/core/primitives";
import { itemSpecLabel, partnerDetail, periodPreset, summaryText, unitPriceLabel } from "./list-query";

const d = Decimal.parse;
const TODAY = "2026-12-07" as DateOnly;

describe("表示の文", () => {
  it("品目・仕入先・単価", () => {
    expect(itemSpecLabel("紅はるか", "2L")).toBe("紅はるか：2L");
    expect(itemSpecLabel("紅はるか", null)).toBe("紅はるか");
    expect(partnerDetail({ phone: "090", postalCode: null, address: "東京" })).toBe("090 / 東京");
    expect(partnerDetail({ phone: null, postalCode: null, address: null })).toBe("");
    expect(partnerDetail({ phone: "  ", postalCode: "060", address: "" })).toBe("060");
    expect(unitPriceLabel(d("0"))).toBe("単価未入力");
    expect(unitPriceLabel(d("120.50"))).toBe("120.5 円");
  });
  it("summaryText", () => {
    expect(summaryText({ count: 2, taxExcluded: 1234, taxIncluded: 0, unconfirmedCount: 0 })).toBe(
      "2 件 / 外税 1,234 円",
    );
    expect(summaryText({ count: 1, taxExcluded: 0, taxIncluded: 5678, unconfirmedCount: 0 })).toBe(
      "1 件 / 内税 5,678 円",
    );
    expect(summaryText({ count: 3, taxExcluded: 1000, taxIncluded: 2000, unconfirmedCount: 1 })).toBe(
      "3 件 / 外税 1,000 円／内税 2,000 円（うち未確定 1 件）",
    );
    expect(summaryText({ count: 0, taxExcluded: 0, taxIncluded: 0, unconfirmedCount: 0 })).toBe("0 件 / 外税 0 円");
  });
});

describe("periodPreset", () => {
  it("月の初めと終わり", () => {
    expect(periodPreset(TODAY, 2)).toEqual({ from: "2026-10-01", to: "2026-10-31" });
    expect(periodPreset("2026-03-15" as DateOnly, 1)).toEqual({ from: "2026-02-01", to: "2026-02-28" });
  });
});
