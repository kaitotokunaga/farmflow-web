// 責務: 伝票・在庫 UI 向けの「品目：規格」表示。WinUI 版 ItemSpecDisplay（FarmFlow.Domain/Formatting/ItemSpecDisplay.cs）
import type { Item, Spec } from "../entities/masters";
import { hidesDisplayName } from "../services/spec-rules";
import { isNullOrWhiteSpace } from "@/core/strings";

export const SEPARATOR = "：";

/** C# の Format(Item?, Spec?, bool) と Format(string?, string?, bool) の 2 つ。 */
export function format(item: Item | null, spec: Spec | null, showSpec?: boolean): string;
export function format(
  itemName: string | null | undefined,
  specName: string | null | undefined,
  showSpec?: boolean,
): string;
export function format(
  a: Item | string | null | undefined,
  b: Spec | string | null | undefined,
  showSpec = true,
): string {
  if (typeof a === "object" && a !== null) return formatEntities(a, typeof b === "object" ? b : null, showSpec);
  if (typeof b === "object" && b !== null) return formatEntities(null, b, showSpec);
  if (a == null && b == null) return "—"; // 両方 null（Item/Spec 版・文字列版とも "—"）
  return formatNames(a as string | null | undefined, b as string | null | undefined, showSpec);
}

function formatEntities(item: Item | null, spec: Spec | null, showSpec: boolean): string {
  if (spec !== null && hidesDisplayName(spec)) showSpec = false;
  if (item === null) return isNullOrWhiteSpace(spec?.name) ? "—" : spec!.name;
  if (spec === null || !showSpec) return item.name;
  return `${item.name}${SEPARATOR}${spec.name}`;
}

function formatNames(
  itemName: string | null | undefined,
  specName: string | null | undefined,
  showSpec: boolean,
): string {
  if (hidesDisplayName(specName ?? null)) showSpec = false;
  if (!showSpec) return isNullOrWhiteSpace(itemName) ? "—" : itemName!;
  if (isNullOrWhiteSpace(itemName)) return isNullOrWhiteSpace(specName) ? "—" : specName!;
  if (isNullOrWhiteSpace(specName)) return itemName!;
  return `${itemName}${SEPARATOR}${specName}`;
}

/** 在庫内訳用。「仕入先：規格」。 */
export function formatPartnerAndSpec(partnerName: string | null | undefined, spec: Spec | null): string {
  const partner = isNullOrWhiteSpace(partnerName) ? "（仕入先なし）" : partnerName!;
  if (spec === null || hidesDisplayName(spec) || isNullOrWhiteSpace(spec.name)) return partner;
  return `${partner}${SEPARATOR}${spec.name}`;
}
