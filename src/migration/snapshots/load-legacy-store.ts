// 責務: legacy スキーマの表を legacy-port の entity の形に読み替え、印刷の組み立て（settlement-print-assembler）に渡す store を作る（設計 §6.4）
// 読み替えは WinUI 版 PersistenceMapper.ToDomain と同じ。並びは EF の Include と同じく子の主キー順（明細・マージグループは sort_order）
import { sql } from "drizzle-orm";

import { DEFAULT_DATE_ONLY, defaultDateTime } from "@/core/date-only";
import { Decimal } from "@/core/decimal";
import type { DateOnly } from "@/core/primitives";
import type { LineAuxiliaryQuantity, PurchaseDocument, SalesDocument } from "@/legacy-port/entities/documents";
import {
  createPurchaseDocument,
  createPurchaseLine,
  createSalesDocument,
  createSalesLine,
} from "@/legacy-port/entities/documents";
import {
  createInventoryAdjustment,
  createSettlementAllocation,
  createSettlementEntry,
  createSettlementOffsetGeneration,
  createSettlementRefundAllocation,
  createSettlementUnit,
  type SettlementUnit,
} from "@/legacy-port/entities/inventory-and-settlements";
import { UnitPriceTaxMode } from "@/legacy-port/enums/domain-enums";
import { InMemoryAppDataStore, type StoreTable } from "@/legacy-port/store/in-memory-app-data-store";
import type { Db } from "@/platform/db/client";

type Row = Record<string, unknown>;
// 列は SQL で camelCase に別名を付ける。日付・十進数は文字列で受ける
const rows = async (tx: Db, query: string): Promise<Row[]> => [...(await tx.execute<Row>(sql.raw(query)))];

const s = (v: unknown) => v as string;
const ns = (v: unknown) => (v ?? null) as string | null;
const n = (v: unknown) => v as number;
const b = (v: unknown) => v as boolean;
const dec = (v: unknown) => Decimal.parse(s(v));
// -infinity は C# の DateOnly.MinValue／DateTimeOffset.MinValue（Npgsql の読み方）
const day = (v: unknown): DateOnly => (s(v) === "-infinity" ? DEFAULT_DATE_ONLY : s(v));
const nday = (v: unknown): DateOnly | null => (v == null ? null : day(v));
const at = (v: unknown): Date => (s(v) === "-infinity" ? defaultDateTime() : new Date(s(v)));
const nat = (v: unknown): Date | null => (v == null ? null : at(v));

const groupBy = <T>(xs: readonly T[], key: (x: T) => string): Map<string, T[]> => {
  const m = new Map<string, T[]>();
  for (const x of xs) m.set(key(x), [...(m.get(key(x)) ?? []), x]);
  return m;
};

// ---- 伝票（全リビジョン） ----

/** 1 つの伝票リビジョンを entity にしたもの。版の組み立てで古いリビジョンも使う */
export type LegacyDocumentRevision<T> = { document: T; isLatest: boolean; isVoid: boolean };

async function readAuxiliaries(tx: Db, table: string): Promise<Map<string, LineAuxiliaryQuantity[]>> {
  const aux = await rows(
    tx,
    `SELECT line_id, auxiliary_quantity_type_id, name_snapshot, unit_name_snapshot, quantity::text
     FROM legacy.${table} ORDER BY id`,
  );
  const mapped = aux.map((a) => ({
    lineId: s(a.line_id),
    value: {
      auxiliaryQuantityTypeId: s(a.auxiliary_quantity_type_id),
      nameSnapshot: s(a.name_snapshot),
      unitNameSnapshot: s(a.unit_name_snapshot),
      quantity: dec(a.quantity),
    },
  }));
  return new Map([...groupBy(mapped, (a) => a.lineId)].map(([k, v]) => [k, v.map((x) => x.value)]));
}

/** C# の ApplyLineDerivedTotals */
function applyLineTotals(doc: PurchaseDocument | SalesDocument): void {
  const sum = (mode: UnitPriceTaxMode) =>
    doc.lines.filter((l) => l.unitPriceTaxMode === mode).reduce((a, l) => a + l.lineAmount, 0);
  doc.taxExcludedTotal = sum(UnitPriceTaxMode.Exclusive);
  doc.taxIncludedTotal = sum(UnitPriceTaxMode.Inclusive);
}

