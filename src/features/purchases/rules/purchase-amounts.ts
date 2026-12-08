// 責務: 仕入明細の数量・金額、伝票の合計・重量ステータス、金額の表示行、区分の範囲。WinUI 版 DocumentAmountService（仕入）・PurchaseWeightService・DocumentTotalsDisplay・PurchaseDocumentRules と同じ結果。数量 null = 未確定（WinUI の 0 に当たる。重量清算の清算重量 0 も null にそろえる）
import { Decimal, formatN0 } from "@/core/decimal";
import { roundYen, type RoundingMethod } from "@/core/money-rounding";
import { tryParseDecimalInput } from "@/core/decimal-input-parsing";

export type PricingMode = "standard" | "weight_settlement";
export type LineCategory = { pricingMode: PricingMode; requiresStrictInboundQuantity: boolean };
type TaxMode = "exclusive" | "inclusive";

export const AMOUNT_UNCONFIRMED = "未確定";
/** 明細金額が円の整数（int32）に収まらないとき。画面と保存で同じ文言 */
export const AMOUNT_TOO_LARGE_MESSAGE = "金額が大きすぎます。数量と単価を確かめてください。";

/** 金額に使う数量。重量清算は清算重量が空か 0 なら未確定（null。WinUI PurchaseDetailPage の qty == 0）。標準の空は 0 */
export function settledQuantity(pricingMode: PricingMode, quantity: Decimal | null): Decimal | null {
  if (pricingMode === "standard") return quantity ?? Decimal.ZERO;
  return quantity === null || quantity.isZero() ? null : quantity;
}

/** 標準は総数量・入庫数量を数量に合わせる。重量清算は入庫数量が（厳密なら入力、でなければ総数量）、清算重量 0 は未確定（null） */
export function normalizeQuantities(
  category: LineCategory,
  q: { quantity: Decimal | null; grossQuantity: Decimal | null; inboundQuantity: Decimal | null },
): { grossQuantity: Decimal | null; inboundQuantity: Decimal; quantity: Decimal | null } {
  if (category.pricingMode === "standard") {
    const quantity = q.quantity ?? Decimal.ZERO; // null は入力検証が先に止める
    return { grossQuantity: quantity, inboundQuantity: quantity, quantity: q.quantity };
  }
  const inbound = category.requiresStrictInboundQuantity ? q.inboundQuantity : q.grossQuantity;
  return {
    grossQuantity: q.grossQuantity,
    inboundQuantity: inbound ?? Decimal.ZERO,
    quantity: settledQuantity(category.pricingMode, q.quantity),
  };
}

/** 数量 × 単価を伝票の端数規則で円にする。数量が未確定なら null */
export function lineAmount(quantity: Decimal | null, unitPrice: Decimal, method: RoundingMethod): number | null {
  return quantity === null ? null : roundYen(quantity.mul(unitPrice), method);
}

/** 確定の行だけを税区分ごとに足す。1 行でも未確定なら unconfirmed */
export function documentTotals(lines: readonly { lineAmount: number | null; unitPriceTaxMode: TaxMode }[]): {
  taxExcluded: number;
  taxIncluded: number;
  unconfirmed: boolean;
} {
  let taxExcluded = 0;
  let taxIncluded = 0;
  let unconfirmed = false;
  for (const l of lines) {
    if (l.lineAmount === null) unconfirmed = true;
    else if (l.unitPriceTaxMode === "inclusive") taxIncluded += l.lineAmount;
    else taxExcluded += l.lineAmount;
  }
  return { taxExcluded, taxIncluded, unconfirmed };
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

const yen = (n: number) => formatN0(Decimal.fromInt(n));

/** 伝票の合計の表示行。未確定は「未確定」だけ。0 の税区分は出さず、両方 0 なら「外税 0 円」 */
export function totalLines(t: ReturnType<typeof documentTotals>): string[] {
  if (t.unconfirmed) return [AMOUNT_UNCONFIRMED];
  const lines: string[] = [];
  if (t.taxExcluded !== 0) lines.push(`外税 ${yen(t.taxExcluded)} 円`);
  if (t.taxIncluded !== 0) lines.push(`内税 ${yen(t.taxIncluded)} 円`);
  return lines.length === 0 ? ["外税 0 円"] : lines;
}

export function formatLineAmount(amount: number | null, mode: TaxMode): string {
  if (amount === null) return AMOUNT_UNCONFIRMED;
  return `${mode === "inclusive" ? "内税" : "外税"} ${yen(amount)} 円`;
}

/** 明細のどれかが当該区分に属するか */
export function containsCategory(lineCategoryIds: readonly string[], categoryId: string): boolean {
  return lineCategoryIds.includes(categoryId);
}

/** 重量清算＋厳密 ON で総重量を変えたときの入庫重量。入庫が空か前の総重量と同じ（数として）なら追従し、手で変えていれば残す（WinUI purchase.md「UI（金額計算方式ごと）」） */
export function followGross(prev: { grossQuantity: string; inboundQuantity: string }, gross: string): string {
  if (prev.inboundQuantity.trim() === "") return gross;
  const a = tryParseDecimalInput(prev.inboundQuantity);
  const b = tryParseDecimalInput(prev.grossQuantity);
  const same = a !== null && b !== null ? a.eq(b) : prev.inboundQuantity === prev.grossQuantity;
  return same ? gross : prev.inboundQuantity;
}
