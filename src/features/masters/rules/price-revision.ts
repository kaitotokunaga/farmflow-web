// 責務: 規格の単価の改定の規則。単価の引き方・表の前の値段・入力の検証（画面とサーバーで同じものを使う）
import { z } from "zod";

import { MasterId } from "./master-input";
import { UnitPrice } from "./item-input";

/** 切替で作る「当初」の改定（旧の単価を入れる）。旧の伝票がこれより前なら切替側でその日にする */
export const INITIAL_REVISION_DATE = "2000-01-01";
export const INITIAL_REVISION_MEMO = "当初";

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

/** 改定の古い順の 1 行について、空欄に入る前の値段。入っているセルと、前に値が無い空欄は null */
export function carriedPrices(values: readonly (number | null)[]): (number | null)[] {
  let last: number | null = null;
  return values.map((v) => {
    if (v !== null) {
      last = v;
      return null;
    }
    return last;
  });
}

const EffectiveFrom = z.iso.date("改定日を入力してください。");
const Version = z.number().int().min(1);

export const PriceRevisionHeader = z.object({ effectiveFrom: EffectiveFrom, memo: z.string() });

export const CreatePriceRevisionInput = PriceRevisionHeader;
export type CreatePriceRevisionInput = z.infer<typeof CreatePriceRevisionInput>;

export const UpdatePriceRevisionInput = PriceRevisionHeader.extend({ id: MasterId, version: Version });
export type UpdatePriceRevisionInput = z.infer<typeof UpdatePriceRevisionInput>;

export const RemovePriceRevisionInput = z.object({ id: MasterId, version: Version });
export type RemovePriceRevisionInput = z.infer<typeof RemovePriceRevisionInput>;

const DUPLICATE_MESSAGE = "並びに同じ行が 2 回あります";

const PriceCell = z.object({
  specId: MasterId,
  purchaseUnitPrice: UnitPrice.nullable(),
  salesUnitPrice: UnitPrice.nullable(),
});

export const SavePriceCellsInput = z.object({
  revisions: z
    .array(
      z.object({
        id: MasterId,
        version: Version,
        cells: z.array(PriceCell).refine((cells) => {
          const ids = cells.map((c) => c.specId);
          return new Set(ids).size === ids.length;
        }, DUPLICATE_MESSAGE),
      }),
    )
    .min(1)
    .refine((revs) => new Set(revs.map((r) => r.id)).size === revs.length, DUPLICATE_MESSAGE),
});
export type SavePriceCellsInput = z.infer<typeof SavePriceCellsInput>;