/** リビジョン ID → 仕入伝票 */
export async function readPurchaseRevisions(tx: Db): Promise<Map<string, LegacyDocumentRevision<PurchaseDocument>>> {
  const aux = await readAuxiliaries(tx, "purchase_line_auxiliaries");
  const lines = groupBy(
    await rows(
      tx,
      `SELECT l.*, l.gross_quantity::text AS gross, l.inbound_quantity::text AS inbound, l.quantity::text AS qty,
         l.unit_price::text AS price
       FROM legacy.purchase_lines l ORDER BY l.revision_id, l.sort_order, l.id`,
    ),
    (l) => s(l.revision_id),
  );
  const revisions = await rows(
    tx,
    `SELECT r.*, r.purchase_date::text AS pdate, r.delivery_date::text AS ddate, r.created_at::text AS rat,
       d.document_number, d.kind, d.current_settlement_unit_id, d.created_at::text AS dat
     FROM legacy.purchase_document_revisions r JOIN legacy.purchase_documents d ON d.id = r.document_id`,
  );
  return new Map(
    revisions.map((r) => {
      const document = createPurchaseDocument({
        id: s(r.document_id),
        documentNumber: s(r.document_number),
        kind: n(r.kind) as PurchaseDocument["kind"],
        settlementUnitId: ns(r.current_settlement_unit_id),
        createdAt: at(r.dat),
        purchaseDate: day(r.pdate),
        deliveryDate: nday(r.ddate),
        defaultPartnerId: ns(r.default_partner_id),
        memo: ns(r.memo),
        internalMemo: ns(r.internal_memo),
        defaultTaxCategoryId: s(r.default_tax_category_id),
        roundingMethod: n(r.rounding_method) as PurchaseDocument["roundingMethod"],
        invoiceRegistrationConfirmed: b(r.invoice_registration_confirmed),
        revisionNumber: n(r.revision_number),
        lines: (lines.get(s(r.id)) ?? []).map((l) =>
          createPurchaseLine({
            id: s(l.id),
            documentId: s(r.document_id),
            specId: s(l.spec_id),
            partnerId: s(l.partner_id),
            grossQuantity: l.gross == null ? null : dec(l.gross),
            inboundQuantity: dec(l.inbound),
            quantity: dec(l.qty),
            unitPrice: dec(l.price),
            unitPriceTaxMode: n(l.unit_price_tax_mode) as UnitPriceTaxMode,
            appliedUnitPriceId: ns(l.applied_unit_price_id),
            lineAmount: n(l.line_amount),
            taxCategoryId: s(l.tax_category_id),
            lineTotal: n(l.line_amount),
            memo: ns(l.memo),
            internalMemo: ns(l.internal_memo),
            auxiliaries: aux.get(s(l.id)) ?? [],
          }),
        ),
      });
      applyLineTotals(document);
      return [s(r.id), { document, isLatest: b(r.is_latest), isVoid: b(r.is_void) }];
    }),
  );
}

