// 責務: 請求書・支払明細書の帳票の文言と書式（見出し・導入文・備考・日付・口座・品名・税の表示モード・PDF のファイル名）。
//       WinUI 版 FarmFlowPrinting.SettlementPrintText・UiCopy.PrintWeightUnconfirmed と同じ文字列。帳票の DTO でなく要る値だけを受ける
import { DEFAULT_DATE_ONLY, formatDateSlash } from "@/core/date-only";
import { Decimal, formatN0 } from "@/core/decimal";
import type { DateOnly } from "@/core/primitives";
import { isNullOrWhiteSpace } from "@/core/strings";

import type { Side } from "./settlement-close";
import type { SettlementVersionSnapshot } from "./version-snapshot";

type PrintLine = NonNullable<SettlementVersionSnapshot["lines"]>[number];
type UnitPriceTaxMode = PrintLine["unitPriceTaxMode"];
export type TaxBucketDisplayMode = "exclusiveOnly" | "inclusiveOnly" | "mixed";

/** 印刷できない知らせ（清算重量未確定の支払。UiCopy.PrintWeightUnconfirmed。payableWeightBlocked と同じ並び） */
export const printWeightUnconfirmed = {
  title: "清算重量未確定",
  fact: "所属の仕入に清算重量未確定の明細があるため、印刷できません。",
  caption: "仕入詳細で清算重量を入力し、重量を確定してから印刷してください。",
} as const;

const receivable = (side: Side) => side === "receivable";
const trim = (s: string | null | undefined) => (s ?? "").trim();
const dash = (s: string | null | undefined) => (isNullOrWhiteSpace(s) ? "—" : s);

// ---- 見出し・導入文 ----
export const numberLabel = (side: Side) => (receivable(side) ? "請求番号" : "支払番号");
export const amountLabel = (side: Side) => (receivable(side) ? "ご請求金額（税込）" : "お支払金額（税込）");
export const finalAmountLabel = (side: Side) => (receivable(side) ? "請求額" : "支払額");
export const intro = (side: Side) =>
  receivable(side) ? "下記の通り、ご請求申し上げます。" : "下記の通り、お支払い申し上げます。";
export const partnerHonorific = (name: string | null) => (isNullOrWhiteSpace(name) ? "—" : `${name.trim()} 様`);

/** 対象額から、その時点の入金繰越額・支払繰越額を引いた請求額（支払額） */
export const netTargetAmount = (
  targetAmount: number,
  receiptCarryoverApplied: number,
  disbursementCarryoverApplied: number,
) => targetAmount - receiptCarryoverApplied - disbursementCarryoverApplied;

export function metaRows(v: {
  side: Side;
  issueDate: DateOnly;
  unitNumber: string;
  invoiceRegistrationNumber: string | null;
}) {
  return [
    { label: "発行日", value: formatDate(v.issueDate) },
    { label: numberLabel(v.side), value: dash(v.unitNumber) },
    { label: "登録番号", value: dash(v.invoiceRegistrationNumber) },
  ];
}

/** 支払明細書だけ、取引先の登録番号の行（未登録は「登録番号 —」）。請求書は null */
export function partnerInvoiceLine(side: Side, registrationNumber: string | null): string | null {
  if (receivable(side)) return null;
  return isNullOrWhiteSpace(registrationNumber) ? "登録番号 —" : `登録番号 ${registrationNumber.trim()}`;
}

// ---- 備考 ----
export function offsetRemark(side: Side, counterpartNumbers: readonly (string | null)[]): string | null {
  const numbers = [...new Set(counterpartNumbers.map(trim).filter((x) => x !== ""))];
  if (numbers.length === 0) return null;
  return `${receivable(side) ? "支払明細書" : "請求書"} ${numbers.join("、")} と相殺しています。`;
}

