// 責務: メモリ上の store（読み込み範囲・変更の記録・マスタの Upsert／Find）。WinUI 版 InMemoryAppDataStore（FarmFlow.Infrastructure/Mock/MockDataStore.cs）と、
//       EfAppDataStore（FarmFlow.Infrastructure/Persistence/EfAppDataStore.cs）の業務ルール（UpsertCompany の ID 採番、規格をまとめて書き戻す範囲）
// 注: 清算の UpsertSettlementUnit は EF 版の FK に紐づく伝票の規則（fkLinkedDocumentIds）を写す。
//     伝票・採番・在庫の読み物は MockDataStore.cs の移植（採番と在庫残高だけ本番の差し替え口 allocateSequence／aggregates を持つ）。
import type { AppDataStore } from "../abstractions/app-data-store";
import { DEFAULT_DATE_ONLY, defaultDateTime, toJstMidnight, toYearMonth } from "@/core/date-only";
import { Decimal, formatN1 } from "@/core/decimal";
import { formatPartnerAndSpec } from "../formatting/item-spec-display";
import { needsRenumber } from "../services/document-number-rules";
import * as PartnerActivityService from "../services/partner-activity-service";
import * as SettlementBalanceService from "../services/settlement-balance-service";
import {
  inventoryContribution,
  isDocumentWeightUnconfirmed,
  isLineWeightUnconfirmed,
} from "../services/purchase-weight-service";
import { hidesDisplayName } from "../services/spec-rules";
import { WellKnownTaxCategories } from "../well-known-tax-categories";
import type { LineAuxiliaryQuantity, PurchaseDocument, SalesDocument } from "../entities/documents";
import type {
  InventoryAdjustment,
  SettlementAllocation,
  SettlementEntry,
  SettlementOffsetGeneration,
  SettlementRefundAllocation,
  SettlementUnit,
} from "../entities/inventory-and-settlements";
import { createSettlementUnit, isCashSettled, normalizeTransferDueDate } from "../entities/inventory-and-settlements";
import { createCompanyProfile, createPartner } from "../entities/masters";
import type {
  AuxiliaryQuantityType,
  CompanyProfile,
  ConsumptionTaxRate,
  Item,
  ItemCategory,
  Partner,
  RoundingRule,
  Spec,
  TaxCategory,
  Unit,
  UnitPriceException,
} from "../entities/masters";
import type { StockThreshold } from "../entities/stock-threshold";
import {
  AdjustmentReason,
  CashStatus,
  InventoryAggregationMode,
  InventoryChangeKind,
  PurchaseKind,
  SettlementEntryKind,
  SettlementUnitKind,
  ShippingStatus,
  StockLevelStatus,
  UnitPriceTaxMode,
} from "../enums/domain-enums";
import {
  createAuxiliaryQuantitySummary,
  createInventoryChangeLogEntry,
  createItemInventoryBreakdownLine,
  createItemInventoryCard,
} from "../models/read-models";
import type {
  AuxiliaryQuantitySummary,
  InventoryBalance,
  InventoryChangeLogEntry,
  ItemInventoryCard,
  PartnerActivitySummary,
} from "../models/read-models";
import type { DateOnly, NewId } from "@/core/primitives";
import * as SpecRules from "../services/spec-rules";
import { isNullOrWhiteSpace } from "@/core/strings";
import { EMPTY_GUID, SystemPartners } from "../system-partners";

export type SequenceScope = "P" | "H" | "S" | "INV" | "PAY";

export type StoreOptions = {
  today: DateOnly;
  now: Date;
  newId: NewId;
  /** 本番の採番（number_sequences）。省略時はメモリ版（読み込んだ行の最大 + 1） */
  allocateSequence?: (scope: SequenceScope, period: string) => number;
  /** 清算単位に FK で紐づく伝票の ID（EF 版）。server は DB の生の値を渡し、この store がこの操作での切り離し・削除・
   *  Upsert を重ねる（EF 版は操作の途中で DB を読み直すため）。省略時は空（= メモリ版。重ねもしない） */
  fkLinkedDocumentIds?: (kind: SettlementUnitKind, unitId: string) => readonly string[];
  /** MATVIEW など DB の集計。省略時は inventoryBalances は例外、partnerActivitySummaries はメモリ版 */
  aggregates?: {
    inventoryBalances?: () => readonly InventoryBalance[];
    partnerActivitySummaries?: (store: AppDataStore) => readonly PartnerActivitySummary[];
  };
};

export type StoreTable =
  | "partners"
  | "itemCategories"
  | "items"
  | "specs"
  | "units"
  | "surchargeTypes"
  | "auxiliaryQuantityTypes"
  | "taxCategories"
  | "taxRates"
  | "roundingRules"
  | "unitPriceExceptions"
  | "company"
  | "purchases"
  | "sales"
  | "adjustments"
  | "settlementUnits"
  | "settlements"
  | "allocations"
  | "refundAllocations"
  | "offsetGenerations"
  | "stockThresholds";

export type LoadScope =
  { kind: "all" } | { kind: "ids"; ids: readonly string[] } | { kind: "partner"; partnerIds: readonly string[] };

type Row = { id: string };
type Table = { rows: Map<string, Row>; scope: LoadScope };

/** C# の CloneSettlementUnit（AllocatedCashTotal・Difference は写さない＝0） */
function cloneSettlementUnit(before: SettlementUnit): SettlementUnit {
  return createSettlementUnit({
    ...before,
    allocatedCashTotal: 0,
    difference: 0,
    documentIds: [...before.documentIds],
    printMerges: before.printMerges.map((g) => ({ ...g, members: g.members.map((m) => ({ ...m })) })),
    printLineSpecs: before.printLineSpecs.map((x) => ({ ...x })),
    taxBuckets: before.taxBuckets.map((b) => ({ ...b })),
    lines: before.lines.map((l) => ({ ...l })),
  });
}

const collator = new Intl.Collator("ja-JP");

const isDefaultDateTime = (d: Date): boolean => d.getTime() === defaultDateTime().getTime();

/** C# の OrderBy／ThenBy（文字列は ja-JP、null は先頭、安定） */
function orderBy<T>(source: readonly T[], ...keys: ((x: T) => string | null)[]): T[] {
  return [...source].sort((a, b) => {
    for (const key of keys) {
      const x = key(a);
      const y = key(b);
      const c = x === y ? 0 : x === null ? -1 : y === null ? 1 : collator.compare(x, y);
      if (c !== 0) return c;
    }
    return 0;
  });
}

