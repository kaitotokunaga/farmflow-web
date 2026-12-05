// 責務: 在庫の調整 2 表（設計 §4.5）。削除は行を消す（§9 Q1）
import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  integer,
  numeric,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

import { adjustmentReason } from "./enums";
import { auxiliaryQuantityTypes, partners, specs } from "./masters";
import { auditColumns, fk } from "./system";

const id = () => uuid("id").primaryKey().defaultRandom();
const qty = (name: string) => numeric(name, { precision: 18, scale: 4 }).notNull();

export const inventoryAdjustments = pgTable(
  "inventory_adjustments",
  {
    id: id(),
    specId: uuid("spec_id").notNull(),
    partnerId: uuid("partner_id"),
    reason: adjustmentReason("reason").notNull(),
    quantityBefore: qty("quantity_before"),
    quantityAfter: qty("quantity_after"),
    quantityDelta: qty("quantity_delta"),
    memo: text("memo"),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
    version: integer("version").notNull().default(1),
    ...auditColumns(),
  },
  (t) => [
    fk("inventory_adjustments", t.specId, specs.id),
    fk("inventory_adjustments", t.partnerId, partners.id),
    index("inventory_adjustments_spec_id_partner_id_idx").on(t.specId, t.partnerId),
    index("inventory_adjustments_partner_id_idx").on(t.partnerId),
    index("inventory_adjustments_occurred_at_idx").on(t.occurredAt),
    check("inventory_adjustments_delta_check", sql`${t.quantityDelta} = ${t.quantityAfter} - ${t.quantityBefore}`),
  ],
);

export const inventoryAdjustmentAuxiliaries = pgTable(
  "inventory_adjustment_auxiliaries",
  {
    id: id(),
    adjustmentId: uuid("adjustment_id").notNull(),
    auxiliaryQuantityTypeId: uuid("auxiliary_quantity_type_id").notNull(),
    name: text("name").notNull(),
    unitName: text("unit_name").notNull(),
    before: qty("before"),
    after: qty("after"),
    delta: qty("delta"),
  },
  (t) => [
    fk("inventory_adjustment_auxiliaries", t.adjustmentId, inventoryAdjustments.id, "cascade"),
    foreignKey({
      name: "inventory_adjustment_auxiliaries_type_id_fkey", // 63 文字を超えないよう短くする
      columns: [t.auxiliaryQuantityTypeId],
      foreignColumns: [auxiliaryQuantityTypes.id],
    }).onDelete("restrict"),
    unique("inventory_adjustment_auxiliaries_adjustment_id_type_id_key").on(t.adjustmentId, t.auxiliaryQuantityTypeId),
    index("inventory_adjustment_auxiliaries_auxiliary_quantity_type_id_idx").on(t.auxiliaryQuantityTypeId),
  ],
);
