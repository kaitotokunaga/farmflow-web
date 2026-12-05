// 責務: SettlementUnit.normalizeTransferDueDate のテスト。WinUI 版 SettlementTransferDueDateTests（FarmFlow.Domain.Tests/SettlementTransferDueDateTests.cs）の store を使わない分と、Assembler の 1 件
import { describe, expect, it } from "vitest";
import { SettlementUnitKind } from "../enums/domain-enums";
import * as SettlementPrintAssembler from "../services/settlement-print-assembler";
import { TestCatalog } from "../testing/test-catalog";
import { createSettlementUnit, normalizeTransferDueDate } from "./inventory-and-settlements";

const today = "2026-08-28";

describe("SettlementTransferDueDateTests", () => {
  it("Receivable_defaults_missing_due_date_to_issue_date", () => {
    const unit = createSettlementUnit({ kind: SettlementUnitKind.Receivable, issueDate: "2026-08-20" });
    normalizeTransferDueDate(unit, today);
    expect(unit.transferDueDate).toBe("2026-08-20");
  });
  it("Receivable_clamps_due_date_before_issue_date", () => {
    const unit = createSettlementUnit({
      kind: SettlementUnitKind.Receivable,
      issueDate: "2026-08-20",
      transferDueDate: "2026-08-10",
    });
    normalizeTransferDueDate(unit, today);
    expect(unit.transferDueDate).toBe("2026-08-20");
  });
  it("Receivable_keeps_due_date_on_or_after_issue_date", () => {
    const unit = createSettlementUnit({
      kind: SettlementUnitKind.Receivable,
      issueDate: "2026-08-20",
      transferDueDate: "2026-09-05",
    });
    normalizeTransferDueDate(unit, today);
    expect(unit.transferDueDate).toBe("2026-09-05");
  });
  it("Payable_does_not_keep_transfer_due_date", () => {
    const unit = createSettlementUnit({
      kind: SettlementUnitKind.Payable,
      issueDate: "2026-08-20",
      transferDueDate: "2026-09-05",
    });
    normalizeTransferDueDate(unit, today);
    expect(unit.transferDueDate).toBeNull();
  });
  it("未設定の発行日は today で埋める（C# の default → DateTime.Today）", () => {
    const unit = createSettlementUnit({ kind: SettlementUnitKind.Receivable });
    normalizeTransferDueDate(unit, today);
    expect(unit.issueDate).toBe(today);
    expect(unit.transferDueDate).toBe(today);
  });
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
