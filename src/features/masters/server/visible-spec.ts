// 責務: 区分が規格を使う品目に「規格1」を足す（WinUI 版 EnsureVisibleSpecIfUsesSpecs）。品目・区分の保存から呼ぶ
import "server-only";

import { inArray } from "drizzle-orm";

import type { Db } from "@/platform/db/client";
import { priceRevisionLines, specs } from "@/platform/db/schema";

import { planVisibleSpec } from "../rules/spec-rules";

/** 品目 id ごとに今の規格を読み、見える規格が 0 件のものへ「規格1」を入れる。単価（改定の中身）はベースから写す */
export async function ensureVisibleSpecs(tx: Db, itemIds: string[], usesSpecs: boolean): Promise<void> {
  if (!usesSpecs || itemIds.length === 0) return;
  const rows = await tx.select().from(specs).where(inArray(specs.itemId, itemIds));
  const baseIds = rows.filter((s) => s.isBase).map((s) => s.id);
  const baseLines =
    baseIds.length > 0
      ? await tx.select().from(priceRevisionLines).where(inArray(priceRevisionLines.specId, baseIds))
      : [];
  const linesBySpec = Map.groupBy(baseLines, (l) => l.specId);
  for (const itemId of itemIds) {
    const own = rows.filter((s) => s.itemId === itemId);
    const plan = planVisibleSpec(own, usesSpecs);
    if (!plan) continue;
    const [created] = await tx
      .insert(specs)
      .values({ itemId, ...plan })
      .returning({ id: specs.id });
    const base = own.find((s) => s.isBase);
    const lines = base ? (linesBySpec.get(base.id) ?? []) : [];
    if (lines.length > 0)
      await tx.insert(priceRevisionLines).values(
        lines.map((l) => ({
          revisionId: l.revisionId,
          specId: created.id,
          purchaseUnitPrice: l.purchaseUnitPrice,
          salesUnitPrice: l.salesUnitPrice,
        })),
      );
  }
}