export function remarksBody(v: {
  side: Side;
  documents: readonly { documentNumber: string | null; memo: string | null }[];
  memo: string | null;
  offsetCounterpartNumbers: readonly (string | null)[];
}): string {
  const parts: string[] = [];
  for (const row of v.documents) {
    if (isNullOrWhiteSpace(row.memo)) continue;
    const number = trim(row.documentNumber);
    parts.push(number === "" ? row.memo.trim() : `${number}：${row.memo.trim()}`);
  }
  if (!isNullOrWhiteSpace(v.memo)) parts.push(v.memo.trim());
  const offset = offsetRemark(v.side, v.offsetCounterpartNumbers);
  if (offset !== null) parts.push(offset);
  return parts.join("\n");
}

type Auxiliary = PrintLine["auxiliaries"][number];
const nonZero = (a: Auxiliary) => !Decimal.parse(a.quantity).isZero();

/** 明細の備考。付帯（数量 0 を除く）の「数量+単位」、メモの順。無ければ "-" */
export function lineRemarks(line: Pick<PrintLine, "auxiliaries" | "memo">): string {
  const parts = line.auxiliaries
    .filter(nonZero)
    .map((a) => formatQuantity(a.quantity) + trim(a.unitName))
    .filter((s) => !isNullOrWhiteSpace(s));
  if (!isNullOrWhiteSpace(line.memo)) parts.push(line.memo.trim());
  return parts.length === 0 ? "-" : parts.join("\n");
}

// ---- 書式 ----
export const formatPostal = (postal: string | null) => (isNullOrWhiteSpace(postal) ? "" : `〒${postal.trim()}`);

/** yyyy/MM/dd。無い・未設定は — */
export const formatDate = (date: DateOnly | null) =>
  date === null || date === DEFAULT_DATE_ONLY ? "—" : formatDateSlash(date);

