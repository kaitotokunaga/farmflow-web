// 責務: 全 enum（設計 §3.4・§6.2 の新しい値）。値は読める英小文字
import { pgEnum } from "drizzle-orm/pg-core";

export const purchaseKind = pgEnum("purchase_kind", ["purchase", "harvest"]);
export const roundingTarget = pgEnum("rounding_target", ["payable", "receivable"]);
export const roundingMethod = pgEnum("rounding_method", ["floor", "ceiling", "round_half_up"]);
export const pricingMode = pgEnum("pricing_mode", ["standard", "weight_settlement"]);
export const unitPriceTaxMode = pgEnum("unit_price_tax_mode", ["exclusive", "inclusive"]);
export const shippingStatus = pgEnum("shipping_status", ["pending", "shipped"]);
export const settlementSide = pgEnum("settlement_side", ["receivable", "payable"]);
export const deliveryStatus = pgEnum("delivery_status", ["undelivered", "delivered", "needs_redelivery"]);
export const cashProgress = pgEnum("cash_progress", ["unpaid", "partial", "paid"]);
export const sealChoice = pgEnum("seal_choice", ["round", "square", "none"]);
export const adjustmentSign = pgEnum("adjustment_sign", ["add", "subtract"]);
export const adjustmentReason = pgEnum("adjustment_reason", ["stocktake", "discard", "weight_change", "other"]);
export const backupStatus = pgEnum("backup_status", ["succeeded", "failed"]);
export const numberScope = pgEnum("number_scope", ["purchase", "harvest", "sales", "invoice", "payment"]);
export const presenceTarget = pgEnum("presence_target", [
  "purchase",
  "sales",
  "settlement_unit",
  "company",
  "partner",
  "item_category",
  "item",
  "unit",
  "tax_category",
  "tax_rate",
  "rounding",
]);
export const versionChange = pgEnum("version_change", [
  "created",
  "updated",
  "voided",
  "reclosed",
  "print_layout_updated",
]);
