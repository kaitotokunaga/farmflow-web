// 責務: 請求／支払の版のスナップショット（印字の正本）を、締めの結果と対象取引・調整行から組み立てる。WinUI 版 SettlementPrintAssembler の明細・調整行・伝票の行と同じ値
// マージは締めで当てる（印刷 A 設計 §4.3。print-merge.ts）。十進数は切替（build-settlement-versions）と同じ書式
import { Decimal } from "@/core/decimal";
import { documentTotals, type TaxMode } from "@/core/document-amounts";
import { itemSpecLabel } from "@/core/list-query";
import { resolveTaxRatePercent } from "@/core/money-rounding";
import type { DateOnly } from "@/core/primitives";

import type { CloseResult, Side, TaxCategoryRates } from "./settlement-close";
import { applyMerges, type DisplayNames, type MergeSource } from "./print-merge";
import type { AdjustmentLine } from "./settlement-input";
import {
  settlementVersionSnapshot,
  type PrintLayout,
  type PrintLine,
  type SettlementVersionSnapshot,
} from "./version-snapshot";

/** 対象取引の明細。十進数は DB の文字列のまま。数量 null = 清算重量未確定（lineAmount も null） */
export type SourceLine = {
  lineId: string;
  lineNo: number;
  itemId: string;
  specId: string;
  /** 請求は販売の明細の仕入先、支払は仕入の明細の取引先 */
  sourcePartnerId: string | null;
  itemName: string;
  /** 画面に出す規格だけ（規格を使わない区分・裏の規格は null） */
  specName: string | null;
  usesSpecs: boolean;
  printSpecOnDocuments: boolean;
  supplierName: string | null;
  quantity: string | null;
  grossQuantity: string | null;
  unitName: string;
  /** 加算を含まない明細の単価 */
  unitPrice: string;
  /** 販売の加算単価（仕入は null） */
  surchargeUnitPrice: number | null;
  /** 加算込みの保存値 */
  lineAmount: number | null;
  unitPriceTaxMode: TaxMode;
  taxCategoryId: string;
  memo: string | null;
  auxiliaries: { name: string; quantity: string; unitName: string }[];
};

export type SourceDocument = {
  id: string;
  documentNumber: string;
  date: DateOnly;
  deliveryDate: DateOnly | null;
  memo: string | null;
  lines: SourceLine[];
};

// 数量・単価は伝票の版（numeric(18,4)）と同じ 4 桁
const SCALE4 = Decimal.parse("0.0000");
const str4 = (d: Decimal) => d.add(SCALE4).toString();
const dec4 = (s: string) => str4(Decimal.parse(s));

/** 日付 → 番号の昇順（序数）。同じなら元の順 */
export const sortDocuments = (docs: readonly SourceDocument[]): SourceDocument[] =>
  [...docs].sort((a, b) =>
    a.date !== b.date
      ? a.date < b.date
        ? -1
        : 1
      : a.documentNumber < b.documentNumber
        ? -1
        : a.documentNumber > b.documentNumber
          ? 1
          : 0,
  );

/** 取引日（調整は発行日）の税率。区分が無ければ 0 */
export function rateOn(taxCategories: readonly TaxCategoryRates[], taxCategoryId: string, asOf: DateOnly) {
  const category = taxCategories.find((c) => c.id === taxCategoryId);
  const rates = (category?.rates ?? []).map((r) => ({
    effectiveFrom: r.effectiveFrom,
    ratePercent: Decimal.parse(r.ratePercent),
  }));
  return { category, ratePercent: resolveTaxRatePercent(category, rates, asOf) };
}

