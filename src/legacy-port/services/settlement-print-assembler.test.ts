// 責務: 請求書／支払明細書の印刷用 DTO の組み立てを固定する。WinUI 版 SettlementPrintAssemblerTests（FarmFlow.Domain.Tests/SettlementPrintAssemblerTests.cs）21 件の移植
// 注: SettlementPrintText／SettlementPrintHtml（FarmFlowPrinting。印刷段階）を呼ぶ検査だけ省いた。省いた箇所には「印刷段階」と書いた。
import { describe, expect, it } from "vitest";
import { Decimal } from "@/core/decimal";
import { createLineAuxiliaryQuantity, createSalesDocument, createSalesLine } from "../entities/documents";
import {
  createSettlementAllocation,
  createSettlementEntry,
  createSettlementPrintLineSpec,
  createSettlementPrintMergeGroup,
  createSettlementPrintMergeMember,
  createSettlementUnit,
  createSettlementUnitLine,
} from "../entities/inventory-and-settlements";
import { createCompanyProfile, createPartner } from "../entities/masters";
import {
  DeliveryStatus,
  ReconciliationStatus,
  SettlementEntryKind,
  SettlementUnitKind,
  SettlementUnitLineSign,
  UnitPriceTaxMode,
} from "../enums/domain-enums";
import { SettlementPrintLineKind } from "../models/settlement-print-document";
import { InMemoryAppDataStore } from "../store/in-memory-app-data-store";
import { purchase, sale, standardLine, TestCatalog } from "../testing/test-catalog";
import { WellKnownTaxCategories } from "../well-known-tax-categories";
import * as SettlementBalanceService from "./settlement-balance-service";
import * as SettlementPrintAssembler from "./settlement-print-assembler";
import * as SettlementTaxService from "./settlement-tax-service";

type Store = InMemoryAppDataStore;
const D = (n: number) => Decimal.fromInt(n);
const C = TestCatalog;
const OUTPUT = "2026-08-28";
const NO_CASCADE = [false, false] as const;

const saleOf = (s: Store, date: string, number: string, qty: number, price: number, amount: number) =>
  sale(s.newId, date, C.CustomerId, number, C.PotatoSpecId, D(qty), price, amount);
const lineOf = (s: Store, qty: number, price: number, amount: number, specId: string = C.PotatoSpecId) =>
  standardLine(s.newId, specId, C.SupplierId, D(qty), price, amount);
const purchaseOf = (s: Store, date: string, number: string, ...lines: ReturnType<typeof lineOf>[]) =>
  purchase(s.newId, date, C.SupplierId, number, ...lines);

