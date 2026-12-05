// 責務: 清算書の印鑑選択（丸印・角印・なし・サイズ）を固定する。WinUI 版 SettlementPrintSealTests（FarmFlow.Domain.Tests/SettlementPrintSealTests.cs）の移植
import { describe, expect, it } from "vitest";
import { createCompanyProfile } from "../entities/masters";
import { createSettlementUnit } from "../entities/inventory-and-settlements";
import { DeliveryStatus, SettlementSealChoice, SettlementUnitKind } from "../enums/domain-enums";
import type { InMemoryAppDataStore } from "../store/in-memory-app-data-store";
import { TestCatalog } from "../testing/test-catalog";
import { settlementPrintCompanyHasSeal } from "../models/settlement-print-document";
import { DEFAULT_SIZE_MM, MAX_SIZE_MM } from "./seal-image-rules";
import * as SettlementPrintAssembler from "./settlement-print-assembler";

const setCompanySeals = (
  store: InMemoryAppDataStore,
  roundPath: string | null,
  roundSizeMm: number | null,
  squarePath: string | null = null,
  squareSizeMm: number | null = null,
) =>
  store.upsertCompany(
    createCompanyProfile({
      organizationName: "農場テスト",
      postalCode: "890-0001",
      address: "鹿児島市",
      phone: "099-000-0000",
      representativeName: "代表太郎",
      sealImagePath: roundPath,
      sealSizeMm: roundSizeMm,
      squareSealImagePath: squarePath,
      squareSealSizeMm: squareSizeMm,
    }),
  );

const unitOf = (
  store: InMemoryAppDataStore,
  kind: SettlementUnitKind,
  partnerId: string,
  sealChoice: SettlementSealChoice = SettlementSealChoice.Round,
) =>
  createSettlementUnit({
    id: store.newId(),
    kind,
    unitNumber: "X-001",
    name: "8月分",
    partnerId,
    issueDate: "2026-08-20",
    documentIds: [],
    deliveryStatus: DeliveryStatus.Delivered,
    sealChoice,
  });

const OUTPUT = "2026-08-28";

describe("SettlementPrintSealTests", () => {
  it.each([[SettlementUnitKind.Receivable], [SettlementUnitKind.Payable]])(
    "Round_seal_is_carried_to_both_document_kinds (%s)",
    (kind) => {
      const store = TestCatalog.create();
      setCompanySeals(store, "seal/company.png", 24, "seal/company-square.png", 22);

      const partnerId = kind === SettlementUnitKind.Receivable ? TestCatalog.CustomerId : TestCatalog.SupplierId;
      const doc = SettlementPrintAssembler.build(
        store,
        unitOf(store, kind, partnerId, SettlementSealChoice.Round),
        OUTPUT,
      );

      expect(settlementPrintCompanyHasSeal(doc.company)).toBe(true);
      expect(doc.company.sealImagePath).toBe("seal/company.png");
      expect(doc.company.sealSizeMm).toBe(24);
    },
  );

  it("Square_seal_is_selected_when_unit_chooses_square", () => {
    const store = TestCatalog.create();
    setCompanySeals(store, "seal/company.png", 24, "seal/company-square.png", 22);

    const doc = SettlementPrintAssembler.build(
      store,
      unitOf(store, SettlementUnitKind.Receivable, TestCatalog.CustomerId, SettlementSealChoice.Square),
      OUTPUT,
    );

    expect(settlementPrintCompanyHasSeal(doc.company)).toBe(true);
    expect(doc.company.sealImagePath).toBe("seal/company-square.png");
    expect(doc.company.sealSizeMm).toBe(22);
  });

  it("No_seal_when_unit_chooses_none", () => {
    const store = TestCatalog.create();
    setCompanySeals(store, "seal/company.png", 24, "seal/company-square.png", 22);

    const doc = SettlementPrintAssembler.build(
      store,
      unitOf(store, SettlementUnitKind.Receivable, TestCatalog.CustomerId, SettlementSealChoice.None),
      OUTPUT,
    );

    expect(settlementPrintCompanyHasSeal(doc.company)).toBe(false);
    expect(doc.company.sealImagePath).toBeNull();
  });

  it("No_seal_when_chosen_kind_is_not_registered", () => {
    const store = TestCatalog.create();
    setCompanySeals(store, "seal/company.png", 24, null);

    const doc = SettlementPrintAssembler.build(
      store,
      unitOf(store, SettlementUnitKind.Receivable, TestCatalog.CustomerId, SettlementSealChoice.Square),
      OUTPUT,
    );

    expect(settlementPrintCompanyHasSeal(doc.company)).toBe(false);
    expect(doc.company.sealImagePath).toBeNull();
  });

  it("Seal_size_falls_back_to_default_when_unset", () => {
    const store = TestCatalog.create();
    setCompanySeals(store, "seal/company.png", null);

    const doc = SettlementPrintAssembler.build(
      store,
      unitOf(store, SettlementUnitKind.Receivable, TestCatalog.CustomerId),
      OUTPUT,
    );

    expect(doc.company.sealSizeMm).toBe(DEFAULT_SIZE_MM);
  });

  it("Seal_size_is_clamped_to_allowed_range", () => {
    const store = TestCatalog.create();
    setCompanySeals(store, "seal/company.png", 999);

    const doc = SettlementPrintAssembler.build(
      store,
      unitOf(store, SettlementUnitKind.Receivable, TestCatalog.CustomerId),
      OUTPUT,
    );

    expect(doc.company.sealSizeMm).toBe(MAX_SIZE_MM);
  });

  it("No_seal_when_path_is_not_registered", () => {
    const store = TestCatalog.create();
    setCompanySeals(store, null, 20);

    const doc = SettlementPrintAssembler.build(
      store,
      unitOf(store, SettlementUnitKind.Receivable, TestCatalog.CustomerId),
      OUTPUT,
    );

    expect(settlementPrintCompanyHasSeal(doc.company)).toBe(false);
    expect(doc.company.sealImagePath).toBeNull();
  });

  it("Settlement_unit_defaults_seal_choice_to_round", () => {
    const unit = createSettlementUnit();
    expect(unit.sealChoice).toBe(SettlementSealChoice.Round);
  });
});
