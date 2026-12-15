// 責務: 伝票の明細の数量のキャプション（仕入・販売の一覧と取引先のログで共通）。WinUI 版 DocumentLineDetailDisplay と同じ文言
import { Decimal } from "@/core/decimal";

const qty = (n: Decimal, unit: string) => `${n.formatMaxFraction(3)}${unit}`;

type Auxiliary = { name: string; unitName: string; quantity: Decimal };

const withAuxiliaries = (base: string, auxiliaries: readonly Auxiliary[]) => {
  const aux = auxiliaries.filter((a) => !a.quantity.isZero()).map((a) => `${a.name} ${qty(a.quantity, a.unitName)}`);
  return aux.length === 0 ? base : `${base}（${aux.join("、")}）`;
};

/** 仕入の明細。重量清算は総重量と清算重量（数量 null は未確定） */
export function lineCaption(line: {
  pricingMode: "standard" | "weight_settlement";
  unitName: string;
  grossQuantity: Decimal | null;
  quantity: Decimal | null;
  auxiliaries: readonly Auxiliary[];
}): string {
  const u = line.unitName;
  const base =
    line.pricingMode === "weight_settlement"
      ? `総重量 ${qty(line.grossQuantity ?? Decimal.ZERO, u)}／清算重量 ${line.quantity === null ? "未確定" : qty(line.quantity, u)}`
      : qty(line.quantity ?? Decimal.ZERO, u);
  return withAuxiliaries(base, line.auxiliaries);
}

/** 販売の明細 */
export const salesLineCaption = (line: { unitName: string; quantity: Decimal; auxiliaries: readonly Auxiliary[] }) =>
  withAuxiliaries(qty(line.quantity, line.unitName), line.auxiliaries);
