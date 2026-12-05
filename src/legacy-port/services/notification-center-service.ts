// 責務: ホーム通知センターのグループ化（0 件は出さない）と直近の操作。WinUI 版 NotificationCenterService（FarmFlow.Domain/Services/NotificationCenterService.cs）
//     BuildGroups の 2 つの多重定義は、partners・inventoryCards を省略できる 1 つにした。
//     Guid.NewGuid() は store.newId()、DateTime.Today は store.today（JST の日付。DateOnly → Date は JST の 0 時）、CreatedAt.LocalDateTime は createdAt をそのまま使う。
import type { AppDataStore } from "../abstractions/app-data-store";
import { addDays, defaultDateTime, toJstMidnight } from "@/core/date-only";
import { Decimal, formatN0 } from "@/core/decimal";
import type { SettlementUnit } from "../entities/inventory-and-settlements";
import {
  AdjustmentReason,
  CashDisplayStatus,
  DeliveryStatus,
  NotificationKind,
  PurchaseKind,
  ReconciliationStatus,
  SettlementEntryKind,
  SettlementUnitKind,
  StockLevelStatus,
} from "../enums/domain-enums";
import {
  createNotificationGroup,
  createNotificationItem,
  createRecentOperationGroup,
  createRecentOperationRow,
  itemInventoryCardDisplayTitle,
} from "../models/read-models";
import type {
  ItemInventoryCard,
  NotificationGroup,
  NotificationItem,
  PartnerActivitySummary,
  RecentOperationGroup,
  RecentOperationRow,
} from "../models/read-models";
import * as DocumentTotalsDisplay from "./document-totals-display";
import * as PartnerActivityService from "./partner-activity-service";
import * as SettlementBalanceService from "./settlement-balance-service";

const n0 = (n: number): string => formatN0(Decimal.fromInt(n));

