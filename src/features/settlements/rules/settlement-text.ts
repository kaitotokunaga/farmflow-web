// 責務: 請求／支払の画面の見せ方（対象取引の表・選択のカード・調整行・サマリ・一覧の金額・決済の表示）と、確認のダイアログ・空の表示の文言。
//       WinUI 版 SettlementUnitDetailPage・DisplayLabels・SettlementBalanceService.ToCashDisplayStatus と同じ文字列
import { Decimal, formatN0, formatN1, formatYen as yen } from "@/core/decimal";
import { AMOUNT_UNCONFIRMED, documentTotals, formatLineAmount, totalLines } from "@/core/document-amounts";
import { itemSpecLabel } from "@/core/list-query";
import type { DateOnly } from "@/core/primitives";

import type { carryoverSummaryLines } from "./carryover";
import type { CashProgress, CloseResult, Side, TaxCategoryRates } from "./settlement-close";
import { documentKindLabel, cashLabel, printTitle, sideLabel } from "./settlement-input";
import { rateOn, type SourceDocument, type SourceLine } from "./version-content";

// 表示の語（交付は delivery-status の DELIVERY_LABEL、未確定は core の AMOUNT_UNCONFIRMED）
export const WEIGHT_UNCONFIRMED = "清算重量未確定";
export const NUMBER_AFTER_SAVE = "保存後採番";
export const CASH_DISPLAY_LABEL = { unpaid: "未決済", paid: "決済済み" } as const;
export const SEAL_LABEL = { round: "丸印", square: "角印", none: "なし" } as const;

// 空の表示
export const EMPTY_TEXT = {
  documents: "対象取引がありません。",
  adjustments: "調整項目は任意です（0件可）",
  list: "該当する項目はありません",
} as const;

/** 入力の誤りの知らせの補足（WinUI UiCopy.InputMissing） */
export const INPUT_ERROR_CAPTION = "入力を直してから、もう一度操作してください。";

// 確認のダイアログ（ConfirmDialog に渡す形）
export const renumberConfirmCopy = (side: Side, currentNumber: string) => ({
  title: "番号の付け直し",
  fact: "発行日の年月が変わったため、番号を付け直します。",
  caption: `いまの番号「${currentNumber}」は使われなくなり、欠番になります。新しい番号は保存したときに決まります。元の番号には戻せません。`,
  prompt: `この${sideLabel(side)}の番号を付け直して保存しますか？`,
  confirmLabel: "付け直して保存",
  cancelLabel: "キャンセル",
});

export const saveConfirmCopy = (side: Side) => ({
  title: "保存の確認",
  fact: `この${sideLabel(side)}を保存します。`,
  prompt: "この内容で保存しますか？",
  confirmLabel: "保存",
  cancelLabel: "戻る",
});

/** 要精算の確認の題とボタン。fact・caption・prompt は settlement-input の statusResetWarningCopy */
export const STATUS_RESET_WARNING_DIALOG = {
  title: "要精算の確認",
  confirmLabel: "続行して保存",
  cancelLabel: "キャンセル",
} as const;

export const CANCEL_CONFIRM_COPY = {
  title: "キャンセルの確認",
  fact: "入力内容は保存されません。",
  prompt: "一覧へ戻りますか？",
  confirmLabel: "一覧へ戻る",
  cancelLabel: "編集を続ける",
} as const;

/** 削除の確認。要精算の確認が要るときは caption の後ろに statusResetWarningCopy の caption を続ける */
export const deleteConfirmCopy = (side: Side) => ({
  buttonLabel: `この${sideLabel(side)}を削除`,
  title: "削除の確認",
  fact: `この${sideLabel(side)}を削除します。`,
  caption: `載っている${documentKindLabel(side)}取引は未算入に戻ります。相殺と繰越は取り消されます。${cashLabel(side)}の記録は残り、未充当${cashLabel(side)}になります。`,
  prompt: "この内容で削除しますか？",
  confirmLabel: "削除する",
  cancelLabel: "キャンセル",
});

export const deliveryToggleCopy = (side: Side, to: "delivered" | "undelivered") => {
  const action = to === "delivered" ? "交付済にする" : "未交付に戻す";
  return {
    title: `${action}の確認`,
    fact: `この${printTitle(side)}を${to === "delivered" ? "交付済にします" : "未交付に戻します"}。`,
    caption:
      to === "delivered"
        ? "相手に渡したあとに押します。入金や出金の状態は変わりません。"
        : "まだ渡していない訂正です。入金や出金の状態は変わりません。",
    prompt: "この内容で実行しますか？",
    confirmLabel: action,
    cancelLabel: "戻る",
  };
};

