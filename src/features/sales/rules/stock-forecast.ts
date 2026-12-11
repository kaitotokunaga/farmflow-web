// 責務: 販売明細の在庫見込み（現在庫と販売数量から、足りるか・残り・不足）と表示
import { Decimal } from "@/core/decimal";

export type StockForecast = { ok: boolean; current: Decimal; after: Decimal };

export function stockForecast(current: Decimal, decrease: Decimal): StockForecast {
  const after = current.sub(decrease);
  return { ok: after.sign() >= 0, current, after };
}

export function formatStockBadge(f: StockForecast, unitName: string): string {
  return f.ok
    ? `在庫あり（現在個：${f.current.formatMaxFraction(1)}${unitName} / 残り：${f.after.formatMaxFraction(1)}${unitName}）`
    : `在庫不足（現在個：${f.current.formatMaxFraction(1)}${unitName} / 不足：${f.after.abs().formatMaxFraction(1)}${unitName}）`;
}

/** 在庫を減らす 1 件（規格 × 仕入先。区分が仕入先で分けないなら仕入先は null） */
export type StockUse = { specId: string; partnerId: string | null; quantity: Decimal };

const sameKey = (a: StockUse, b: StockUse) => a.specId === b.specId && a.partnerId === b.partnerId;

/**
 * 1 明細の在庫見込みを、在庫のキーごとに出す（明細どうしは別々に見る。WinUI 版と同じ明細ごと）。
 * 同じ明細の引き当てが同じキーに重なるとき（同じ仕入先の 2 つの仕入・仕入先で分けない区分）は足してから見る。
 * 現在庫 = balance + 編集なら同じ明細の保存済みの量（saved の同じキー）。use はそのキーの最初の引き当て
 */
export function lineStockForecasts<U extends StockUse>(
  uses: readonly U[],
  saved: readonly StockUse[],
  balance: (specId: string, partnerId: string | null) => Decimal,
): { use: U; forecast: StockForecast }[] {
  const groups: { use: U; quantity: Decimal }[] = [];
  for (const u of uses) {
    const g = groups.find((x) => sameKey(x.use, u));
    if (g) g.quantity = g.quantity.add(u.quantity);
    else groups.push({ use: u, quantity: u.quantity });
  }
  return groups.map(({ use, quantity }) => {
    const own = saved.filter((o) => sameKey(o, use)).reduce((sum, o) => sum.add(o.quantity), Decimal.ZERO);
    return { use, forecast: stockForecast(balance(use.specId, use.partnerId).add(own), quantity) };
  });
}

/**
 * 1 明細が在庫を減らす引き当て（在庫ビュー inventory_balances と同じ数え方。設計 2026-12-11 §4.2）。
 * 紐づけは仕入の明細の仕入先から、確定していない明細の分だけ。紐づけない重量清算の明細は引かない。標準の区分は選んだ仕入先から
 */
export function stockUses(
  category: {
    tracksInventory: boolean;
    splitInventoryBySupplier: boolean;
    pricingMode: "standard" | "weight_settlement";
  },
  specId: string,
  quantity: Decimal,
  sourcePartnerId: string | null,
  allocations: readonly { partnerId: string; quantity: Decimal; fixed: boolean }[],
): StockUse[] {
  if (!category.tracksInventory) return [];
  const by = (p: string | null) => (category.splitInventoryBySupplier ? p : null);
  if (allocations.length > 0)
    return allocations
      .filter((a) => !a.fixed)
      .map((a) => ({ specId, partnerId: by(a.partnerId), quantity: a.quantity }));
  if (category.pricingMode === "weight_settlement") return [];
  return [{ specId, partnerId: by(sourcePartnerId), quantity }];
}
