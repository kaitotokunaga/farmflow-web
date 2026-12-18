// 責務: 請求書・支払明細書の帳票に出す値（文字列まで書式済み）を、最新の版とその時点の値から決める。
//       構成と出す条件は WinUI 版 SettlementPrintHtml.Build、登録番号と印鑑は SettlementPrintAssembler と同じ。描く側は書式を決めない
import { Decimal, formatN0 } from "@/core/decimal";
import type { DateOnly } from "@/core/primitives";
import { isNullOrWhiteSpace } from "@/core/strings";

import {
  amountColumnHeader,
  amountLabel,
  bankAccountLine,
  bankHolder,
  finalAmountLabel,
  formatDate,
  formatPostal,
  formatQuantity,
  formatTaxBucket,
  formatTaxRate,
  formatTransferDueDate,
  intro,
  isReducedTaxRate,
  itemName,
  itemTableSectionTitle,
  lineRemarks,
  metaRows,
  netTargetAmount,
  partnerHonorific,
  partnerInvoiceLine,
  pdfFileStem,
  remarksBody,
  resolveTaxBucketDisplayMode,
  supplierCell,
  taxBucketAmountHeader,
  taxBucketBaseAmount,
  unitPriceColumnHeader,
  yen,
} from "./print-text";
import type { Side } from "./settlement-close";
import type { PrintLine, SettlementVersionSnapshot } from "./version-snapshot";

type Registration = {
  hasInvoiceRegistration: boolean;
  invoiceRegistrationNumber: string | null;
  invoiceEffectiveFrom: DateOnly | null;
};

export type PrintDocumentInput = {
  unit: {
    side: Side;
    unitNumber: string;
    issueDate: DateOnly;
    transferDueDate: DateOnly | null;
    sealChoice: "round" | "square" | "none";
    memo: string | null;
  };
  /** 最新の版。lines のある版だけ渡す */
  snapshot: SettlementVersionSnapshot;
  partner:
    ({ name: string; postalCode: string | null; address: string | null; phone: string | null } & Registration) | null;
  company: {
    organizationName: string | null;
    postalCode: string | null;
    address: string | null;
    phone: string | null;
    bankName: string | null;
    bankBranchName: string | null;
    bankAccountType: string | null;
    bankAccountNumber: string | null;
    bankAccountHolder: string | null;
    roundSealPath: string | null;
    roundSealSizeMm: string | null;
    squareSealPath: string | null;
    squareSealSizeMm: string | null;
    logoPath: string | null;
  } & Registration;
  carryoverSource: { previousSettlementAmount: number; previousCashAmount: number };
  cashCarryover: { receipt: number; disbursement: number };
  offsetCounterpartNumbers: readonly string[];
};

type Column = { key: ColumnKey; label: string };
type ColumnKey =
  "date" | "deliveryDate" | "supplier" | "name" | "quantity" | "unit" | "unitPrice" | "taxRate" | "amount" | "remarks";
type Row = { label: string; value: string; final?: true };

export type PrintDocument = {
  side: Side;
  /** 請求書｜支払明細書 */
  title: string;
  /** <title>（PDF の既定の名前） */
  pdfTitle: string;
  logoPath: string | null;
  partner: {
    honorific: string;
    postal: string | null;
    address: string | null;
    tel: string | null;
    registrationLine: string | null;
  };
  intro: string;
  /** 繰越があるときだけ（3 行） */
  previous: { rows: { label: string; value: string }[] } | null;
  amount: { label: string; value: string };
  /** 請求書だけ */
  bank: { account: { line: string; holder: string | null } | null; dueDate: string; note: string | null } | null;
  meta: { label: string; value: string }[];
  company: {
    name: string | null;
    postal: string | null;
    address: string | null;
    tel: string | null;
    seal: { path: string; sizeMm: number } | null;
  };
  /** 外税 → 内税。行の無い表は入れない */
  tables: { title: string | null; columns: Column[]; rows: Partial<Record<ColumnKey, string>>[] }[];
  /** 行が 1 つも無いとき */
  emptyItems: { columns: Column[]; message: string } | null;
  reducedNote: string | null;
  /** rows が空なら描く側は「—」を 1 行 */
  tax: { headers: [string, string, string]; rows: { label: string; base: string; tax: string }[] };
  /** 小計・消費税・合計 */
  totals: Row[];
  offsetTotals: Row[] | null;
  /** 改行入り。空でも欄は出す */
  remarks: string;
};

const SEAL_DEFAULT_MM = 20;
const SEAL_MIN_MM = 10;
const SEAL_MAX_MM = 40;

/** 印鑑の大きさ: 既定 20・10〜40 に丸める（WinUI SealImageRules.NormalizeSizeMm） */
export function normalizeSealSizeMm(value: string | null): number {
  const n = isNullOrWhiteSpace(value) ? NaN : Number(value);
  if (Number.isNaN(n)) return SEAL_DEFAULT_MM;
  return Math.min(Math.max(n, SEAL_MIN_MM), SEAL_MAX_MM);
}