/** C# の GroupBy（グループは最初に現れた順、中の順は元のまま） */
function groupBy<T>(source: readonly T[], key: (x: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const x of source) {
    const k = key(x);
    const g = m.get(k);
    if (g === undefined) m.set(k, [x]);
    else g.push(x);
  }
  return m;
}

const sumDecimal = (xs: readonly Decimal[]): Decimal => xs.reduce((s, x) => s.add(x), Decimal.ZERO);
const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));
// shortcut: C# は decimal 除算のあと double にする。ここは double 同士の除算なので最下位ビットがずれうる（表示・棒グラフ用）
const ratio = (a: Decimal, b: Decimal): number => Number(a.toString()) / Number(b.toString());
const shareOf = (q: Decimal, totalAbs: Decimal): number => (totalAbs.isZero() ? 0 : ratio(q.abs(), totalAbs));

const resolveStockStatus = (qty: Decimal, max: Decimal, low: Decimal): StockLevelStatus =>
  qty.sign() < 0
    ? StockLevelStatus.Negative
    : max.sign() > 0 && qty.compare(max) > 0
      ? StockLevelStatus.Overstock
      : low.sign() > 0 && qty.compare(low) < 0
        ? StockLevelStatus.Low
        : StockLevelStatus.Normal;

function mergeAuxSummaries(groups: readonly (readonly AuxiliaryQuantitySummary[])[]): AuxiliaryQuantitySummary[] {
  const merged = [...groupBy(groups.flat(), (a) => a.auxiliaryQuantityTypeId).values()].map((g) =>
    createAuxiliaryQuantitySummary({ ...g[0], quantity: sumDecimal(g.map((x) => x.quantity)) }),
  );
  return orderBy(
    merged.filter((a) => !a.quantity.isZero()),
    (a) => a.name,
  );
}

function toAuxDeltas(auxiliaries: readonly LineAuxiliaryQuantity[], sign: 1 | -1): AuxiliaryQuantitySummary[] {
  return orderBy(
    auxiliaries.filter((a) => !a.quantity.isZero()),
    (a) => a.nameSnapshot,
  ).map((a) =>
    createAuxiliaryQuantitySummary({
      auxiliaryQuantityTypeId: a.auxiliaryQuantityTypeId,
      name: a.nameSnapshot,
      quantity: sign === 1 ? a.quantity : a.quantity.neg(),
      unitName: a.unitNameSnapshot,
    }),
  );
}

/** 収穫は仕入先を自社に、税なしに揃える（C# の NormalizeHarvestDocument） */
function normalizeHarvestDocument(document: PurchaseDocument): void {
  document.defaultPartnerId = SystemPartners.CompanyPartnerId;
  document.defaultTaxCategoryId = WellKnownTaxCategories.NonTaxable;
  document.taxAmount = 0;
  document.payableCashStatus = CashStatus.Settled;
  document.invoiceRegistrationConfirmed = false;
  for (const line of document.lines) {
    line.partnerId = SystemPartners.CompanyPartnerId;
    line.taxAmount = 0;
    line.lineTotal = line.lineAmount;
    line.taxCategoryId = WellKnownTaxCategories.NonTaxable;
    line.appliedUnitPriceId = null;
  }
  const sum = (mode: UnitPriceTaxMode) =>
    document.lines.filter((l) => l.unitPriceTaxMode === mode).reduce((s, l) => s + l.lineAmount, 0);
  document.taxExcludedTotal = sum(UnitPriceTaxMode.Exclusive);
  document.taxIncludedTotal = sum(UnitPriceTaxMode.Inclusive);
}

export class InMemoryAppDataStore implements AppDataStore {
  static readonly SweetPotatoCategoryId = "55555555-5555-5555-5555-555555555501";

  readonly today: DateOnly;
  readonly now: Date;
  readonly newId: NewId;
  private readonly options: StoreOptions;
  private readonly tables = new Map<StoreTable, Table>();
  private readonly upserted = new Map<StoreTable, Map<string, Row>>();
  private readonly removed = new Map<StoreTable, string[]>();
  /** C# の `_company = new()`（読み込んだ表に行が無いときの既定） */
  private readonly defaultCompany = createCompanyProfile();

  constructor(options: StoreOptions) {
    this.options = options;
    this.today = options.today;
    this.now = options.now;
    this.newId = options.newId;
  }

  /** 表を読み込む。同じ表を 2 度読み込むと置き換える（行の順は渡した順。C# の List の順に頼る query があるため） */
  load(table: StoreTable, rows: readonly object[], scope: LoadScope): void {
    this.tables.set(table, { rows: new Map((rows as readonly Row[]).map((r) => [r.id, r])), scope });
  }

  /** Upsert／Add された行（表ごとに ID で 1 件、最後の状態の参照）と Remove された ID */
  changes(): {
    upserted: ReadonlyMap<StoreTable, readonly object[]>;
    removed: ReadonlyMap<StoreTable, readonly string[]>;
  } {
    return {
      upserted: new Map([...this.upserted].map(([t, m]) => [t, [...m.values()]])),
      removed: new Map([...this.removed].map(([t, ids]) => [t, [...ids]])),
    };
  }

  /** 記録を空にする（TestCatalog.create の種まきを変更に数えないため） */
  clearChanges(): void {
    this.upserted.clear();
    this.removed.clear();
  }

  // ---- 範囲の確かめ（表ごとにここだけで行う） ----

  private table(name: StoreTable): Table {
    const t = this.tables.get(name);
    if (t === undefined) throw new Error(`store: table "${name}" is not loaded`);
    return t;
  }

  /** 全件を前提にする読み（一覧・未清算の問い合わせなど） */
  private all<T>(name: StoreTable): T[] {
    const t = this.table(name);
    if (t.scope.kind !== "all")
      throw new Error(`store: table "${name}" is loaded with scope "${t.scope.kind}", not "all"`);
    return [...t.rows.values()] as T[];
  }

  /** この store で Remove した ID（無いことが分かっている） */
  private isRemoved(name: StoreTable, id: string): boolean {
    return this.removed.get(name)?.includes(id) === true;
  }

  /** ID で探す。`all` の表と Remove した ID は無ければ null（C# と同じ）、それ以外は範囲外として例外。Upsert した行はどの範囲でも見える */
  private find<T>(name: StoreTable, id: string): T | null {
    const t = this.table(name);
    const row = t.rows.get(id);
    if (row !== undefined) return row as T;
    if (t.scope.kind === "all" || this.isRemoved(name, id)) return null;
    throw new Error(`store: "${id}" is outside the loaded scope of table "${name}"`);
  }

