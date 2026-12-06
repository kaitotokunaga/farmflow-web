// 責務: 規格の単価の改定から、日付時点の単価を引く
export type PriceSide = "purchase" | "sales";
export type RevisionPrice = {
  effectiveFrom: string;
  specId: string;
  purchaseUnitPrice: number | null;
  salesUnitPrice: number | null;
};

/** date 以前で、その側に値がある一番新しい改定の単価。無ければ 0 */
export function resolveUnitPrice(
  prices: readonly RevisionPrice[],
  specId: string,
  date: string,
  side: PriceSide,
): number {
  let best: { from: string; price: number } | null = null;
  for (const p of prices) {
    if (p.specId !== specId || p.effectiveFrom > date) continue;
    const price = side === "purchase" ? p.purchaseUnitPrice : p.salesUnitPrice;
    if (price === null || (best !== null && best.from >= p.effectiveFrom)) continue;
    best = { from: p.effectiveFrom, price };
  }
  return best?.price ?? 0;
}
