// 責務: 種まきの税率区分（削除不可）の固定 ID。WinUI 版 WellKnownTaxCategories（FarmFlow.Domain/WellKnownTaxCategories.cs）

export const WellKnownTaxCategories = {
  NonTaxable: "12121212-1212-1212-1212-121212121201",
  Reduced: "12121212-1212-1212-1212-121212121202",
  Standard: "12121212-1212-1212-1212-121212121203",
} as const;

export function isSeeded(id: string): boolean {
  return (
    id === WellKnownTaxCategories.NonTaxable ||
    id === WellKnownTaxCategories.Reduced ||
    id === WellKnownTaxCategories.Standard
  );
}