  /** 取引先で絞る問い合わせ。`partner` の表は読み込んだ取引先だけ。行の絞り込みは呼び出し側の述語で必ず行う
   *  （この store で Upsert した読み込み範囲外の取引先の行も rows に入っているため、述語なしでは混ざる） */
  private forPartner<T>(name: StoreTable, partnerId: string, matches: (row: T) => boolean): T[] {
    const t = this.table(name);
    const inScope = t.scope.kind === "all" || (t.scope.kind === "partner" && t.scope.partnerIds.includes(partnerId));
    if (!inScope) throw new Error(`store: partner "${partnerId}" is outside the loaded scope of table "${name}"`);
    return ([...t.rows.values()] as T[]).filter(matches);
  }

  /** ID 群で絞る。`all` 以外は、要求した ID が rows に無ければ範囲外として例外（find と同じ。Remove した ID は飛ばす） */
  private byIds<T>(name: StoreTable, ids: Iterable<string>): T[] {
    const t = this.table(name);
    const set = new Set(ids);
    if (t.scope.kind !== "all") {
      for (const id of set)
        if (!t.rows.has(id) && !this.isRemoved(name, id))
          throw new Error(`store: "${id}" is outside the loaded scope of table "${name}"`);
    }
    return ([...t.rows.values()] as T[]).filter((r) => set.has((r as Row).id));
  }

  // ---- 書き込みと記録 ----

  /** リビジョンを持つ行の保存前の行。`all` 以外の表で読み込んでいない行を、既存（リビジョン 2 以上）として保存したら例外。
   *  新規の行は C# の既定のリビジョン 1（0 以下も新規）。読み込まずに直すと新規扱いになり、リビジョンと作成日時を誤るため */
  private loadedBefore<T extends Row & { revisionNumber: number }>(name: StoreTable, row: T): T | null {
    const t = this.table(name);
    const before = t.rows.get(row.id);
    if (before !== undefined) return before as T;
    if (t.scope.kind !== "all" && row.revisionNumber > 1)
      throw new Error(
        `store: "${row.id}" (revision ${row.revisionNumber}) is not loaded in table "${name}"; load it before saving`,
      );
    return null;
  }

  /** C# の Upsert（同じ ID は置き換え、位置は保つ）に記録を足す */
  private upsert(name: StoreTable, row: Row): void {
    this.table(name).rows.set(row.id, row);
    this.record(name, row);
  }

  private record(name: StoreTable, row: Row): void {
    let m = this.upserted.get(name);
    if (m === undefined) this.upserted.set(name, (m = new Map()));
    m.set(row.id, row);
    const ids = this.removed.get(name);
    if (ids?.includes(row.id)) ids.splice(ids.indexOf(row.id), 1);
  }

  private remove(name: StoreTable, id: string): void {
    const t = this.table(name);
    if (!t.rows.delete(id)) {
      // `all` の表は C# の RemoveAll と同じく何もしない。それ以外は削除の取りこぼしになるので find と同じく例外
      if (t.scope.kind === "all") return;
      throw new Error(`store: "${id}" is outside the loaded scope of table "${name}"`);
    }
    this.upserted.get(name)?.delete(id);
    let ids = this.removed.get(name);
    if (ids === undefined) this.removed.set(name, (ids = []));
    ids.push(id);
  }

  // ---- マスタ ----

  get partners(): readonly Partner[] {
    return this.all("partners");
  }
  get itemCategories(): readonly ItemCategory[] {
    return this.all("itemCategories");
  }
  get specs(): readonly Spec[] {
    return this.all("specs");
  }
  get taxCategories(): readonly TaxCategory[] {
    return this.all("taxCategories");
  }
  get taxRates(): readonly ConsumptionTaxRate[] {
    return this.all("taxRates");
  }
  get roundingRules(): readonly RoundingRule[] {
    return this.all("roundingRules");
  }
  get unitPriceExceptions(): readonly UnitPriceException[] {
    return this.all("unitPriceExceptions");
  }
  get company(): CompanyProfile {
    return this.all<CompanyProfile>("company")[0] ?? this.defaultCompany;
  }

  findPartner(id: string): Partner | null {
    return this.find("partners", id);
  }
  findSpec(id: string): Spec | null {
    return this.find("specs", id);
  }
  findItem(id: string): Item | null {
    return this.find("items", id);
  }
  findItemCategory(id: string): ItemCategory | null {
    return this.find("itemCategories", id);
  }
  findUnit(id: string): Unit | null {
    return this.find("units", id);
  }
  findTaxCategory(id: string): TaxCategory | null {
    return this.find("taxCategories", id);
  }

  upsertPartner(partner: Partner): void {
    this.upsert("partners", partner);
  }
  upsertUnit(unit: Unit): void {
    this.upsert("units", unit);
  }
  upsertItemCategory(category: ItemCategory): void {
    this.upsert("itemCategories", category);
    // EF 版: 区分に属する品目の規格をすべて書き戻す
    for (const item of this.all<Item>("items").filter((i) => i.categoryId === category.id)) this.ensureItemSpecs(item);
  }
  upsertAuxiliaryQuantityType(auxiliaryQuantityType: AuxiliaryQuantityType): void {
    this.upsert("auxiliaryQuantityTypes", auxiliaryQuantityType);
  }
  upsertTaxCategory(taxCategory: TaxCategory): void {
    this.upsert("taxCategories", taxCategory);
  }
  upsertTaxRate(taxRate: ConsumptionTaxRate): void {
    this.upsert("taxRates", taxRate);
  }
  removeTaxRate(id: string): void {
    this.remove("taxRates", id);
  }
  upsertRoundingRule(roundingRule: RoundingRule): void {
    this.upsert("roundingRules", roundingRule);
  }
  upsertUnitPriceException(exception: UnitPriceException): void {
    this.upsert("unitPriceExceptions", exception);
  }
  upsertItem(item: Item): void {
    this.upsert("items", item);
    this.ensureItemSpecs(item);
  }
  upsertSpec(spec: Spec): void {
    this.upsert("specs", spec);
  }
  upsertStockThreshold(threshold: StockThreshold): void {
    this.upsert("stockThresholds", threshold);
  }

  /** ベース規格を必ず 1 つ持つ。UsesSpecs ON かつ見える規格 0 件なら見える規格を 1 件。EF 版と同じく品目の規格をすべて書き戻す */
  private ensureItemSpecs(item: Item): void {
    const category = this.findItemCategory(item.categoryId);
    const specs = this.all<Spec>("specs");
    SpecRules.ensureBaseSpec(item.id, specs, this.newId);
    SpecRules.ensureVisibleSpecIfUsesSpecs(item.id, category?.usesSpecs === true, specs, this.newId);
    for (const spec of specs.filter((s) => s.itemId === item.id)) this.upsert("specs", spec);
  }

