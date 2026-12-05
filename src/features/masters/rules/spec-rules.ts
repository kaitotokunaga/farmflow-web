// 責務: ベース規格と「規格1」の自動作成の規則（WinUI 版 SpecRules.EnsureBaseSpec / EnsureVisibleSpecIfUsesSpecs）。純粋な計画だけ返し、書き込みは server が行う
export const BASE_SPEC_NAME = "__BASE__";
export const DEFAULT_VISIBLE_SPEC_NAME = "規格1";
export const NEW_SPEC_NAME = "新しい規格";

export type PlannedSpec = {
  name: string;
  purchaseUnitPrice: number;
  salesUnitPrice: number;
  sortOrder: number;
};

/** 区分が規格を使い、見える規格（停止中を含む）が 0 件なら「規格1」を 1 件作る計画。単価はベースから写す */
export function planVisibleSpec(
  specs: readonly { isBase: boolean; sortOrder: number }[],
  base: { purchaseUnitPrice: number; salesUnitPrice: number },
  usesSpecs: boolean,
): PlannedSpec | null {
  if (!usesSpecs || specs.some((s) => !s.isBase)) return null;
  const maxOrder = specs.reduce((m, s) => Math.max(m, s.sortOrder), 0);
  return {
    name: DEFAULT_VISIBLE_SPEC_NAME,
    purchaseUnitPrice: base.purchaseUnitPrice,
    salesUnitPrice: base.salesUnitPrice,
    sortOrder: Math.max(1, maxOrder + 1),
  };
}
