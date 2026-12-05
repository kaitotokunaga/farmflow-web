// 責務: 区分が規格を使う品目に「規格1」を足す（WinUI 版 EnsureVisibleSpecIfUsesSpecs）。品目・区分の保存から呼ぶ
import "server-only";

import { inArray } from "drizzle-orm";

import type { Db } from "@/platform/db/client";
import { specs } from "@/platform/db/schema";

import { planVisibleSpec } from "../rules/spec-rules";

/** 品目 id ごとに今の規格を読み、見える規格が 0 件のものへ「規格1」を入れる。単価はベースから */
export async function ensureVisibleSpecs(tx: Db, itemIds: string[], usesSpecs: boolean): Promise<void> {
  if (!usesSpecs || itemIds.length === 0) return;
  const rows = await tx.select().from(specs).where(inArray(specs.itemId, itemIds));
  for (const itemId of itemIds) {
    const own = rows.filter((s) => s.itemId === itemId);
    const base = own.find((s) => s.isBase) ?? { purchaseUnitPrice: 0, salesUnitPrice: 0 };
    const plan = planVisibleSpec(own, base, usesSpecs);
    if (plan) await tx.insert(specs).values({ itemId, ...plan });
  }
}
