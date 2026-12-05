// 責務: マスタ 12 表・在庫の閾値・組織情報を legacy から public へ移す（設計 §6.1・§6.2）。created_at／updated_at は移行した時刻（partners だけ旧の created_at）
import type { Db } from "@/platform/db/client";

import { LEGACY_ENUMS as E, enumCase, ensureEnumError, runAll } from "./legacy-enum";

export async function copyMasters(tx: Db): Promise<void> {
  await ensureEnumError(tx);
  await runAll(tx, [
    `INSERT INTO partners (id, name, is_supplier, is_customer, is_system_company, phone, postal_code, address, memo,
       has_invoice_registration, invoice_registration_number, invoice_effective_from, is_suspended, created_at)
     SELECT id, name, is_supplier, is_customer, is_system_company, phone, postal_code, address, memo,
       has_invoice_registration, invoice_registration_number, invoice_effective_from, is_suspended, created_at
     FROM legacy.partners`,
    `INSERT INTO units (id, name, sort_order, is_suspended) SELECT id, name, sort_order, is_suspended FROM legacy.units`,
    `INSERT INTO tax_categories (id, name, is_zero_rate, sort_order, is_suspended)
     SELECT id, name, is_zero_rate, sort_order, is_suspended FROM legacy.tax_categories`,
    `INSERT INTO consumption_tax_rates (id, tax_category_id, rate_percent, effective_from)
     SELECT id, tax_category_id, rate_percent, effective_from FROM legacy.consumption_tax_rates`,
    `INSERT INTO rounding_rules (id, target, method, effective_from)
     SELECT id, ${enumCase("target", E.roundingTarget, "rounding_target", "rounding_rules.target")},
       ${enumCase("method", E.roundingMethod, "rounding_method", "rounding_rules.method")}, effective_from
     FROM legacy.rounding_rules`,
    // 調整項目の区分は規格の印字を OFF にする（WinUI が保存時に OFF にする。新の CHECK もそれを求める）
    `INSERT INTO item_categories (id, name, sort_order, default_tax_category_id, pricing_mode, tracks_inventory,
       split_inventory_by_supplier, requires_strict_inbound_quantity, allows_surcharge, allows_auxiliary_quantity,
       allows_own_harvest, allows_settlement_adjustment, uses_specs, print_spec_on_documents, is_suspended)
     SELECT id, name, sort_order, default_tax_category_id,
       ${enumCase("purchase_pricing_mode", E.pricingMode, "pricing_mode", "item_categories.purchase_pricing_mode")},
       tracks_inventory, split_inventory_by_supplier, requires_strict_inbound_quantity, allows_surcharge,
       allows_auxiliary_quantity, allows_own_harvest, allows_settlement_adjustment, uses_specs,
       print_spec_on_documents AND NOT allows_settlement_adjustment, is_suspended
     FROM legacy.item_categories`,
    `INSERT INTO surcharge_types (id, item_category_id, name, surcharge_unit_price, sort_order, memo, is_suspended)
     SELECT id, item_category_id, name, surcharge_unit_price, sort_order, memo, is_suspended FROM legacy.surcharge_types`,
    `INSERT INTO auxiliary_quantity_types (id, item_category_id, name, unit_id, sort_order, memo, is_suspended)
     SELECT id, item_category_id, name, unit_id, sort_order, memo, is_suspended FROM legacy.auxiliary_quantity_types`,
    // 閾値は spec_id が NULL の行を品目に、ある行を規格に入れる
    `INSERT INTO items (id, category_id, name, unit_id, sort_order, memo, is_suspended, stock_low, stock_max)
     SELECT i.id, i.category_id, i.name, i.unit_id, i.sort_order, i.memo, i.is_suspended, t.low_quantity, t.max_quantity
     FROM legacy.items i LEFT JOIN legacy.stock_thresholds t ON t.item_id = i.id AND t.spec_id IS NULL`,
    `INSERT INTO specs (id, item_id, name, is_base, purchase_unit_price, sales_unit_price, sort_order, memo, is_suspended,
       stock_low, stock_max)
     SELECT s.id, s.item_id, s.name, s.is_base, s.purchase_unit_price, s.sales_unit_price, s.sort_order, s.memo,
       s.is_suspended, t.low_quantity, t.max_quantity
     FROM legacy.specs s LEFT JOIN legacy.stock_thresholds t ON t.spec_id = s.id`,
    `INSERT INTO unit_price_exceptions (id, partner_id, spec_id, effective_from, purchase_unit_price, sales_unit_price)
     SELECT id, partner_id, spec_id, effective_from, purchase_unit_price, sales_unit_price FROM legacy.unit_price_exceptions`,
    // 組織情報は 1 行（2 行以上は precheck で止める）
    `INSERT INTO company_profile (id, organization_name, postal_code, address, phone, representative_name,
       has_invoice_registration, invoice_registration_number, invoice_effective_from, bank_name, bank_branch_name,
       bank_account_type, bank_account_number, bank_account_holder, round_seal_path, round_seal_size_mm,
       square_seal_path, square_seal_size_mm, logo_path)
     SELECT id, organization_name, postal_code, address, phone, representative_name, has_invoice_registration,
       invoice_registration_number, invoice_effective_from, bank_name, bank_branch_name, bank_account_type,
       bank_account_number, bank_account_holder, seal_image_path, seal_size_mm, square_seal_image_path,
       square_seal_size_mm, logo_image_path
     FROM legacy.company_profiles`,
  ]);
}
