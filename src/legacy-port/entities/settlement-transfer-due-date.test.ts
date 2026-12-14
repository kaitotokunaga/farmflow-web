// 責務: WinUI 版 SettlementTransferDueDateTests（FarmFlow.Domain.Tests/SettlementTransferDueDateTests.cs）の Assembler の 1 件と HTML の 2 件（todo）。store を使わない 5 件は 2026-12-14 src/features/settlements/rules/settlement-input.test.ts へ移した
import { describe, expect, it } from "vitest";
import { SettlementUnitKind } from "../enums/domain-enums";
import * as SettlementPrintAssembler from "../services/settlement-print-assembler";
import { TestCatalog } from "../testing/test-catalog";
import { createSettlementUnit } from "./inventory-and-settlements";

describe("SettlementTransferDueDateTests", () => {
  it("Assembler_copies_transfer_due_date_for_receivable", () => {
    const store = TestCatalog.create();
    const unit = createSettlementUnit({
      id: store.newId(),
      kind: SettlementUnitKind.Receivable,
      unitNumber: "INV-202608-001",
      name: "8月分",
      partnerId: TestCatalog.CustomerId,
      issueDate: "2026-08-20",
      transferDueDate: "2026-09-05",
    });

    const doc = SettlementPrintAssembler.build(store, unit, "2026-08-28");

    expect(doc.transferDueDate).toBe("2026-09-05");
  });
  // 次の 2 件は SettlementPrintHtml（後続タスクで移植）を使うため、そのタスクで it に直す
  it.todo("Invoice_html_includes_transfer_due_date");
  it.todo("Payment_statement_html_omits_transfer_due_date");
});
