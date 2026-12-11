// 責務: 在庫画面の URL 条件（カードの絞り込みと変化ログ）の読み取りと組み立て。純粋関数
import { z } from "zod";
import { Id } from "@/core/id";
import { first, parseKeyword, pick, type Query } from "@/core/list-query";
import type { StockStatus } from "./stock-level";

export type InventoryMode = "item" | "spec";
export type LogKind = "purchase" | "sales" | "stocktake";

export type InventoryFilter = {
  mode: InventoryMode;
  supplierId: string | null;
  categoryId: string | null;
  itemId: string | null;
  specId: string | null;
  status: StockStatus | null;
  q: string;
};

export type InventoryLogQuery = {
  supplierId: string | null;
  customerId: string | null;
  categoryId: string | null;
  itemId: string | null;
  specId: string | null;
  kind: LogKind | null;
  limit: number;
};

export const LOG_PAGE = 100;
export const LOG_MAX = 1000;

const modeSchema = z.enum(["item", "spec"]);
const statusSchema = z.enum(["negative", "low", "over", "normal"]);
const kindSchema = z.enum(["purchase", "sales", "stocktake"]);
const limitSchema = z
  .string()
  .regex(/^\d+$/)
  .transform(Number)
  .pipe(z.number().int().min(LOG_PAGE).max(LOG_MAX))
  .refine((n) => n % LOG_PAGE === 0);

const id = (v: string | string[] | undefined) => pick(Id, v) ?? null;

export function parseInventoryQuery(query: Query): { filter: InventoryFilter; log: InventoryLogQuery | null } {
  const mode = pick(modeSchema, query.mode) ?? "item";
  const categoryId = id(query.category);
  const itemId = categoryId ? id(query.item) : null;
  const specId = itemId && mode === "spec" ? id(query.spec) : null;
  const filter: InventoryFilter = {
    mode,
    supplierId: id(query.supplier),
    categoryId,
    itemId,
    specId,
    status: pick(statusSchema, query.status) ?? null,
    q: parseKeyword(query),
  };
  const logItem = id(query.logItem);
  if (first(query.log) !== "1" || !logItem) return { filter, log: null };
  return {
    filter,
    log: {
      supplierId: id(query.logSupplier),
      customerId: id(query.logCustomer),
      categoryId: id(query.logCategory),
      itemId: logItem,
      specId: id(query.logSpec),
      kind: pick(kindSchema, query.logKind) ?? null,
      limit: pick(limitSchema, query.logLimit) ?? LOG_PAGE,
    },
  };
}

export function toInventoryQuery(filter: InventoryFilter, log: InventoryLogQuery | null): string {
  const p = new URLSearchParams();
  const set = (k: string, v: string | null) => v && p.set(k, v);
  if (filter.mode === "spec") p.set("mode", "spec");
  set("supplier", filter.supplierId);
  set("category", filter.categoryId);
  set("item", filter.itemId);
  set("spec", filter.specId);
  set("status", filter.status);
  set("q", filter.q);
  if (log) {
    p.set("log", "1");
    set("logSupplier", log.supplierId);
    set("logCustomer", log.customerId);
    set("logCategory", log.categoryId);
    set("logItem", log.itemId);
    set("logSpec", log.specId);
    set("logKind", log.kind);
    if (log.limit !== LOG_PAGE) p.set("logLimit", String(log.limit));
  }
  return p.toString();
}

/** 在庫画面の URL（条件が無ければ素の /inventory） */
export function inventoryHref(filter: InventoryFilter, log: InventoryLogQuery | null): string {
  const q = toInventoryQuery(filter, log);
  return q ? `/inventory?${q}` : "/inventory";
}
