// 責務: 請求／支払の版の header と、最新の版の写し（設計 §3.9）。締め直さずに版を足す道（削除・相手の締め直し）と締め直しが使う
import "server-only";

import { desc, eq } from "drizzle-orm";

import type { Db } from "@/platform/db/client";
import { settlementUnitVersions, settlementUnits } from "@/platform/db/schema";
import { notFound } from "@/platform/errors";

import { settlementVersionSnapshot, type SettlementVersionSnapshot } from "../rules/version-snapshot";

type UnitRow = typeof settlementUnits.$inferSelect;

/** 版の header（今の行から） */
export const headerOf = (u: UnitRow): SettlementVersionSnapshot["header"] => ({
  unitNumber: u.unitNumber,
  side: u.side,
  partnerId: u.partnerId,
  name: u.name,
  issueDate: u.issueDate,
  transferDueDate: u.transferDueDate,
  sealChoice: u.sealChoice,
  deliveryStatus: u.deliveryStatus,
  memo: u.memo,
  internalMemo: u.internalMemo,
});

/** 最新の版の snapshot を写し、header だけ今の行で差し替える（削除・相手の締め直し。WinUI の取消も締め直さず最新の金額を写す） */
export async function copyLatestSnapshot(tx: Db, unit: UnitRow): Promise<SettlementVersionSnapshot> {
  const [latest] = await tx
    .select({ snapshot: settlementUnitVersions.snapshot })
    .from(settlementUnitVersions)
    .where(eq(settlementUnitVersions.unitId, unit.id))
    .orderBy(desc(settlementUnitVersions.version))
    .limit(1);
  if (!latest) throw notFound();
  return settlementVersionSnapshot.parse({ ...(latest.snapshot as object), header: headerOf(unit) });
}
