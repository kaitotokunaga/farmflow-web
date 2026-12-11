// 責務: 収穫の保存（新規・編集）の 1 トランザクション。並びは savePurchase と同じ（版 → 検査 → 金額 → 採番 → 書き込み → スナップショット → 版）。設計 2026-12-07-harvest §4.4
import "server-only";

import { eq, inArray, sql } from "drizzle-orm";

import { NON_TAXABLE_TAX_CATEGORY_ID } from "@/core/tax-categories";
import { getDb, type Db } from "@/platform/db/client";
import { itemCategories, items, partners, purchaseDocuments, specs } from "@/platform/db/schema";
import { BusinessError, notFound } from "@/platform/errors";
import { allocateSequence } from "@/platform/tx/number-sequence";
import { runInTransaction } from "@/platform/tx/run-in-transaction";
import { appendVersion } from "@/platform/tx/version";

import { COMPANY_PARTNER_MISSING, type SaveHarvestInput } from "../rules/harvest-input";
import { DECIMAL_MESSAGE } from "@/core/decimal-text";
import { formatDocumentNumber, needsRenumber, periodOf } from "@/core/document-number";
import { harvestCategoryCond } from "./harvest-forms";
import { guardAllocatedLines } from "./line-allocations";
import { visibleSpec } from "./visible-spec";
import {
  checkAuxiliaries,
  guardFixedLines,
  lockEditablePurchase,
  readAuxiliaryTypes,
  readPurchaseSnapshot,
  readStoredLines,
  replaceLines,
  yenLineAmount,
} from "./save-purchase";

/** 新規の収穫の端数処理は切り捨て。既存は保存済みの端数処理（WinUI HarvestDetailPage） */
const NEW_ROUNDING = "floor";

const orNull = (s: string | null) => (s === null || s.trim() === "" ? null : s);

export async function saveHarvest(
  userId: string,
  input: SaveHarvestInput,
  db: Db = getDb(),
): Promise<{ id: string; version: number; documentNumber: string }> {
  return runInTransaction(db, userId, async (tx) => {
    // 既存で版が無い入力は、どの版とも合わないので競合になる。仕入の ID は見つからない
    const existing = input.id === null ? null : await lockEditablePurchase(tx, input.id, input.version ?? 0, "harvest");
    const { oldLines, keptIds, storedSpecIds, storedTypeIds } = await readStoredLines(tx, input.id, input.lines);
    const oldIds = new Set(oldLines.map((l) => l.id));
    const rounding = existing?.roundingMethod ?? NEW_ROUNDING;

    const [company] = await tx.select({ id: partners.id }).from(partners).where(eq(partners.isSystemCompany, true));
    if (!company) throw new BusinessError("rule_violation", COMPANY_PARTNER_MISSING);

    // 区分の値は入力を信じず DB から引く。対象の区分の見える規格か、保存済みの明細の規格だけ選べる（getHarvestForm と同じ）
    const specRows = await tx
      .select({
        id: specs.id,
        categoryId: itemCategories.id,
        allowsAuxiliaryQuantity: itemCategories.allowsAuxiliaryQuantity,
        selectable: sql<boolean>`(${harvestCategoryCond}) AND NOT ${items.isSuspended} AND NOT ${specs.isSuspended} AND ${visibleSpec}`,
      })
      .from(specs)
      .innerJoin(items, eq(items.id, specs.itemId))
      .innerJoin(itemCategories, eq(itemCategories.id, items.categoryId))
      .where(inArray(specs.id, [...new Set(input.lines.map((l) => l.specId))]));
    const specCategory = new Map(specRows.map((r) => [r.id, r]));
    const auxType = await readAuxiliaryTypes(tx, input.lines);

    const lines = input.lines.map((line) => {
      // 他の伝票の明細 id は見つからない
      if (line.id !== null && !oldIds.has(line.id)) throw notFound();
      const category = specCategory.get(line.specId);
      if (!category || (!category.selectable && !storedSpecIds.has(line.specId))) throw notFound();
      const { quantity, unitPrice } = line;
      if (quantity === null || unitPrice === null) throw new BusinessError("invalid_input", DECIMAL_MESSAGE);
      return {
        id: line.id,
        auxiliaries: checkAuxiliaries(line.auxiliaries, category, auxType, storedTypeIds),
        values: {
          specId: line.specId,
          partnerId: company.id,
          grossQuantity: quantity.toString(),
          quantity: quantity.toString(),
          unitPrice: unitPrice.toString(),
          unitPriceTaxMode: line.unitPriceTaxMode,
          taxCategoryId: NON_TAXABLE_TAX_CATEGORY_ID,
          lineAmount: yenLineAmount(quantity, unitPrice, rounding),
          memo: orNull(line.memo),
        },
      };
    });
    // 収穫の数量は総重量と清算重量の両方
    guardFixedLines(
      oldLines,
      input.lines.map((l) => ({
        id: l.id,
        specId: l.specId,
        partnerId: company.id,
        grossQuantity: l.quantity,
        quantity: l.quantity,
      })),
    );
    await guardAllocatedLines(tx, oldLines, input.lines);

    // 収穫日の年月が番号とずれたら確認なしで付け直す（いまの番号は欠番）
    let documentNumber = existing?.documentNumber;
    if (documentNumber === undefined || needsRenumber(documentNumber, input.purchaseDate)) {
      const sequence = await allocateSequence(tx, "harvest", periodOf(input.purchaseDate));
      documentNumber = formatDocumentNumber("H", input.purchaseDate, sequence);
    }

    const header = {
      documentNumber,
      purchaseDate: input.purchaseDate,
      deliveryDate: input.deliveryDate,
      partnerId: company.id,
      memo: orNull(input.memo),
    };
    let id = input.id;
    if (id === null) {
      const [row] = await tx
        .insert(purchaseDocuments)
        .values({ ...header, kind: "harvest", roundingMethod: rounding })
        .returning({ id: purchaseDocuments.id });
      id = row.id;
    } else {
      await tx.update(purchaseDocuments).set(header).where(eq(purchaseDocuments.id, id));
    }
    await replaceLines(tx, id, keptIds, lines);

    const version = existing?.version ?? 1;
    await appendVersion(
      tx,
      "purchase",
      id,
      version,
      existing ? "updated" : "created",
      await readPurchaseSnapshot(tx, id),
    );
    return { id, version, documentNumber };
  });
}
