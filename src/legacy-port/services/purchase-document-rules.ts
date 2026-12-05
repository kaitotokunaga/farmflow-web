// 責務: 仕入取引の区分スコープ判定。WinUI 版 PurchaseDocumentRules（FarmFlow.Domain/Services/PurchaseDocumentRules.cs）
import type { AppDataStore } from "../abstractions/app-data-store";
import type { PurchaseDocument, PurchaseLine } from "../entities/documents";
import { EMPTY_GUID } from "../system-partners";

function lineCategoryId(store: AppDataStore, line: PurchaseLine): string | null {
  const spec = store.findSpec(line.specId);
  if (spec === null) return null;
  return store.findItem(spec.itemId)?.categoryId ?? null;
}

/** 明細のいずれかが当該区分に属するか。categoryId が EMPTY_GUID のときは true。 */
export function containsCategory(store: AppDataStore, document: PurchaseDocument, categoryId: string): boolean {
  if (categoryId === EMPTY_GUID) return true;
  return document.lines.some((line) => lineCategoryId(store, line) === categoryId);
}

/** 選択区分のいずれかと明細が重なるか。categoryIds が null なら true、空なら false。 */
export function matchesAnyCategory(
  store: AppDataStore,
  document: PurchaseDocument,
  categoryIds: readonly string[] | null,
): boolean {
  if (categoryIds === null) return true;
  return categoryIds.some((id) => containsCategory(store, document, id));
}

/** 先頭明細から区分 ID を解決する。解決できなければ null。 */
export function resolvePrimaryCategoryId(store: AppDataStore, document: PurchaseDocument): string | null {
  for (const line of document.lines) {
    const id = lineCategoryId(store, line);
    if (id !== null) return id;
  }
  return null;
}