/** リビジョン ID → 販売伝票 */
export async function readSalesRevisions(tx: Db): Promise<Map<string, LegacyDocumentRevision<SalesDocument>>> {
  const aux = await readAuxiliaries(tx, "sales_line_auxiliaries");
  const lines = groupBy(
    await rows(
      tx,
      `SELECT l.*, l.quantity::text AS qty, l.unit_price::text AS price
       FROM legacy.sales_lines l ORDER BY l.revision_id, l.sort_order, l.id`,
    ),
    (l) => s(l.revision_id),
  );
  const revisions = await rows(
    tx,
    `SELECT r.*, r.sales_date::text AS sdate, d.document_number, d.current_settlement_unit_id,
       d.created_at::text AS dat
     FROM legacy.sales_document_revisions r JOIN legacy.sales_documents d ON d.id = r.document_id`,
  );
  return new Map(
    revisions.map((r) => {
      const document = createSalesDocument({
        id: s(r.document_id),
        documentNumber: s(r.document_number),
        settlementUnitId: ns(r.current_settlement_unit_id),
        createdAt: at(r.dat),
        salesDate: day(r.sdate),
        customerId: s(r.customer_id),
        defaultTaxCategoryId: s(r.default_tax_category_id),
        roundingMethod: n(r.rounding_method) as SalesDocument["roundingMethod"],
        memo: ns(r.memo),
        internalMemo: ns(r.internal_memo),
        shippingStatus: n(r.shipping_status) as SalesDocument["shippingStatus"],
        revisionNumber: n(r.revision_number),
        lines: (lines.get(s(r.id)) ?? []).map((l) =>
          createSalesLine({
            id: s(l.id),
            documentId: s(r.document_id),
            specId: s(l.spec_id),
            sourcePartnerId: ns(l.source_partner_id),
            quantity: dec(l.qty),
            unitPrice: dec(l.price),
            unitPriceTaxMode: n(l.unit_price_tax_mode) as UnitPriceTaxMode,
            appliedUnitPriceId: ns(l.applied_unit_price_id),
            applySurcharge: b(l.apply_surcharge),
            surchargeUnitPrice: n(l.surcharge_unit_price),
            appliedSurchargeTypeId: ns(l.applied_surcharge_type_id),
            surchargeNameSnapshot: ns(l.surcharge_name_snapshot),
            lineAmount: n(l.line_amount),
            surchargeAmount: n(l.surcharge_amount),
            taxCategoryId: s(l.tax_category_id),
            lineTotal: n(l.line_amount),
            memo: ns(l.memo),
            internalMemo: ns(l.internal_memo),
            auxiliaries: aux.get(s(l.id)) ?? [],
          }),
        ),
      });
      applyLineTotals(document);
      return [s(r.id), { document, isLatest: b(r.is_latest), isVoid: b(r.is_void) }];
    }),
  );
}

// ---- 請求／支払（全リビジョン） ----

export type LegacySettlementRevision = {
  revisionId: string;
  unit: SettlementUnit;
  isLatest: boolean;
  isVoid: boolean;
  createdAt: Date;
  /** 参照する伝票のリビジョン ID（unit.documentIds と同じ順） */
  documentRevisionIds: string[];
};

