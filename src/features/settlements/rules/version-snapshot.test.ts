import { describe, expect, test } from "vitest";

import { settlementVersionSnapshot } from "./version-snapshot";

const line = {
  kind: "line",
  documentNumber: "S-202612-002",
  date: "2026-12-05",
  deliveryDate: null,
  name: "箱",
  supplierName: null,
  signLabel: null,
  quantity: "3.0000",
  unitName: "個",
  unitPrice: "230",
  unitPriceTaxMode: "exclusive",
  amountExcludingTax: 690,
  contribution: 690,
  taxRatePercent: "10.00",
  taxCategoryName: "標準税率",
  taxAmount: 0,
  memo: null,
  auxiliaries: [{ name: "コンテナ", quantity: "5.0000", unitName: "個" }],
  amountUnconfirmed: false,
};

const valid = {
  format: 1,
  header: {
    unitNumber: "INV-202612-001",
    side: "receivable",
    partnerId: "00000000-0000-4000-8000-000000000402",
    name: "12 月分",
    issueDate: "2026-12-10",
    transferDueDate: "2026-12-31",
    sealChoice: "square",
    deliveryStatus: "delivered",
    memo: null,
    internalMemo: "内部",
  },
  amounts: {
    documentsTotal: 1290,
    adjustmentsTotal: -100,
    taxTotal: 119,
    clearingAmount: 1309,
    offsetAmount: 300,
    carryoverAmount: 0,
    targetAmount: 1009,
    amountUnconfirmed: false,
  },
  taxBuckets: [
    {
      taxCategoryId: "12121212-1212-1212-1212-121212121203",
      name: "標準税率",
      ratePercent: "10.00",
      taxExcluded: 1190,
      taxAmount: 119,
      taxIncluded: 1309,
    },
  ],
  documents: [
    {
      documentNumber: "S-202612-002",
      date: "2026-12-05",
      amountExcludingTax: 1290,
      amountUnconfirmed: false,
      memo: null,
    },
  ],
  lines: [line],
  adjustments: [{ ...line, kind: "adjustment", documentNumber: null, date: null, signLabel: "減算", auxiliaries: [] }],
  offsets: [],
  printLayout: {
    mergeGroups: [
      {
        id: "00000000-0000-4000-8000-000000000751",
        sortOrder: 0,
        displayDate: "2026-12-05",
        displayItemId: null,
        displayPartnerId: null,
        memo: "まとめ",
        showSpec: true,
        members: [
          {
            documentId: "00000000-0000-4000-8000-000000000631",
            lineId: "00000000-0000-4000-8000-000000000641",
            specId: "00000000-0000-4000-8000-000000000312",
            sourcePartnerId: null,
          },
        ],
      },
    ],
    lineSpecs: [
      {
        documentId: "00000000-0000-4000-8000-000000000631",
        lineId: "00000000-0000-4000-8000-000000000642",
        showSpec: false,
      },
    ],
  },
};

describe("settlementVersionSnapshot", () => {
  test("§4.4.1 の 9 キーがそろった形は通る", () => {
    expect(settlementVersionSnapshot.safeParse(valid).success).toBe(true);
  });

  test("入力がそろわない旧の版の形（header・amounts・taxBuckets だけ）も通る", () => {
    const { format, header, amounts, taxBuckets } = valid;
    expect(settlementVersionSnapshot.safeParse({ format, header, amounts, taxBuckets }).success).toBe(true);
  });

  test("金額が文字列なら通らない", () => {
    const bad = { ...valid, amounts: { ...valid.amounts, taxTotal: "119" } };
    expect(settlementVersionSnapshot.safeParse(bad).success).toBe(false);
  });

  test("日付が YYYY-MM-DD でなければ通らない", () => {
    const bad = { ...valid, header: { ...valid.header, issueDate: "2026/12/01" } };
    expect(settlementVersionSnapshot.safeParse(bad).success).toBe(false);
  });

  test("format が無ければ通らない", () => {
    const bad: Partial<typeof valid> = { ...valid };
    delete bad.format;
    expect(settlementVersionSnapshot.safeParse(bad).success).toBe(false);
  });

  test("数量が数値なら通らない（十進数は文字列）", () => {
    const bad = { ...valid, lines: [{ ...line, quantity: 3 }] };
    expect(settlementVersionSnapshot.safeParse(bad).success).toBe(false);
  });

  test("組み立てた部分の一部だけ欠けていれば通らない", () => {
    const bad: Partial<typeof valid> = { ...valid };
    delete bad.lines;
    expect(settlementVersionSnapshot.safeParse(bad).success).toBe(false);
  });
});