export const DOCUMENT_PICKER_COPY = {
  title: "対象取引の選択",
  confirmLabel: "反映",
  cancelLabel: "キャンセル",
  noPartner: { title: "入力不足", message: "先に取引先を選んでください。" },
  empty: "この取引先の未登録取引がありません。",
} as const;

const slashDate = (date: string) => date.replaceAll("-", "/");

/** `標準税率 (10%)`。0% の区分は名前だけ */
export const taxRateText = (category: { name: string; isZeroRate: boolean }, ratePercent: Decimal): string =>
  category.isZeroRate ? category.name : `${category.name} (${ratePercent.formatMaxFraction(1)}%)`;

/** 調整行の税率の選択肢。計算と同じ発行日の率で出す（WinUI は今日の率。F-048 (3)） */
export const adjustmentTaxOptions = (
  options: readonly { id: string; name: string }[],
  taxCategories: readonly TaxCategoryRates[],
  issueDate: DateOnly,
): { id: string; label: string }[] =>
  options.map((o) => {
    const { category, ratePercent } = rateOn(taxCategories, o.id, issueDate);
    return { id: o.id, label: category ? taxRateText(category, ratePercent) : o.name };
  });

/** サマリの税率の行 `↳{率:0.#}%対象` */
export const rateTargetLabel = (ratePercent: Decimal): string => `↳${ratePercent.formatMaxFraction(1)}%対象`;

/** 対象取引の表の 1 行（WinUI BuildSalesLineRow／BuildPurchaseLineRow）。単価は加算を含まない */
export function documentLineRow(
  side: Side,
  doc: SourceDocument,
  line: SourceLine,
  taxCategories: readonly TaxCategoryRates[],
) {
  const { category, ratePercent } = rateOn(taxCategories, line.taxCategoryId, doc.date);
  return {
    documentNumber: doc.documentNumber,
    dateText: slashDate(doc.date),
    // 仕入先の欄は請求だけ（支払は欄ごと出さない）
    supplierName: side === "receivable" ? (line.supplierName ?? "—") : "",
    itemText: itemSpecLabel(line.itemName, line.specName),
    quantityText:
      line.quantity === null
        ? WEIGHT_UNCONFIRMED
        : `${Decimal.parse(line.quantity).formatMaxFraction(3)}${line.unitName}`,
    unitPriceText: formatN1(Decimal.parse(line.unitPrice)),
    taxRateText: category ? taxRateText(category, ratePercent) : "(税率区分なし)",
    amountText: formatLineAmount(line.lineAmount, line.unitPriceTaxMode),
  };
}

// 未確定だけで合計が 0 の伝票（WinUI FormatPurchaseDocumentAmountText）
const pickerTotals = (docs: readonly SourceDocument[]) => {
  let taxExcluded = 0;
  let taxIncluded = 0;
  let unconfirmedOnly = false;
  for (const doc of docs) {
    const t = documentTotals(doc.lines);
    taxExcluded += t.taxExcluded;
    taxIncluded += t.taxIncluded;
    if (t.unconfirmed && t.taxExcluded === 0 && t.taxIncluded === 0) unconfirmedOnly = true;
  }
  return { taxExcluded, taxIncluded, unconfirmedOnly };
};
const totalsText = (t: { taxExcluded: number; taxIncluded: number }) =>
  totalLines({ ...t, unconfirmed: false }).join("／");

/** 対象取引の選択のカードの見出し（WinUI BuildDocumentPickerCard） */
export function pickerDocumentText(doc: SourceDocument): string {
  const t = pickerTotals([doc]);
  return `${slashDate(doc.date)}  ·  合計 ${t.unconfirmedOnly ? AMOUNT_UNCONFIRMED : totalsText(t)}`;
}

/** 対象取引の選択の合計。選んだ合計が 0 で未確定だけの伝票があれば未確定 */
export function pickerTotalText(docs: readonly SourceDocument[]): string {
  const t = pickerTotals(docs);
  const unconfirmed = docs.length > 0 && t.taxExcluded === 0 && t.taxIncluded === 0 && t.unconfirmedOnly;
  return `合計  ${unconfirmed ? AMOUNT_UNCONFIRMED : totalsText(t)}`;
}