/** 登録番号は、登録ありで番号があり、適用開始が asOf 以前（未設定は有効）のときだけ */
function effectiveInvoiceNumber(r: Registration | null, asOf: DateOnly): string | null {
  if (r === null || !r.hasInvoiceRegistration || isNullOrWhiteSpace(r.invoiceRegistrationNumber)) return null;
  if (r.invoiceEffectiveFrom !== null && r.invoiceEffectiveFrom > asOf) return null;
  return r.invoiceRegistrationNumber;
}

const textOrNull = (s: string | null) => (isNullOrWhiteSpace(s) ? null : s);
const tel = (phone: string | null) => (isNullOrWhiteSpace(phone) ? null : `TEL ${phone}`);
const postal = (code: string | null) => formatPostal(code) || null;
const N0 = (d: Decimal) => formatN0(d);
const signedYen = (n: number) => (n > 0 ? `+${yen(n)}` : n < 0 ? `-${yen(-n)}` : yen(n));
/** 十進数の文字列から末尾の 0 と不要な小数点だけを落とす（"1500.0000" → "1500"） */
const plainDecimal = (s: string) => {
  const d = Decimal.parse(s);
  return d.formatMaxFraction(d.scale);
};
// C# の string.CompareOrdinal（UTF-16 コード単位の順）
const ordinal = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function seal(input: PrintDocumentInput): { path: string; sizeMm: number } | null {
  const c = input.company;
  const choice = input.unit.sealChoice;
  if (choice === "round" && !isNullOrWhiteSpace(c.roundSealPath))
    return { path: c.roundSealPath, sizeMm: normalizeSealSizeMm(c.roundSealSizeMm) };
  if (choice === "square" && !isNullOrWhiteSpace(c.squareSealPath))
    return { path: c.squareSealPath, sizeMm: normalizeSealSizeMm(c.squareSealSizeMm) };
  return null;
}

function columns(side: Side, includeDeliveryDate: boolean, mode: PrintLine["unitPriceTaxMode"]): Column[] {
  const cols: Column[] = [{ key: "date", label: "日付" }];
  if (includeDeliveryDate) cols.push({ key: "deliveryDate", label: "納品日" });
  if (side === "receivable") cols.push({ key: "supplier", label: "仕入先" });
  cols.push(
    { key: "name", label: "内容" },
    { key: "quantity", label: "数量" },
    { key: "unit", label: "単位" },
    { key: "unitPrice", label: unitPriceColumnHeader(mode) },
    { key: "taxRate", label: "税率" },
    { key: "amount", label: amountColumnHeader(mode) },
    { key: "remarks", label: "備考" },
  );
  return cols;
}

function row(line: PrintLine, cols: readonly Column[]): Partial<Record<ColumnKey, string>> {
  const all: Record<ColumnKey, string> = {
    date: formatDate(line.date),
    deliveryDate: formatDate(line.deliveryDate),
    supplier: supplierCell(line, true),
    name: itemName(line),
    quantity: formatQuantity(line.quantity),
    unit: line.unitName,
    // 紙（SettlementPrintLayout.ItemCells の UnitPrice.ToString()）に合わせ丸めず・カンマなし。Html の N0 は検証用で紙と違う
    unitPrice: line.amountUnconfirmed ? "—" : plainDecimal(line.unitPrice),
    taxRate: formatTaxRate(line),
    amount: line.amountUnconfirmed ? "未確定" : N0(Decimal.fromInt(line.amountExcludingTax)),
    remarks: lineRemarks(line),
  };
  return Object.fromEntries(cols.map((c) => [c.key, all[c.key]]));
}

