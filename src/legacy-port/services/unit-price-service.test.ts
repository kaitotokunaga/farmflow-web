import { describe, expect, it } from "vitest";
import { Decimal } from "@/core/decimal";
import { createUnitPriceException } from "../entities/masters";
import { TestCatalog } from "../testing/test-catalog";
import { resolveSales, resolvePurchase } from "./unit-price-service";

describe("UnitPriceResolutionTests", () => {
  it("No_exception_uses_spec_unit_price", () => {
    const specId = TestCatalog.PotatoSpecId;
    const asOf = "2026-08-01";

    expect(
      resolvePurchase([], specId, Decimal.fromInt(100), TestCatalog.SupplierId, asOf).eq(Decimal.fromInt(100)),
    ).toBe(true);
    expect(resolveSales([], specId, Decimal.fromInt(150), TestCatalog.CustomerId, asOf).eq(Decimal.fromInt(150))).toBe(
      true,
    );
  });

  it("Latest_effective_exception_wins", () => {
    const specId = TestCatalog.PotatoSpecId;
    const partnerId = TestCatalog.CustomerId;
    const exceptions = [
      createUnitPriceException({
        id: "e1",
        partnerId,
        specId,
        effectiveFrom: "2026-01-01",
        purchaseUnitPrice: 90,
        salesUnitPrice: 140,
      }),
      createUnitPriceException({
        id: "e2",
        partnerId,
        specId,
        effectiveFrom: "2026-06-01",
        purchaseUnitPrice: 85,
        salesUnitPrice: 130,
      }),
    ];

    expect(
      resolveSales(exceptions, specId, Decimal.fromInt(150), partnerId, "2026-08-01").eq(Decimal.fromInt(130)),
    ).toBe(true);
    expect(
      resolveSales(exceptions, specId, Decimal.fromInt(150), partnerId, "2026-03-01").eq(Decimal.fromInt(140)),
    ).toBe(true);
  });

  it("Resolving_price_does_not_add_exception_history", () => {
    const store = TestCatalog.create();
    store.upsertUnitPriceException(
      createUnitPriceException({
        id: store.newId(),
        partnerId: TestCatalog.CustomerId,
        specId: TestCatalog.PotatoSpecId,
        effectiveFrom: "2026-01-01",
        purchaseUnitPrice: 90,
        salesUnitPrice: 130,
      }),
    );
    const before = store.unitPriceExceptions.length;

    resolveSales(
      store.unitPriceExceptions,
      TestCatalog.PotatoSpecId,
      Decimal.fromInt(150),
      TestCatalog.CustomerId,
      "2026-08-01",
    );

    expect(store.unitPriceExceptions.length).toBe(before);
  });
});
