// 責務: 仕入明細の数量・金額、伝票の合計・重量ステータス、金額の表示行、区分の範囲。WinUI 版 DocumentAmountService（仕入）・PurchaseWeightService・DocumentTotalsDisplay・PurchaseDocumentRules と同じ結果。数量 null = 未確定（WinUI の 0 に当たる。重量清算の清算重量 0 も null にそろえる）
import { Decimal } from "@/core/decimal";

export type PricingMode = "standard" | "weight_settlement";
export type LineCategory = { pricingMode: PricingMode };

/** 金額に使う数量。重量清算は清算重量が空か 0 なら未確定（null。WinUI PurchaseDetailPage の qty == 0）。標準の空は 0 */
export function settledQuantity(pricingMode: PricingMode, quantity: Decimal | null): Decimal | null {
  if (pricingMode === "standard") return quantity ?? Decimal.ZERO;
  return quantity === null || quantity.isZero() ? null : quantity;
}

/** 標準は総数量を数量に合わせる。重量清算の清算重量 0 は未確定（null） */
export function normalizeQuantities(
  category: LineCategory,
  q: { quantity: Decimal | null; grossQuantity: Decimal | null },
): { grossQuantity: Decimal | null; quantity: Decimal | null } {
  if (category.pricingMode === "standard") {
    const quantity = q.quantity ?? Decimal.ZERO; // null は入力検証が先に止める
    return { grossQuantity: quantity, quantity: q.quantity };
  }
  return { grossQuantity: q.grossQuantity, quantity: settledQuantity(category.pricingMode, q.quantity) };
}

export type WeightStatus = "confirmed" | "not_applicable" | "unconfirmed";

export const WEIGHT_STATUS_LABEL: Record<WeightStatus, string> = {
  confirmed: "清算重量確定済",
  not_applicable: "-",
  unconfirmed: "清算重量未確定",
};

/** 重量清算の行がなければ対象外、清算数量が未入力の行があれば未確定、なければ確定 */
export function weightStatus(lines: readonly { pricingMode: PricingMode; quantity: Decimal | null }[]): WeightStatus {
  const weightLines = lines.filter((l) => l.pricingMode === "weight_settlement");
  if (weightLines.length === 0) return "not_applicable";
  return weightLines.some((l) => l.quantity === null) ? "unconfirmed" : "confirmed";
}

/** 明細のどれかが当該区分に属するか */
export function containsCategory(lineCategoryIds: readonly string[], categoryId: string): boolean {
  return lineCategoryIds.includes(categoryId);
}
