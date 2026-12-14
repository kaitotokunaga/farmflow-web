// 責務: WinUI 版 SettlementTransferDueDateTests（FarmFlow.Domain.Tests/SettlementTransferDueDateTests.cs）の HTML の 2 件（todo）。store を使わない 5 件は 2026-12-14 src/features/settlements/rules/settlement-input.test.ts へ、Assembler の 1 件は version-content.test.ts へ移した
import { describe, it } from "vitest";

describe("SettlementTransferDueDateTests", () => {
  // 次の 2 件は SettlementPrintHtml（後続タスクで移植）を使うため、そのタスクで it に直す
  it.todo("Invoice_html_includes_transfer_due_date");
  it.todo("Payment_statement_html_omits_transfer_due_date");
});
