// 責務: 請求の印刷内容調整の保存（印刷 B 設計 §4）。ロック → 版の確認 → 検証 → 整える → 同じなら何もしない → 版 → 締め直し（種別 print_layout_updated）
import "server-only";

import { eq, inArray } from "drizzle-orm";

import { getDb, type Db } from "@/platform/db/client";
import { items, partners, settlementUnits } from "@/platform/db/schema";
import { BusinessError, conflict, notFound } from "@/platform/errors";
import { runInTransaction } from "@/platform/tx/run-in-transaction";
import { bumpVersion } from "@/platform/tx/version";

import { layoutLinesOf, layoutViolation, normalizeLayout, sameLayout } from "../rules/print-layout";
import type { SavePrintLayoutInput } from "../rules/settlement-input";
import type { PrintLayout } from "../rules/version-snapshot";

import {
  closeSettlementUnit,
  memberOf,
  parseLayout,
  readPrintContent,
  readSourceDocuments,
} from "./close-settlement-unit";
import { lockSettlementScope } from "./settlement-scope";

/** 表示品目・表示仕入先（null でないもの）が全部あるか */
async function displayTargetsExist(tx: Db, layout: PrintLayout): Promise<boolean> {
  const ids = (pick: (g: PrintLayout["mergeGroups"][number]) => string | null) => [
    ...new Set(layout.mergeGroups.map(pick).filter((id) => id !== null)),
  ];
  const itemIds = ids((g) => g.displayItemId);
  const partnerIds = ids((g) => g.displayPartnerId);
  const found = async (table: typeof items | typeof partners, wanted: string[]) =>
    wanted.length === 0 ||
    (await tx.select({ id: table.id }).from(table).where(inArray(table.id, wanted))).length === wanted.length;
  return (await found(items, itemIds)) && (await found(partners, partnerIds));
}

export async function savePrintLayout(
  userId: string,
  input: SavePrintLayoutInput,
  db: Db = getDb(),
): Promise<{ version: number }> {
  return runInTransaction(db, userId, async (tx) => {
    const scope = await lockSettlementScope(tx, [input.id]);
    const [unit] = await tx.select().from(settlementUnits).where(eq(settlementUnits.id, input.id));
    // 支払には入口が無い（WinUI と同じ）
    if (!unit || unit.voidedAt !== null || unit.side !== "receivable") throw notFound();
    // bumpVersion と同じエラーを、同じ中身で版を上げない分岐の前に出す
    if (unit.version !== input.version) throw conflict();

    const documents = await readSourceDocuments(tx, unit.side, memberOf(unit.side, unit.id));
    const documentIds = documents.map((d) => d.id);
    const lines = layoutLinesOf(documents);
    const saved = parseLayout(unit.printLayout);
    const violation = layoutViolation(input.layout, lines, documentIds, saved);
    if (violation !== null) throw new BusinessError("rule_violation", violation);
    if (!(await displayTargetsExist(tx, input.layout))) throw notFound();

    const layout = normalizeLayout(input.layout, lines, documentIds);
    if (sameLayout(layout, normalizeLayout(saved, lines, documentIds))) {
      return { version: unit.version };
    }
    const printBefore = await readPrintContent(tx, unit.id);
    const version = await bumpVersion(tx, settlementUnits, unit.id, input.version);
    await tx.update(settlementUnits).set({ printLayout: layout }).where(eq(settlementUnits.id, unit.id));
    // 交付済は再交付必要にする（WinUI はしない。F-066 (11)）
    const closed = await closeSettlementUnit(tx, unit.id, "print_layout_updated", { version, scope, printBefore });
    return { version: closed.version };
  });
}
