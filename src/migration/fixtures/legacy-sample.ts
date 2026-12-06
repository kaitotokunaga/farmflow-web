// 責務: 移行のテスト用に legacy へ入れる代表データ（Task 7〜9 のテストが使う）。public は種まき済みなので、先に truncatePublic で空にする
import { sql } from "drizzle-orm";

import type { Db } from "@/platform/db/client";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

export const LegacySampleIds = {
  taxStandard: "12121212-1212-1212-1212-121212121203",
  taxReduced: "12121212-1212-1212-1212-121212121202",
  rateStandard: "22222222-2222-2222-2222-222222222202",
  rateReduced: "22222222-2222-2222-2222-222222222201",
  unitKg: id(101),
  unitPiece: id(102),
  roundingPayable: id(111),
  roundingReceivable: id(112),
  /** 重量清算・在庫を仕入先で分ける（付帯数量・自家収穫・規格あり） */
  categoryWeight: id(201),
  /** 標準方式（加算あり・在庫なし） */
  categoryStandard: id(202),
  surchargeType: id(211),
  auxiliaryType: id(221),
  itemWeight: id(301),
  itemStandard: id(302),
  specWeight: id(311),
  specStandard: id(312),
  /** 閾値: 品目（itemStandard）と規格（specWeight） */
  thresholdItem: id(321),
  thresholdSpec: id(322),
  unitPriceException: id(331),
  partnerSelf: "00000000-0000-0000-0000-000000000001",
  partnerSupplier: id(401),
  partnerCustomer: id(402),
  companyProfile: id(411),
  /** 仕入。リビジョン 2 つ（2 つめが最新）。最新に未確定の行（重量清算で quantity = 0）がある。支払に属する */
  purchase: id(501),
  purchaseRev1: id(511),
  purchaseRev2: id(512),
  purchaseRev1Line: id(521),
  purchaseLine1: id(522),
  purchaseLineUnconfirmed: id(523),
  purchaseRev1LineAux: id(531),
  purchaseLine1Aux: id(532),
  /** 収穫（リビジョン 1 つ） */
  harvest: id(541),
  harvestRev1: id(542),
  harvestLine: id(543),
  /** 取消の販売。リビジョン 1 が作成、2 が取消（最新） */
  salesVoid: id(601),
  salesVoidRev1: id(611),
  salesVoidRev2: id(612),
  salesVoidRev1Line: id(621),
  salesVoidRev2Line: id(622),
  /** 販売。請求に属する。明細 1 は加算あり、明細 2 は apply_surcharge = false（加算の値は残っている） */
  sales: id(631),
  salesRev1: id(632),
  salesLineSurcharge: id(641),
  salesLineNoSurcharge: id(642),
  /** 請求（2 リビジョン、最新に調整行と印刷マージ） */
  invoice: id(701),
  invoiceRev1: id(711),
  invoiceRev2: id(712),
  invoiceRev1Ref: id(721),
  invoiceRev2Ref: id(722),
  invoiceRev1Bucket: id(731),
  invoiceRev2Bucket: id(732),
  invoiceAdjustmentLine: id(741),
  invoiceMergeGroup: id(751),
  invoiceMergeMember1: id(752),
  invoiceMergeMember2: id(753),
  invoiceRev1LineSpec: id(761),
  invoiceRev2LineSpec: id(762),
  invoiceRev2OffsetRef: id(771),
  /** 繰越の受け先の請求（1 リビジョン） */
  invoice2: id(781),
  invoice2Rev1: id(782),
  invoice2Bucket: id(783),
  /** 取消した請求（リビジョン 1 が作成、2 が取消（最新）。伝票は属さない） */
  invoiceVoid: id(791),
  invoiceVoidRev1: id(792),
  invoiceVoidRev2: id(793),
  invoiceVoidRev1Bucket: id(794),
  invoiceVoidRev2Bucket: id(795),
  /** 支払（2 リビジョン、最新の印刷マージに今のデータに無い明細を指すメンバーがある） */
  payable: id(801),
  payableRev1: id(811),
  payableRev2: id(812),
  payableRev1Ref: id(821),
  payableRev2Ref: id(822),
  payableRev1Bucket: id(831),
  payableRev2Bucket: id(832),
  payableMergeGroup: id(851),
  payableMergeMember: id(852),
  payableMergeMemberStale: id(853),
  payableRev2OffsetRef: id(871),
  /** 入金・返金（負の入金）・出金・相殺・繰越 */
  receipt: id(901),
  refund: id(902),
  payment: id(903),
  offset: id(904),
  carryover: id(905),
  /** 充当日と作成時刻が -infinity の充当（入金 → 請求） */
  allocationReceipt: id(911),
  allocationPayment: id(912),
  refundAllocation: id(921),
  offsetGeneration1: id(931),
  offsetGeneration2: id(932),
  inventoryAdjustment: id(951),
  inventoryAdjustmentAux: id(952),
  backup: id(961),
  sequencePurchase: id(971),
  /** 販売の採番は last_value が 1 で、既存の番号（S-202612-002）より小さい */
  sequenceSales: id(972),
  sequenceHarvest: id(973),
  sequenceInvoice: id(974),
  sequencePayable: id(975),
} as const;

