// 責務: 品目または規格の在庫閾値。WinUI 版 StockThreshold（FarmFlow.Domain/Entities/StockThreshold.cs）
import { EMPTY_GUID } from "../system-partners";
import { Decimal } from "@/core/decimal";

export type StockThreshold = {
  id: string;
  itemId: string;
  /** null＝品目単位。値あり＝その規格。 */
  specId: string | null;
  /** 在庫保有の上限（参考）。単位は品目の主単位。 */
  maxQuantity: Decimal;
  /** これを切ったら危ない下限。 */
  lowQuantity: Decimal;
};

export function createStockThreshold(init: Partial<StockThreshold> = {}): StockThreshold {
  return {
    id: EMPTY_GUID,
    itemId: EMPTY_GUID,
    specId: null,
    maxQuantity: Decimal.ZERO,
    lowQuantity: Decimal.ZERO,
    ...init,
  };
}
