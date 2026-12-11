// 責務: 仕入の明細の確定（fixed_at）の規則: 確定できない理由、確定した明細で変えられない値、文言、入力。設計 2026-12-11-purchase-fix-and-inbound-removal §4.1
import { z } from "zod";

import { Version } from "@/core/decimal-text";
import { Id } from "@/core/id";

export const FIX_REQUIRES_QUANTITY_MESSAGE = "清算重量を入れてから確定してください。";
export const FIX_NOT_WEIGHT_MESSAGE = "重量清算の明細だけ確定できます。";
export const FIX_PAID_MESSAGE = "支払に入っているため、確定・確定の取り消しはできません。";

/** action: 「総重量を変えられません」「清算重量を変えられません」「規格を変えられません」「仕入先を変えられません」「消せません」「仕入を削除できません」「振り分けられません」 */
export const fixedLineMessage = (lineNo: number, action: string) =>
  `明細 No.${lineNo} は確定しているため、${action}。確定を取り消してから直してください。`;

export const FixLineInput = z.object({ documentId: Id, version: Version, lineId: Id });
export type FixLineInput = z.infer<typeof FixLineInput>;

/** 確定できない理由（できるなら null）。取り消した仕入は保存と同じ文言で別に拒む */
export function fixRefusal(line: { weightSettlement: boolean; hasQuantity: boolean; paid: boolean }): string | null {
  if (!line.weightSettlement) return FIX_NOT_WEIGHT_MESSAGE;
  if (!line.hasQuantity) return FIX_REQUIRES_QUANTITY_MESSAGE;
  if (line.paid) return FIX_PAID_MESSAGE;
  return null;
}

/** 確定した明細で守る値（数量は十進数のキー。末尾の 0 を落とした形で比べる） */
export type FixedValues = { grossQuantity: string | null; quantity: string | null; specId: string; partnerId: string };

/** 確定した明細の保存前と保存後を比べ、変えてはいけない値が変わっていればその文言の action（無ければ null） */
export function fixedChangeAction(stored: FixedValues, next: FixedValues): string | null {
  if (stored.grossQuantity !== next.grossQuantity) return "総重量を変えられません";
  if (stored.quantity !== next.quantity) return "清算重量を変えられません";
  if (stored.specId !== next.specId) return "規格を変えられません";
  if (stored.partnerId !== next.partnerId) return "仕入先を変えられません";
  return null;
}

/** 保存で、確定した明細（stored の fixed）を消す・守る値を変えるなら、明細の番号の若い順に最初の文言（無ければ null） */
export function fixedLinesRefusal(
  stored: readonly (FixedValues & { id: string; lineNo: number; fixed: boolean })[],
  next: readonly (FixedValues & { id: string | null })[],
): string | null {
  for (const s of [...stored].sort((a, b) => a.lineNo - b.lineNo)) {
    if (!s.fixed) continue;
    const n = next.find((x) => x.id === s.id);
    const action = n ? fixedChangeAction(s, n) : "消せません";
    if (action) return fixedLineMessage(s.lineNo, action);
  }
  return null;
}

/** 仕入・収穫の削除（取消）で、確定した明細があれば番号の若いものの文言（無ければ null） */
export function voidFixedRefusal(lines: readonly { lineNo: number; fixed: boolean }[]): string | null {
  const first = lines.filter((l) => l.fixed).sort((a, b) => a.lineNo - b.lineNo)[0];
  return first ? fixedLineMessage(first.lineNo, "仕入を削除できません") : null;
}