/** 「2026年9月5日」。月末は「2026年8月末」。無い・未設定は — */
export function formatTransferDueDate(date: DateOnly | null): string {
  if (date === null || date === DEFAULT_DATE_ONLY) return "—";
  const [y, m, d] = date.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${y}年${m}月${d === last ? "末" : `${d}日`}`;
}

/** 数量: 小数 3 桁まで、末尾の 0 を落とす（"0.###"） */
export const formatQuantity = (quantity: string) => Decimal.parse(quantity).formatMaxFraction(3);

const percent = (rate: string) => `${Decimal.parse(rate).formatMaxFraction(1)}%`;
export function formatTaxRate(line: Pick<PrintLine, "taxRatePercent" | "taxCategoryName">): string {
  if (line.taxRatePercent !== null) return percent(line.taxRatePercent);
  return dash(line.taxCategoryName);
}
export const formatTaxBucket = (ratePercent: string) => `${percent(ratePercent)}対象`;

export const itemTableSectionTitle = (mode: UnitPriceTaxMode) => (mode === "inclusive" ? "内税" : "外税");
export const unitPriceColumnHeader = (mode: UnitPriceTaxMode) =>
  mode === "inclusive" ? "単価（税込）" : "単価（税抜）";
export const amountColumnHeader = (mode: UnitPriceTaxMode) => (mode === "inclusive" ? "金額（税込）" : "金額（税抜）");

/** 税ごと計算の金額列。行（明細＋調整）の単価税区分から。行なしは税込 */
export function resolveTaxBucketDisplayMode(modes: readonly UnitPriceTaxMode[]): TaxBucketDisplayMode {
  const inclusive = modes.includes("inclusive");
  const exclusive = modes.includes("exclusive");
  if (inclusive && !exclusive) return "inclusiveOnly";
  if (exclusive && !inclusive) return "exclusiveOnly";
  return "mixed";
}
export const taxBucketAmountHeader = (mode: TaxBucketDisplayMode) =>
  mode === "exclusiveOnly" ? "金額（税抜）" : "金額（税込）";
export const taxBucketBaseAmount = (
  bucket: { taxExcluded: number; taxIncluded: number },
  mode: TaxBucketDisplayMode,
) => (mode === "exclusiveOnly" ? bucket.taxExcluded : bucket.taxIncluded);

/** 付帯の行（数量 0 を除く）。名前の長さを全角空白でそろえる */
export function auxiliaryLines(line: Pick<PrintLine, "auxiliaries">): string {
  const items = line.auxiliaries.filter(nonZero);
  if (items.length === 0) return "";
  const max = Math.max(...items.map((a) => trim(a.name).length));
  return items
    .map((a) => {
      const name = trim(a.name);
      return `・${name}${"　".repeat(Math.max(0, max - name.length))}　${formatQuantity(a.quantity)} ${trim(a.unitName)}`;
    })
    .join("\n");
}

export function itemNameWithAuxiliaries(
  line: Pick<PrintLine, "kind" | "name" | "signLabel" | "taxRatePercent" | "auxiliaries">,
): string {
  const aux = auxiliaryLines(line);
  return aux === "" ? itemName(line) : `${itemName(line)}\n${aux}`;
}

const N0 = (amount: number) => formatN0(Decimal.fromInt(amount));
export const yen = (amount: number) => `¥${N0(amount)}`;

export const supplierCell = (line: Pick<PrintLine, "supplierName">, includeSupplierColumn: boolean) =>
  includeSupplierColumn && !isNullOrWhiteSpace(line.supplierName) ? line.supplierName.trim() : "—";

export const isReducedTaxRate = (line: Pick<PrintLine, "taxRatePercent">) =>
  line.taxRatePercent !== null && Decimal.parse(line.taxRatePercent).eq(Decimal.parse("8"));

export function itemName(line: Pick<PrintLine, "kind" | "name" | "signLabel" | "taxRatePercent">): string {
  let name = line.kind === "nested" ? `└ ${line.name}` : line.name;
  if (line.kind === "adjustment" && !isNullOrWhiteSpace(line.signLabel)) name = `${line.signLabel} ${name}`;
  if (isReducedTaxRate(line)) name += "※";
  return dash(name);
}

// ---- 口座 ----
type Bank = Partial<
  Record<"bankName" | "bankBranchName" | "bankAccountType" | "bankAccountNumber" | "bankAccountHolder", string | null>
>;

export function bankAccountLine(bank: Bank): string {
  let type = trim(bank.bankAccountType);
  if (type !== "" && !type.includes("口座")) type += "口座";
  return [bank.bankName, bank.bankBranchName, type, bank.bankAccountNumber]
    .map(trim)
    .filter((p) => p !== "")
    .join(" ");
}
export const bankHolder = (bank: Bank) =>
  isNullOrWhiteSpace(bank.bankAccountHolder) ? null : bank.bankAccountHolder.trim();

// ---- PDF・ページ ----
// Windows のファイル名に使えない文字: \ / : * ? " < > | と U+0000〜U+001F
const INVALID_FILE_CHARS = /[\\/:*?"<>|\u0000-\u001f]/g;
const fileSegment = (value: string | null) => trim(value).replace(INVALID_FILE_CHARS, "").trim().replace(/\.+$/, "");

/** PDF 保存の既定名（拡張子なし）。取引先_番号。取引先名は全体で 180 字に収める */
export function pdfFileStem(partnerName: string | null, unitNumber: string | null): string {
  const number = fileSegment(unitNumber) || "未採番";
  let partner = fileSegment(partnerName) || "取引先";
  const maxPartner = Math.max(1, 180 - (1 + number.length));
  if (partner.length > maxPartner) partner = partner.slice(0, maxPartner).replace(/[. ]+$/, "");
  return `${partner}_${number}`;
}

/** 2 ページ以上のときだけ「現 / 総」。1 ページ以下は null */
export const formatPageNumber = (currentPage: number, totalPages: number) =>
  totalPages <= 1 ? null : `${currentPage} / ${totalPages}`;
