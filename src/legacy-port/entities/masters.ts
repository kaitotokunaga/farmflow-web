// 責務: マスタ系エンティティ（取引先・単位・品目区分・品目・規格・税・端数・組織など）。WinUI 版 FarmFlow.Domain.Entities（FarmFlow.Domain/Entities/Masters.cs）
// 注: C# の `DateOnly default` は "0001-01-01"（DEFAULT_DATE_ONLY）で表す。Unit／TaxCategory の ToString()（= Name）は移植しない。
import { EMPTY_GUID } from "../system-partners";
import { DEFAULT_DATE_ONLY, defaultDateTime } from "@/core/date-only";
import { Decimal } from "@/core/decimal";
import { PurchasePricingMode, RoundingMethod, RoundingTarget } from "../enums/domain-enums";
import type { DateOnly } from "@/core/primitives";

export type Partner = {
  id: string;
  name: string;
  /** 仕入先に使用する。 */
  isSupplier: boolean;
  /** 得意先に使用する。 */
  isCustomer: boolean;
  /** 自社（収穫用）のシステム取引先。編集一覧には出さない。 */
  isSystemCompany: boolean;
  phone: string | null;
  postalCode: string | null;
  address: string | null;
  memo: string | null;
  hasInvoiceRegistration: boolean;
  /** 適格請求書発行事業者番号（T+数字13桁）。 */
  invoiceRegistrationNumber: string | null;
  invoiceEffectiveFrom: DateOnly | null;
  isSuspended: boolean;
  /** 登録日時。C# の既定は DateTimeOffset.UtcNow だが domain は現在時刻を取れないため、呼び出し側が渡す（省略時は default）。 */
  createdAt: Date;
};

export function createPartner(init: Partial<Partner> = {}): Partner {
  return {
    id: EMPTY_GUID,
    name: "",
    isSupplier: false,
    isCustomer: false,
    isSystemCompany: false,
    phone: null,
    postalCode: null,
    address: null,
    memo: null,
    hasInvoiceRegistration: false,
    invoiceRegistrationNumber: null,
    invoiceEffectiveFrom: null,
    isSuspended: false,
    createdAt: defaultDateTime(),
    ...init,
  };
}

export type Unit = {
  id: string;
  name: string;
  sortOrder: number;
  isSuspended: boolean;
};

export function createUnit(init: Partial<Unit> = {}): Unit {
  return { id: EMPTY_GUID, name: "", sortOrder: 0, isSuspended: false, ...init };
}

/** 品目区分マスタ。 */
export type ItemCategory = {
  id: string;
  name: string;
  sortOrder: number;
  /** 在庫管理を利用する。 */
  tracksInventory: boolean;
  /** 在庫を仕入先で分ける（tracksInventory 時のみ）。 */
  splitInventoryBySupplier: boolean;
  /** 販売で加算を利用する。 */
  allowsSurcharge: boolean;
  /** 明細で付帯数量を利用する。 */
  allowsAuxiliaryQuantity: boolean;
  /** 自組織で収穫・生産を行う。 */
  allowsOwnHarvest: boolean;
  /** 請求／支払の調整項目で区分候補に出す。 */
  allowsSettlementAdjustment: boolean;
  /** 規格を利用する。OFF でも裏にベース規格 1 件。 */
  usesSpecs: boolean;
  /** 帳票印刷時に規格を印字する（既定）。 */
  printSpecOnDocuments: boolean;
  /** 伝票明細の税率区分既定。 */
  defaultTaxCategoryId: string;
  /** 仕入明細の金額計算方式（標準／重量清算）。 */
  purchasePricingMode: PurchasePricingMode;
  /** 入庫重量を厳密に管理する（重量清算時のみ有効）。 */
  requiresStrictInboundQuantity: boolean;
  isSuspended: boolean;
};

export function createItemCategory(init: Partial<ItemCategory> = {}): ItemCategory {
  return {
    id: EMPTY_GUID,
    name: "",
    sortOrder: 0,
    tracksInventory: true,
    splitInventoryBySupplier: false,
    allowsSurcharge: false,
    allowsAuxiliaryQuantity: false,
    allowsOwnHarvest: false,
    allowsSettlementAdjustment: false,
    usesSpecs: true,
    printSpecOnDocuments: true,
    defaultTaxCategoryId: EMPTY_GUID,
    purchasePricingMode: PurchasePricingMode.Standard,
    requiresStrictInboundQuantity: false,
    isSuspended: false,
    ...init,
  };
}

/** 付帯数量区分（品目区分の子）。 */
export type AuxiliaryQuantityType = {
  id: string;
  itemCategoryId: string;
  name: string;
  unitId: string;
  sortOrder: number;
  memo: string | null;
  isSuspended: boolean;
};

export function createAuxiliaryQuantityType(init: Partial<AuxiliaryQuantityType> = {}): AuxiliaryQuantityType {
  return {
    id: EMPTY_GUID,
    itemCategoryId: EMPTY_GUID,
    name: "",
    unitId: EMPTY_GUID,
    sortOrder: 0,
    memo: null,
    isSuspended: false,
    ...init,
  };
}

export type Item = {
  id: string;
  name: string;
  categoryId: string;
  /** 単位の正本。 */
  unitId: string;
  sortOrder: number;
  memo: string | null;
  isSuspended: boolean;
};

export function createItem(init: Partial<Item> = {}): Item {
  return {
    id: EMPTY_GUID,
    name: "",
    categoryId: EMPTY_GUID,
    unitId: EMPTY_GUID,
    sortOrder: 0,
    memo: null,
    isSuspended: false,
    ...init,
  };
}

