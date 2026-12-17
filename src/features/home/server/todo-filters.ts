// 責務: readHomeTodos が各読み取りに渡す絞り込み。行の href を遷移先の parse に通した結果と同じであることを todo-href.test で確かめる（rules は他の機能を import できないので server に置く）
import { ALL_PERIOD } from "@/core/list-query";
import type { DateOnly } from "@/core/primitives";
import type { InventoryFilter, StockStatus } from "@/features/inventory";

type Side = "receivable" | "payable";
type UnitStatus = "needs_settlement" | "undelivered" | "needs_redelivery";

const LIST = { ...ALL_PERIOD, view: "documents", settled: null, q: "", page: 1 } as const;

export const HOME_FILTERS = {
  closing: (side: Side, today: DateOnly) => ({ side, from: ALL_PERIOD.from, to: today }),
  // countSettlementUnitsByStatus は同じ条件（全期間・取引先なし・q なし）を中で持つ。件数は一覧と結合テストで比べる
  unit: (status: UnitStatus) => ({ ...ALL_PERIOD, partnerId: null, status, q: "", page: 1 }),
  purchaseWeight: { ...LIST, partnerId: null, weight: "unconfirmed", unpriced: false },
  purchaseUnpriced: { ...LIST, partnerId: null, weight: null, unpriced: true },
  salesUnshipped: { ...LIST, customerId: null, shipping: "pending", unpriced: false },
  stock: (status: StockStatus | null): InventoryFilter => ({
    mode: "item",
    supplierId: null,
    categoryId: null,
    itemId: null,
    specId: null,
    status,
    q: "",
  }),
} as const;
