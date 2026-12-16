// 責務: 請求・支払と入出金の表（設計 §4.4）。取消マークの表と版の表は guard_append_only で守る（§3.7、drizzle/ の append_only）
import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import {
  adjustmentSign,
  cashProgress,
  deliveryStatus,
  sealChoice,
  settlementSide,
  unitPriceTaxMode,
  versionChange,
} from "./enums";
import { partners, specs, taxCategories, units } from "./masters";
import { auditColumns, fk } from "./system";

const id = () => uuid("id").primaryKey().defaultRandom();
const money = (name: string) => integer(name).notNull().default(0);
/** 追記だけの表の作成時刻と作成者（created_by は set_created_by が入れる） */
const createdCols = () => ({
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  createdBy: uuid("created_by"),
});
/** 取消マーク（§3.7）。cancelled を false → true にする UPDATE だけが通る */
const cancelCols = () => ({
  cancelled: boolean("cancelled").notNull().default(false),
  cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  cancelledBy: uuid("cancelled_by"),
});

export const settlementUnits = pgTable(
  "settlement_units",
  {
    id: id(),
    side: settlementSide("side").notNull(),
    unitNumber: text("unit_number").notNull(),
    partnerId: uuid("partner_id").notNull(),
    name: text("name").notNull(),
    issueDate: date("issue_date").notNull(),
    transferDueDate: date("transfer_due_date"),
    sealChoice: sealChoice("seal_choice").notNull().default("round"),
    deliveryStatus: deliveryStatus("delivery_status").notNull().default("undelivered"),
    memo: text("memo"),
    internalMemo: text("internal_memo"),
    printLayout: jsonb("print_layout")
      .notNull()
      .default(sql`'{"mergeGroups":[],"lineSpecs":[]}'::jsonb`),
    documentsTotal: money("documents_total"),
    adjustmentsTotal: money("adjustments_total"),
    taxTotal: money("tax_total"),
    clearingAmount: money("clearing_amount"),
    offsetAmount: money("offset_amount"),
    carryoverAmount: money("carryover_amount"),
    targetAmount: money("target_amount"),
    allocatedTotal: money("allocated_total"),
    difference: money("difference"),
    cashProgress: cashProgress("cash_progress").notNull().default("unpaid"),
    needsSettlement: boolean("needs_settlement").notNull().default(false),
    hasBeenFullySettled: boolean("has_been_fully_settled").notNull().default(false),
    voidedAt: timestamp("voided_at", { withTimezone: true }),
    version: integer("version").notNull().default(1),
    ...auditColumns(),
  },
  (t) => [
    fk("settlement_units", t.partnerId, partners.id),
    unique("settlement_units_unit_number_key").on(t.unitNumber),
    unique("settlement_units_id_side_key").on(t.id, t.side),
    check(
      "settlement_units_transfer_due_date_check",
      sql`(${t.side} = 'receivable' AND ${t.transferDueDate} IS NOT NULL AND ${t.transferDueDate} >= ${t.issueDate}) OR (${t.side} = 'payable' AND ${t.transferDueDate} IS NULL)`,
    ),
    index("settlement_units_side_issue_date_idx")
      .on(t.side, t.issueDate)
      .where(sql`${t.voidedAt} IS NULL`),
    index("settlement_units_partner_id_side_idx").on(t.partnerId, t.side),
    index("settlement_units_side_open_idx")
      .on(t.side)
      .where(sql`${t.voidedAt} IS NULL AND (${t.cashProgress} <> 'paid' OR ${t.needsSettlement})`),
  ],
);

export const settlementAdjustmentLines = pgTable(
  "settlement_adjustment_lines",
  {
    id: id(),
    unitId: uuid("unit_id").notNull(),
    lineNo: integer("line_no").notNull(),
    specId: uuid("spec_id"),
    name: text("name").notNull(),
    quantity: numeric("quantity", { precision: 18, scale: 4 }).notNull(),
    measureUnitId: uuid("measure_unit_id"),
    unitName: text("unit_name").notNull(),
    unitPrice: numeric("unit_price", { precision: 18, scale: 4 }).notNull(),
    unitPriceTaxMode: unitPriceTaxMode("unit_price_tax_mode").notNull(),
    sign: adjustmentSign("sign").notNull(),
    amount: integer("amount").notNull(),
    taxCategoryId: uuid("tax_category_id").notNull(),
    memo: text("memo"),
  },
  (t) => [
    fk("settlement_adjustment_lines", t.unitId, settlementUnits.id, "cascade"),
    fk("settlement_adjustment_lines", t.specId, specs.id),
    fk("settlement_adjustment_lines", t.measureUnitId, units.id),
    fk("settlement_adjustment_lines", t.taxCategoryId, taxCategories.id),
    unique("settlement_adjustment_lines_unit_id_line_no_key").on(t.unitId, t.lineNo),
    index("settlement_adjustment_lines_spec_id_idx").on(t.specId),
    index("settlement_adjustment_lines_measure_unit_id_idx").on(t.measureUnitId),
    index("settlement_adjustment_lines_tax_category_id_idx").on(t.taxCategoryId),
    check("settlement_adjustment_lines_quantity_check", sql`${t.quantity} <> 0`),
  ],
);