export function buildPrintDocument(input: PrintDocumentInput): PrintDocument {
  const { unit, snapshot, partner, company } = input;
  const side = unit.side;
  const receivable = side === "receivable";
  const a = snapshot.amounts;
  // 切替で入る旧の版の nested（マージの内訳）は出さない
  const lines = (snapshot.lines ?? []).filter((l) => l.kind !== "nested");
  const allLines = [...lines, ...(snapshot.adjustments ?? [])];
  const net = netTargetAmount(a.targetAmount, input.cashCarryover.receipt, input.cashCarryover.disbursement);

  // 支払先の登録番号は明細の一番新しい日（無ければ発行日）で判定する
  const partnerAsOf = lines.reduce((max, l) => (l.date !== null && l.date > max ? l.date : max), "");
  const partnerRegistration = receivable ? null : effectiveInvoiceNumber(partner, partnerAsOf || unit.issueDate);

  const hasBank = [
    company.bankName,
    company.bankBranchName,
    company.bankAccountType,
    company.bankAccountNumber,
    company.bankAccountHolder,
  ].some((s) => !isNullOrWhiteSpace(s));

  const includeDeliveryDate = !receivable && lines.some((l) => l.deliveryDate !== null);
  const modes = (["exclusive", "inclusive"] as const).filter((m) => allLines.some((l) => l.unitPriceTaxMode === m));
  const tables = modes.map((mode) => {
    const cols = columns(side, includeDeliveryDate, mode);
    return {
      title: modes.length > 1 ? itemTableSectionTitle(mode) : null,
      columns: cols,
      rows: allLines.filter((l) => l.unitPriceTaxMode === mode).map((l) => row(l, cols)),
    };
  });

  const taxMode = resolveTaxBucketDisplayMode(allLines.map((l) => l.unitPriceTaxMode));
  const buckets = [...snapshot.taxBuckets].sort(
    (x, y) => Decimal.parse(y.ratePercent).compare(Decimal.parse(x.ratePercent)) || ordinal(x.name, y.name),
  );

  const hasOffsetRows =
    a.carryoverAmount !== 0 ||
    a.offsetAmount !== 0 ||
    input.cashCarryover.receipt !== 0 ||
    input.cashCarryover.disbursement !== 0;
  const offsetTotals: Row[] = [];
  if (a.carryoverAmount !== 0) offsetTotals.push({ label: "繰越金額", value: signedYen(a.carryoverAmount) });
  if (a.offsetAmount !== 0) offsetTotals.push({ label: "相殺金額", value: `-${yen(Math.abs(a.offsetAmount))}` });
  if (input.cashCarryover.receipt > 0)
    offsetTotals.push({ label: "入金繰越額", value: `-${yen(input.cashCarryover.receipt)}` });
  if (input.cashCarryover.disbursement > 0)
    offsetTotals.push({ label: "支払繰越額", value: `-${yen(input.cashCarryover.disbursement)}` });
  offsetTotals.push({ label: finalAmountLabel(side), value: yen(net), final: true });

  return {
    side,
    title: receivable ? "請求書" : "支払明細書",
    pdfTitle: pdfFileStem(partner?.name ?? null, unit.unitNumber),
    logoPath: textOrNull(company.logoPath),
    partner: {
      honorific: partnerHonorific(partner?.name ?? null),
      postal: postal(partner?.postalCode ?? null),
      address: textOrNull(partner?.address ?? null),
      tel: tel(partner?.phone ?? null),
      registrationLine: partnerInvoiceLine(side, partnerRegistration),
    },
    intro: intro(side),
    previous:
      a.carryoverAmount === 0
        ? null
        : {
            rows: [
              {
                label: receivable ? "前回請求金額（税込）" : "前回支払金額（税込）",
                value: yen(input.carryoverSource.previousSettlementAmount),
              },
              { label: receivable ? "入金額" : "出金額", value: yen(input.carryoverSource.previousCashAmount) },
              { label: "繰越金額", value: yen(a.carryoverAmount) },
            ],
          },
    amount: { label: amountLabel(side), value: yen(net) },
    bank: receivable
      ? {
          account: hasBank ? { line: bankAccountLine(company), holder: bankHolder(company) } : null,
          dueDate: formatTransferDueDate(unit.transferDueDate),
          note: hasBank ? "振込手数料は貴社のご負担にてお願いいたします。" : null,
        }
      : null,
    meta: metaRows({
      side,
      issueDate: unit.issueDate,
      unitNumber: unit.unitNumber,
      invoiceRegistrationNumber: effectiveInvoiceNumber(company, unit.issueDate),
    }),
    company: {
      name: textOrNull(company.organizationName),
      postal: postal(company.postalCode),
      address: textOrNull(company.address),
      tel: tel(company.phone),
      seal: seal(input),
    },
    tables,
    emptyItems:
      allLines.length === 0
        ? { columns: columns(side, includeDeliveryDate, "exclusive"), message: "対象取引の明細はありません。" }
        : null,
    reducedNote: allLines.some(isReducedTaxRate) ? "※は軽減税率（8%）対象" : null,
    tax: {
      headers: ["税率区分", taxBucketAmountHeader(taxMode), "消費税"],
      rows: buckets.map((b) => ({
        label: formatTaxBucket(b.ratePercent),
        base: yen(taxBucketBaseAmount(b, taxMode)),
        tax: yen(b.taxAmount),
      })),
    },
    totals: [
      { label: "小計", value: yen(a.documentsTotal + a.adjustmentsTotal) },
      { label: "消費税", value: yen(a.taxTotal) },
      { label: "合計", value: yen(a.clearingAmount), final: true },
    ],
    offsetTotals: hasOffsetRows ? offsetTotals : null,
    remarks: remarksBody({
      side,
      documents: snapshot.documents ?? [],
      memo: unit.memo,
      offsetCounterpartNumbers: input.offsetCounterpartNumbers,
    }),
  };
}
