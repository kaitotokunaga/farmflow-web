// 責務: 仕入明細の税率区分の既定。仕入先がインボイス未登録なら非課税、そうでなければ品目区分の既定（Q-038・SPEC-003 §4）
import { NON_TAXABLE_TAX_CATEGORY_ID } from "@/core/tax-categories";

/** false のときだけ非課税。仕入先が未選択（null）は区分の既定 */
export function defaultTaxCategoryId(input: {
  categoryDefaultTaxCategoryId: string;
  partnerHasInvoiceRegistration: boolean | null;
}): string {
  return input.partnerHasInvoiceRegistration === false
    ? NON_TAXABLE_TAX_CATEGORY_ID
    : input.categoryDefaultTaxCategoryId;
}