export const settlementUnitVersions = pgTable(
  "settlement_unit_versions",
  {
    id: id(),
    unitId: uuid("unit_id").notNull(),
    version: integer("version").notNull(),
    change: versionChange("change").notNull(),
    snapshot: jsonb("snapshot").notNull(),
    migrated: boolean("migrated").notNull().default(false),
    ...createdCols(),
  },
  (t) => [
    fk("settlement_unit_versions", t.unitId, settlementUnits.id),
    unique("settlement_unit_versions_unit_id_version_key").on(t.unitId, t.version),
  ],
);

export const cashEntries = pgTable(
  "cash_entries",
  {
    id: id(),
    side: settlementSide("side").notNull(),
    partnerId: uuid("partner_id").notNull(),
    entryDate: date("entry_date").notNull(),
    amount: integer("amount").notNull(),
    memo: text("memo"),
    replacesEntryId: uuid("replaces_entry_id"),
    ...cancelCols(),
    ...createdCols(),
  },
  (t) => [
    fk("cash_entries", t.partnerId, partners.id),
    fk("cash_entries", t.replacesEntryId, t.id),
    unique("cash_entries_id_side_key").on(t.id, t.side),
    check("cash_entries_amount_check", sql`${t.amount} <> 0`),
    index("cash_entries_partner_id_side_entry_date_idx").on(t.partnerId, t.side, t.entryDate),
    index("cash_entries_created_at_idx").on(t.createdAt),
    index("cash_entries_replaces_entry_id_idx").on(t.replacesEntryId),
  ],
);

export const cashAllocations = pgTable(
  "cash_allocations",
  {
    id: id(),
    side: settlementSide("side").notNull(),
    cashEntryId: uuid("cash_entry_id").notNull(),
    settlementUnitId: uuid("settlement_unit_id").notNull(),
    amount: integer("amount").notNull(),
    allocationDate: date("allocation_date").notNull(),
    ...cancelCols(),
    ...createdCols(),
  },
  (t) => [
    // 入金は請求にだけ、出金は支払にだけ充当できる（side をそろえる）
    foreignKey({
      name: "cash_allocations_cash_entry_id_side_fkey",
      columns: [t.cashEntryId, t.side],
      foreignColumns: [cashEntries.id, cashEntries.side],
    }).onDelete("restrict"),
    foreignKey({
      name: "cash_allocations_settlement_unit_id_side_fkey",
      columns: [t.settlementUnitId, t.side],
      foreignColumns: [settlementUnits.id, settlementUnits.side],
    }).onDelete("restrict"),
    check("cash_allocations_amount_check", sql`${t.amount} > 0`),
    index("cash_allocations_settlement_unit_id_idx")
      .on(t.settlementUnitId)
      .where(sql`NOT ${t.cancelled}`),
    index("cash_allocations_cash_entry_id_idx")
      .on(t.cashEntryId)
      .where(sql`NOT ${t.cancelled}`),
  ],
);