/** UI に出さないベース規格の名称。判定の正は `isBase`。 */
export const SPEC_BASE_NAME = "__BASE__";
/** usesSpecs ON かつ見える規格 0 件のとき自動作成する名称。 */
export const SPEC_DEFAULT_VISIBLE_NAME = "規格1";

export type Spec = {
  id: string;
  itemId: string;
  name: string;
  purchaseUnitPrice: number;
  salesUnitPrice: number;
  /** 品目あたり 1 件のベース規格。設定・伝票コンボ・帳票に出さない。 */
  isBase: boolean;
  sortOrder: number;
  memo: string | null;
  isSuspended: boolean;
};

export function createSpec(init: Partial<Spec> = {}): Spec {
  return {
    id: EMPTY_GUID,
    itemId: EMPTY_GUID,
    name: "",
    purchaseUnitPrice: 0,
    salesUnitPrice: 0,
    isBase: false,
    sortOrder: 0,
    memo: null,
    isSuspended: false,
    ...init,
  };
}

/** 加算区分（品目区分の子）。 */
export type SurchargeType = {
  id: string;
  itemCategoryId: string;
  name: string;
  surchargeUnitPrice: number;
  sortOrder: number;
  memo: string | null;
  isSuspended: boolean;
};

export function createSurchargeType(init: Partial<SurchargeType> = {}): SurchargeType {
  return {
    id: EMPTY_GUID,
    itemCategoryId: EMPTY_GUID,
    name: "",
    surchargeUnitPrice: 0,
    sortOrder: 0,
    memo: null,
    isSuspended: false,
    ...init,
  };
}

/** 税率区分マスタ。 */
export type TaxCategory = {
  id: string;
  name: string;
  /** ON＝税額 0。消費税率歴代を持たない。 */
  isZeroRate: boolean;
  sortOrder: number;
  isSuspended: boolean;
};

export function createTaxCategory(init: Partial<TaxCategory> = {}): TaxCategory {
  return { id: EMPTY_GUID, name: "", isZeroRate: false, sortOrder: 0, isSuspended: false, ...init };
}

export type ConsumptionTaxRate = {
  id: string;
  taxCategoryId: string;
  ratePercent: Decimal;
  effectiveFrom: DateOnly;
};

export function createConsumptionTaxRate(init: Partial<ConsumptionTaxRate> = {}): ConsumptionTaxRate {
  return {
    id: EMPTY_GUID,
    taxCategoryId: EMPTY_GUID,
    ratePercent: Decimal.ZERO,
    effectiveFrom: DEFAULT_DATE_ONLY,
    ...init,
  };
}

export type RoundingRule = {
  id: string;
  target: RoundingTarget;
  method: RoundingMethod;
  effectiveFrom: DateOnly;
};

export function createRoundingRule(init: Partial<RoundingRule> = {}): RoundingRule {
  return {
    id: EMPTY_GUID,
    target: RoundingTarget.Payable,
    method: RoundingMethod.Floor,
    effectiveFrom: DEFAULT_DATE_ONLY,
    ...init,
  };
}

export type CompanyProfile = {
  id: string;
  organizationName: string;
  /** 郵便番号（例: 890-0001）。 */
  postalCode: string | null;
  address: string | null;
  /** 電話番号（例: 099-000-0000）。 */
  phone: string | null;
  representativeName: string | null;
  hasInvoiceRegistration: boolean;
  /** 適格請求書発行事業者番号（T+数字13桁）。 */
  invoiceRegistrationNumber: string | null;
  invoiceEffectiveFrom: DateOnly | null;
  /** 振込先（請求書に印字）。任意。 */
  bankName: string | null;
  bankBranchName: string | null;
  /** 口座種別（普通／当座など）。 */
  bankAccountType: string | null;
  bankAccountNumber: string | null;
  bankAccountHolder: string | null;
  /** 丸印画像の Storage 上のオブジェクトパス。未登録なら null。 */
  sealImagePath: string | null;
  /** 丸印の印字サイズ（正方形の一辺, mm）。未設定なら既定値を用いる。 */
  sealSizeMm: number | null;
  /** 角印画像の Storage 上のオブジェクトパス。未登録なら null。 */
  squareSealImagePath: string | null;
  /** 角印の印字サイズ（正方形の一辺, mm）。未設定なら既定値を用いる。 */
  squareSealSizeMm: number | null;
  /** 組織ロゴ画像の Storage 上のオブジェクトパス。未登録なら null。 */
  logoImagePath: string | null;
};

export function createCompanyProfile(init: Partial<CompanyProfile> = {}): CompanyProfile {
  return {
    id: EMPTY_GUID,
    organizationName: "",
    postalCode: null,
    address: null,
    phone: null,
    representativeName: null,
    hasInvoiceRegistration: false,
    invoiceRegistrationNumber: null,
    invoiceEffectiveFrom: null,
    bankName: null,
    bankBranchName: null,
    bankAccountType: null,
    bankAccountNumber: null,
    bankAccountHolder: null,
    sealImagePath: null,
    sealSizeMm: null,
    squareSealImagePath: null,
    squareSealSizeMm: null,
    logoImagePath: null,
    ...init,
  };
}

/** 取引先×規格の単価例外歴代。 */
export type UnitPriceException = {
  id: string;
  partnerId: string;
  specId: string;
  effectiveFrom: DateOnly;
  purchaseUnitPrice: number;
  salesUnitPrice: number;
};

export function createUnitPriceException(init: Partial<UnitPriceException> = {}): UnitPriceException {
  return {
    id: EMPTY_GUID,
    partnerId: EMPTY_GUID,
    specId: EMPTY_GUID,
    effectiveFrom: DEFAULT_DATE_ONLY,
    purchaseUnitPrice: 0,
    salesUnitPrice: 0,
    ...init,
  };
}
