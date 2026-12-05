// 責務: 請求書／支払明細書向けの明細マージ（正本は変えない）。WinUI 版 SettlementPrintMergeService（FarmFlow.Domain/Services/SettlementPrintMergeService.cs）
import { Decimal } from "@/core/decimal";
import { RoundingMethod, UnitPriceTaxMode } from "../enums/domain-enums";
import type { ItemCategory } from "../entities/masters";
import type { SettlementPrintLineSpec, SettlementPrintMergeGroup } from "../entities/inventory-and-settlements";
import type { DateOnly, NewId } from "@/core/primitives";
import { EMPTY_GUID } from "../system-partners";
import { format as formatItemSpec } from "../formatting/item-spec-display";
import { roundQuotient } from "./money-rounding";
import { isNullOrWhiteSpace } from "@/core/strings";
import { DEFAULT_DATE_ONLY } from "@/core/date-only";

/** 単価＝合計÷数量（整数円・AwayFromZero）。数量0は0。 */
export function unitPriceFromTotals(quantity: Decimal, amount: number): number {
  if (quantity.isZero()) return 0;
  return roundQuotient(Decimal.fromInt(amount), quantity, RoundingMethod.RoundHalfUp);
}

/** 同一単価税区分かつ同じ品目だけマージ可。規格が違ってもよい。品目なしは不可。 */
export function canMergeSameItem(
  itemIdA: string,
  taxModeA: UnitPriceTaxMode,
  itemIdB: string,
  taxModeB: UnitPriceTaxMode,
): boolean {
  return itemIdA !== EMPTY_GUID && itemIdA === itemIdB && taxModeA === taxModeB;
}

/** 空なら default(DateOnly) ＝ "0001-01-01"。 */
export function newestDate(dates: Iterable<DateOnly>): DateOnly {
  let max: DateOnly | undefined;
  for (const d of dates) if (max === undefined || d > max) max = d;
  return max ?? DEFAULT_DATE_ONLY;
}

/** C# の Guid.NewGuid() は使えないため、Id が空のグループの新 ID は newId で作る。 */
export function prune(
  groups: Iterable<SettlementPrintMergeGroup>,
  documentIds: readonly string[],
  newId: NewId,
): SettlementPrintMergeGroup[] {
  const allowed = new Set(documentIds);
  const result: SettlementPrintMergeGroup[] = [];
  for (const group of groups) {
    const seen = new Set<string>();
    const members = group.members.filter((m) => {
      if (!allowed.has(m.documentId)) return false;
      const key = `${m.documentId}|${m.lineId}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    if (members.length < 2) continue;
    result.push({
      id: group.id === EMPTY_GUID ? newId() : group.id,
      displayDate: group.displayDate,
      displayItemId: group.displayItemId,
      displayPartnerId: group.displayPartnerId,
      memo: group.memo,
      showSpec: group.showSpec,
      sortOrder: result.length,
      members,
    });
  }
  return result;
}

export function pruneLineSpecs(
  specs: Iterable<SettlementPrintLineSpec>,
  documentIds: readonly string[],
  groups: Iterable<SettlementPrintMergeGroup>,
): SettlementPrintLineSpec[] {
  const allowed = new Set(documentIds);
  const merged = new Set<string>();
  for (const g of groups) for (const m of g.members) merged.add(`${m.documentId}|${m.lineId}`);
  // GroupBy(...).Select(g => g.Last()): 同じキーは最後の 1 件。出現順はキーの初出順
  const last = new Map<string, SettlementPrintLineSpec>();
  for (const s of specs) {
    const key = `${s.documentId}|${s.lineId}`;
    if (allowed.has(s.documentId) && !merged.has(key)) last.set(key, s);
  }
  return [...last.values()];
}

export function containsLine(group: SettlementPrintMergeGroup, documentId: string, lineId: string): boolean {
  return group.members.some((m) => m.documentId === documentId && m.lineId === lineId);
}

/** 上書きが無ければ区分の帳票印字既定。 */
export function showsSpec(
  specs: Iterable<SettlementPrintLineSpec>,
  documentId: string,
  lineId: string,
  defaultShow = true,
): boolean {
  for (const s of specs) if (s.documentId === documentId && s.lineId === lineId) return s.showSpec;
  return defaultShow;
}

export function defaultShowSpec(category: ItemCategory | null): boolean {
  return category === null || (category.usesSpecs && category.printSpecOnDocuments);
}

/** マージ行の品目。表示品目があればそれを使い、規格表示時はメンバーの規格を付ける。 */
export function mergedItemText(
  displayItemName: string | null | undefined,
  specNames: Iterable<string | null | undefined>,
  showSpec: boolean,
): string {
  if (!showSpec) return isNullOrWhiteSpace(displayItemName) ? "—" : displayItemName!;
  // Distinct(StringComparer.Ordinal)。空白だけは null 扱い
  const specs = [...new Set([...specNames].map((s) => (isNullOrWhiteSpace(s) ? null : s)))];
  if (specs.length === 0 || (specs.length === 1 && specs[0] === null)) {
    return isNullOrWhiteSpace(displayItemName) ? "—" : displayItemName!;
  }
  return specs.map((s) => formatItemSpec(displayItemName, s, true)).join("、");
}

/** メンバー（品目名・規格名）の並びから、最初の非空の品目名を表示品目としてマージ行の品目を作る。 */
export function mergedItemTextFromMembers(
  members: Iterable<{ itemName: string | null; specName: string | null }>,
  showSpec: boolean,
): string {
  const list = [...members];
  const itemName = list.map((m) => m.itemName).find((n) => !isNullOrWhiteSpace(n));
  return mergedItemText(
    itemName,
    list.map((m) => m.specName),
    showSpec,
  );
}