/** 全リビジョン（unit_id・revision_number の順） */
export async function readSettlementRevisions(tx: Db): Promise<LegacySettlementRevision[]> {
  const byRev = async (query: string) => groupBy(await rows(tx, query), (x) => s(x.revision_id));
  const refs = await byRev(`SELECT * FROM legacy.settlement_unit_document_refs ORDER BY revision_id, id`);
  const lines = await byRev(
    `SELECT *, quantity::text AS qty, unit_price::text AS price FROM legacy.settlement_unit_lines
     ORDER BY revision_id, sort_order, id`,
  );
  const groups = await byRev(
    `SELECT *, display_date::text AS ddate FROM legacy.settlement_print_merge_groups ORDER BY revision_id, sort_order, id`,
  );
  const members = groupBy(await rows(tx, `SELECT * FROM legacy.settlement_print_merge_members ORDER BY id`), (m) =>
    s(m.group_id),
  );
  const lineSpecs = await byRev(`SELECT * FROM legacy.settlement_print_line_specs ORDER BY revision_id, id`);
  // OrderByDescending(RatePercent).ThenBy(NameSnapshot, Ordinal)
  const buckets = await byRev(
    `SELECT *, rate_percent::text AS rate FROM legacy.settlement_unit_tax_buckets
     ORDER BY revision_id, rate_percent DESC, name_snapshot COLLATE "C"`,
  );
  const revisions = await rows(
    tx,
    `SELECT r.*, r.issue_date::text AS idate, r.transfer_due_date::text AS tdate, r.created_at::text AS rat,
       u.kind, u.unit_number, u.has_been_fully_settled
     FROM legacy.settlement_unit_revisions r JOIN legacy.settlement_units u ON u.id = r.unit_id
     ORDER BY r.unit_id, r.revision_number`,
  );
  return revisions.map((r) => {
    const id = s(r.id);
    const unitRefs = refs.get(id) ?? [];
    const unit = createSettlementUnit({
      id: s(r.unit_id),
      kind: n(r.kind) as SettlementUnit["kind"],
      unitNumber: s(r.unit_number),
      hasBeenFullySettled: b(r.has_been_fully_settled),
      name: s(r.name),
      partnerId: s(r.partner_id),
      issueDate: day(r.idate),
      transferDueDate: nday(r.tdate),
      memo: ns(r.memo),
      internalMemo: ns(r.internal_memo),
      sealChoice: n(r.seal_choice) as SettlementUnit["sealChoice"],
      deliveryStatus: n(r.delivery_status) as SettlementUnit["deliveryStatus"],
      reconciliationStatus: n(r.reconciliation_status) as SettlementUnit["reconciliationStatus"],
      cashProgress: n(r.cash_progress) as SettlementUnit["cashProgress"],
      documentsTotalExcludingTax: n(r.documents_total_excluding_tax),
      adjustmentsTotalExcludingTax: n(r.adjustments_total_excluding_tax),
      taxTotal: n(r.tax_total),
      clearingAmount: n(r.clearing_amount),
      offsetAmount: n(r.offset_amount),
      carryoverAmount: n(r.carryover_amount),
      targetAmount: n(r.target_amount),
      allocatedCashTotal: n(r.allocated_cash_total),
      difference: n(r.difference),
      revisionNumber: n(r.revision_number),
      documentIds: unitRefs.map((x) => s(x.purchase_document_id ?? x.sales_document_id)),
      lines: (lines.get(id) ?? []).map((l) => ({
        id: s(l.id),
        unitId: s(r.unit_id),
        specId: ns(l.spec_id),
        name: s(l.name),
        quantity: dec(l.qty),
        measureUnitId: ns(l.measure_unit_id),
        unitName: s(l.unit_name),
        unitPrice: dec(l.price),
        unitPriceTaxMode: n(l.unit_price_tax_mode) as UnitPriceTaxMode,
        sign: n(l.sign) as SettlementUnit["lines"][number]["sign"],
        amountExcludingTax: n(l.amount_excluding_tax),
        taxCategoryId: s(l.tax_category_id),
        taxAmount: 0,
        memo: ns(l.memo),
      })),
      printMerges: (groups.get(id) ?? []).map((g) => ({
        id: s(g.id),
        displayDate: nday(g.ddate),
        displayItemId: ns(g.display_item_id),
        displayPartnerId: ns(g.display_partner_id),
        memo: ns(g.memo),
        showSpec: b(g.show_spec),
        sortOrder: n(g.sort_order),
        members: (members.get(s(g.id)) ?? []).map((m) => ({
          documentId: s(m.document_id),
          lineId: s(m.line_id),
          specId: s(m.spec_id),
          sourcePartnerId: ns(m.source_partner_id),
        })),
      })),
      printLineSpecs: (lineSpecs.get(id) ?? []).map((x) => ({
        documentId: s(x.document_id),
        lineId: s(x.line_id),
        showSpec: b(x.show_spec),
      })),
      taxBuckets: (buckets.get(id) ?? []).map((x) => ({
        taxCategoryId: s(x.tax_category_id),
        nameSnapshot: s(x.name_snapshot),
        ratePercent: dec(x.rate),
        taxExcluded: n(x.tax_excluded),
        taxAmount: n(x.tax_amount),
        taxIncluded: n(x.tax_included),
      })),
    });
    return {
      revisionId: id,
      unit,
      isLatest: b(r.is_latest),
      isVoid: b(r.is_void),
      createdAt: at(r.rat),
      documentRevisionIds: unitRefs.map((x) => s(x.purchase_document_revision_id ?? x.sales_document_revision_id)),
    };
  });
}

// ---- store ----

/** 移行は乱数の ID を作らない。組み立てが ID を求めたら止める（呼ぶ側が決まった ID の newId を差し込む） */
const noNewId = (): string => {
  throw new Error("移行の store では newId を使わない");
};