  upsertCompany(company: CompanyProfile): void {
    const rows = this.table("company").rows;
    this.syncSystemCompanyPartner(company); // 失敗したら既存の自社行を消さない
    // C# は _company を置き換える（組織は 1 行）
    rows.clear();
    this.upserted.delete("company");
    // EF 版: ID が無ければ採番する
    if (company.id === EMPTY_GUID) company.id = this.newId();
    this.upsert("company", company);
  }

  private syncSystemCompanyPartner(company: CompanyProfile): void {
    let existing = this.findPartner(SystemPartners.CompanyPartnerId);
    if (existing === null) {
      existing = createPartner({
        id: SystemPartners.CompanyPartnerId,
        isSupplier: true,
        isSystemCompany: true,
        createdAt: this.now,
      });
    }
    existing.name = isNullOrWhiteSpace(company.organizationName) ? "自社" : company.organizationName;
    existing.postalCode = company.postalCode;
    existing.address = company.address;
    existing.phone = company.phone;
    existing.isSupplier = true;
    existing.isSystemCompany = true;
    existing.isSuspended = false;
    this.upsert("partners", existing);
  }

  // ---- 集計（DB の MATVIEW を受ける） ----

  getInventoryBalances(): readonly InventoryBalance[] {
    const f = this.options.aggregates?.inventoryBalances;
    if (f === undefined) throw new Error("store: aggregates.inventoryBalances is not provided");
    return f();
  }

  queryPartnerActivitySummaries(): readonly PartnerActivitySummary[] {
    const f = this.options.aggregates?.partnerActivitySummaries;
    return f === undefined ? PartnerActivityService.computeSummariesFromQueries(this) : f(this);
  }

  /** メモリ版と同じく何もしない（Web 版の store は 1 リクエストで捨てる） */
  discardOperationalWorkingSet(): void {}

  // ---- 伝票 ----

  findPurchase(id: string): PurchaseDocument | null {
    return this.find("purchases", id);
  }
  findSales(id: string): SalesDocument | null {
    return this.find("sales", id);
  }
  findAdjustment(id: string): InventoryAdjustment | null {
    return this.find("adjustments", id);
  }

  queryPurchasesByIds(ids: Iterable<string>): readonly PurchaseDocument[] {
    return this.byIds("purchases", ids);
  }
  querySalesByIds(ids: Iterable<string>): readonly SalesDocument[] {
    return this.byIds("sales", ids);
  }
  queryPurchases(
    fromInclusive: DateOnly | null,
    toInclusive: DateOnly | null,
    kind: PurchaseKind | null = null,
  ): readonly PurchaseDocument[] {
    return this.all<PurchaseDocument>("purchases").filter(
      (p) =>
        (kind === null || p.kind === kind) &&
        (fromInclusive === null || p.purchaseDate >= fromInclusive) &&
        (toInclusive === null || p.purchaseDate <= toInclusive),
    );
  }
  queryPurchasesUnsettled(kind: PurchaseKind = PurchaseKind.Purchase): readonly PurchaseDocument[] {
    return this.all<PurchaseDocument>("purchases").filter((p) => p.kind === kind && p.settlementUnitId === null);
  }
  querySales(fromInclusive: DateOnly | null, toInclusive: DateOnly | null): readonly SalesDocument[] {
    return this.all<SalesDocument>("sales").filter(
      (s) =>
        (fromInclusive === null || s.salesDate >= fromInclusive) &&
        (toInclusive === null || s.salesDate <= toInclusive),
    );
  }
  querySalesUnsettled(): readonly SalesDocument[] {
    return this.all<SalesDocument>("sales").filter((s) => s.settlementUnitId === null);
  }
  querySalesUnshipped(): readonly SalesDocument[] {
    return this.all<SalesDocument>("sales").filter((s) => s.shippingStatus === ShippingStatus.Pending);
  }
  queryWeightUnconfirmedPurchaseIds(): readonly string[] {
    return this.all<PurchaseDocument>("purchases")
      .filter((p) => p.kind === PurchaseKind.Purchase && isDocumentWeightUnconfirmed(this, p))
      .map((p) => p.id);
  }
  queryPurchasesForPartner(partnerId: string): readonly PurchaseDocument[] {
    return this.forPartner<PurchaseDocument>(
      "purchases",
      partnerId,
      (p) => p.kind === PurchaseKind.Purchase && p.defaultPartnerId === partnerId,
    );
  }
  queryPurchasesAssignableToPartner(partnerId: string): readonly PurchaseDocument[] {
    return this.forPartner<PurchaseDocument>(
      "purchases",
      partnerId,
      (p) =>
        p.kind === PurchaseKind.Purchase &&
        (p.defaultPartnerId === partnerId || p.lines.some((l) => l.partnerId === partnerId)),
    );
  }
  querySalesForPartner(partnerId: string): readonly SalesDocument[] {
    return this.forPartner<SalesDocument>("sales", partnerId, (s) => s.customerId === partnerId);
  }
  /** 明細の仕入先で絞る。読み込みの取引先は得意先側なので、全件を前提にする */
  querySalesForSourcePartner(partnerId: string): readonly SalesDocument[] {
    return this.all<SalesDocument>("sales").filter((s) => s.lines.some((l) => l.sourcePartnerId === partnerId));
  }
  queryAdjustmentsSince(fromInclusive: Date): readonly InventoryAdjustment[] {
    return this.all<InventoryAdjustment>("adjustments").filter((a) => a.occurredAt >= fromInclusive);
  }
  private queryPurchasesForItem(itemId: string): PurchaseDocument[] {
    return this.all<PurchaseDocument>("purchases").filter((p) =>
      p.lines.some((l) => this.findSpec(l.specId)?.itemId === itemId),
    );
  }
  private querySalesForItem(itemId: string): SalesDocument[] {
    return this.all<SalesDocument>("sales").filter((s) =>
      s.lines.some((l) => this.findSpec(l.specId)?.itemId === itemId),
    );
  }
  private queryAdjustmentsForItem(itemId: string): InventoryAdjustment[] {
    return this.all<InventoryAdjustment>("adjustments").filter((a) => this.findSpec(a.specId)?.itemId === itemId);
  }

