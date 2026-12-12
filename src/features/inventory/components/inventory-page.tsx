// 責務: 在庫画面（まとめて棚卸への入口・集計の切り替え・絞り込み・カード一覧と、開いていれば変化ログ）。表示だけで、読み出しは app のページが行う
import Link from "next/link";

import { Button } from "@/components/ui/button";
import {
  inventoryHref,
  type InventoryFilter,
  type InventoryLogQuery,
  type InventoryMode,
} from "../rules/inventory-query";
import type { InventoryCard as Card, InventoryFilterOptions } from "../server/inventory-cards";
import type { InventoryLog } from "../server/inventory-log";
import { InventoryCard } from "./inventory-card";
import { InventoryFilter as Filter } from "./inventory-filter";
import { InventoryLogDialog } from "./inventory-log-dialog";
import type { StocktakeActions } from "./stocktake-dialog";

const MODES: [InventoryMode, string][] = [
  ["item", "品目単位"],
  ["spec", "品目×規格"],
];

export function InventoryPage({
  filter,
  cards,
  options,
  log,
  logData,
  actions,
}: {
  filter: InventoryFilter;
  cards: Card[];
  options: InventoryFilterOptions;
  log: InventoryLogQuery | null;
  logData: InventoryLog | null;
  actions: StocktakeActions;
}) {
  const selectable = {
    suppliers: new Set(options.logSuppliers.map((s) => s.id)),
    specs: new Set(options.specs.map((s) => s.id)),
  };
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button variant="outline" size="sm" render={<Link href="/inventory/stocktake" />}>
          まとめて棚卸
        </Button>
        <nav aria-label="集計" className="inline-flex w-fit rounded-lg border p-0.5">
          {MODES.map(([mode, label]) => (
            <Button
              key={mode}
              size="sm"
              variant={filter.mode === mode ? "secondary" : "ghost"}
              aria-current={filter.mode === mode ? "page" : undefined}
              // 規格の条件は品目×規格だけのもの
              render={<Link href={inventoryHref({ ...filter, mode, specId: null }, null)} scroll={false} />}
            >
              {label}
            </Button>
          ))}
        </nav>
      </div>
      <Filter filter={filter} options={options} />
      {cards.length === 0 ? (
        <p className="py-8 text-center text-sm text-muted-foreground">条件に合う在庫はありません</p>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {cards.map((c) => (
            <InventoryCard
              key={c.key}
              card={c}
              filter={filter}
              selectable={selectable}
              options={options}
              actions={actions}
            />
          ))}
        </div>
      )}
      {log && logData && (
        <InventoryLogDialog filter={filter} log={log} data={logData} options={options} actions={actions} />
      )}
    </div>
  );
}