export function buildVersionContent(input: {
  header: SettlementVersionSnapshot["header"];
  close: CloseResult;
  documents: readonly SourceDocument[];
  adjustments: readonly AdjustmentLine[];
  taxCategories: readonly TaxCategoryRates[];
  offsets: readonly { offsetId: string; amount: number }[];
  printLayout: PrintLayout;
  /** マージの表示品目・表示仕入先の名前 */
  displayNames: DisplayNames;
}): SettlementVersionSnapshot {
  const { header, close, taxCategories, printLayout } = input;
  const side: Side = header.side;
  const docs = sortDocuments(input.documents);
  // 未確定は支払だけ（販売の明細に未確定は無い）
  const unconfirmed = (l: SourceLine) => side === "payable" && l.quantity === null;

  const sources: MergeSource[] = docs.flatMap((doc) =>
    doc.lines.map((l) => {
      const { category, ratePercent } = rateOn(taxCategories, l.taxCategoryId, doc.date);
      const override = printLayout.lineSpecs.find((s) => s.documentId === doc.id && s.lineId === l.lineId);
      const showSpec = (override?.showSpec ?? l.printSpecOnDocuments) && l.usesSpecs;
      const amount = l.lineAmount ?? 0;
      const line = {
        kind: "line",
        documentNumber: doc.documentNumber,
        date: doc.date,
        deliveryDate: side === "payable" ? doc.deliveryDate : null,
        name: itemSpecLabel(l.itemName, showSpec ? l.specName : null),
        supplierName: side === "receivable" ? l.supplierName : null,
        signLabel: null,
        quantity: dec4(l.quantity ?? l.grossQuantity ?? "0"),
        unitName: l.unitName,
        unitPrice: str4(Decimal.parse(l.unitPrice).add(Decimal.fromInt(l.surchargeUnitPrice ?? 0))),
        unitPriceTaxMode: l.unitPriceTaxMode,
        amountExcludingTax: amount,
        contribution: amount,
        taxRatePercent: ratePercent.toString(),
        taxCategoryName: category?.name ?? "",
        taxAmount: 0,
        memo: l.memo,
        auxiliaries: l.auxiliaries.map((a) => ({ name: a.name, quantity: dec4(a.quantity), unitName: a.unitName })),
        amountUnconfirmed: unconfirmed(l),
      } satisfies PrintLine;
      return {
        documentId: doc.id,
        lineId: l.lineId,
        itemName: l.itemName,
        specName: l.specName,
        supplierName: l.supplierName,
        line,
      };
    }),
  );
  const lines = applyMerges(sources, printLayout.mergeGroups, input.displayNames, side);

  const adjustments: PrintLine[] = input.adjustments.map((a) => {
    const { category, ratePercent } = rateOn(taxCategories, a.taxCategoryId, header.issueDate);
    return {
      kind: "adjustment",
      documentNumber: null,
      date: null,
      deliveryDate: null,
      name: a.name,
      supplierName: null,
      signLabel: a.sign === "add" ? "加算" : "減算",
      quantity: dec4(a.quantity),
      unitName: a.unitName,
      unitPrice: dec4(a.unitPrice),
      unitPriceTaxMode: a.unitPriceTaxMode,
      amountExcludingTax: a.amount,
      contribution: a.sign === "add" ? a.amount : -a.amount,
      taxRatePercent: ratePercent.toString(),
      taxCategoryName: category?.name ?? "",
      taxAmount: 0,
      memo: a.memo,
      auxiliaries: [],
      amountUnconfirmed: false,
    };
  });

  const documents = docs.map((doc) => {
    const totals = documentTotals(doc.lines);
    return {
      documentNumber: doc.documentNumber,
      date: doc.date,
      amountExcludingTax: totals.taxExcluded,
      // 外税だけを見る（WinUI の collectDocuments）。対象取引の選択の「未確定」とは条件が違う
      amountUnconfirmed: doc.lines.some(unconfirmed) && totals.taxExcluded === 0,
      memo: doc.memo,
    };
  });

  return settlementVersionSnapshot.parse({
    format: 1,
    header,
    amounts: close.amounts,
    taxBuckets: close.taxBuckets.map((b) => ({ ...b, ratePercent: b.ratePercent.toString() })),
    documents,
    lines,
    adjustments,
    offsets: input.offsets.map((o) => ({ offsetId: o.offsetId, amount: o.amount })),
    printLayout,
  });
}
