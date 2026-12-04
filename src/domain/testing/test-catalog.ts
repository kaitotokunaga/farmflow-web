// 責務: テスト用の固定 ID と、store を使わない伝票ファクトリ。WinUI 版 TestCatalog（FarmFlow.Domain.Tests/TestCatalog.cs）。Create／Seed（store 依存）は計画 2 で足す
// 注: C# の Guid.NewGuid() は domain で使えないため、ファクトリは newId を引数で受ける。
import { Decimal } from "../decimal";
import { PurchaseKind, UnitPriceTaxMode } from "../enums/domain-enums";
import {
  createPurchaseDocument,
  createPurchaseLine,
  createSalesDocument,
  createSalesLine,
} from "../entities/documents";
import type { PurchaseDocument, PurchaseLine, SalesDocument } from "../entities/documents";
import type { DateOnly, NewId } from "../primitives";
import { WellKnownTaxCategories } from "../well-known-tax-categories";

export const TestCatalog = {
  UnitId: "aaaaaaaa-0001-0001-0001-000000000001",
  SupplierId: "aaaaaaaa-0002-0002-0002-000000000001",
  CustomerId: "aaaaaaaa-0002-0002-0002-000000000002",
  WeightCategoryId: "aaaaaaaa-0003-0003-0003-000000000001",
  NoStockCategoryId: "aaaaaaaa-0003-0003-0003-000000000002",
  PotatoItemId: "aaaaaaaa-0004-0004-0004-000000000001",
  WeightItemId: "aaaaaaaa-0004-0004-0004-000000000002",
  NoStockItemId: "aaaaaaaa-0004-0004-0004-000000000003",
  PotatoSpecId: "aaaaaaaa-0005-0005-0005-000000000001",
  WeightSpecId: "aaaaaaaa-0005-0005-0005-000000000002",
  NoStockSpecId: "aaaaaaaa-0005-0005-0005-000000000003",
} as const;

export function standardLine(
  newId: NewId,
  specId: string,
  partnerId: string,
  quantity: Decimal,
  unitPrice: number,
  lineAmount: number,
): PurchaseLine {
  return createPurchaseLine({
    id: newId(),
    specId,
    partnerId,
    quantity,
    grossQuantity: quantity,
    inboundQuantity: quantity,
    unitPrice: Decimal.fromInt(unitPrice),
    lineAmount,
    lineTotal: lineAmount,
    taxCategoryId: WellKnownTaxCategories.NonTaxable,
  });
}

export function purchase(
  newId: NewId,
  date: DateOnly,
  partnerId: string,
  number: string,
  ...lines: PurchaseLine[]
): PurchaseDocument {
  const id = newId();
  for (const line of lines) line.documentId = id;
  const sum = (mode: UnitPriceTaxMode) =>
    lines.filter((l) => l.unitPriceTaxMode === mode).reduce((s, l) => s + l.lineAmount, 0);
  return createPurchaseDocument({
    id,
    documentNumber: number,
    kind: PurchaseKind.Purchase,
    purchaseDate: date,
    defaultPartnerId: partnerId,
    defaultTaxCategoryId: WellKnownTaxCategories.NonTaxable,
    taxExcludedTotal: sum(UnitPriceTaxMode.Exclusive),
    taxIncludedTotal: sum(UnitPriceTaxMode.Inclusive),
    lines: [...lines],
  });
}

export function sale(
  newId: NewId,
  date: DateOnly,
  customerId: string,
  number: string,
  specId: string,
  quantity: Decimal,
  unitPrice: number,
  lineAmount: number,
): SalesDocument {
  const id = newId();
  return createSalesDocument({
    id,
    documentNumber: number,
    salesDate: date,
    customerId,
    defaultTaxCategoryId: WellKnownTaxCategories.NonTaxable,
    taxExcludedTotal: lineAmount,
    taxIncludedTotal: 0,
    lines: [
      createSalesLine({
        id: newId(),
        documentId: id,
        specId,
        quantity,
        unitPrice: Decimal.fromInt(unitPrice),
        lineAmount,
        lineTotal: lineAmount,
        taxCategoryId: WellKnownTaxCategories.NonTaxable,
        sourcePartnerId: TestCatalog.SupplierId,
      }),
    ],
  });
}