describe("SettlementPrintAssemblerTests", () => {
  it("Receivable_snapshot_excludes_internal_memo_and_includes_company_bank", () => {
    const store = TestCatalog.create();
    store.upsertCompany(
      createCompanyProfile({
        organizationName: "農場テスト",
        postalCode: "890-0001",
        address: "鹿児島市",
        phone: "099-000-0000",
        representativeName: "代表太郎",
        hasInvoiceRegistration: true,
        invoiceRegistrationNumber: "T1234567890123",
        invoiceEffectiveFrom: "2023-10-01",
        bankName: "鹿児島銀行",
        bankBranchName: "本店",
        bankAccountType: "普通",
        bankAccountNumber: "1234567",
        bankAccountHolder: "ノウジョウテスト",
      }),
    );

    const s = saleOf(store, "2026-08-10", "S-202608-001", 10, 150, 1500);
    s.memo = "販売ヘッダメモ";
    s.internalMemo = "社内メモは出さない";
    s.lines[0].memo = "公開メモ";
    s.lines[0].internalMemo = "明細の内部メモ";
    s.lines[0].auxiliaries = [
      createLineAuxiliaryQuantity({ nameSnapshot: "パレット", quantity: D(12), unitNameSnapshot: "枚" }),
      createLineAuxiliaryQuantity({ nameSnapshot: "箱", quantity: D(80), unitNameSnapshot: "個" }),
      createLineAuxiliaryQuantity({ nameSnapshot: "空", quantity: D(0), unitNameSnapshot: "枚" }),
    ];
    s.lines[0].taxCategoryId = WellKnownTaxCategories.Reduced;
    store.upsertSales(s, ...NO_CASCADE);

    const unit = createSettlementUnit({
      id: store.newId(),
      kind: SettlementUnitKind.Receivable,
      unitNumber: "INV-202608-001",
      name: "8月分",
      partnerId: C.CustomerId,
      issueDate: "2026-08-20",
      memo: "請求メモ",
      documentIds: [s.id],
      deliveryStatus: DeliveryStatus.Delivered,
    });

    const doc = SettlementPrintAssembler.build(store, unit, OUTPUT);

    expect(doc.title).toBe("請求書");
    expect(doc.unitNumber).toBe("INV-202608-001");
    expect(doc.partnerName).toBe("得意先B");
    expect(doc.company.organizationName).toBe("農場テスト");
    expect(doc.company.invoiceRegistrationNumber).toBe("T1234567890123");
    expect(doc.company.bankName).toBe("鹿児島銀行");
    expect(doc.includeBank).toBe(true);
    expect(doc.includeSupplierColumn).toBe(true);
    expect(doc.memo).toBe("請求メモ");
    expect(doc.documents).toHaveLength(1);
    expect(doc.documents[0].memo).toBe("販売ヘッダメモ");
    // 印刷段階: SettlementPrintText.RemarksBody／LineRemarks／AuxiliaryLines の検査
    expect(doc.documentsTotalExcludingTax).toBe(1500);
    expect(doc.lines).toHaveLength(1);
    const line = doc.lines[0];
    expect(line.memo).toBe("公開メモ");
    expect(line.name).toBe("紅はるか：2L");
    expect(line.memo).not.toContain("社内");
    expect(doc.lines.map((l) => l.memo).join(",")).not.toContain("内部");
    expect(doc.deliveryStatus).toBe(DeliveryStatus.Delivered);
    expect(doc.reconciliationStatus).toBe(ReconciliationStatus.Normal);
  });

  it("Receivable_omits_company_registration_before_effective_date", () => {
    const store = TestCatalog.create();
    store.upsertCompany(
      createCompanyProfile({
        organizationName: "農場テスト",
        hasInvoiceRegistration: true,
        invoiceRegistrationNumber: "T1234567890123",
        invoiceEffectiveFrom: "2026-09-01",
      }),
    );
    const s = saleOf(store, "2026-08-10", "S-202608-010", 10, 150, 1500);
    store.upsertSales(s, ...NO_CASCADE);
    const unit = createSettlementUnit({
      kind: SettlementUnitKind.Receivable,
      unitNumber: "INV-202608-010",
      partnerId: C.CustomerId,
      issueDate: "2026-08-20",
      documentIds: [s.id],
    });

    const doc = SettlementPrintAssembler.build(store, unit, OUTPUT);
    expect(doc.company.invoiceRegistrationNumber).toBeNull();
    // 印刷段階: SettlementPrintText.MetaRows の検査
  });

  it("Remarks_include_offset_counterpart_unit_numbers", () => {
    const store = TestCatalog.create();
    const mk = (kind: SettlementUnitKind, number: string, partnerId: string) =>
      createSettlementUnit({ id: store.newId(), kind, unitNumber: number, partnerId, issueDate: "2026-08-20" });
    const unit = mk(SettlementUnitKind.Receivable, "INV-202608-001", C.CustomerId);
    const counterpartA = mk(SettlementUnitKind.Payable, "PAY-202608-001", C.SupplierId);
    const counterpartB = mk(SettlementUnitKind.Payable, "PAY-202608-002", C.SupplierId);
    store.upsertSettlementUnit(unit, false);
    store.upsertSettlementUnit(counterpartA, false);
    store.upsertSettlementUnit(counterpartB, false);
    const offset = (amount: number, payableUnitId: string) =>
      createSettlementEntry({
        id: store.newId(),
        kind: SettlementEntryKind.Offset,
        entryDate: "2026-08-20",
        primaryPartnerId: unit.partnerId,
        amount,
        receivableUnitId: unit.id,
        payableUnitId,
        createdAt: store.now,
      });
    store.upsertSettlement(offset(1000, counterpartA.id));
    store.upsertSettlement(offset(500, counterpartB.id));

    const doc = SettlementPrintAssembler.build(store, unit, OUTPUT);

    // 印刷段階: SettlementPrintText.RemarksBody が「支払明細書 PAY-202608-001、PAY-202608-002 と相殺しています。」を返す。ここではその元の一覧を見る
    expect(doc.offsetCounterpartUnitNumbers).toEqual(["PAY-202608-001", "PAY-202608-002"]);
  });

  it("Payable_omits_bank_but_includes_company_registration", () => {
    const store = TestCatalog.create();
    store.upsertCompany(
      createCompanyProfile({
        organizationName: "農場テスト",
        hasInvoiceRegistration: true,
        invoiceRegistrationNumber: "T1234567890123",
        invoiceEffectiveFrom: "2023-10-01",
        bankName: "鹿児島銀行",
        bankAccountNumber: "1234567",
      }),
    );
    const p = purchaseOf(store, "2026-08-05", "P-202608-001", lineOf(store, 5, 100, 500));
    p.lines[0].memo = "仕入メモ";
    p.lines[0].internalMemo = "仕入内部";
    store.upsertPurchase(p, ...NO_CASCADE);
    const unit = createSettlementUnit({
      kind: SettlementUnitKind.Payable,
      unitNumber: "PAY-202608-001",
      name: "8月支払",
      partnerId: C.SupplierId,
      issueDate: "2026-08-20",
      documentIds: [p.id],
    });

    const doc = SettlementPrintAssembler.build(store, unit, OUTPUT);
    expect(doc.title).toBe("支払明細書");
    expect(doc.includeBank).toBe(false);
    expect(doc.company.bankName).toBeNull();
    expect(doc.company.invoiceRegistrationNumber).toBe("T1234567890123");
    expect(doc.includeSupplierColumn).toBe(false);
    expect(doc.lines).toHaveLength(1);
    expect(doc.lines[0].memo).toBe("仕入メモ");
    expect(doc.lines[0].memo ?? "").not.toContain("仕入内部");
    expect(doc.partnerInvoiceRegistrationNumber).toBeNull();
  });

  it("Payable_shows_company_and_partner_registration", () => {
    const store = TestCatalog.create();
    store.upsertCompany(
      createCompanyProfile({
        organizationName: "農場テスト",
        hasInvoiceRegistration: true,
        invoiceRegistrationNumber: "T1234567890123",
        invoiceEffectiveFrom: "2023-10-01",
      }),
    );
    store.upsertPartner(
      createPartner({
        id: C.SupplierId,
        name: "仕入先A",
        isSupplier: true,
        hasInvoiceRegistration: true,
        invoiceRegistrationNumber: "T9876543210987",
        invoiceEffectiveFrom: "2024-01-01",
        phone: "099-111-2222",
      }),
    );
    const p = purchaseOf(store, "2026-08-05", "P-202608-002", lineOf(store, 5, 100, 500));
    store.upsertPurchase(p, ...NO_CASCADE);
    const unit = createSettlementUnit({
      kind: SettlementUnitKind.Payable,
      unitNumber: "PAY-202608-002",
      name: "8月支払",
      partnerId: C.SupplierId,
      issueDate: "2026-08-20",
      documentIds: [p.id],
    });

    const doc = SettlementPrintAssembler.build(store, unit, OUTPUT);
    expect(doc.company.invoiceRegistrationNumber).toBe("T1234567890123");
    expect(doc.partnerInvoiceRegistrationNumber).toBe("T9876543210987");
    // 印刷段階: SettlementPrintText.MetaRows・PartnerInvoiceLine の検査
  });

  it("Payable_omits_partner_registration_before_effective_date", () => {
    const store = TestCatalog.create();
    store.upsertPartner(
      createPartner({
        id: C.SupplierId,
        name: "仕入先A",
        isSupplier: true,
        hasInvoiceRegistration: true,
        invoiceRegistrationNumber: "T9876543210987",
        invoiceEffectiveFrom: "2026-09-01",
      }),
    );
    const p = purchaseOf(store, "2026-08-05", "P-202608-003", lineOf(store, 5, 100, 500));
    store.upsertPurchase(p, ...NO_CASCADE);
    const unit = createSettlementUnit({
      kind: SettlementUnitKind.Payable,
      unitNumber: "PAY-202608-003",
      partnerId: C.SupplierId,
      issueDate: "2026-08-20",
      documentIds: [p.id],
    });

    const doc = SettlementPrintAssembler.build(store, unit, OUTPUT);
    expect(doc.partnerInvoiceRegistrationNumber).toBeNull();
    // 印刷段階: SettlementPrintText.PartnerInvoiceLine が「登録番号 —」を返す検査
  });

  it("Payable_shows_partner_registration_when_max_line_date_is_on_or_after_effective_date", () => {
    const store = TestCatalog.create();
    store.upsertPartner(
      createPartner({
        id: C.SupplierId,
        name: "仕入先A",
        isSupplier: true,
        hasInvoiceRegistration: true,
        invoiceRegistrationNumber: "T9876543210987",
        invoiceEffectiveFrom: "2026-08-10",
      }),
    );
    const p = purchaseOf(store, "2026-08-12", "P-202608-004", lineOf(store, 5, 100, 500));
    p.lines.push(lineOf(store, 4, 120, 480));
    store.upsertPurchase(p, ...NO_CASCADE);
    const unit = createSettlementUnit({
      kind: SettlementUnitKind.Payable,
      unitNumber: "PAY-202608-004",
      partnerId: C.SupplierId,
      issueDate: "2026-08-01",
      documentIds: [p.id],
    });

    const doc = SettlementPrintAssembler.build(store, unit, OUTPUT);
    expect(doc.partnerInvoiceRegistrationNumber).toBe("T9876543210987");
  });

  it("Merge_prints_single_line_without_nested_and_does_not_change_source", () => {
    const store = TestCatalog.create();
    const id = store.newId();
    const mkLine = (qty: number, price: number, amount: number, memo: string) =>
      createSalesLine({
        id: store.newId(),
        documentId: id,
        specId: C.PotatoSpecId,
        quantity: D(qty),
        unitPrice: D(price),
        lineAmount: amount,
        lineTotal: amount,
        taxCategoryId: WellKnownTaxCategories.Reduced,
        sourcePartnerId: C.SupplierId,
        memo,
      });
    const s = createSalesDocument({
      id,
      documentNumber: "S-202608-002",
      salesDate: "2026-08-12",
      customerId: C.CustomerId,
      defaultTaxCategoryId: WellKnownTaxCategories.Reduced,
      taxExcludedTotal: 2500,
      taxIncludedTotal: 2500,
      lines: [mkLine(10, 150, 1500, "A"), mkLine(5, 200, 1000, "B")],
    });
    store.upsertSales(s, ...NO_CASCADE);

    const unit = createSettlementUnit({
      kind: SettlementUnitKind.Receivable,
      unitNumber: "INV-202608-002",
      name: "マージ",
      partnerId: C.CustomerId,
      issueDate: "2026-08-20",
      documentIds: [s.id],
      printMerges: [
        createSettlementPrintMergeGroup({
          id: store.newId(),
          displayItemId: C.PotatoItemId,
          displayDate: "2026-08-12",
          memo: "まとめ",
          showSpec: false,
          members: s.lines.map((l) =>
            createSettlementPrintMergeMember({ documentId: s.id, lineId: l.id, specId: l.specId }),
          ),
        }),
      ],
    });

    const doc = SettlementPrintAssembler.build(store, unit, OUTPUT);
    expect(doc.lines).toHaveLength(1);
    expect(doc.lines[0].kind).toBe(SettlementPrintLineKind.Merge);
    expect(doc.lines[0].name).toBe("紅はるか");
    expect(doc.lines[0].quantity.eq(D(15))).toBe(true);
    expect(doc.lines[0].unitPrice.eq(D(167))).toBe(true);
    expect(doc.lines[0].amountExcludingTax).toBe(2500);
    expect(doc.lines[0].memo).toBe("まとめ");
    expect(doc.lines.some((l) => l.kind === SettlementPrintLineKind.Nested)).toBe(false);
    expect(s.lines[0].quantity.eq(D(10))).toBe(true);
    expect(s.lines[1].quantity.eq(D(5))).toBe(true);
  });

  it("Spec_off_hides_spec_on_unmerged_line", () => {
    const store = TestCatalog.create();
    const s = saleOf(store, "2026-08-10", "S-202608-003", 2, 150, 300);
    store.upsertSales(s, ...NO_CASCADE);
    const unit = createSettlementUnit({
      kind: SettlementUnitKind.Receivable,
      partnerId: C.CustomerId,
      issueDate: "2026-08-20",
      documentIds: [s.id],
      printLineSpecs: [createSettlementPrintLineSpec({ documentId: s.id, lineId: s.lines[0].id, showSpec: false })],
    });

    const doc = SettlementPrintAssembler.build(store, unit, OUTPUT);
    expect(doc.lines).toHaveLength(1);
    expect(doc.lines[0].name).toBe("紅はるか");
  });

  it("Unmerged_line_follows_category_print_spec_default", () => {
    const store = TestCatalog.create();
    const s = saleOf(store, "2026-08-10", "S-202608-011", 2, 150, 300);
    store.upsertSales(s, ...NO_CASCADE);
    const unit = createSettlementUnit({
      kind: SettlementUnitKind.Receivable,
      partnerId: C.CustomerId,
      issueDate: "2026-08-20",
      documentIds: [s.id],
    });

    const before = SettlementPrintAssembler.build(store, unit, OUTPUT);
    expect(before.lines).toHaveLength(1);
    expect(before.lines[0].name).toBe("紅はるか：2L");

    const category = store.findItemCategory(InMemoryAppDataStore.SweetPotatoCategoryId)!;
    category.printSpecOnDocuments = false;
    store.upsertItemCategory(category);

    const after = SettlementPrintAssembler.build(store, unit, OUTPUT);
    expect(after.lines).toHaveLength(1);
    expect(after.lines[0].name).toBe("紅はるか");
  });

  it("Needs_settlement_still_prints_current_amounts", () => {
    const store = TestCatalog.create();
    const s = saleOf(store, "2026-08-10", "S-202608-004", 10, 150, 1500);
    store.upsertSales(s, ...NO_CASCADE);
    const unit = createSettlementUnit({
      id: store.newId(),
      kind: SettlementUnitKind.Receivable,
      unitNumber: "INV-202608-004",
      partnerId: C.CustomerId,
      issueDate: "2026-08-20",
      documentIds: [s.id],
      deliveryStatus: DeliveryStatus.Delivered,
    });
    store.upsertSettlementUnit(unit);
    SettlementBalanceService.postCash(store, store.findSettlementUnit(unit.id)!, 1500, "2026-08-21");

    s.taxExcludedTotal = 2000;
    s.lines[0].lineAmount = 2000;
    store.upsertSales(s);

    const latest = store.findSettlementUnit(unit.id)!;
    const doc = SettlementPrintAssembler.build(store, latest, OUTPUT);
    expect(doc.difference).toBeGreaterThan(0);
    expect(doc.reconciliationStatus).toBe(ReconciliationStatus.NeedsSettlement);
    expect(doc.clearingAmount).toBe(latest.clearingAmount);
  });

  it("Weight_unconfirmed_purchase_marks_line_and_document", () => {
    const store = TestCatalog.create();
    const line = lineOf(store, 0, 80, 0, C.WeightSpecId);
    line.grossQuantity = D(12);
    line.inboundQuantity = D(12);
    line.quantity = D(0);
    const p = purchaseOf(store, "2026-08-05", "P-202608-010", line);
    store.upsertPurchase(p, ...NO_CASCADE);
    const unit = createSettlementUnit({
      kind: SettlementUnitKind.Payable,
      partnerId: C.SupplierId,
      issueDate: "2026-08-20",
      documentIds: [p.id],
    });

    const doc = SettlementPrintAssembler.build(store, unit, OUTPUT);
    expect(doc.hasUnconfirmedWeight).toBe(true);
    expect(doc.documents).toHaveLength(1);
    expect(doc.documents[0].amountUnconfirmed).toBe(true);
    expect(doc.lines).toHaveLength(1);
    expect(doc.lines[0].amountUnconfirmed).toBe(true);
    expect(doc.lines[0].quantity.eq(D(12))).toBe(true);
  });

  it("Adjustment_lines_are_appended_separately", () => {
    const store = TestCatalog.create();
    const s = saleOf(store, "2026-08-10", "S-202608-005", 1, 150, 150);
    store.upsertSales(s, ...NO_CASCADE);
    const unit = createSettlementUnit({
      kind: SettlementUnitKind.Receivable,
      partnerId: C.CustomerId,
      issueDate: "2026-08-20",
      documentIds: [s.id],
      lines: [
        createSettlementUnitLine({
          name: "運賃",
          quantity: D(1),
          unitPrice: D(500),
          amountExcludingTax: 500,
          sign: SettlementUnitLineSign.Add,
          taxCategoryId: WellKnownTaxCategories.Standard,
          memo: "配送",
        }),
      ],
    });

    const doc = SettlementPrintAssembler.build(store, unit, OUTPUT);
    expect(doc.adjustmentLines).toHaveLength(1);
    const adj = doc.adjustmentLines[0];
    expect(adj.name).toBe("運賃");
    expect(adj.signLabel).toBe("加算");
    expect(adj.amountExcludingTax).toBe(500);
    expect(adj.memo).toBe("配送");
    expect(adj.taxRatePercent!.eq(D(10))).toBe(true);
    expect(adj.unitPriceTaxMode).toBe(UnitPriceTaxMode.Exclusive);
  });

  it("Inclusive_adjustment_line_keeps_tax_mode_on_print", () => {
    const store = TestCatalog.create();
    const s = saleOf(store, "2026-08-10", "S-202608-adj-inc", 1, 150, 150);
    store.upsertSales(s, ...NO_CASCADE);
    const unit = createSettlementUnit({
      kind: SettlementUnitKind.Receivable,
      partnerId: C.CustomerId,
      issueDate: "2026-08-20",
      documentIds: [s.id],
      lines: [
        createSettlementUnitLine({
          name: "手数料",
          quantity: D(1),
          unitPrice: D(1100),
          amountExcludingTax: 1100,
          unitPriceTaxMode: UnitPriceTaxMode.Inclusive,
          sign: SettlementUnitLineSign.Add,
          taxCategoryId: WellKnownTaxCategories.Standard,
          memo: "内税手数料",
        }),
      ],
    });

    const doc = SettlementPrintAssembler.build(store, unit, OUTPUT);
    expect(doc.adjustmentLines).toHaveLength(1);
    const adj = doc.adjustmentLines[0];
    expect(adj.name).toBe("手数料");
    expect(adj.unitPriceTaxMode).toBe(UnitPriceTaxMode.Inclusive);
    expect(adj.amountExcludingTax).toBe(1100);
    expect(adj.taxRatePercent!.eq(D(10))).toBe(true);
    // 印刷段階: SettlementPrintHtml.Build の「外税」「内税」見出しの検査
  });

  it("Print_amounts_match_clearing_and_unit_snapshot", () => {
    const store = TestCatalog.create();
    const s = saleOf(store, "2026-08-10", "S-202608-006", 10, 150, 1500);
    s.lines[0].taxCategoryId = WellKnownTaxCategories.Standard;
    store.upsertSales(s);
    const unit = createSettlementUnit({
      id: store.newId(),
      kind: SettlementUnitKind.Receivable,
      partnerId: C.CustomerId,
      issueDate: "2026-08-20",
      documentIds: [s.id],
    });
    store.upsertSettlementUnit(unit);
    SettlementBalanceService.recalculateUnit(store, store.findSettlementUnit(unit.id)!);

    const latest = store.findSettlementUnit(unit.id)!;
    const clearing = SettlementTaxService.computeClearing(store, latest);
    const print = SettlementPrintAssembler.build(store, latest, OUTPUT);

    expect(print.taxTotal).toBe(clearing.taxAmountTotal);
    expect(print.clearingAmount).toBe(clearing.clearingAmount);
    expect(print.documentsTotalExcludingTax).toBe(clearing.documentsTaxExcluded);
    expect(clearing.taxAmountTotal).toBe(latest.taxTotal);
    expect(clearing.clearingAmount).toBe(latest.clearingAmount);
    expect(print.targetAmount).toBe(latest.targetAmount);
    expect(print.documentsTotalExcludingTax).toBe(latest.documentsTotalExcludingTax);
  });

  it("Carryover_applied_amount_uses_allocation_date_not_issue_date", () => {
    const store = TestCatalog.create();
    const s = saleOf(store, "2026-08-10", "S-202608-007", 10, 150, 1500);
    store.upsertSales(s);
    const unit = createSettlementUnit({
      id: store.newId(),
      kind: SettlementUnitKind.Receivable,
      partnerId: C.CustomerId,
      issueDate: "2026-08-12",
      documentIds: [s.id],
    });
    store.upsertSettlementUnit(unit);
    const receipt = createSettlementEntry({
      id: store.newId(),
      kind: SettlementEntryKind.Receipt,
      entryDate: "2026-08-15",
      primaryPartnerId: C.CustomerId,
      amount: 1000,
    });
    store.upsertSettlement(receipt);
    store.upsertAllocation(
      createSettlementAllocation({
        id: store.newId(),
        entryId: receipt.id,
        receivableUnitId: unit.id,
        amount: 800,
        allocationDate: "2026-08-20",
        createdAt: store.now,
      }),
    );

    SettlementBalanceService.recalculateUnit(store, store.findSettlementUnit(unit.id)!);
    const latest = store.findSettlementUnit(unit.id)!;
    const doc = SettlementPrintAssembler.build(store, latest, OUTPUT);

    expect(doc.receiptCarryoverAppliedAmount).toBe(800);
    expect(doc.disbursementCarryoverAppliedAmount).toBe(0);
  });

  it("Print_lines_are_sorted_by_date_then_document_number", () => {
    const store = TestCatalog.create();
    const later = purchaseOf(store, "2026-08-20", "P-202608-002", lineOf(store, 1, 100, 100));
    const earlier = purchaseOf(store, "2026-08-05", "P-202608-001", lineOf(store, 2, 100, 200));
    store.upsertPurchase(later, ...NO_CASCADE);
    store.upsertPurchase(earlier, ...NO_CASCADE);
    const unit = createSettlementUnit({
      kind: SettlementUnitKind.Payable,
      unitNumber: "PAY-202608-010",
      name: "並び",
      partnerId: C.SupplierId,
      issueDate: "2026-08-25",
      documentIds: [later.id, earlier.id],
    });

    const doc = SettlementPrintAssembler.build(store, unit, OUTPUT);
    expect(doc.lines).toHaveLength(2);
    expect(doc.lines[0].documentNumber).toBe("P-202608-001");
    expect(doc.lines[1].documentNumber).toBe("P-202608-002");
    expect(doc.lines[0].date).toBe("2026-08-05");
    expect(doc.includeDeliveryDateColumn).toBe(false);
  });

  it("Payable_delivery_date_column_appears_when_any_purchase_has_date", () => {
    const store = TestCatalog.create();
    const withDate = purchaseOf(store, "2026-08-05", "P-202608-011", lineOf(store, 1, 100, 100));
    withDate.deliveryDate = "2026-08-08";
    const withoutDate = purchaseOf(store, "2026-08-06", "P-202608-012", lineOf(store, 1, 100, 100));
    store.upsertPurchase(withDate, ...NO_CASCADE);
    store.upsertPurchase(withoutDate, ...NO_CASCADE);
    const unit = createSettlementUnit({
      kind: SettlementUnitKind.Payable,
      unitNumber: "PAY-202608-011",
      name: "納品日混在",
      partnerId: C.SupplierId,
      issueDate: "2026-08-25",
      documentIds: [withDate.id, withoutDate.id],
    });

    const doc = SettlementPrintAssembler.build(store, unit, OUTPUT);
    expect(doc.includeDeliveryDateColumn).toBe(true);
    expect(doc.lines[0].deliveryDate).toBe("2026-08-08");
    expect(doc.lines[1].deliveryDate).toBeNull();
    // 印刷段階: SettlementPrintText.FormatDate(null) が「—」を返す検査
  });

  const mergedPayable = (deliveryA: string, deliveryB: string, numbers: [string, string], unitNumber: string) => {
    const store = TestCatalog.create();
    const a = purchaseOf(store, "2026-08-05", numbers[0], lineOf(store, 1, 100, 100));
    a.deliveryDate = deliveryA;
    const b = purchaseOf(store, "2026-08-06", numbers[1], lineOf(store, 1, 100, 100));
    b.deliveryDate = deliveryB;
    store.upsertPurchase(a, ...NO_CASCADE);
    store.upsertPurchase(b, ...NO_CASCADE);
    const unit = createSettlementUnit({
      kind: SettlementUnitKind.Payable,
      unitNumber,
      name: "マージ納品日",
      partnerId: C.SupplierId,
      issueDate: "2026-08-25",
      documentIds: [a.id, b.id],
      printMerges: [
        createSettlementPrintMergeGroup({
          id: store.newId(),
          displayDate: "2026-08-06",
          showSpec: false,
          members: [a, b].map((d) =>
            createSettlementPrintMergeMember({ documentId: d.id, lineId: d.lines[0].id, specId: d.lines[0].specId }),
          ),
        }),
      ],
    });
    return SettlementPrintAssembler.build(store, unit, OUTPUT);
  };

  it("Payable_merge_delivery_date_is_blank_when_members_differ", () => {
    const doc = mergedPayable("2026-08-08", "2026-08-09", ["P-202608-013", "P-202608-014"], "PAY-202608-012");
    expect(doc.includeDeliveryDateColumn).toBe(true);
    expect(doc.lines).toHaveLength(1);
    expect(doc.lines[0].kind).toBe(SettlementPrintLineKind.Merge);
    expect(doc.lines[0].deliveryDate).toBeNull();
  });

  it("Payable_merge_delivery_date_prints_when_members_match", () => {
    const doc = mergedPayable("2026-08-08", "2026-08-08", ["P-202608-015", "P-202608-016"], "PAY-202608-013");
    expect(doc.includeDeliveryDateColumn).toBe(true);
    expect(doc.lines).toHaveLength(1);
    expect(doc.lines[0].kind).toBe(SettlementPrintLineKind.Merge);
    expect(doc.lines[0].deliveryDate).toBe("2026-08-08");
  });

  it("Receivable_never_includes_delivery_date_column", () => {
    const store = TestCatalog.create();
    const s = saleOf(store, "2026-08-10", "S-202608-010", 1, 150, 150);
    store.upsertSales(s, ...NO_CASCADE);
    const unit = createSettlementUnit({
      kind: SettlementUnitKind.Receivable,
      unitNumber: "INV-202608-010",
      name: "請求",
      partnerId: C.CustomerId,
      issueDate: "2026-08-20",
      documentIds: [s.id],
    });

    const doc = SettlementPrintAssembler.build(store, unit, OUTPUT);
    expect(doc.includeDeliveryDateColumn).toBe(false);
    expect(doc.lines).toHaveLength(1);
    expect(doc.lines[0].deliveryDate).toBeNull();
  });
});
