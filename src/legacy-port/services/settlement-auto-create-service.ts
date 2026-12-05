// 責務: 期間指定で請求／支払を取引先ごとに自動生成する。WinUI 版 SettlementAutoCreateService（FarmFlow.Domain/Services/SettlementAutoCreateService.cs）
// 注: C# の既定引数（importCarryovers = true・partnerIds・itemCategoryIds）は options にまとめた。DateTime.Today／Guid.NewGuid() は store.today／store.newId()。
import type { AppDataStore } from "../abstractions/app-data-store";
import { createSettlementUnit } from "../entities/inventory-and-settlements";
import type { SettlementUnit } from "../entities/inventory-and-settlements";
import type { ItemCategory, Partner } from "../entities/masters";
import { SettlementUnitKind } from "../enums/domain-enums";
import * as ListOrder from "../formatting/list-order";
import type { DateOnly } from "@/core/primitives";
import { matchesAnyCategory } from "./purchase-document-rules";
import * as SettlementBalanceService from "./settlement-balance-service";

export type Result = { createdCount: number; carryoverImportCount: number; createdIds: readonly string[] };

export type AutoCreateOptions = {
  importCarryovers?: boolean;
  partnerIds?: readonly string[] | null;
  itemCategoryIds?: readonly string[] | null;
};

/** C# の GroupBy（グループは最初に現れた順、中の順は元のまま） */
function groupBy<T>(source: readonly T[], key: (x: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const x of source) {
    const g = m.get(key(x));
    if (g === undefined) m.set(key(x), [x]);
    else g.push(x);
  }
  return m;
}

export function autoCreate(
  store: AppDataStore,
  kind: SettlementUnitKind,
  from: DateOnly,
  to: DateOnly,
  options: AutoCreateOptions = {},
): Result {
  if (to < from) [from, to] = [to, from];

  const importCarryovers = options.importCarryovers ?? true;
  const createdIds: string[] = [];
  let carryoverImports = 0;
  const today = store.today;
  const selected = options.partnerIds == null ? null : new Set(options.partnerIds);
  const categories = kind === SettlementUnitKind.Payable ? (options.itemCategoryIds ?? null) : null;

  const groups: Map<string, { id: string }[]> =
    kind === SettlementUnitKind.Receivable
      ? groupBy(
          store
            .querySalesUnsettled()
            .filter((s) => s.salesDate >= from && s.salesDate <= to)
            .filter((s) => selected === null || selected.has(s.customerId)),
          (s) => s.customerId,
        )
      : groupBy(
          store
            .queryPurchasesUnsettled()
            .filter((p) => p.purchaseDate >= from && p.purchaseDate <= to && p.defaultPartnerId !== null)
            .filter((p) => selected === null || selected.has(p.defaultPartnerId!))
            .filter((p) => matchesAnyCategory(store, p, categories)),
          (p) => p.defaultPartnerId!,
        );

  for (const [partnerId, docs] of groups) {
    const partner = store.findPartner(partnerId);
    if (partner === null) continue;
    const unit: SettlementUnit = createSettlementUnit({
      id: store.newId(),
      kind,
      partnerId,
      issueDate: today,
      // 請求のみ振込期日を発行日に揃える
      ...(kind === SettlementUnitKind.Receivable ? { transferDueDate: today } : {}),
      name: formatAutoName(partner.name, from, to, kind),
      documentIds: docs.map((d) => d.id),
    });
    store.upsertSettlementUnit(unit);
    createdIds.push(unit.id);

    if (importCarryovers) {
      const saved = store.findSettlementUnit(unit.id);
      if (saved !== null) carryoverImports += SettlementBalanceService.importPendingCarryovers(store, saved, today);
    }
  }

  return { createdCount: createdIds.length, carryoverImportCount: carryoverImports, createdIds };
}

/** 支払自動作成の区分候補。仕入ナビと同じ（停止・調整専用は出さない）。 */
export const listPayableCategories = (store: AppDataStore): ItemCategory[] =>
  ListOrder.categories(store.itemCategories.filter((c) => !c.isSuspended && !c.allowsSettlementAdjustment));

/** 対象期間中に取引がある取引先（未登録に限定しない。支払は仕入のみ・収穫は出さない）。 */
export function listCandidates(
  store: AppDataStore,
  kind: SettlementUnitKind,
  from: DateOnly,
  to: DateOnly,
  itemCategoryIds: readonly string[] | null = null,
): Partner[] {
  if (to < from) [from, to] = [to, from];

  const ids: string[] =
    kind === SettlementUnitKind.Receivable
      ? store
          .querySalesUnsettled()
          .filter((s) => s.salesDate >= from && s.salesDate <= to)
          .map((s) => s.customerId)
      : store
          .queryPurchasesUnsettled()
          .filter((p) => p.purchaseDate >= from && p.purchaseDate <= to)
          .filter((p) => p.defaultPartnerId !== null)
          .filter((p) => matchesAnyCategory(store, p, itemCategoryIds))
          .map((p) => p.defaultPartnerId!);

  const partners = [...new Set(ids)].map((id) => store.findPartner(id)).filter((p): p is Partner => p !== null);
  return ListOrder.partners(partners);
}

export function formatAutoName(partnerName: string, from: DateOnly, to: DateOnly, kind: SettlementUnitKind): string {
  const suffix = kind === SettlementUnitKind.Receivable ? "請求" : "支払";
  const daysInMonth = new Date(Date.UTC(Number(to.slice(0, 4)), Number(to.slice(5, 7)), 0)).getUTCDate();
  const first = `${from.slice(0, 8)}01`;
  const last = `${to.slice(0, 8)}${String(daysInMonth).padStart(2, "0")}`;
  if (from === first && to === last && from.slice(0, 7) === to.slice(0, 7)) {
    return `${partnerName} ${Number(from.slice(5, 7))}月分${suffix}`;
  }
  return `${partnerName} ${from.replaceAll("-", "/")}〜${to.replaceAll("-", "/")}分${suffix}`;
}

export const formatIssueMonthLabel = (issueDate: DateOnly): string => `${Number(issueDate.slice(5, 7))}月`;

export const formatIssueDateLabel = (issueDate: DateOnly): string => issueDate.replaceAll("-", "/");
