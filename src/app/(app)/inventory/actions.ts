// 責務: 在庫画面の Server Action（棚卸の記録・修正・削除と、その読み取り（まとめて棚卸の行の読み直しも）、閾値の保存）。セッション → 入力の検証 → 機能の呼び出し → 画面の読み直し
"use server";

import { z } from "zod";

import { refreshOnOk } from "@/app/(app)/refresh-on-ok";
import { Id } from "@/core/id";
import {
  bulkStocktakeRowView,
  DeleteStocktakeInput,
  deleteStocktake,
  getStocktake,
  getStocktakeBefore,
  listStocktakeRows,
  RecordStocktakesInput,
  recordStocktakes,
  UpdateStocktakeInput,
  updateStocktake,
  type BulkStocktakeRowView,
  type StocktakeBeforeView,
  type StocktakeDetailView,
} from "@/features/inventory";
import { setStockThreshold, StockThresholdInput } from "@/features/masters";
import { handleAction, type ActionResult } from "@/platform/action-result";
import { requireUser } from "@/platform/auth/require-user";

const StocktakeKeyInput = z.object({ itemId: Id, specId: Id, partnerId: Id.nullable() });

// 読み取りは画面を読み直さない。十進数はクラスのまま画面へ渡せないので文字列（末尾の 0 を落とす。欄の初期値になる）にする

export async function getStocktakeBeforeAction(key: unknown): Promise<ActionResult<StocktakeBeforeView>> {
  await requireUser();
  return handleAction(StocktakeKeyInput, key, async (k) => {
    const b = await getStocktakeBefore(k);
    return { quantity: b.quantity.toKey(), aux: b.aux.map((a) => ({ ...a, quantity: a.quantity.toKey() })) };
  });
}

/** まとめて棚卸: 入力のあるキーの行を、絞り込みと関係なく読み直す（隠れた行の棚卸前のため） */
export async function listStocktakeRowsByKeysAction(keys: unknown): Promise<ActionResult<BulkStocktakeRowView[]>> {
  await requireUser();
  return handleAction(z.array(z.object({ specId: Id, partnerId: Id.nullable() })).max(1000), keys, async (k) =>
    (await listStocktakeRows({ categoryId: null, itemId: null, keyword: "", keys: k })).map(bulkStocktakeRowView),
  );
}

export async function getStocktakeAction(id: unknown): Promise<ActionResult<StocktakeDetailView | null>> {
  await requireUser();
  return handleAction(Id, id, async (i) => {
    const d = await getStocktake(i);
    if (!d) return null;
    return {
      id: d.id,
      version: d.version,
      itemName: d.itemName,
      unitName: d.unitName,
      partnerName: d.partnerName,
      specName: d.specName,
      before: d.before.toKey(),
      after: d.after.toKey(),
      aux: d.aux.map((a) => ({
        typeId: a.typeId,
        name: a.name,
        unitName: a.unitName,
        before: a.before.toKey(),
        after: a.after.toKey(),
      })),
    };
  });
}

export async function recordStocktakesAction(
  input: unknown,
): Promise<ActionResult<{ recorded: number; stale: string[] }>> {
  const { userId } = await requireUser();
  return refreshOnOk(await handleAction(RecordStocktakesInput, input, (i) => recordStocktakes(userId, i)));
}

export async function updateStocktakeAction(input: unknown): Promise<ActionResult<void>> {
  const { userId } = await requireUser();
  return refreshOnOk(await handleAction(UpdateStocktakeInput, input, (i) => updateStocktake(userId, i)));
}

export async function deleteStocktakeAction(input: unknown): Promise<ActionResult<void>> {
  const { userId } = await requireUser();
  return refreshOnOk(await handleAction(DeleteStocktakeInput, input, (i) => deleteStocktake(userId, i)));
}

export async function setStockThresholdAction(input: unknown): Promise<ActionResult<void>> {
  const { userId } = await requireUser();
  return refreshOnOk(await handleAction(StockThresholdInput, input, (i) => setStockThreshold(userId, i)));
}