export type LegacySampleIds = typeof LegacySampleIds;

/** 種まきなどで入った public の業務データを空にする（テストのロールバックの中で使う） */
export async function truncatePublic(tx: Db): Promise<void> {
  // CASCADE の NOTICE を出さない
  await tx.execute(sql.raw(`SET LOCAL client_min_messages = warning`));
  await tx.execute(
    sql.raw(`TRUNCATE partners, units, tax_categories, consumption_tax_rates, rounding_rules, item_categories,
      surcharge_types, auxiliary_quantity_types, items, specs, price_revisions, price_revision_lines, company_profile,
      purchase_documents, sales_documents, settlement_units, cash_entries, inventory_adjustments, number_sequences,
      edit_presences, backup_history CASCADE`),
  );
}

export async function insertLegacySample(tx: Db): Promise<LegacySampleIds> {
  const I = LegacySampleIds;
  const t = (d: string) => `'2026-12-${d}T09:00:00+09'`;
  const script = `
INSERT INTO legacy.tax_categories (id, name, is_zero_rate, sort_order, is_suspended) VALUES
  ('${I.taxReduced}', '軽減税率', false, 2, false), ('${I.taxStandard}', '標準税率', false, 3, false);
INSERT INTO legacy.consumption_tax_rates (id, tax_category_id, rate_percent, effective_from) VALUES
  ('${I.rateReduced}', '${I.taxReduced}', 8, '2019-10-01'), ('${I.rateStandard}', '${I.taxStandard}', 10, '2019-10-01');
INSERT INTO legacy.units (id, name, is_suspended, sort_order) VALUES
  ('${I.unitKg}', 'kg', false, 1), ('${I.unitPiece}', '個', false, 2);
INSERT INTO legacy.rounding_rules (id, target, method, effective_from) VALUES
  ('${I.roundingPayable}', 0, 0, '2020-01-01'), ('${I.roundingReceivable}', 1, 2, '2020-01-01');
INSERT INTO legacy.item_categories (id, name, tracks_inventory, split_inventory_by_supplier, allows_surcharge,
  allows_auxiliary_quantity, uses_specs, default_tax_category_id, purchase_pricing_mode, requires_strict_inbound_quantity,
  is_suspended, sort_order, allows_own_harvest, allows_settlement_adjustment, print_spec_on_documents) VALUES
  ('${I.categoryWeight}', '重量の区分', true, true, false, true, true, '${I.taxReduced}', 1, false, false, 1, true, false, true),
  ('${I.categoryStandard}', '標準の区分', false, false, true, false, false, '${I.taxStandard}', 0, false, false, 2, false, false, false);
INSERT INTO legacy.surcharge_types (id, item_category_id, name, surcharge_unit_price, sort_order, memo, is_suspended) VALUES
  ('${I.surchargeType}', '${I.categoryStandard}', '箱詰め', 30, 1, NULL, false);
INSERT INTO legacy.auxiliary_quantity_types (id, item_category_id, name, unit_id, sort_order, memo, is_suspended) VALUES
  ('${I.auxiliaryType}', '${I.categoryWeight}', 'コンテナ', '${I.unitPiece}', 1, NULL, false);
INSERT INTO legacy.items (id, name, category_id, unit_id, memo, is_suspended, sort_order) VALUES
  ('${I.itemWeight}', 'みかん', '${I.categoryWeight}', '${I.unitKg}', NULL, false, 1),
  ('${I.itemStandard}', '箱', '${I.categoryStandard}', '${I.unitPiece}', NULL, false, 2);
INSERT INTO legacy.specs (id, item_id, name, purchase_unit_price, sales_unit_price, is_base, memo, is_suspended, sort_order) VALUES
  ('${I.specWeight}', '${I.itemWeight}', 'L', 100, 150, true, NULL, false, 1),
  ('${I.specStandard}', '${I.itemStandard}', '標準', 150, 200, true, NULL, false, 1);
INSERT INTO legacy.stock_thresholds (id, item_id, max_quantity, low_quantity, spec_id) VALUES
  ('${I.thresholdItem}', '${I.itemStandard}', 50, 5, NULL),
  ('${I.thresholdSpec}', '${I.itemWeight}', 100, 10, '${I.specWeight}');
INSERT INTO legacy.partners (id, name, is_supplier, is_customer, is_system_company, phone, postal_code, address, memo,
  has_invoice_registration, invoice_registration_number, invoice_effective_from, is_suspended, created_at) VALUES
  ('${I.partnerSelf}', '自社', false, false, true, NULL, NULL, NULL, NULL, false, NULL, NULL, false, ${t("01")}),
  ('${I.partnerSupplier}', '仕入先', true, false, false, '000-0000', '000-0000', '住所 1', NULL, true, 'T1234567890123', '2023-10-01', false, ${t("01")}),
  ('${I.partnerCustomer}', '得意先', false, true, false, NULL, NULL, '住所 2', NULL, false, NULL, NULL, false, ${t("01")});
INSERT INTO legacy.unit_price_exceptions (id, partner_id, spec_id, effective_from, purchase_unit_price, sales_unit_price) VALUES
  ('${I.unitPriceException}', '${I.partnerSupplier}', '${I.specWeight}', '2026-01-01', 100, 150);
INSERT INTO legacy.company_profiles (id, organization_name, postal_code, address, phone, representative_name,
  has_invoice_registration, invoice_registration_number, invoice_effective_from, bank_account_holder, bank_account_number,
  bank_account_type, bank_branch_name, bank_name, seal_image_path, seal_size_mm, square_seal_image_path,
  square_seal_size_mm, logo_image_path) VALUES
  ('${I.companyProfile}', '農園', '000-0000', '住所', '000', '代表', true, 'T9876543210987', '2023-10-01', '名義', '1234567',
   '普通', '支店', '銀行', 'company/seal.png', 21.5, 'company/square.png', 24, 'company/logo.png');

-- 請求・支払（伝票が current_settlement_unit_id で指すので先に入れる）
INSERT INTO legacy.settlement_units (id, kind, unit_number, has_been_fully_settled, created_at) VALUES
  ('${I.invoice}', 0, 'INV-202612-001', false, ${t("10")}),
  ('${I.invoice2}', 0, 'INV-202612-002', false, ${t("25")}),
  ('${I.invoiceVoid}', 0, 'INV-202612-003', false, ${t("26")}),
  ('${I.payable}', 1, 'PAY-202612-001', false, ${t("10")});

-- 仕入（rev1 → rev2）。rev2 の明細 2 は重量が未確定（quantity = 0）
INSERT INTO legacy.purchase_documents (id, document_number, kind, current_settlement_unit_id, created_at) VALUES
  ('${I.purchase}', 'P-202612-001', 0, '${I.payable}', ${t("01")}),
  ('${I.harvest}', 'H-202612-001', 1, NULL, ${t("02")});
INSERT INTO legacy.purchase_document_revisions (id, document_id, revision_number, is_latest, is_void, created_at,
  purchase_date, default_partner_id, memo, default_tax_category_id, rounding_method, invoice_registration_confirmed,
  tax_excluded_total, internal_memo, delivery_date) VALUES
  ('${I.purchaseRev1}', '${I.purchase}', 1, false, false, ${t("01")}, '2026-12-01', '${I.partnerSupplier}', NULL, '${I.taxReduced}', 0, true, 800, NULL, NULL),
  ('${I.purchaseRev2}', '${I.purchase}', 2, true, false, ${t("03")}, '2026-12-01', '${I.partnerSupplier}', 'メモ', '${I.taxReduced}', 0, true, 1000, '内部', '2026-12-02'),
  ('${I.harvestRev1}', '${I.harvest}', 1, true, false, ${t("02")}, '2026-12-02', '${I.partnerSelf}', NULL, '${I.taxReduced}', 0, false, 1000, NULL, NULL);
INSERT INTO legacy.purchase_lines (id, revision_id, sort_order, spec_id, partner_id, gross_quantity, inbound_quantity,
  quantity, unit_price, applied_unit_price_id, line_amount, tax_category_id, memo, internal_memo, unit_price_tax_mode) VALUES
  ('${I.purchaseRev1Line}', '${I.purchaseRev1}', 0, '${I.specWeight}', '${I.partnerSupplier}', 9, 8, 8, 100, NULL, 800, '${I.taxReduced}', NULL, NULL, 0),
  ('${I.purchaseLine1}', '${I.purchaseRev2}', 0, '${I.specWeight}', '${I.partnerSupplier}', 12, 10, 10, 100, '${I.unitPriceException}', 1000, '${I.taxReduced}', '明細メモ', NULL, 0),
  ('${I.purchaseLineUnconfirmed}', '${I.purchaseRev2}', 1, '${I.specWeight}', '${I.partnerSupplier}', NULL, 8, 0, 100, NULL, 0, '${I.taxReduced}', NULL, NULL, 0),
  ('${I.harvestLine}', '${I.harvestRev1}', 0, '${I.specWeight}', '${I.partnerSelf}', NULL, 20, 20, 50, NULL, 1000, '${I.taxReduced}', NULL, NULL, 0);
INSERT INTO legacy.purchase_line_auxiliaries (id, line_id, auxiliary_quantity_type_id, name_snapshot, unit_name_snapshot, quantity) VALUES
  ('${I.purchaseRev1LineAux}', '${I.purchaseRev1Line}', '${I.auxiliaryType}', 'コンテナ', '個', 4),
  ('${I.purchaseLine1Aux}', '${I.purchaseLine1}', '${I.auxiliaryType}', 'コンテナ', '個', 5);

-- 販売。取消の伝票（rev2 が取消）と、請求に属する伝票
INSERT INTO legacy.sales_documents (id, document_number, current_settlement_unit_id, created_at) VALUES
  ('${I.salesVoid}', 'S-202612-001', NULL, ${t("04")}),
  ('${I.sales}', 'S-202612-002', '${I.invoice}', ${t("05")});
INSERT INTO legacy.sales_document_revisions (id, document_id, revision_number, is_latest, is_void, created_at, sales_date,
  customer_id, default_tax_category_id, rounding_method, memo, tax_excluded_total, shipping_status, internal_memo) VALUES
  ('${I.salesVoidRev1}', '${I.salesVoid}', 1, false, false, ${t("04")}, '2026-12-04', '${I.partnerCustomer}', '${I.taxStandard}', 2, NULL, 400, 0, NULL),
  ('${I.salesVoidRev2}', '${I.salesVoid}', 2, true, true, ${t("06")}, '2026-12-04', '${I.partnerCustomer}', '${I.taxStandard}', 2, NULL, 400, 0, NULL),
  ('${I.salesRev1}', '${I.sales}', 1, true, false, ${t("05")}, '2026-12-05', '${I.partnerCustomer}', '${I.taxStandard}', 2, NULL, 1290, 1, NULL);
INSERT INTO legacy.sales_lines (id, revision_id, sort_order, spec_id, source_partner_id, quantity, unit_price,
  applied_unit_price_id, apply_surcharge, surcharge_unit_price, applied_surcharge_type_id, surcharge_name_snapshot,
  line_amount, surcharge_amount, tax_category_id, memo, internal_memo, unit_price_tax_mode) VALUES
  ('${I.salesVoidRev1Line}', '${I.salesVoidRev1}', 0, '${I.specStandard}', NULL, 2, 200, NULL, false, 0, NULL, NULL, 400, 0, '${I.taxStandard}', NULL, NULL, 0),
  ('${I.salesVoidRev2Line}', '${I.salesVoidRev2}', 0, '${I.specStandard}', NULL, 2, 200, NULL, false, 0, NULL, NULL, 400, 0, '${I.taxStandard}', NULL, NULL, 0),
  ('${I.salesLineSurcharge}', '${I.salesRev1}', 0, '${I.specStandard}', NULL, 3, 200, NULL, true, 30, '${I.surchargeType}', '箱詰め', 690, 90, '${I.taxStandard}', NULL, NULL, 0),
  ('${I.salesLineNoSurcharge}', '${I.salesRev1}', 1, '${I.specStandard}', NULL, 2, 300, NULL, false, 30, '${I.surchargeType}', '箱詰め', 600, 0, '${I.taxStandard}', NULL, NULL, 0);

-- 請求・支払のリビジョン
INSERT INTO legacy.settlement_unit_revisions (id, unit_id, revision_number, is_latest, is_void, created_at, partner_id, name,
  issue_date, memo, delivery_status, reconciliation_status, cash_progress, documents_total_excluding_tax,
  adjustments_total_excluding_tax, tax_total, clearing_amount, offset_amount, carryover_amount, target_amount,
  allocated_cash_total, difference, transfer_due_date, internal_memo, seal_choice) VALUES
  ('${I.invoiceRev1}', '${I.invoice}', 1, false, false, ${t("10")}, '${I.partnerCustomer}', '12 月分', '2026-12-10', NULL, 0, 0, 0, 1290, 0, 129, 1419, 0, 0, 1419, 0, 1419, '2026-12-31', NULL, 0),
  ('${I.invoiceRev2}', '${I.invoice}', 2, true, false, ${t("15")}, '${I.partnerCustomer}', '12 月分', '2026-12-10', 'メモ', 1, 0, 1, 1290, -100, 119, 1309, 300, 0, 1009, 800, 209, '2026-12-31', '内部', 1),
  ('${I.invoice2Rev1}', '${I.invoice2}', 1, true, false, ${t("25")}, '${I.partnerCustomer}', '繰越', '2026-12-25', NULL, 0, 0, 0, 0, 0, 0, 0, 0, 100, 100, 0, 100, '2027-01-31', NULL, 2),
  ('${I.invoiceVoidRev1}', '${I.invoiceVoid}', 1, false, false, ${t("26")}, '${I.partnerCustomer}', '取消分', '2026-12-26', NULL, 0, 0, 0, 500, 0, 50, 550, 0, 0, 550, 0, 550, '2027-01-31', NULL, 0),
  ('${I.invoiceVoidRev2}', '${I.invoiceVoid}', 2, true, true, ${t("27")}, '${I.partnerCustomer}', '取消分', '2026-12-26', NULL, 0, 0, 0, 500, 0, 50, 550, 0, 0, 550, 0, 550, '2027-01-31', NULL, 0),
  ('${I.payableRev1}', '${I.payable}', 1, false, false, ${t("10")}, '${I.partnerSupplier}', '12 月分', '2026-12-10', NULL, 0, 0, 0, 800, 0, 64, 864, 0, 0, 864, 0, 864, NULL, NULL, 0),
  ('${I.payableRev2}', '${I.payable}', 2, true, false, ${t("15")}, '${I.partnerSupplier}', '12 月分', '2026-12-10', NULL, 0, 1, 1, 1000, 0, 80, 1080, 300, 0, 780, 500, 280, NULL, NULL, 0);
INSERT INTO legacy.settlement_unit_document_refs (id, revision_id, purchase_document_id, purchase_document_revision_id,
  sales_document_id, sales_document_revision_id) VALUES
  ('${I.invoiceRev1Ref}', '${I.invoiceRev1}', NULL, NULL, '${I.sales}', '${I.salesRev1}'),
  ('${I.invoiceRev2Ref}', '${I.invoiceRev2}', NULL, NULL, '${I.sales}', '${I.salesRev1}'),
  ('${I.payableRev1Ref}', '${I.payableRev1}', '${I.purchase}', '${I.purchaseRev1}', NULL, NULL),
  ('${I.payableRev2Ref}', '${I.payableRev2}', '${I.purchase}', '${I.purchaseRev2}', NULL, NULL);
INSERT INTO legacy.settlement_unit_tax_buckets (id, revision_id, tax_category_id, name_snapshot, rate_percent, tax_excluded,
  tax_amount, tax_included) VALUES
  ('${I.invoiceRev1Bucket}', '${I.invoiceRev1}', '${I.taxStandard}', '標準税率', 10, 1290, 129, 1419),
  ('${I.invoiceRev2Bucket}', '${I.invoiceRev2}', '${I.taxStandard}', '標準税率', 10, 1190, 119, 1309),
  ('${I.invoice2Bucket}', '${I.invoice2Rev1}', '${I.taxStandard}', '標準税率', 10, 0, 0, 0),
  ('${I.invoiceVoidRev1Bucket}', '${I.invoiceVoidRev1}', '${I.taxStandard}', '標準税率', 10, 500, 50, 550),
  ('${I.invoiceVoidRev2Bucket}', '${I.invoiceVoidRev2}', '${I.taxStandard}', '標準税率', 10, 500, 50, 550),
  ('${I.payableRev1Bucket}', '${I.payableRev1}', '${I.taxReduced}', '軽減税率', 8, 800, 64, 864),
  ('${I.payableRev2Bucket}', '${I.payableRev2}', '${I.taxReduced}', '軽減税率', 8, 1000, 80, 1080);
INSERT INTO legacy.settlement_unit_lines (id, revision_id, sort_order, name, quantity, measure_unit_id, unit_name, unit_price,
  sign, amount_excluding_tax, tax_category_id, memo, spec_id, unit_price_tax_mode) VALUES
  ('${I.invoiceAdjustmentLine}', '${I.invoiceRev2}', 0, '値引', 1, '${I.unitPiece}', '個', 100, 1, 100, '${I.taxStandard}', NULL, NULL, 0);
INSERT INTO legacy.settlement_print_merge_groups (id, revision_id, display_partner_id, sort_order, memo, display_date,
  display_item_id, show_spec) VALUES
  ('${I.invoiceMergeGroup}', '${I.invoiceRev2}', NULL, 0, 'まとめ', '2026-12-05', '${I.itemStandard}', true),
  ('${I.payableMergeGroup}', '${I.payableRev2}', '${I.partnerSupplier}', 0, NULL, NULL, NULL, false);
INSERT INTO legacy.settlement_print_merge_members (id, group_id, document_id, line_id, spec_id, source_partner_id) VALUES
  ('${I.invoiceMergeMember1}', '${I.invoiceMergeGroup}', '${I.sales}', '${I.salesLineSurcharge}', '${I.specStandard}', NULL),
  ('${I.invoiceMergeMember2}', '${I.invoiceMergeGroup}', '${I.sales}', '${I.salesLineNoSurcharge}', '${I.specStandard}', NULL),
  ('${I.payableMergeMember}', '${I.payableMergeGroup}', '${I.purchase}', '${I.purchaseLine1}', '${I.specWeight}', '${I.partnerSupplier}'),
  ('${I.payableMergeMemberStale}', '${I.payableMergeGroup}', '${I.purchase}', '${I.purchaseRev1Line}', '${I.specWeight}', '${I.partnerSupplier}');
INSERT INTO legacy.settlement_print_line_specs (id, revision_id, document_id, line_id, show_spec) VALUES
  ('${I.invoiceRev1LineSpec}', '${I.invoiceRev1}', '${I.sales}', '${I.salesLineSurcharge}', true),
  ('${I.invoiceRev2LineSpec}', '${I.invoiceRev2}', '${I.sales}', '${I.salesLineSurcharge}', false);

-- 入出金・相殺・繰越
INSERT INTO legacy.settlement_entries (id, kind, entry_date, primary_partner_id, memo, amount, is_cancelled,
  receivable_unit_id, payable_unit_id, carryover_from_unit_id, carryover_to_unit_id, created_at, cancelled_at,
  replaces_entry_id) VALUES
  ('${I.receipt}', 0, '2026-12-20', '${I.partnerCustomer}', NULL, 1000, false, NULL, NULL, NULL, NULL, ${t("20")}, NULL, NULL),
  ('${I.refund}', 0, '2026-12-21', '${I.partnerCustomer}', '返金', -200, false, NULL, NULL, NULL, NULL, ${t("21")}, NULL, NULL),
  ('${I.payment}', 1, '2026-12-22', '${I.partnerSupplier}', NULL, 500, false, NULL, NULL, NULL, NULL, ${t("22")}, NULL, NULL),
  ('${I.offset}', 2, '2026-12-15', '${I.partnerCustomer}', NULL, 300, false, '${I.invoice}', '${I.payable}', NULL, NULL, ${t("15")}, NULL, NULL),
  ('${I.carryover}', 3, '2026-12-25', '${I.partnerCustomer}', NULL, 100, false, NULL, NULL, '${I.invoice}', '${I.invoice2}', ${t("25")}, NULL, NULL);
INSERT INTO legacy.settlement_allocations (id, entry_id, receivable_unit_id, payable_unit_id, amount, is_cancelled,
  allocation_date, cancelled_at, created_at) VALUES
  ('${I.allocationReceipt}', '${I.receipt}', '${I.invoice}', NULL, 800, false, '-infinity', NULL, '-infinity'),
  ('${I.allocationPayment}', '${I.payment}', NULL, '${I.payable}', 500, false, '2026-12-22', NULL, ${t("22")});
INSERT INTO legacy.settlement_refund_allocations (id, source_entry_id, refund_entry_id, amount, is_cancelled, created_at,
  cancelled_at) VALUES
  ('${I.refundAllocation}', '${I.receipt}', '${I.refund}', 200, false, ${t("21")}, NULL);
INSERT INTO legacy.settlement_offset_generations (id, entry_id, generation_number, amount, is_latest) VALUES
  ('${I.offsetGeneration1}', '${I.offset}', 1, 200, false),
  ('${I.offsetGeneration2}', '${I.offset}', 2, 300, true);
INSERT INTO legacy.settlement_unit_offset_refs (id, revision_id, offset_entry_id, amount) VALUES
  ('${I.invoiceRev2OffsetRef}', '${I.invoiceRev2}', '${I.offset}', 300),
  ('${I.payableRev2OffsetRef}', '${I.payableRev2}', '${I.offset}', 300);

-- 棚卸・バックアップ・採番
INSERT INTO legacy.inventory_adjustments (id, spec_id, partner_id, quantity_before, quantity_after, quantity_delta, reason,
  memo, occurred_at) VALUES
  ('${I.inventoryAdjustment}', '${I.specWeight}', '${I.partnerSupplier}', 10, 9, -1, 0, '棚卸', ${t("28")});
INSERT INTO legacy.inventory_adjustment_auxiliaries (id, inventory_adjustment_id, auxiliary_quantity_type_id, name_snapshot,
  unit_name_snapshot, quantity_before, quantity_after, quantity_delta) VALUES
  ('${I.inventoryAdjustmentAux}', '${I.inventoryAdjustment}', '${I.auxiliaryType}', 'コンテナ', '個', 5, 4, -1);
INSERT INTO legacy.backup_history (id, started_at, finished_at, status, file_path, error_message, machine_id,
  schema_migration_id) VALUES
  ('${I.backup}', ${t("30")}, ${t("30")}, 0, 'C:\\backups\\farmflow-20261230.json', NULL, 'PC-1', '20261101000000_Init');
INSERT INTO legacy.number_sequences (id, scope, period, last_value) VALUES
  ('${I.sequencePurchase}', 'P', '202612', 1),
  ('${I.sequenceSales}', 'S', '202612', 1),
  ('${I.sequenceHarvest}', 'H', '202612', 1),
  ('${I.sequenceInvoice}', 'INV', '202612', 3),
  ('${I.sequencePayable}', 'PAY', '202612', 1);
`;
  // 準備した文で 1 文ずつ流す（複数の文を 1 回では送れない）
  for (const stmt of script.split(/;\s*\n/).map((x) => x.replace(/^--.*$/gm, "").trim())) {
    if (stmt) await tx.execute(sql.raw(stmt));
  }
  return I;
}