  /** 書き込みの共通: 既定の作成日時（C# の `== default` → 既存行の値 → UtcNow）とリビジョン */
  private stampDocument(
    document: { revisionNumber: number; createdAt: Date },
    existing: { revisionNumber: number; createdAt: Date } | null,
    bumpRevision: boolean,
  ): void {
    if (bumpRevision && existing !== null) document.revisionNumber = Math.max(1, existing.revisionNumber) + 1;
    else if (document.revisionNumber <= 0) document.revisionNumber = 1;
    if (isDefaultDateTime(document.createdAt)) document.createdAt = existing?.createdAt ?? this.now;
  }

  /** 編集中の伝票は読み込んでおく前提（EF 版が DB から引くのと同じ）。無ければ新規として扱う */
  upsertPurchase(document: PurchaseDocument, bumpRevision = true, cascadeSettlement = true): void {
    if (document.kind === PurchaseKind.Harvest) normalizeHarvestDocument(document);

    const purchaseAsOf = document.purchaseDate !== DEFAULT_DATE_ONLY ? document.purchaseDate : this.today;
    if (isNullOrWhiteSpace(document.documentNumber) || needsRenumber(document.documentNumber, purchaseAsOf)) {
      document.documentNumber =
        document.kind === PurchaseKind.Harvest
          ? this.nextHarvestDocumentNumber(purchaseAsOf)
          : this.nextPurchaseDocumentNumber(purchaseAsOf);
    }

    const existing = this.loadedBefore("purchases", document);
    this.stampDocument(document, existing, bumpRevision);
    this.upsert("purchases", document);
    if (cascadeSettlement && document.kind === PurchaseKind.Purchase && document.settlementUnitId !== null)
      SettlementBalanceService.autoRevUpForDocumentChange(this, document.settlementUnitId);
  }

  upsertSales(document: SalesDocument, bumpRevision = true, cascadeSettlement = true): void {
    const salesAsOf = document.salesDate !== DEFAULT_DATE_ONLY ? document.salesDate : this.today;
    if (isNullOrWhiteSpace(document.documentNumber) || needsRenumber(document.documentNumber, salesAsOf)) {
      document.documentNumber = this.nextSalesDocumentNumber(salesAsOf);
    }

    const existing = this.loadedBefore("sales", document);
    this.stampDocument(document, existing, bumpRevision);
    this.upsert("sales", document);
    if (cascadeSettlement && document.settlementUnitId !== null)
      SettlementBalanceService.autoRevUpForDocumentChange(this, document.settlementUnitId);
  }

  removePurchase(id: string): void {
    const doc = this.findPurchase(id);
    if (doc === null) return;
    this.detachDocumentFromSettlement(doc.settlementUnitId, id);
    this.remove("purchases", id);
  }

  removeSales(id: string): void {
    const doc = this.findSales(id);
    if (doc === null) return;
    this.detachDocumentFromSettlement(doc.settlementUnitId, id);
    this.remove("sales", id);
  }

  private detachDocumentFromSettlement(settlementUnitId: string | null, documentId: string): void {
    if (settlementUnitId === null) return;
    const unit = this.findSettlementUnit(settlementUnitId);
    if (unit === null) return;
    const i = unit.documentIds.indexOf(documentId);
    if (i >= 0) unit.documentIds.splice(i, 1);
    SettlementBalanceService.autoRevUpForDocumentChange(this, settlementUnitId);
  }

  addAdjustment(adjustment: InventoryAdjustment): void {
    if (isDefaultDateTime(adjustment.createdAt)) adjustment.createdAt = this.now;
    this.upsert("adjustments", adjustment);
  }
  upsertAdjustment(adjustment: InventoryAdjustment): void {
    const existing = (this.table("adjustments").rows.get(adjustment.id) as InventoryAdjustment | undefined) ?? null;
    if (isDefaultDateTime(adjustment.createdAt)) adjustment.createdAt = existing?.createdAt ?? this.now;
    this.upsert("adjustments", adjustment);
  }
  removeAdjustment(id: string): void {
    this.remove("adjustments", id);
  }

  // ---- 採番 ----

  /** 本番の採番（allocateSequence）があればそれ、無ければ読み込んだ行の同じ頭の最大 + 1（メモリ版） */
  private nextNumber(scope: SequenceScope, asOf: DateOnly, existing: () => Iterable<string>): string {
    return `${scope}-${toYearMonth(asOf)}-${String(this.nextSequence(scope, asOf, existing)).padStart(3, "0")}`;
  }

  private nextSequence(scope: SequenceScope, asOf: DateOnly, existing: () => Iterable<string>): number {
    const period = toYearMonth(asOf);
    const head = `${scope}-${period}-`;
    const allocate = this.options.allocateSequence;
    if (allocate !== undefined) return allocate(scope, period);
    let max = 0;
    for (const n of existing()) {
      if (!n.startsWith(head)) continue;
      const tail = n.slice(head.length);
      // C# の int.TryParse（前後の空白と符号を許す）。読めなければ 0
      const v = /^\s*[+-]?\d+\s*$/.test(tail) ? Number.parseInt(tail, 10) : 0;
      if (v > max) max = v;
    }
    return max + 1;
  }

  nextPurchaseDocumentNumber(asOf: DateOnly): string {
    return this.nextNumber("P", asOf, () =>
      this.all<PurchaseDocument>("purchases")
        .filter((p) => p.kind === PurchaseKind.Purchase)
        .map((p) => p.documentNumber),
    );
  }
  nextHarvestDocumentNumber(asOf: DateOnly): string {
    return this.nextNumber("H", asOf, () =>
      this.all<PurchaseDocument>("purchases")
        .filter((p) => p.kind === PurchaseKind.Harvest)
        .map((p) => p.documentNumber),
    );
  }
  nextSalesDocumentNumber(asOf: DateOnly): string {
    return this.nextNumber("S", asOf, () => this.all<SalesDocument>("sales").map((s) => s.documentNumber));
  }
  nextSettlementUnitNumber(kind: SettlementUnitKind, asOf: DateOnly): string {
    const scope = kind === SettlementUnitKind.Receivable ? "INV" : "PAY";
    const sequence = this.nextSequence(scope, asOf, () =>
      this.all<SettlementUnit>("settlementUnits")
        .filter((u) => u.kind === kind)
        .map((u) => u.unitNumber),
    );
    return SettlementBalanceService.formatUnitNumber(kind, asOf, sequence);
  }

  // ---- 在庫の読み物 ----