export function buildGroups(
  store: AppDataStore,
  partners: readonly PartnerActivitySummary[] = PartnerActivityService.listSummaries(store),
  inventoryCards: readonly ItemInventoryCard[] | null = null,
): NotificationGroup[] {
  const groups: NotificationGroup[] = [];
  const receivables = [...store.querySettlementUnits(SettlementUnitKind.Receivable, null, null)];
  const payables = [...store.querySettlementUnits(SettlementUnitKind.Payable, null, null)];
  const display = (unit: SettlementUnit): CashDisplayStatus =>
    SettlementBalanceService.toCashDisplayStatusInStore(store, unit);
  const supplierName = (id: string | null): string | null =>
    id !== null ? (store.findPartner(id)?.name ?? null) : null;

  add(
    groups,
    "再交付が必要な請求",
    true,
    receivables
      .filter((u) => u.deliveryStatus === DeliveryStatus.NeedsRedelivery)
      .map((u) => unitItem(store, u, NotificationKind.NeedsRedelivery)),
  );
  add(
    groups,
    "再交付が必要な支払",
    true,
    payables
      .filter((u) => u.deliveryStatus === DeliveryStatus.NeedsRedelivery)
      .map((u) => unitItem(store, u, NotificationKind.NeedsRedelivery)),
  );
  add(
    groups,
    "要精算の請求",
    true,
    receivables
      .filter((u) => u.reconciliationStatus === ReconciliationStatus.NeedsSettlement)
      .map((u) => unitItem(store, u, NotificationKind.NeedsSettlement)),
  );
  add(
    groups,
    "要精算の支払",
    true,
    payables
      .filter((u) => u.reconciliationStatus === ReconciliationStatus.NeedsSettlement)
      .map((u) => unitItem(store, u, NotificationKind.NeedsSettlement)),
  );
  add(
    groups,
    "未算入（支払）",
    true,
    store
      .queryPurchasesUnsettled()
      .filter((p) => hasUnincludedAmount(p.taxExcludedTotal, p.taxIncludedTotal))
      .map((p) =>
        documentItem(
          store,
          NotificationKind.UnassignedDocument,
          p.id,
          true,
          p.documentNumber,
          supplierName(p.defaultPartnerId),
          DocumentTotalsDisplay.format(p.taxExcludedTotal, p.taxIncludedTotal),
        ),
      ),
  );
  add(
    groups,
    "未出荷の販売",
    true,
    store
      .querySalesUnshipped()
      .map((s) =>
        documentItem(
          store,
          NotificationKind.UnshippedSales,
          s.id,
          false,
          s.documentNumber,
          supplierName(s.customerId),
          null,
        ),
      ),
  );
  add(
    groups,
    "未算入（請求）",
    true,
    store
      .querySalesUnsettled()
      .filter((s) => hasUnincludedAmount(s.taxExcludedTotal, s.taxIncludedTotal))
      .map((s) =>
        documentItem(
          store,
          NotificationKind.UnassignedDocument,
          s.id,
          false,
          s.documentNumber,
          supplierName(s.customerId),
          DocumentTotalsDisplay.format(s.taxExcludedTotal, s.taxIncludedTotal),
        ),
      ),
  );

  const negativeStock: NotificationItem[] = [];
  const lowStock: NotificationItem[] = [];
  const overStock: NotificationItem[] = [];
  for (const card of inventoryCards ?? store.getItemInventoryCards()) {
    if (card.status === StockLevelStatus.Negative) {
      negativeStock.push(
        inventoryItem(store, NotificationKind.NegativeInventory, card, `${formatN0(card.quantity)}${card.unitName}`),
      );
    } else if (card.status === StockLevelStatus.Low) {
      lowStock.push(
        inventoryItem(
          store,
          NotificationKind.LowStock,
          card,
          `${formatN0(card.quantity)} / 下限 ${formatN0(card.lowQuantity)}`,
        ),
      );
    } else if (card.status === StockLevelStatus.Overstock) {
      overStock.push(
        inventoryItem(
          store,
          NotificationKind.Overstock,
          card,
          `${formatN0(card.quantity)} / 上限 ${formatN0(card.maxQuantity)}`,
        ),
      );
    }
  }

  add(groups, "在庫不足", true, negativeStock);
  add(groups, "在庫小", true, lowStock);
  add(groups, "在庫過多", true, overStock);

  add(
    groups,
    "未交付の請求",
    true,
    receivables
      .filter((u) => u.deliveryStatus === DeliveryStatus.Undelivered)
      .map((u) => unitItem(store, u, NotificationKind.Undelivered)),
  );
  add(
    groups,
    "未決済の請求",
    true,
    receivables
      .filter((u) => display(u) === CashDisplayStatus.Unpaid)
      .map((u) => unitItem(store, u, NotificationKind.UnpaidSettlement)),
  );
  add(
    groups,
    "未交付の支払",
    true,
    payables
      .filter((u) => u.deliveryStatus === DeliveryStatus.Undelivered)
      .map((u) => unitItem(store, u, NotificationKind.Undelivered)),
  );
  const weightUnconfirmedPurchaseIds = new Set(store.queryWeightUnconfirmedPurchaseIds());
  add(
    groups,
    "未決済の支払",
    true,
    payables
      .filter(
        (u) =>
          display(u) === CashDisplayStatus.Unpaid && !u.documentIds.some((id) => weightUnconfirmedPurchaseIds.has(id)),
      )
      .map((u) => unitItem(store, u, NotificationKind.UnpaidSettlement)),
  );
  add(
    groups,
    "清算重量未確定の仕入",
    true,
    store
      .queryPurchases(null, null, PurchaseKind.Purchase)
      .filter((p) => weightUnconfirmedPurchaseIds.has(p.id))
      .map((p) =>
        documentItem(
          store,
          NotificationKind.WeightUnconfirmedPurchase,
          p.id,
          true,
          p.documentNumber,
          supplierName(p.defaultPartnerId),
          null,
        ),
      ),
  );

  const unallocatedReceipts = partners
    .filter((p) => p.depositBalance > 0)
    .map((p) =>
      createNotificationItem({
        id: store.newId(),
        kind: NotificationKind.PartnerBalance,
        isWarning: false,
        title: p.partnerName,
        subtitle: `${n0(p.depositBalance)} 円`,
        message: `${p.partnerName} に未充当入金 ${n0(p.depositBalance)} 円があります`,
        partnerId: p.partnerId,
      }),
    );
  const unallocatedDisbursements = partners
    .filter((p) => p.prepaidBalance > 0)
    .map((p) =>
      createNotificationItem({
        id: store.newId(),
        kind: NotificationKind.PartnerBalance,
        isWarning: false,
        title: p.partnerName,
        subtitle: `${n0(p.prepaidBalance)} 円`,
        message: `${p.partnerName} に未充当出金 ${n0(p.prepaidBalance)} 円があります`,
        partnerId: p.partnerId,
      }),
    );

  add(groups, "未充当入金", false, unallocatedReceipts);
  add(groups, "未充当出金", false, unallocatedDisbursements);
  return groups;
}

