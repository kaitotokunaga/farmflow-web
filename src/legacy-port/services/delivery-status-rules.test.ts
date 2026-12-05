import { describe, expect, it } from "vitest";
import { Decimal } from "@/core/decimal";
import { DeliveryStatus, SettlementSealChoice, SettlementUnitKind, UnitPriceTaxMode } from "../enums/domain-enums";
import { createSettlementUnit, createSettlementUnitLine } from "../entities/inventory-and-settlements";
import {
  canTransition,
  printContentChanged,
  tryMarkDelivered,
  tryMarkNeedsRedelivery,
  tryMarkUndelivered,
  trySystemResetUndelivered,
} from "./delivery-status-rules";

let seq = 0;
const unit = (status: DeliveryStatus) =>
  createSettlementUnit({
    id: `u-${++seq}`,
    kind: SettlementUnitKind.Receivable,
    deliveryStatus: status,
    name: "t",
    issueDate: "2026-08-01",
  });

describe("DeliveryStatusRulesTests", () => {
  it("Delivered_from_undelivered_and_needs_redelivery", () => {
    const undelivered = unit(DeliveryStatus.Undelivered);
    expect(tryMarkDelivered(undelivered)).toBe(true);
    expect(undelivered.deliveryStatus).toBe(DeliveryStatus.Delivered);

    const needs = unit(DeliveryStatus.NeedsRedelivery);
    expect(tryMarkDelivered(needs)).toBe(true);
    expect(needs.deliveryStatus).toBe(DeliveryStatus.Delivered);
  });

  it("Needs_redelivery_cannot_go_undelivered", () => {
    const u = unit(DeliveryStatus.NeedsRedelivery);
    expect(tryMarkUndelivered(u)).toBe(false);
    expect(u.deliveryStatus).toBe(DeliveryStatus.NeedsRedelivery);
    expect(canTransition(DeliveryStatus.NeedsRedelivery, DeliveryStatus.Undelivered)).toBe(false);
  });

  it("Undelivered_does_not_become_needs_redelivery", () => {
    const u = unit(DeliveryStatus.Undelivered);
    expect(tryMarkNeedsRedelivery(u)).toBe(false);
    expect(u.deliveryStatus).toBe(DeliveryStatus.Undelivered);
  });

  it("Delivered_becomes_needs_redelivery", () => {
    const u = unit(DeliveryStatus.Delivered);
    expect(tryMarkNeedsRedelivery(u)).toBe(true);
    expect(u.deliveryStatus).toBe(DeliveryStatus.NeedsRedelivery);
  });

  it("System_reset_allows_needs_redelivery_to_undelivered", () => {
    const u = createSettlementUnit({
      id: "p1",
      kind: SettlementUnitKind.Payable,
      deliveryStatus: DeliveryStatus.NeedsRedelivery,
      name: "t",
      issueDate: "2026-08-01",
    });
    expect(trySystemResetUndelivered(u)).toBe(true);
    expect(u.deliveryStatus).toBe(DeliveryStatus.Undelivered);
  });

  it("Print_content_ignores_internal_memo_and_cash", () => {
    const before = unit(DeliveryStatus.Delivered);
    before.internalMemo = "old";
    before.allocatedCashTotal = 100;
    before.memo = "out";
    const after = unit(DeliveryStatus.Delivered);
    after.id = before.id;
    after.internalMemo = "new";
    after.allocatedCashTotal = 500;
    after.memo = "out";
    expect(printContentChanged(before, after)).toBe(false);

    after.memo = "changed";
    expect(printContentChanged(before, after)).toBe(true);
  });

  it("Print_content_detects_seal_choice_change", () => {
    const before = unit(DeliveryStatus.Delivered);
    before.sealChoice = SettlementSealChoice.Round;
    const after = unit(DeliveryStatus.Delivered);
    after.id = before.id;
    after.sealChoice = SettlementSealChoice.Square;

    expect(printContentChanged(before, after)).toBe(true);
  });

  it("Print_content_detects_adjustment_line_tax_mode_change", () => {
    const line = (mode: UnitPriceTaxMode) =>
      createSettlementUnitLine({
        id: "line-1",
        amountExcludingTax: 1000,
        unitPriceTaxMode: mode,
        taxCategoryId: "tax-1",
        quantity: Decimal.ONE,
      });
    const before = unit(DeliveryStatus.Delivered);
    before.lines = [line(UnitPriceTaxMode.Exclusive)];
    const after = unit(DeliveryStatus.Delivered);
    after.id = before.id;
    after.lines = [line(UnitPriceTaxMode.Inclusive)];

    expect(printContentChanged(before, after)).toBe(true);

    after.lines[0].unitPriceTaxMode = UnitPriceTaxMode.Exclusive;
    expect(printContentChanged(before, after)).toBe(false);
  });
});