  private findStockThreshold(itemId: string): StockThreshold | null {
    return this.all<StockThreshold>("stockThresholds").find((x) => x.itemId === itemId && x.specId === null) ?? null;
  }
  private findStockThresholdForSpec(specId: string): StockThreshold | null {
    return this.all<StockThreshold>("stockThresholds").find((x) => x.specId === specId) ?? null;
  }
  private splitInventoryBySupplier(item: Item | null): boolean {
    return item !== null && this.findItemCategory(item.categoryId)?.splitInventoryBySupplier === true;
  }
  /** 在庫を仕入先で分けない品目は仕入先キーを落とす */
  private inventoryPartnerKey(item: Item | null, partnerId: string | null): string | null {
    if (item === null) return partnerId;
    return this.findItemCategory(item.categoryId)?.splitInventoryBySupplier === true ? partnerId : null;
  }

  getItemInventoryCards(): readonly ItemInventoryCard[] {
    return this.getInventoryCards(InventoryAggregationMode.ByItem);
  }

  getInventoryCards(mode: InventoryAggregationMode): readonly ItemInventoryCard[] {
    return mode === InventoryAggregationMode.ByItemSpec
      ? this.buildItemSpecInventoryCards()
      : this.buildItemInventoryCards();
  }

  private buildItemInventoryCards(): ItemInventoryCard[] {
    const list: ItemInventoryCard[] = [];
    for (const group of groupBy(this.getInventoryBalances(), (b) => b.itemId).values()) {
      const item = this.findItem(group[0].itemId);
      if (item === null) continue;
      const category = this.findItemCategory(item.categoryId);

      const qty = sumDecimal(group.map((b) => b.quantity));
      const threshold = this.findStockThreshold(item.id);
      const max = threshold?.maxQuantity ?? Decimal.ZERO;
      const low = threshold?.lowQuantity ?? Decimal.ZERO;
      const unitName = this.findUnit(item.unitId)?.name ?? group.map((b) => b.unitName).find((u) => u !== "") ?? "";
      const splitBySupplier = this.splitInventoryBySupplier(item);

      const totalAbs = qty.isZero() ? Decimal.ZERO : qty.abs();
      const breakdown = orderBy(
        group,
        (b) => b.partnerName,
        (b) => b.specName,
      ).map((b) => {
        const spec = this.findSpec(b.specId);
        const label = splitBySupplier
          ? formatPartnerAndSpec(b.partnerName, spec)
          : isNullOrWhiteSpace(b.specName)
            ? "—"
            : b.specName;
        return createItemInventoryBreakdownLine({
          specId: b.specId,
          partnerId: b.partnerId,
          label,
          specName: b.specName,
          partnerName: b.partnerName,
          quantity: b.quantity,
          unitName: b.unitName,
          shareRatio: clamp01(shareOf(b.quantity, totalAbs)),
          auxiliarySummaries: b.auxiliarySummaries,
        });
      });

      list.push(
        createItemInventoryCard({
          itemId: item.id,
          itemName: item.name,
          categoryId: item.categoryId,
          categoryName: category?.name ?? "",
          unitName,
          quantity: qty,
          auxiliarySummaries: mergeAuxSummaries(group.map((b) => b.auxiliarySummaries)),
          maxQuantity: max,
          lowQuantity: low,
          status: resolveStockStatus(qty, max, low),
          barRatio: max.sign() > 0 ? ratio(qty, max) : 0,
          lowMarkRatio: max.sign() > 0 ? ratio(low, max) : 0,
          breakdown,
        }),
      );
    }
    return orderBy(list, (c) => c.itemName);
  }

  private buildItemSpecInventoryCards(): ItemInventoryCard[] {
    const list: ItemInventoryCard[] = [];
    for (const group of groupBy(this.getInventoryBalances(), (b) => `${b.itemId}|${b.specId}`).values()) {
      const first = group[0];
      const item = this.findItem(first.itemId);
      if (item === null) continue;
      const category = this.findItemCategory(item.categoryId);
      const qty = sumDecimal(group.map((b) => b.quantity));
      const threshold = this.findStockThresholdForSpec(first.specId);
      const max = threshold?.maxQuantity ?? Decimal.ZERO;
      const low = threshold?.lowQuantity ?? Decimal.ZERO;
      const unitName = this.findUnit(item.unitId)?.name ?? first.unitName;

      const totalAbs = qty.isZero() ? Decimal.ZERO : qty.abs();
      const breakdown = !this.splitInventoryBySupplier(item)
        ? []
        : orderBy(group, (b) => b.partnerName).map((b) =>
            createItemInventoryBreakdownLine({
              specId: b.specId,
              partnerId: b.partnerId,
              label: b.partnerName ?? "（仕入先なし）",
              specName: b.specName,
              partnerName: b.partnerName,
              quantity: b.quantity,
              unitName: b.unitName,
              shareRatio: clamp01(shareOf(b.quantity, totalAbs)),
              auxiliarySummaries: b.auxiliarySummaries,
            }),
          );

      list.push(
        createItemInventoryCard({
          itemId: item.id,
          specId: first.specId,
          itemName: item.name,
          specName: first.specName,
          categoryId: item.categoryId,
          categoryName: category?.name ?? "",
          unitName,
          quantity: qty,
          auxiliarySummaries: mergeAuxSummaries(group.map((b) => b.auxiliarySummaries)),
          maxQuantity: max,
          lowQuantity: low,
          status: resolveStockStatus(qty, max, low),
          barRatio: max.sign() > 0 ? ratio(qty, max) : 0,
          lowMarkRatio: max.sign() > 0 ? ratio(low, max) : 0,
          breakdown,
        }),
      );
    }
    return orderBy(
      list,
      (c) => c.itemName,
      (c) => c.specName,
    );
  }