export const cashRefundAllocations = pgTable(
  "cash_refund_allocations",
  {
    id: id(),
    side: settlementSide("side").notNull(),
    sourceEntryId: uuid("source_entry_id").notNull(),
    refundEntryId: uuid("refund_entry_id").notNull(),
    amount: integer("amount").notNull(),
    ...cancelCols(),
    ...createdCols(),
  },
  (t) => [
    foreignKey({
      name: "cash_refund_allocations_source_entry_id_side_fkey",
      columns: [t.sourceEntryId, t.side],
      foreignColumns: [cashEntries.id, cashEntries.side],
    }).onDelete("restrict"),
    foreignKey({
      name: "cash_refund_allocations_refund_entry_id_side_fkey",
      columns: [t.refundEntryId, t.side],
      foreignColumns: [cashEntries.id, cashEntries.side],
    }).onDelete("restrict"),
    check("cash_refund_allocations_amount_check", sql`${t.amount} > 0`),
    check("cash_refund_allocations_entries_check", sql`${t.sourceEntryId} <> ${t.refundEntryId}`),
    index("cash_refund_allocations_source_entry_id_idx")
      .on(t.sourceEntryId)
      .where(sql`NOT ${t.cancelled}`),
    index("cash_refund_allocations_refund_entry_id_idx")
      .on(t.refundEntryId)
      .where(sql`NOT ${t.cancelled}`),
  ],
);

export const offsets = pgTable(
  "offsets",
  {
    id: id(),
    partnerId: uuid("partner_id").notNull(),
    receivableUnitId: uuid("receivable_unit_id").notNull(),
    payableUnitId: uuid("payable_unit_id").notNull(),
    // 作ったときの日付。今の日付は世代（offset_amounts）が正
    offsetDate: date("offset_date").notNull(),
    ...cancelCols(),
    ...createdCols(),
  },
  (t) => [
    fk("offsets", t.partnerId, partners.id),
    fk("offsets", t.receivableUnitId, settlementUnits.id),
    fk("offsets", t.payableUnitId, settlementUnits.id),
    index("offsets_partner_id_idx").on(t.partnerId),
    index("offsets_receivable_unit_id_idx")
      .on(t.receivableUnitId)
      .where(sql`NOT ${t.cancelled}`),
    index("offsets_payable_unit_id_idx")
      .on(t.payableUnitId)
      .where(sql`NOT ${t.cancelled}`),
    // 取り消していない相殺は (請求, 支払) の組ごとに 1 本（同時の登録を DB で止める。設計 §5.8）
    uniqueIndex("offsets_live_pair_key")
      .on(t.receivableUnitId, t.payableUnitId)
      .where(sql`NOT ${t.cancelled}`),
  ],
);

export const offsetGenerations = pgTable(
  "offset_generations",
  {
    offsetId: uuid("offset_id").notNull(),
    generation: integer("generation").notNull(),
    amount: integer("amount").notNull(),
    // 日付とメモは世代に持つ（WinUI は選び直すたびに書き換える。最新の世代がビュー offset_amounts に出る）
    offsetDate: date("offset_date").notNull(),
    memo: text("memo"),
    ...createdCols(),
  },
  (t) => [
    primaryKey({ name: "offset_generations_pkey", columns: [t.offsetId, t.generation] }),
    fk("offset_generations", t.offsetId, offsets.id),
    check("offset_generations_amount_check", sql`${t.amount} >= 0`),
  ],
);

export const carryovers = pgTable(
  "carryovers",
  {
    id: id(),
    partnerId: uuid("partner_id").notNull(),
    side: settlementSide("side").notNull(),
    fromUnitId: uuid("from_unit_id").notNull(),
    toUnitId: uuid("to_unit_id").notNull(),
    amount: integer("amount").notNull(),
    carryoverDate: date("carryover_date").notNull(),
    ...cancelCols(),
    ...createdCols(),
  },
  (t) => [
    fk("carryovers", t.partnerId, partners.id),
    foreignKey({
      name: "carryovers_from_unit_id_side_fkey",
      columns: [t.fromUnitId, t.side],
      foreignColumns: [settlementUnits.id, settlementUnits.side],
    }).onDelete("restrict"),
    foreignKey({
      name: "carryovers_to_unit_id_side_fkey",
      columns: [t.toUnitId, t.side],
      foreignColumns: [settlementUnits.id, settlementUnits.side],
    }).onDelete("restrict"),
    check("carryovers_amount_check", sql`${t.amount} > 0`),
    check("carryovers_units_check", sql`${t.fromUnitId} <> ${t.toUnitId}`),
    index("carryovers_partner_id_idx").on(t.partnerId),
    index("carryovers_from_unit_id_idx").on(t.fromUnitId),
    index("carryovers_to_unit_id_idx").on(t.toUnitId),
    // 取り消していない繰越は元の請求／支払ごとに 1 本
    uniqueIndex("carryovers_live_from_key")
      .on(t.fromUnitId)
      .where(sql`NOT ${t.cancelled}`),
  ],
);
