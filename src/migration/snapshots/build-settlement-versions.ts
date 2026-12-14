// 責務: 旧の請求／支払の全リビジョンから settlement_unit_versions を作る（設計 §4.4.1・§6.4）。印字は legacy-port の組み立てをそのまま通す
// 最新の版は WinUI が今印字するもの（最新の伝票の store）で組む。古い版はその版が参照する伝票のリビジョンで組む
import { createHash } from "node:crypto";

import { Decimal } from "@/core/decimal";
import type { NewId } from "@/core/primitives";
import {
  settlementVersionSnapshot,
  type SettlementVersionSnapshot,
} from "@/features/settlements/rules/version-snapshot";
import type { AppDataStore } from "@/legacy-port/abstractions/app-data-store";
import type { PurchaseDocument, SalesDocument } from "@/legacy-port/entities/documents";
import type { SettlementUnit, SettlementUnitTaxBucket } from "@/legacy-port/entities/inventory-and-settlements";
import { PurchaseKind, SettlementUnitKind } from "@/legacy-port/enums/domain-enums";
import type { SettlementPrintLine } from "@/legacy-port/models/settlement-print-document";
import { build } from "@/legacy-port/services/settlement-print-assembler";
import { prune, pruneLineSpecs } from "@/legacy-port/services/settlement-print-merge-service";
import { computeClearing } from "@/legacy-port/services/settlement-tax-service";
import type { Db } from "@/platform/db/client";
import { settlementUnitVersions } from "@/platform/db/schema";

import { LEGACY_ENUMS as E } from "../legacy-enum";
import {
  type LegacySettlementRevision,
  readPurchaseRevisions,
  readSalesRevisions,
  readSettlementRevisions,
} from "./load-legacy-store";

type VersionRow = typeof settlementUnitVersions.$inferInsert & { snapshot: SettlementVersionSnapshot };

const LINE_KIND = ["line", "merge", "nested", "adjustment"] as const;
const TAX_MODE = ["exclusive", "inclusive"] as const;
const ordinal = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const str = (d: Decimal) => d.toString();
// 数量・単価は伝票の版（numeric(18,4)）と同じ 4 桁で書く。旧の単価は 4 桁以下（§6.5 で確かめる）
const SCALE4 = Decimal.parse("0.0000");
const str4 = (d: Decimal) => d.add(SCALE4).toString();

/** 帳票の明細行・調整行を snapshot の形にする（十進数は文字列、enum は名前） */
export const toSnapshotLine = (l: SettlementPrintLine) => ({
  kind: LINE_KIND[l.kind],
  documentNumber: l.documentNumber,
  date: l.date,
  deliveryDate: l.deliveryDate,
  name: l.name,
  supplierName: l.supplierName,
  signLabel: l.signLabel,
  quantity: str4(l.quantity),
  unitName: l.unitName,
  unitPrice: str4(l.unitPrice),
  unitPriceTaxMode: TAX_MODE[l.unitPriceTaxMode],
  amountExcludingTax: l.amountExcludingTax,
  contribution: l.contribution,
  taxRatePercent: l.taxRatePercent === null ? null : str(l.taxRatePercent),
  taxCategoryName: l.taxCategoryName,
  taxAmount: l.taxAmount,
  memo: l.memo,
  auxiliaries: l.auxiliaries.map((a) => ({ name: a.name, quantity: str4(a.quantity), unitName: a.unitName })),
  amountUnconfirmed: l.amountUnconfirmed,
});

/** 版ごとに決まる ID（リビジョン ID と通し番号の SHA-256 を UUID の形にしたもの）。旧のマージグループは ID を持つので、ふつうは呼ばれない */
function deterministicIds(revisionId: string): NewId {
  let n = 0;
  return () => {
    const h = createHash("sha256").update(`${revisionId}:${++n}`).digest("hex");
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
  };
}

