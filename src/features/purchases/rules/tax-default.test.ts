// 責務: 明細の税率の既定（区分の既定、インボイス未登録なら非課税）を固定する。Q-038
import { describe, expect, it } from "vitest";
import { NON_TAXABLE_TAX_CATEGORY_ID } from "@/core/tax-categories";
import { defaultTaxCategoryId } from "./tax-default";

const reduced = "reduced-id";

describe("defaultTaxCategoryId", () => {
  it("インボイス未登録の仕入先なら、区分の既定にかかわらず非課税", () => {
    expect(defaultTaxCategoryId({ categoryDefaultTaxCategoryId: reduced, partnerHasInvoiceRegistration: false })).toBe(
      NON_TAXABLE_TAX_CATEGORY_ID,
    );
  });
  it("登録済み・仕入先が未選択なら区分の既定", () => {
    expect(defaultTaxCategoryId({ categoryDefaultTaxCategoryId: reduced, partnerHasInvoiceRegistration: true })).toBe(
      reduced,
    );
    expect(defaultTaxCategoryId({ categoryDefaultTaxCategoryId: reduced, partnerHasInvoiceRegistration: null })).toBe(
      reduced,
    );
  });
});
