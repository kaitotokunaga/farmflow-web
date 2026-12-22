// 責務: 在庫のカード（題・状態・数量行・棒と内訳、最終棚卸日と［閾値を変更］［棚卸をする］）。上と内訳の行は変化ログを開くリンク
import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { inventoryHref, LOG_PAGE, type InventoryFilter, type InventoryLogQuery } from "../rules/inventory-query";
import { quantityLine } from "../rules/inventory-text";
import { STOCK_STATUS_LABEL, type StockStatus } from "../rules/stock-level";
import { lastStocktakeText } from "../rules/stocktake";
import type { InventoryCard as Card, InventoryFilterOptions, StockBar } from "../server/inventory-cards";
import { RecordStocktakeButton, type StocktakeActions } from "./stocktake-dialog";
import { ThresholdButton } from "./threshold-dialog";

const pressable =
  "rounded-lg outline-none hover:bg-muted/60 focus-visible:ring-[3px] focus-visible:ring-ring/50 transition-colors";

export function StatusBadge({ status }: { status: StockStatus }) {
  const variant = status === "negative" ? "destructive" : status === "normal" ? "done" : "warn";
  return <Badge variant={variant}>{STOCK_STATUS_LABEL[status]}</Badge>;
}

/** 量の棒。下限の印は棒の上下にはみ出して、塗りの上でも見えるようにする */
export function StockMeter({ bar, label, className }: { bar: StockBar; label: string; className?: string }) {
  const pct = Math.round(bar.ratio * 100);
  return (
    <div
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={pct}
      aria-valuetext={`${pct}%`}
      className={cn("relative h-2 rounded-full bg-muted", className)}
    >
      <div className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
      {bar.lowMark !== null && (
        <div
          aria-hidden
          className="absolute -inset-y-1 w-0.5 -translate-x-1/2 bg-foreground"
          style={{ left: `${bar.lowMark * 100}%` }}
        />
      )}
    </div>
  );
}

export function InventoryCard({
  card,
  filter,
  selectable,
  options,
  actions,
}: {
  card: Card;
  filter: InventoryFilter;
  options: InventoryFilterOptions;
  actions: StocktakeActions;
  /** ログの絞り込みで選べる仕入先・規格の ID。選べないもの（裏・停止中の規格、停止中の仕入先など）はログの条件にしない（WinUI 版は「すべて」に戻す） */
  selectable: { suppliers: ReadonlySet<string>; specs: ReadonlySet<string> };
}) {
  const logHref = (supplierId: string | null, specId: string | null) => {
    const log: InventoryLogQuery = {
      supplierId: supplierId && selectable.suppliers.has(supplierId) ? supplierId : null,
      customerId: null,
      categoryId: card.categoryId,
      itemId: card.itemId,
      specId: specId && selectable.specs.has(specId) ? specId : null,
      kind: null,
      limit: LOG_PAGE,
    };
    return inventoryHref(filter, log);
  };
  return (
    <section aria-label={card.title} className="flex flex-col gap-1 rounded-xl border bg-card p-2 text-card-foreground">
      {/* カードの上部は品目全体のログ（規格も選ばない。WinUI 版と同じ） */}
      <Link href={logHref(null, null)} scroll={false} className={cn(pressable, "flex flex-col gap-2 p-2")}>
        <div className="flex items-start justify-between gap-2">
          <h3 className="font-semibold break-all">{card.title}</h3>
          <StatusBadge status={card.status} />
        </div>
        <p className="tabular-nums">{quantityLine(card.quantity, card.unitName, card.aux)}</p>
        {card.bar && <StockMeter bar={card.bar} label={`${card.title} の在庫の量`} />}
      </Link>
      {card.breakdown.length > 0 && (
        <ul aria-label={`${card.title} の内訳`} className="flex flex-col border-t pt-1">
          {card.breakdown.map((b) => (
            <li key={`${b.partnerId}/${b.specId}`}>
              <Link
                href={logHref(card.split ? b.partnerId : null, b.specId)}
                scroll={false}
                className={cn(pressable, "flex flex-col gap-1 px-2 py-1.5 text-sm")}
              >
                <span className="flex flex-wrap justify-between gap-x-2">
                  <span className="break-all">{b.label}</span>
                  <span className="tabular-nums">{quantityLine(b.quantity, card.unitName, b.aux)}</span>
                </span>
                <StockMeter bar={{ ratio: b.share, lowMark: null }} label={`${b.label} の割合`} className="h-1.5" />
              </Link>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-2 border-t px-2 pt-2">
        <span className="flex-1 text-xs text-muted-foreground tabular-nums">
          {lastStocktakeText(card.lastStocktakeDate)}
        </span>
        <ThresholdButton
          target={card.specId ? "spec" : "item"}
          id={card.specId ?? card.itemId}
          version={card.threshold.version}
          low={card.threshold.low}
          max={card.threshold.max}
          title={card.title}
          unitName={card.unitName}
          setThreshold={actions.setThreshold}
        />
        <RecordStocktakeButton
          itemId={card.itemId}
          itemName={options.items.find((i) => i.id === card.itemId)?.name ?? card.title}
          unitName={card.unitName}
          split={card.split}
          // WinUI と同じく仕入先の候補は自社も含む（IsSupplier && !IsSuspended）
          suppliers={options.logSuppliers}
          specs={options.specs.filter((s) => s.itemId === card.itemId).map(({ id, name }) => ({ id, name }))}
          baseSpecId={options.baseSpecs[card.itemId] ?? null}
          actions={actions}
        />
      </div>
    </section>
  );
}