  getInventoryChangeLogs(itemId: string): readonly InventoryChangeLogEntry[] {
    const list: InventoryChangeLogEntry[] = [];
    const item = this.findItem(itemId);
    const unit = this.findUnit(item?.unitId ?? EMPTY_GUID);
    const category = item === null ? null : this.findItemCategory(item.categoryId);
    const partnerOf = (partnerId: string | null) => {
      const key = this.inventoryPartnerKey(item, partnerId);
      return { id: key, name: key === null ? null : (this.findPartner(key)?.name ?? null) };
    };

    for (const doc of this.queryPurchasesForItem(itemId)) {
      for (const line of doc.lines) {
        const spec = this.findSpec(line.specId);
        if (spec === null || spec.itemId !== itemId) continue;
        const partner = partnerOf(line.partnerId);
        const weightUnconfirmed = isLineWeightUnconfirmed(line, category);
        list.push(
          createInventoryChangeLogEntry({
            occurredAt: toJstMidnight(doc.purchaseDate),
            registeredAt: doc.createdAt,
            kind: InventoryChangeKind.Purchase,
            itemId,
            specId: spec.id,
            specName: hidesDisplayName(spec) ? "" : spec.name,
            partnerId: partner.id,
            partnerName: partner.name,
            quantityDelta: inventoryContribution(line),
            unitName: unit?.name ?? "",
            auxiliaryDeltas: toAuxDeltas(line.auxiliaries, 1),
            summary: weightUnconfirmed ? `${doc.documentNumber}（重量未確定）` : doc.documentNumber,
            memo: line.memo,
            documentId: doc.id,
          }),
        );
      }
    }

    for (const doc of this.querySalesForItem(itemId)) {
      for (const line of doc.lines) {
        const spec = this.findSpec(line.specId);
        if (spec === null || spec.itemId !== itemId) continue;
        const partner = partnerOf(line.sourcePartnerId);
        list.push(
          createInventoryChangeLogEntry({
            occurredAt: toJstMidnight(doc.salesDate),
            registeredAt: doc.createdAt,
            kind: InventoryChangeKind.Sales,
            itemId,
            specId: spec.id,
            specName: hidesDisplayName(spec) ? "" : spec.name,
            partnerId: partner.id,
            partnerName: partner.name,
            customerId: doc.customerId,
            customerName: this.findPartner(doc.customerId)?.name ?? null,
            quantityDelta: line.quantity.neg(),
            unitName: unit?.name ?? "",
            auxiliaryDeltas: toAuxDeltas(line.auxiliaries, -1),
            summary: doc.documentNumber,
            memo: line.memo,
            documentId: doc.id,
          }),
        );
      }
    }

    for (const adj of this.queryAdjustmentsForItem(itemId)) {
      const spec = this.findSpec(adj.specId);
      if (spec === null || spec.itemId !== itemId) continue;
      const partner = partnerOf(adj.partnerId);
      const reason =
        adj.reason === AdjustmentReason.Stocktake
          ? "棚卸"
          : adj.reason === AdjustmentReason.Discard
            ? "破棄"
            : adj.reason === AdjustmentReason.WeightChange
              ? "重量変化"
              : "その他";
      list.push(
        createInventoryChangeLogEntry({
          occurredAt: adj.occurredAt,
          registeredAt: isDefaultDateTime(adj.createdAt) ? adj.occurredAt : adj.createdAt,
          kind: InventoryChangeKind.Stocktake,
          itemId,
          specId: spec.id,
          specName: hidesDisplayName(spec) ? "" : spec.name,
          partnerId: partner.id,
          partnerName: partner.name,
          quantityDelta: adj.quantityDelta,
          unitName: unit?.name ?? "",
          auxiliaryDeltas: orderBy(
            adj.auxiliaries.filter((a) => !a.quantityDelta.isZero()),
            (a) => a.nameSnapshot,
          ).map((a) =>
            createAuxiliaryQuantitySummary({
              auxiliaryQuantityTypeId: a.auxiliaryQuantityTypeId,
              name: a.nameSnapshot,
              quantity: a.quantityDelta,
              unitName: a.unitNameSnapshot,
            }),
          ),
          summary: `${reason}（${formatN1(adj.quantityBefore)}→${formatN1(adj.quantityAfter)}）`,
          memo: adj.memo,
          documentId: null,
          adjustmentId: adj.id,
          quantityBefore: adj.quantityBefore,
          quantityAfter: adj.quantityAfter,
          adjustmentReason: adj.reason,
        }),
      );
    }

    return list.sort(
      (a, b) => b.occurredAt.getTime() - a.occurredAt.getTime() || b.registeredAt.getTime() - a.registeredAt.getTime(),
    );
  }

  // ---- 清算 ----

  get settlementUnits(): readonly SettlementUnit[] {
    return this.all("settlementUnits");
  }
  get settlements(): readonly SettlementEntry[] {
    return this.all("settlements");
  }
  get allocations(): readonly SettlementAllocation[] {
    return this.all("allocations");
  }
  get refundAllocations(): readonly SettlementRefundAllocation[] {
    return this.all("refundAllocations");
  }
  get offsetGenerations(): readonly SettlementOffsetGeneration[] {
    return this.all("offsetGenerations");
  }
  querySettlementUnitsByIds(ids: Iterable<string>): readonly SettlementUnit[] {
    return this.byIds("settlementUnits", ids);
  }
  querySettlementUnits(
    kind: SettlementUnitKind,
    fromInclusive: DateOnly | null,
    toInclusive: DateOnly | null,
  ): readonly SettlementUnit[] {
    return this.all<SettlementUnit>("settlementUnits").filter(
      (u) =>
        u.kind === kind &&
        (fromInclusive === null || u.issueDate >= fromInclusive) &&
        (toInclusive === null || u.issueDate <= toInclusive),
    );
  }
  querySettlementUnitsOpen(kind: SettlementUnitKind): readonly SettlementUnit[] {
    return this.all<SettlementUnit>("settlementUnits").filter((u) => u.kind === kind && !isCashSettled(u));
  }
  querySettlementUnitsForPartner(partnerId: string): readonly SettlementUnit[] {
    return this.forPartner<SettlementUnit>("settlementUnits", partnerId, (u) => u.partnerId === partnerId);
  }
  querySettlementsForUnit(unitId: string): readonly SettlementEntry[] {
    return this.all<SettlementEntry>("settlements").filter((e) => SettlementBalanceService.touchesUnit(e, unitId));
  }
  querySettlementsForPartner(partnerId: string): readonly SettlementEntry[] {
    return this.forPartner<SettlementEntry>("settlements", partnerId, (e) =>
      this.matchesSettlementPartner(e, partnerId),
    );
  }
  querySettlementsSince(fromInclusive: DateOnly): readonly SettlementEntry[] {
    return this.all<SettlementEntry>("settlements").filter((e) => e.entryDate >= fromInclusive);
  }
  queryCashEntriesForPartner(partnerId: string, kind: SettlementEntryKind): readonly SettlementEntry[] {
    return this.forPartner<SettlementEntry>(
      "settlements",
      partnerId,
      (e) => e.kind === kind && e.primaryPartnerId === partnerId,
    );
  }
  queryRefundCashEntries(): readonly SettlementEntry[] {
    return this.all<SettlementEntry>("settlements").filter(
      (e) => (e.kind === SettlementEntryKind.Receipt || e.kind === SettlementEntryKind.Disbursement) && e.amount < 0,
    );
  }
  queryAllocationsForUnit(unitId: string): readonly SettlementAllocation[] {
    return this.all<SettlementAllocation>("allocations").filter(
      (a) => a.receivableUnitId === unitId || a.payableUnitId === unitId,
    );
  }
  queryAllocationsForEntry(entryId: string): readonly SettlementAllocation[] {
    return this.all<SettlementAllocation>("allocations").filter((a) => a.entryId === entryId);
  }
  queryAllocationsNeedingDateBackfill(): readonly SettlementAllocation[] {
    return this.all<SettlementAllocation>("allocations").filter((a) => a.allocationDate === DEFAULT_DATE_ONLY);
  }
  queryRefundAllocationsForSource(sourceEntryId: string): readonly SettlementRefundAllocation[] {
    return this.all<SettlementRefundAllocation>("refundAllocations").filter((a) => a.sourceEntryId === sourceEntryId);
  }
  queryRefundAllocationsForRefund(refundEntryId: string): readonly SettlementRefundAllocation[] {
    return this.all<SettlementRefundAllocation>("refundAllocations").filter((a) => a.refundEntryId === refundEntryId);
  }
  queryOffsetGenerationsForEntry(entryId: string): readonly SettlementOffsetGeneration[] {
    return this.all<SettlementOffsetGeneration>("offsetGenerations").filter((g) => g.entryId === entryId);
  }

