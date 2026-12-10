// 責務: 伝票明細の金額（数量 × 単価の端数処理）、伝票の合計、金額の表示行。仕入と販売で共通。WinUI 版 DocumentAmountService・DocumentTotalsDisplay と同じ結果。数量 null = 未確定
import { Decimal, formatN0 } from "@/core/decimal";
import { roundYen, type RoundingMethod } from "@/core/money-rounding";

export type TaxMode = "exclusive" | "inclusive";

export const AMOUNT_UNCONFIRMED = "未確定";
/** 明細金額が円の整数（int32）に収まらないとき。画面と保存で同じ文言 */
export const AMOUNT_TOO_LARGE_MESSAGE = "金額が大きすぎます。数量と単価を確かめてください。";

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