/** WinUI 版の EF の store と同じく、伝票と請求／支払は最新かつ取消でないリビジョンだけを入れる */
export async function loadLegacyStore(tx: Db, today: DateOnly): Promise<InMemoryAppDataStore> {
  const store = new InMemoryAppDataStore({ today, now: new Date(`${today}T00:00:00Z`), newId: noNewId });
  const load = (table: StoreTable, xs: readonly object[]) => store.load(table, xs, { kind: "all" });
  const q = (query: string) => rows(tx, query);
  const current = <T>(m: Map<string, LegacyDocumentRevision<T>>) =>
    [...m.values()].filter((x) => x.isLatest && !x.isVoid).map((x) => x.document);

  load(
    "partners",
    (
      await q(`SELECT *, invoice_effective_from::text AS ief, created_at::text AS cat FROM legacy.partners ORDER BY id`)
    ).map((x) => ({
      id: s(x.id),
      name: s(x.name),
      isSupplier: b(x.is_supplier),
      isCustomer: b(x.is_customer),
      isSystemCompany: b(x.is_system_company),
      phone: ns(x.phone),
      postalCode: ns(x.postal_code),
      address: ns(x.address),
      memo: ns(x.memo),
      hasInvoiceRegistration: b(x.has_invoice_registration),
      invoiceRegistrationNumber: ns(x.invoice_registration_number),
      invoiceEffectiveFrom: nday(x.ief),
      isSuspended: b(x.is_suspended),
      createdAt: at(x.cat),
    })),
  );
  load(
    "itemCategories",
    (await q(`SELECT * FROM legacy.item_categories ORDER BY id`)).map((x) => ({
      id: s(x.id),
      name: s(x.name),
      sortOrder: n(x.sort_order),
      tracksInventory: b(x.tracks_inventory),
      splitInventoryBySupplier: b(x.split_inventory_by_supplier),
      allowsSurcharge: b(x.allows_surcharge),
      allowsAuxiliaryQuantity: b(x.allows_auxiliary_quantity),
      allowsOwnHarvest: b(x.allows_own_harvest),
      allowsSettlementAdjustment: b(x.allows_settlement_adjustment),
      usesSpecs: b(x.uses_specs),
      printSpecOnDocuments: b(x.print_spec_on_documents),
      defaultTaxCategoryId: s(x.default_tax_category_id),
      purchasePricingMode: n(x.purchase_pricing_mode),
      requiresStrictInboundQuantity: b(x.requires_strict_inbound_quantity),
      isSuspended: b(x.is_suspended),
    })),
  );
  load(
    "items",
    (await q(`SELECT * FROM legacy.items ORDER BY id`)).map((x) => ({
      id: s(x.id),
      name: s(x.name),
      categoryId: s(x.category_id),
      unitId: s(x.unit_id),
      sortOrder: n(x.sort_order),
      memo: ns(x.memo),
      isSuspended: b(x.is_suspended),
    })),
  );
  load(
    "specs",
    (await q(`SELECT * FROM legacy.specs ORDER BY id`)).map((x) => ({
      id: s(x.id),
      itemId: s(x.item_id),
      name: s(x.name),
      purchaseUnitPrice: n(x.purchase_unit_price),
      salesUnitPrice: n(x.sales_unit_price),
      isBase: b(x.is_base),
      sortOrder: n(x.sort_order),
      memo: ns(x.memo),
      isSuspended: b(x.is_suspended),
    })),
  );
  load(
    "units",
    (await q(`SELECT * FROM legacy.units ORDER BY id`)).map((x) => ({
      id: s(x.id),
      name: s(x.name),
      sortOrder: n(x.sort_order),
      isSuspended: b(x.is_suspended),
    })),
  );
  load(
    "surchargeTypes",
    (await q(`SELECT * FROM legacy.surcharge_types ORDER BY id`)).map((x) => ({
      id: s(x.id),
      itemCategoryId: s(x.item_category_id),
      name: s(x.name),
      surchargeUnitPrice: n(x.surcharge_unit_price),
      sortOrder: n(x.sort_order),
      memo: ns(x.memo),
      isSuspended: b(x.is_suspended),
    })),
  );
  load(
    "auxiliaryQuantityTypes",
    (await q(`SELECT * FROM legacy.auxiliary_quantity_types ORDER BY id`)).map((x) => ({
      id: s(x.id),
      itemCategoryId: s(x.item_category_id),
      name: s(x.name),
      unitId: s(x.unit_id),
      sortOrder: n(x.sort_order),
      memo: ns(x.memo),
      isSuspended: b(x.is_suspended),
    })),
  );
  load(
    "taxCategories",
    (await q(`SELECT * FROM legacy.tax_categories ORDER BY id`)).map((x) => ({
      id: s(x.id),
      name: s(x.name),
      isZeroRate: b(x.is_zero_rate),
      sortOrder: n(x.sort_order),
      isSuspended: b(x.is_suspended),
    })),
  );
  load(
    "taxRates",
    (
      await q(
        `SELECT *, rate_percent::text AS rate, effective_from::text AS ef FROM legacy.consumption_tax_rates ORDER BY id`,
      )
    ).map((x) => ({
      id: s(x.id),
      taxCategoryId: s(x.tax_category_id),
      ratePercent: dec(x.rate),
      effectiveFrom: day(x.ef),
    })),
  );
  load(
    "roundingRules",
    (await q(`SELECT *, effective_from::text AS ef FROM legacy.rounding_rules ORDER BY id`)).map((x) => ({
      id: s(x.id),
      target: n(x.target),
      method: n(x.method),
      effectiveFrom: day(x.ef),
    })),
  );
  load(
    "unitPriceExceptions",
    (await q(`SELECT *, effective_from::text AS ef FROM legacy.unit_price_exceptions ORDER BY id`)).map((x) => ({
      id: s(x.id),
      partnerId: s(x.partner_id),
      specId: s(x.spec_id),
      effectiveFrom: day(x.ef),
      purchaseUnitPrice: n(x.purchase_unit_price),
      salesUnitPrice: n(x.sales_unit_price),
    })),
  );
  load(
    "company",
    (await q(`SELECT *, invoice_effective_from::text AS ief FROM legacy.company_profiles ORDER BY id`)).map((x) => ({
      id: s(x.id),
      organizationName: s(x.organization_name),
      postalCode: ns(x.postal_code),
      address: ns(x.address),
      phone: ns(x.phone),
      representativeName: ns(x.representative_name),
      hasInvoiceRegistration: b(x.has_invoice_registration),
      invoiceRegistrationNumber: ns(x.invoice_registration_number),
      invoiceEffectiveFrom: nday(x.ief),
      bankName: ns(x.bank_name),
      bankBranchName: ns(x.bank_branch_name),
      bankAccountType: ns(x.bank_account_type),
      bankAccountNumber: ns(x.bank_account_number),
      bankAccountHolder: ns(x.bank_account_holder),
      sealImagePath: ns(x.seal_image_path),
      sealSizeMm: (x.seal_size_mm ?? null) as number | null,
      squareSealImagePath: ns(x.square_seal_image_path),
      squareSealSizeMm: (x.square_seal_size_mm ?? null) as number | null,
      logoImagePath: ns(x.logo_image_path),
    })),
  );
  load(
    "stockThresholds",
    (
      await q(
        `SELECT *, max_quantity::text AS maxq, low_quantity::text AS lowq FROM legacy.stock_thresholds ORDER BY id`,
      )
    ).map((x) => ({
      id: s(x.id),
      itemId: s(x.item_id),
      specId: ns(x.spec_id),
      maxQuantity: dec(x.maxq),
      lowQuantity: dec(x.lowq),
    })),
  );

  load("purchases", current(await readPurchaseRevisions(tx)));
  load("sales", current(await readSalesRevisions(tx)));
  const adjustmentAux = groupBy(
    await q(
      `SELECT *, quantity_before::text AS qb, quantity_after::text AS qa, quantity_delta::text AS qd
       FROM legacy.inventory_adjustment_auxiliaries ORDER BY name_snapshot, id`,
    ),
    (a) => s(a.inventory_adjustment_id),
  );
  load(
    "adjustments",
    (
      await q(
        `SELECT *, quantity_before::text AS qb, quantity_after::text AS qa, quantity_delta::text AS qd,
           occurred_at::text AS oat
         FROM legacy.inventory_adjustments ORDER BY id`,
      )
    ).map((x) =>
      createInventoryAdjustment({
        id: s(x.id),
        specId: s(x.spec_id),
        partnerId: ns(x.partner_id),
        quantityBefore: dec(x.qb),
        quantityAfter: dec(x.qa),
        quantityDelta: dec(x.qd),
        reason: n(x.reason) as ReturnType<typeof createInventoryAdjustment>["reason"],
        memo: ns(x.memo),
        occurredAt: at(x.oat),
        // 旧に列が無い（保存時に付ける値）ので occurred_at で代える
        createdAt: at(x.oat),
        auxiliaries: (adjustmentAux.get(s(x.id)) ?? []).map((a) => ({
          auxiliaryQuantityTypeId: s(a.auxiliary_quantity_type_id),
          nameSnapshot: s(a.name_snapshot),
          unitNameSnapshot: s(a.unit_name_snapshot),
          quantityBefore: dec(a.qb),
          quantityAfter: dec(a.qa),
          quantityDelta: dec(a.qd),
        })),
      }),
    ),
  );
  load(
    "settlementUnits",
    (await readSettlementRevisions(tx)).filter((r) => r.isLatest && !r.isVoid).map((r) => r.unit),
  );
  load(
    "settlements",
    (
      await q(
        `SELECT *, entry_date::text AS ed, created_at::text AS cat, cancelled_at::text AS cxl
         FROM legacy.settlement_entries ORDER BY id`,
      )
    ).map((x) =>
      createSettlementEntry({
        id: s(x.id),
        kind: n(x.kind) as ReturnType<typeof createSettlementEntry>["kind"],
        entryDate: day(x.ed),
        primaryPartnerId: s(x.primary_partner_id),
        memo: ns(x.memo),
        amount: n(x.amount),
        isCancelled: b(x.is_cancelled),
        cancelledAt: nat(x.cxl),
        replacesEntryId: ns(x.replaces_entry_id),
        receivableUnitId: ns(x.receivable_unit_id),
        payableUnitId: ns(x.payable_unit_id),
        carryoverFromUnitId: ns(x.carryover_from_unit_id),
        carryoverToUnitId: ns(x.carryover_to_unit_id),
        createdAt: at(x.cat),
      }),
    ),
  );
  load(
    "allocations",
    (
      await q(
        `SELECT *, allocation_date::text AS ad, created_at::text AS cat, cancelled_at::text AS cxl
         FROM legacy.settlement_allocations ORDER BY id`,
      )
    ).map((x) =>
      createSettlementAllocation({
        id: s(x.id),
        entryId: s(x.entry_id),
        receivableUnitId: ns(x.receivable_unit_id),
        payableUnitId: ns(x.payable_unit_id),
        amount: n(x.amount),
        allocationDate: day(x.ad),
        isCancelled: b(x.is_cancelled),
        createdAt: at(x.cat),
        cancelledAt: nat(x.cxl),
      }),
    ),
  );
  load(
    "refundAllocations",
    (
      await q(
        `SELECT *, created_at::text AS cat, cancelled_at::text AS cxl FROM legacy.settlement_refund_allocations ORDER BY id`,
      )
    ).map((x) =>
      createSettlementRefundAllocation({
        id: s(x.id),
        sourceEntryId: s(x.source_entry_id),
        refundEntryId: s(x.refund_entry_id),
        amount: n(x.amount),
        isCancelled: b(x.is_cancelled),
        createdAt: at(x.cat),
        cancelledAt: nat(x.cxl),
      }),
    ),
  );
  load(
    "offsetGenerations",
    (await q(`SELECT * FROM legacy.settlement_offset_generations ORDER BY id`)).map((x) =>
      createSettlementOffsetGeneration({
        id: s(x.id),
        entryId: s(x.entry_id),
        generationNumber: n(x.generation_number),
        amount: n(x.amount),
        isLatest: b(x.is_latest),
      }),
    ),
  );
  return store;
}
