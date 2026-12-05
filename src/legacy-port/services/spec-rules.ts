// 責務: ベース規格と見える規格の規則（Q-043）。WinUI 版 SpecRules（FarmFlow.Domain/Services/SpecRules.cs）
import { SPEC_BASE_NAME, SPEC_DEFAULT_VISIBLE_NAME, createSpec } from "../entities/masters";
import type { Spec } from "../entities/masters";
import type { NewId } from "@/core/primitives";

const collator = new Intl.Collator("ja-JP");

export const isVisible = (spec: Spec): boolean => !spec.isBase;

export const isSelectable = (spec: Spec): boolean => isVisible(spec) && !spec.isSuspended;

/** 伝票コンボの候補。ON＝見える規格、OFF＝ベースのみ。ベースは ON では出さない。 */
export const isLineCandidate = (spec: Spec, usesSpecs: boolean): boolean =>
  !spec.isSuspended && (usesSpecs ? isVisible(spec) : spec.isBase);

export function lineComboSpecs(
  specs: readonly Spec[],
  itemId: string,
  usesSpecs: boolean,
  preferred: Spec | null = null,
): Spec[] {
  const list = specs.filter((s) => s.itemId === itemId && isLineCandidate(s, usesSpecs));
  if (preferred !== null && preferred.itemId === itemId && list.every((s) => s.id !== preferred.id))
    list.push(preferred);
  return list.sort((a, b) => a.sortOrder - b.sortOrder || collator.compare(a.name, b.name));
}

/** 帳票・在庫内訳でもベース名は出さない（フラグ優先。名称は保険）。C# の HidesDisplayName(Spec)／HidesDisplayName(string?) の 2 つ。 */
export function hidesDisplayName(spec: Spec): boolean;
export function hidesDisplayName(specName: string | null): boolean;
export function hidesDisplayName(arg: Spec | string | null): boolean {
  if (arg !== null && typeof arg === "object") return arg.isBase || arg.name === SPEC_BASE_NAME;
  return arg === SPEC_BASE_NAME;
}

export const visibleSpecs = (specs: readonly Spec[], includeSuspended = false): Spec[] =>
  specs.filter((s) => isVisible(s) && (includeSuspended || !s.isSuspended));

export const findBase = (specs: readonly Spec[]): Spec | null => specs.find((s) => s.isBase) ?? null;

/** specs（引数の配列）を書き換える。WinUI 版と同じ。 */
export function ensureBaseSpec(itemId: string, specs: Spec[], newId: NewId): Spec {
  const existing = specs.find((s) => s.itemId === itemId && s.isBase);
  if (existing !== undefined) {
    if (existing.name !== SPEC_BASE_NAME) existing.name = SPEC_BASE_NAME;
    existing.isSuspended = false;
    return existing;
  }
  const created = createSpec({ id: newId(), itemId, name: SPEC_BASE_NAME, isBase: true, sortOrder: 0 });
  specs.push(created);
  return created;
}

/** usesSpecs ON かつ見える規格が 0 件なら SPEC_DEFAULT_VISIBLE_NAME を 1 件。単価はベースからコピー。 */
export function ensureVisibleSpecIfUsesSpecs(
  itemId: string,
  usesSpecs: boolean,
  specs: Spec[],
  newId: NewId,
): Spec | null {
  if (!usesSpecs) return null;
  if (specs.some((s) => s.itemId === itemId && isVisible(s))) return null;

  const baseSpec = ensureBaseSpec(itemId, specs, newId);
  const maxOrder = specs.filter((s) => s.itemId === itemId).reduce((m, s) => Math.max(m, s.sortOrder), 0);
  const created = createSpec({
    id: newId(),
    itemId,
    name: SPEC_DEFAULT_VISIBLE_NAME,
    isBase: false,
    purchaseUnitPrice: baseSpec.purchaseUnitPrice,
    salesUnitPrice: baseSpec.salesUnitPrice,
    sortOrder: Math.max(1, maxOrder + 1),
  });
  specs.push(created);
  return created;
}