/** 調整行の金額（符号つき N0） */
export const adjustmentRowAmountText = (a: { sign: "add" | "subtract"; amount: number }): string =>
  formatN0(Decimal.fromInt(a.sign === "add" ? a.amount : -a.amount));

/** 絶対値の円（相殺額・入出金額の行。WinUI FormatAbsoluteYen） */
export const summaryYen = (n: number): string => (n === 0 ? "0 円" : yen(Math.abs(n)));

/** 率ごとの行: 同じ率を区分をまたいで足し、0 円を除き、率の昇順 */
function byRate(buckets: CloseResult["taxBuckets"], pick: (b: CloseResult["taxBuckets"][number]) => number) {
  const rows = new Map<string, { rate: Decimal; amount: number }>();
  for (const b of buckets) {
    const row = rows.get(b.ratePercent.toKey()) ?? { rate: b.ratePercent, amount: 0 };
    row.amount += pick(b);
    rows.set(b.ratePercent.toKey(), row);
  }
  return [...rows.values()]
    .filter((r) => r.amount !== 0)
    .sort((a, b) => a.rate.compare(b.rate))
    .map((r) => ({ label: rateTargetLabel(r.rate), amount: yen(r.amount) }));
}

/** 詳細の浮かぶサマリ（WinUI RefreshCombinedSummary と閉じた見出し）。金額は符号つきの N0 円。入金繰越額は 入金額と請求額から引く（残額は変えない。F-052） */
export function summaryLines(
  close: CloseResult,
  cashCarryover = 0,
  carryover: ReturnType<typeof carryoverSummaryLines> = { receive: [], payout: [] },
) {
  const { amounts, taxBuckets, state } = close;
  // 繰越の受入・払出の行は保存済みの値で、清算重量未確定でも出す（Detail.xaml.cs:1784-1809）
  const carryoverRows = {
    carryoverReceive: carryover.receive.map((r) => ({ label: r.label, amount: yen(r.amount) })),
    carryoverPayout: carryover.payout.map((r) => ({ label: r.label, amount: yen(r.amount) })),
  };
  if (amounts.amountUnconfirmed) {
    const u = AMOUNT_UNCONFIRMED;
    return {
      subtotal: u,
      subtotalByRate: [],
      tax: u,
      taxByRate: [],
      total: u,
      offset: summaryYen(amounts.offsetAmount),
      cashCarryover: null,
      cash: summaryYen(state.allocatedTotal),
      target: u,
      remaining: u,
      ...carryoverRows,
    };
  }
  return {
    // 浮かぶサマリの小計（WinUI CombinedSubtotalText）。取引 + 調整の税抜相当とは端数で違い得る
    subtotal: yen(amounts.clearingAmount - amounts.taxTotal),
    subtotalByRate: byRate(taxBuckets, (b) => b.taxExcluded),
    tax: yen(amounts.taxTotal),
    taxByRate: byRate(taxBuckets, (b) => b.taxAmount),
    total: yen(amounts.clearingAmount),
    offset: summaryYen(amounts.offsetAmount),
    cashCarryover: cashCarryover > 0 ? `- ${yen(cashCarryover)}` : null,
    cash: summaryYen(Math.max(0, state.allocatedTotal - cashCarryover)),
    target: yen(amounts.targetAmount - cashCarryover),
    remaining: yen(state.difference),
    ...carryoverRows,
  };
}

/** 決済の表示（WinUI ToCashDisplayStatus）。未確定なら未決済、差額 0 なら決済済み */
export const cashDisplayLabel = (u: { amountUnconfirmed: boolean; difference: number }) =>
  !u.amountUnconfirmed && u.difference === 0 ? CASH_DISPLAY_LABEL.paid : CASH_DISPLAY_LABEL.unpaid;

/** 詳細のバッジ（WinUI の詳細は決済の状態で決める）。一覧の cashDisplayLabel とは条件が違う（対象額が負で入金なしは paid） */
export const detailCashLabel = (cashProgress: CashProgress) =>
  cashProgress === "paid" ? CASH_DISPLAY_LABEL.paid : CASH_DISPLAY_LABEL.unpaid;

/** 一覧の請求額・支払額（円なし）。入金繰越額を引く（F-052） */
export const listAmountText = (u: {
  amountUnconfirmed: boolean;
  targetAmount: number;
  cashCarryover: number;
}): string => (u.amountUnconfirmed ? AMOUNT_UNCONFIRMED : formatN0(Decimal.fromInt(u.targetAmount - u.cashCarryover)));