/** store の伝票を、その版が参照するリビジョンに差し替えて見せる。newId は版ごとに決まった ID にする */
function viewFor(
  store: AppDataStore,
  revisionId: string,
  purchases: ReadonlyMap<string, PurchaseDocument> | null,
  sales: ReadonlyMap<string, SalesDocument> | null,
): AppDataStore {
  const view = Object.create(store) as AppDataStore & { newId: NewId };
  Object.defineProperty(view, "newId", { value: deterministicIds(revisionId) });
  if (purchases !== null) view.findPurchase = (id) => purchases.get(id) ?? null;
  if (sales !== null) view.findSales = (id) => sales.get(id) ?? null;
  return view;
}

const header = (u: SettlementUnit): SettlementVersionSnapshot["header"] => ({
  unitNumber: u.unitNumber,
  side: E.settlementSide[u.kind],
  partnerId: u.partnerId,
  name: u.name,
  issueDate: u.issueDate,
  // 支払は振込期日を持たない（組み立てと新の CHECK に合わせる）
  transferDueDate: u.kind === SettlementUnitKind.Receivable ? u.transferDueDate : null,
  sealChoice: E.sealChoice[u.sealChoice],
  deliveryStatus: E.deliveryStatus[u.deliveryStatus],
  memo: u.memo,
  internalMemo: u.internalMemo,
});

type Totals = Pick<
  SettlementUnit,
  | "documentsTotalExcludingTax"
  | "adjustmentsTotalExcludingTax"
  | "taxTotal"
  | "clearingAmount"
  | "offsetAmount"
  | "carryoverAmount"
  | "targetAmount"
>;
// 組み立てた版は WinUI の印字（組み立ての結果）、組み立てない版は旧のリビジョンの列。旧の列とのずれは §6.6 の照合で止める
const amounts = (u: Totals, amountUnconfirmed: boolean): SettlementVersionSnapshot["amounts"] => ({
  documentsTotal: u.documentsTotalExcludingTax,
  adjustmentsTotal: u.adjustmentsTotalExcludingTax,
  taxTotal: u.taxTotal,
  clearingAmount: u.clearingAmount,
  offsetAmount: u.offsetAmount,
  carryoverAmount: u.carryoverAmount,
  targetAmount: u.targetAmount,
  amountUnconfirmed,
});

// 帳票と同じ並び: 税率の降順、名前の序数順
const taxBuckets = (buckets: readonly SettlementUnitTaxBucket[]): SettlementVersionSnapshot["taxBuckets"] =>
  [...buckets]
    .sort((a, b) => b.ratePercent.compare(a.ratePercent) || ordinal(a.nameSnapshot, b.nameSnapshot))
    .map((x) => ({
      taxCategoryId: x.taxCategoryId,
      name: x.nameSnapshot,
      ratePercent: str(x.ratePercent),
      taxExcluded: x.taxExcluded,
      taxAmount: x.taxAmount,
      taxIncluded: x.taxIncluded,
    }));

/** 組み立ての prune を当てた印刷調整から、今の伝票に無い明細を指すメンバー・規格表示を落とす（印字に出ないものを残さない） */
function printLayout(
  view: AppDataStore,
  rev: LegacySettlementRevision,
): NonNullable<SettlementVersionSnapshot["printLayout"]> {
  const unit = rev.unit;
  const merges = prune(unit.printMerges, unit.documentIds, deterministicIds(rev.revisionId));
  const specs = pruneLineSpecs(unit.printLineSpecs, unit.documentIds, merges);
  const exists = new Set<string>();
  for (const id of unit.documentIds) {
    const doc =
      unit.kind === SettlementUnitKind.Receivable
        ? view.findSales(id)
        : ((d) => (d?.kind === PurchaseKind.Purchase ? d : null))(view.findPurchase(id));
    for (const l of doc?.lines ?? []) exists.add(`${id}|${l.id}`);
  }
  const has = (x: { documentId: string; lineId: string }) => exists.has(`${x.documentId}|${x.lineId}`);
  return {
    // メンバーが 1 つ残る組は、組み立てがマージ行として印字するので残す。全部消えた組だけ落とす
    mergeGroups: merges
      .map((g) => ({ ...g, members: g.members.filter(has) }))
      .filter((g) => g.members.length > 0)
      .map((g) => ({
        id: g.id,
        sortOrder: g.sortOrder,
        displayDate: g.displayDate,
        displayItemId: g.displayItemId,
        displayPartnerId: g.displayPartnerId,
        memo: g.memo,
        showSpec: g.showSpec,
        members: g.members.map((m) => ({ ...m })),
      })),
    lineSpecs: specs.filter(has).map((x) => ({ documentId: x.documentId, lineId: x.lineId, showSpec: x.showSpec })),
  };
}