export function buildRecentOperations(store: AppDataStore, days: number): RecentOperationGroup[] {
  const fromDate = addDays(store.today, -days);
  const fromDateTime = toJstMidnight(fromDate);
  const receipts: RecentOperationRow[] = [];
  const disbursements: RecentOperationRow[] = [];
  const offsets: RecentOperationRow[] = [];
  const adjustments: RecentOperationRow[] = [];

  for (const entry of store.querySettlementsSince(fromDate).filter((x) => !x.isCancelled)) {
    const partner = store.findPartner(entry.primaryPartnerId);
    const occurred =
      entry.createdAt.getTime() === defaultDateTime().getTime() ? toJstMidnight(entry.entryDate) : entry.createdAt;
    const row = createRecentOperationRow({
      occurredAt: occurred,
      businessDate: entry.entryDate,
      summary: `${partner?.name ?? "（相手なし）"} ${n0(entry.amount)} 円`,
      partnerId: entry.primaryPartnerId,
      settlementUnitId: entry.receivableUnitId ?? entry.payableUnitId,
    });
    if (entry.kind === SettlementEntryKind.Receipt) receipts.push(row);
    else if (entry.kind === SettlementEntryKind.Disbursement) disbursements.push(row);
    else if (entry.kind === SettlementEntryKind.Offset) offsets.push(row);
  }

  for (const adj of store.queryAdjustmentsSince(fromDateTime)) {
    const spec = store.findSpec(adj.specId);
    const item = spec === null ? null : store.findItem(spec.itemId);
    const reason =
      adj.reason === AdjustmentReason.Stocktake
        ? "棚卸"
        : adj.reason === AdjustmentReason.Discard
          ? "破棄"
          : adj.reason === AdjustmentReason.WeightChange
            ? "重量変化"
            : "その他";
    const unit = item === null ? null : store.findUnit(item.unitId);
    const delta = formatQuantityDelta(adj.quantityDelta);
    adjustments.push(
      createRecentOperationRow({
        occurredAt: adj.occurredAt,
        summary: `${reason}: ${item?.name ?? "（品目なし）"} ${delta}${unit?.name ?? ""}`,
        itemId: item?.id ?? null,
      }),
    );
  }

  const groups: RecentOperationGroup[] = [];
  addRecent(groups, "入金", receipts);
  addRecent(groups, "出金", disbursements);
  addRecent(groups, "相殺", offsets);
  addRecent(groups, "在庫調整", adjustments);
  return groups;
}

/** C# の `{v:+0.#;-0.#;0}`。小数 1 桁に丸めて 0 になれば符号なしの "0"。 */
export function formatQuantityDelta(v: Decimal): string {
  const text = v.abs().formatMaxFraction(1);
  return text === "0" ? "0" : `${v.sign() > 0 ? "+" : "-"}${text}`;
}

/** 外税／内税のいずれかが 0 でない。清算重量未確定の 0 円は対象外。 */
export const hasUnincludedAmount = (taxExcludedTotal: number, taxIncludedTotal: number): boolean =>
  taxExcludedTotal !== 0 || taxIncludedTotal !== 0;

function unitItem(store: AppDataStore, unit: SettlementUnit, kind: NotificationKind): NotificationItem {
  const partner = store.findPartner(unit.partnerId)?.name ?? null;
  return createNotificationItem({
    id: store.newId(),
    kind,
    isWarning: true,
    title: unit.unitNumber,
    subtitle: partner,
    message: partner === null || partner === "" ? unit.unitNumber : `${unit.unitNumber}　${partner}`,
    settlementUnitId: unit.id,
    isPurchaseDocument: unit.kind === SettlementUnitKind.Payable,
  });
}

function documentItem(
  store: AppDataStore,
  kind: NotificationKind,
  documentId: string,
  isPurchase: boolean,
  number: string,
  partnerName: string | null,
  extra: string | null,
): NotificationItem {
  return createNotificationItem({
    id: store.newId(),
    kind,
    isWarning: true,
    title: number,
    subtitle: extra === null || extra === "" ? partnerName : `${partnerName ?? ""}　${extra}`.trim(),
    message: partnerName === null || partnerName === "" ? number : `${number}　${partnerName}`,
    relatedDocumentId: documentId,
    isPurchaseDocument: isPurchase,
  });
}

function inventoryItem(
  store: AppDataStore,
  kind: NotificationKind,
  card: ItemInventoryCard,
  detail: string,
): NotificationItem {
  const title = itemInventoryCardDisplayTitle(card);
  return createNotificationItem({
    id: store.newId(),
    kind,
    isWarning: true,
    title,
    subtitle: detail,
    message: `${title}（${detail}）`,
    specId: card.specId,
    itemId: card.itemId,
  });
}

function add(groups: NotificationGroup[], label: string, isWarning: boolean, items: readonly NotificationItem[]): void {
  if (items.length === 0) return;
  groups.push(createNotificationGroup({ label, isWarning, items }));
}

function addRecent(groups: RecentOperationGroup[], label: string, items: RecentOperationRow[]): void {
  if (items.length === 0) return;
  groups.push(
    createRecentOperationGroup({
      label,
      items: [...items].sort((a, b) => b.occurredAt.getTime() - a.occurredAt.getTime()),
    }),
  );
}
