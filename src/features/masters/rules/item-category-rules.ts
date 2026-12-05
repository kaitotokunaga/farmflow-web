// 責務: 区分の旗の依存（調整項目の排他・在庫／規格への従属）と一覧の題。WinUI 版 ItemCategoryRules・SaveCategory_Click と同じ結果。画面の入力の固定とサーバーの正規化の両方で使う

export const PRICING_MODES = ["standard", "weight_settlement"] as const;
export type PricingMode = (typeof PRICING_MODES)[number];
export const PRICING_MODE_LABEL: Record<PricingMode, string> = { standard: "標準", weight_settlement: "重量清算" };

/** DB の列名と同じ */
export type CategoryFlags = {
  pricingMode: PricingMode;
  tracksInventory: boolean;
  splitInventoryBySupplier: boolean;
  requiresStrictInboundQuantity: boolean;
  allowsSurcharge: boolean;
  allowsAuxiliaryQuantity: boolean;
  allowsOwnHarvest: boolean;
  allowsSettlementAdjustment: boolean;
  usesSpecs: boolean;
  printSpecOnDocuments: boolean;
};

/** 依存を満たす形にして返す（拒まずに直す。WinUI 版と同じ）。入力は書き換えない。返すのは旗の列だけ（入力に id・version などが混ざっていても持ち込まない） */
export function normalizeCategoryFlags(f: CategoryFlags): CategoryFlags {
  if (f.allowsSettlementAdjustment) {
    return {
      pricingMode: "standard",
      tracksInventory: false,
      splitInventoryBySupplier: false,
      requiresStrictInboundQuantity: false,
      allowsSurcharge: false,
      allowsAuxiliaryQuantity: false,
      allowsOwnHarvest: false,
      allowsSettlementAdjustment: true,
      usesSpecs: false,
      printSpecOnDocuments: false,
    };
  }
  return {
    pricingMode: f.pricingMode,
    tracksInventory: f.tracksInventory,
    allowsSurcharge: f.allowsSurcharge,
    allowsAuxiliaryQuantity: f.allowsAuxiliaryQuantity,
    allowsOwnHarvest: f.allowsOwnHarvest,
    allowsSettlementAdjustment: f.allowsSettlementAdjustment,
    usesSpecs: f.usesSpecs,
    splitInventoryBySupplier: f.tracksInventory && f.splitInventoryBySupplier,
    requiresStrictInboundQuantity:
      f.tracksInventory && f.pricingMode === "weight_settlement" && f.requiresStrictInboundQuantity,
    printSpecOnDocuments: f.usesSpecs && f.printSpecOnDocuments,
  };
}

/** 一覧の行の下の題。在庫・収穫・調整・規格・加算・付帯、最後に金額計算方式 */
export function categorySubtitle(f: CategoryFlags): string {
  const parts = [
    f.tracksInventory && "在庫",
    f.allowsOwnHarvest && "収穫",
    f.allowsSettlementAdjustment && "調整",
    f.usesSpecs && "規格",
    f.allowsSurcharge && "加算",
    f.allowsAuxiliaryQuantity && "付帯",
    PRICING_MODE_LABEL[f.pricingMode],
  ];
  return parts.filter(Boolean).join(" / ");
}

/** 新規の既定（WinUI 版 MasterCreateDialog.ItemCategoryAsync）。既定税率区分 = 軽減 */
export const NEW_CATEGORY_DEFAULTS: CategoryFlags & { defaultTaxCategoryId: string } = {
  pricingMode: "standard",
  tracksInventory: true,
  splitInventoryBySupplier: false,
  requiresStrictInboundQuantity: false,
  allowsSurcharge: false,
  allowsAuxiliaryQuantity: false,
  allowsOwnHarvest: false,
  allowsSettlementAdjustment: false,
  usesSpecs: true,
  printSpecOnDocuments: false,
  defaultTaxCategoryId: "12121212-1212-1212-1212-121212121202",
};