/** 版の行を組む（書き込まない）。同じ入力なら同じ行 */
export async function assembleSettlementVersions(tx: Db, store: AppDataStore): Promise<VersionRow[]> {
  const purchases = await readPurchaseRevisions(tx);
  const sales = await readSalesRevisions(tx);
  const result: VersionRow[] = [];
  for (const rev of await readSettlementRevisions(tx)) {
    const unit = rev.unit;
    let view: AppDataStore | null;
    if (rev.isLatest) {
      view = viewFor(store, rev.revisionId, null, null);
    } else {
      // 入力がそろう = 参照する伝票のリビジョンが全部取消でなく、税バケットの凍結がある（§6.4。無い版を組むと今の税率で計算し直してしまう）
      const refs = rev.documentRevisionIds.map((id) => purchases.get(id) ?? sales.get(id));
      const docs = new Map(refs.flatMap((r) => (r === undefined || r.isVoid ? [] : [[r.document.id, r.document]])));
      const complete = refs.every((r) => r !== undefined && !r.isVoid) && unit.taxBuckets.length > 0;
      view = !complete
        ? null
        : unit.kind === SettlementUnitKind.Receivable
          ? viewFor(store, rev.revisionId, null, docs as Map<string, SalesDocument>)
          : viewFor(store, rev.revisionId, docs as Map<string, PurchaseDocument>, null);
    }

    let snapshot: SettlementVersionSnapshot;
    if (view === null) {
      // 未確定の判定に要る伝票がそろわないので false
      snapshot = {
        format: 1,
        header: header(unit),
        amounts: amounts(unit, false),
        taxBuckets: taxBuckets(unit.taxBuckets),
      };
    } else {
      const doc = build(view, unit, unit.issueDate);
      snapshot = {
        format: 1,
        header: header(unit),
        amounts: amounts(doc, doc.hasUnconfirmedWeight),
        // 税バケットの無い旧データは、組み立てと同じく計算し直した値（WinUI の印字と同じ）
        taxBuckets: taxBuckets(unit.taxBuckets.length > 0 ? unit.taxBuckets : computeClearing(view, unit).buckets),
        documents: doc.documents.map((d) => ({ ...d })),
        lines: doc.lines.map(toSnapshotLine),
        adjustments: doc.adjustmentLines.map(toSnapshotLine),
        // 旧データの版は相殺の内訳を持たない（§4.4.1）
        offsets: [],
        printLayout: printLayout(view, rev),
      };
    }

    result.push({
      id: rev.revisionId,
      unitId: unit.id,
      version: unit.revisionNumber,
      change: unit.revisionNumber === 1 ? "created" : rev.isVoid ? "voided" : "updated",
      // 組み立てた値も §3.9 の形に合うかをここで確かめる（§6.6）
      snapshot: settlementVersionSnapshot.parse(snapshot),
      migrated: true,
      createdAt: rev.createdAt,
    });
  }
  return result;
}

/** 請求／支払の全リビジョンについて settlement_unit_versions を 1 行ずつ足す（migrated = true）。copy* の後に流す */
export async function buildSettlementVersions(tx: Db, store: AppDataStore): Promise<void> {
  const rows = await assembleSettlementVersions(tx, store);
  for (let i = 0; i < rows.length; i += 500) await tx.insert(settlementUnitVersions).values(rows.slice(i, i + 500));
}