  private matchesSettlementPartner(entry: SettlementEntry, partnerId: string): boolean {
    if (entry.primaryPartnerId === partnerId) return true;
    if (entry.receivableUnitId !== null && this.findSettlementUnit(entry.receivableUnitId)?.partnerId === partnerId)
      return true;
    if (entry.payableUnitId !== null && this.findSettlementUnit(entry.payableUnitId)?.partnerId === partnerId)
      return true;
    return false;
  }

  findSettlementUnit(id: string): SettlementUnit | null {
    return this.find("settlementUnits", id);
  }
  findSettlement(id: string): SettlementEntry | null {
    return this.find("settlements", id);
  }

  /** EF 版: FK に紐づく伝票（fkLinkedDocumentIds）を、リビジョンが上がる保存なら前の状態の複製へ（外した伝票として切り離す）、
   *  そうでなければ unit.documentIds へ足す。再計算はそのあと（メモリ版の採番・既定の発行日も行う） */
  upsertSettlementUnit(unit: SettlementUnit, recalculate = true): void {
    const before = this.loadedBefore("settlementUnits", unit);
    const beforeClone = before === null ? null : cloneSettlementUnit(before);
    const fkLinked = this.fkLinkedDocumentIds(unit.kind, unit.id);
    if (fkLinked.length > 0) {
      if (beforeClone !== null && unit.revisionNumber > Math.max(0, beforeClone.revisionNumber)) {
        beforeClone.documentIds = [...new Set([...beforeClone.documentIds, ...fkLinked])];
      } else {
        const known = new Set(unit.documentIds);
        for (const docId of fkLinked) {
          if (known.has(docId)) continue;
          known.add(docId);
          unit.documentIds.push(docId);
        }
      }
    }

    if (unit.issueDate === DEFAULT_DATE_ONLY) unit.issueDate = this.today;
    normalizeTransferDueDate(unit, this.today);
    if (isNullOrWhiteSpace(unit.unitNumber) || needsRenumber(unit.unitNumber, unit.issueDate))
      unit.unitNumber = this.nextSettlementUnitNumber(unit.kind, unit.issueDate);

    this.upsert("settlementUnits", unit);
    if (recalculate) SettlementBalanceService.recalculateAffectedByUnit(this, beforeClone, unit);
  }

  /** EF 版の QueryFkLinkedDocumentIds（支払は Kind = Purchase の仕入、請求は販売）。DB の生の値に、この store での変更を重ねる:
   *  読み込んだ伝票で別の単位を指すもの・Remove したものは落とし、Upsert した伝票でこの単位を指すものを足す */
  private fkLinkedDocumentIds(kind: SettlementUnitKind, unitId: string): string[] {
    const raw = this.options.fkLinkedDocumentIds;
    if (raw === undefined) return [];
    const payable = kind === SettlementUnitKind.Payable;
    const name: StoreTable = payable ? "purchases" : "sales";
    const links = (d: PurchaseDocument | SalesDocument) =>
      d.settlementUnitId === unitId && (!payable || (d as PurchaseDocument).kind === PurchaseKind.Purchase);
    const rows = this.tables.get(name)?.rows as Map<string, PurchaseDocument | SalesDocument> | undefined;
    const ids = raw(kind, unitId).filter((id) => {
      if (this.isRemoved(name, id)) return false;
      const d = rows?.get(id);
      return d === undefined || links(d);
    });
    for (const d of (this.upserted.get(name)?.values() ?? []) as Iterable<PurchaseDocument | SalesDocument>)
      if (links(d) && !ids.includes(d.id)) ids.push(d.id);
    return ids;
  }

  /** 行を消す前に voidUnit（相殺・繰越の取消、伝票の切り離し）。DB で void にするのは server */
  removeSettlementUnit(id: string): void {
    const unit = this.findSettlementUnit(id);
    if (unit === null) return;
    SettlementBalanceService.voidUnit(this, unit);
    this.remove("settlementUnits", id);
  }

  upsertSettlement(entry: SettlementEntry, recalculate = true): void {
    if (isDefaultDateTime(entry.createdAt)) entry.createdAt = this.now;
    const before = (this.table("settlements").rows.get(entry.id) as SettlementEntry | undefined) ?? null;
    this.upsert("settlements", entry);
    if (entry.kind === SettlementEntryKind.Offset) SettlementBalanceService.ensureOffsetGeneration(this, entry);
    if (recalculate) SettlementBalanceService.recalculateAffected(this, before, entry);
  }

  /** 取引は消さずに取り消す（C# と同じ。clearStatuses は C# でも使っていない） */
  removeSettlement(id: string): void {
    SettlementBalanceService.cancelEntry(this, id);
  }

  upsertAllocation(allocation: SettlementAllocation): void {
    if (isDefaultDateTime(allocation.createdAt)) allocation.createdAt = this.now;
    this.upsert("allocations", allocation);
  }
  upsertRefundAllocation(allocation: SettlementRefundAllocation): void {
    if (isDefaultDateTime(allocation.createdAt)) allocation.createdAt = this.now;
    this.upsert("refundAllocations", allocation);
  }
  upsertOffsetGeneration(generation: SettlementOffsetGeneration): void {
    this.upsert("offsetGenerations", generation);
  }
}
