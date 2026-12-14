// 責務: 請求／支払の版のスナップショット（設計 §4.4.1・§6.4）を、代表データで copy* の後に作って確かめる（ロールバックで後片付け）
import { sql } from "drizzle-orm";
import { expect, test } from "vitest";

import {
  settlementVersionSnapshot,
  type SettlementVersionSnapshot,
} from "@/features/settlements/rules/version-snapshot";
import { build } from "@/legacy-port/services/settlement-print-assembler";
import type { Db } from "@/platform/db/client";
import { withRollback } from "@/testing/with-rollback";

import { copyDocuments } from "../copy-documents";
import { copyMasters } from "../copy-masters";
import { copyNumbering } from "../copy-numbering";
import { copySettlements } from "../copy-settlements";
import { insertLegacySample, LegacySampleIds as I, truncatePublic } from "../fixtures/legacy-sample";
import { assembleSettlementVersions, buildSettlementVersions, toSnapshotLine } from "./build-settlement-versions";
import { loadLegacyStore } from "./load-legacy-store";

const TODAY = "2026-12-31";

async function prepare(db: Db) {
  await truncatePublic(db);
  await insertLegacySample(db);
  await copyMasters(db);
  await copySettlements(db);
  await copyDocuments(db);
  await copyNumbering(db);
}

type VersionRow = { unit_id: string; version: number; change: string; migrated: boolean; snapshot: unknown };

async function versions(db: Db): Promise<Map<string, VersionRow>> {
  const rows = await db.execute<VersionRow>(
    sql`SELECT unit_id, version, change::text AS change, migrated, snapshot FROM settlement_unit_versions`,
  );
  return new Map(rows.map((r) => [`${r.unit_id}#${r.version}`, r]));
}

const snap = (v: VersionRow | undefined) => settlementVersionSnapshot.parse(v?.snapshot) as SettlementVersionSnapshot;

test("版はリビジョンごとに 1 行。全部 zod を通り、migrated で change は旧の規則", async () => {
  await withRollback(async (db) => {
    await prepare(db);
    await buildSettlementVersions(db, await loadLegacyStore(db, TODAY));

    const [{ n }] = await db.execute<{ n: number }>(
      sql`SELECT count(*)::int AS n FROM legacy.settlement_unit_revisions`,
    );
    const all = await versions(db);
    expect(all.size).toBe(n);
    for (const v of all.values()) {
      expect(v.migrated).toBe(true);
      expect(settlementVersionSnapshot.safeParse(v.snapshot).success).toBe(true);
    }
    expect(all.get(`${I.invoice}#1`)?.change).toBe("created");
    expect(all.get(`${I.invoice}#2`)?.change).toBe("updated");
  });
});

test("最新の版: 税バケットの合計が tax_total・clearing_amount と一致し、lines は legacy-port の build と同じ", async () => {
  await withRollback(async (db) => {
    await prepare(db);
    const store = await loadLegacyStore(db, TODAY);
    await buildSettlementVersions(db, store);
    const all = await versions(db);

    const units = await db.execute<{ id: string; version: number; tax_total: number; clearing_amount: number }>(
      sql`SELECT id, version, tax_total, clearing_amount FROM settlement_units WHERE voided_at IS NULL`,
    );
    for (const u of units) {
      const s = snap(all.get(`${u.id}#${u.version}`));
      expect(s.taxBuckets.reduce((a, b) => a + b.taxAmount, 0)).toBe(u.tax_total);
      expect(s.taxBuckets.reduce((a, b) => a + b.taxIncluded, 0)).toBe(u.clearing_amount);

      const unit = store.findSettlementUnit(u.id);
      if (unit === null) throw new Error(`store に無い: ${u.id}`);
      const printed = build(store, unit, unit.issueDate);
      expect(s.lines).toEqual(printed.lines.map(toSnapshotLine));
      expect(s.adjustments).toEqual(printed.adjustmentLines.map(toSnapshotLine));
    }
  });
});

test("消えた明細を指すマージのメンバーは printLayout と lines に出ない（Review Focus 4）", async () => {
  await withRollback(async (db) => {
    await prepare(db);
    await buildSettlementVersions(db, await loadLegacyStore(db, TODAY));
    const s = snap((await versions(db)).get(`${I.payable}#2`));

    const members = s.printLayout?.mergeGroups.flatMap((g) => g.members.map((m) => m.lineId));
    expect(members).toEqual([I.purchaseLine1]);
    // マージの行は今ある明細 1（10kg）だけを数える。旧の明細（8kg）は足さない
    const merged = s.lines?.filter((l) => l.kind === "merge");
    expect(merged?.map((l) => [l.quantity, l.amountExcludingTax])).toEqual([["10.0000", 1000]]);
  });
});

test("古い版は、その版が参照する伝票のリビジョンで組み立てる", async () => {
  await withRollback(async (db) => {
    await prepare(db);
    await buildSettlementVersions(db, await loadLegacyStore(db, TODAY));
    const s = snap((await versions(db)).get(`${I.payable}#1`));

    expect(s.documents?.map((d) => d.amountExcludingTax)).toEqual([800]);
    expect(s.lines?.map((l) => l.quantity)).toEqual(["8.0000"]);
    expect(s.printLayout).toEqual({ mergeGroups: [], lineSpecs: [] });
  });
});

test("税バケットの無い古い版は header・amounts・taxBuckets だけにする（§6.4）", async () => {
  await withRollback(async (db) => {
    await prepare(db);
    await db.execute(sql`DELETE FROM legacy.settlement_unit_tax_buckets WHERE id = ${I.invoiceRev1Bucket}`);
    await buildSettlementVersions(db, await loadLegacyStore(db, TODAY));
    const s = snap((await versions(db)).get(`${I.invoice}#1`));

    expect(Object.keys(s).sort()).toEqual(["amounts", "format", "header", "taxBuckets"]);
    expect(s.taxBuckets).toEqual([]);
    expect(s.amounts.taxTotal).toBe(129);
  });
});

test("同じ入力で 2 回作ると snapshot が同じ", async () => {
  await withRollback(async (db) => {
    await prepare(db);
    const first = await assembleSettlementVersions(db, await loadLegacyStore(db, TODAY));
    const second = await assembleSettlementVersions(db, await loadLegacyStore(db, TODAY));
    expect(second).toEqual(first);
    expect(JSON.stringify(second.map((r) => r.snapshot))).toBe(JSON.stringify(first.map((r) => r.snapshot)));
  });
});

/** 帳票の行の既定（fixture から手で出した値だけを上書きして使う） */
const printLine = {
  kind: "line",
  documentNumber: null,
  date: null,
  deliveryDate: null,
  name: "",
  supplierName: null,
  signLabel: null,
  quantity: "0.0000",
  unitName: "個",
  unitPrice: "0.0000",
  unitPriceTaxMode: "exclusive",
  amountExcludingTax: 0,
  contribution: 0,
  taxRatePercent: "10.00",
  taxCategoryName: "標準税率",
  taxAmount: 0,
  memo: null,
  auxiliaries: [],
  amountUnconfirmed: false,
};

test("請求の版を fixture から手で出した値で確かめる（加算込みの単価・仕入先・税率・符号・enum）", async () => {
  await withRollback(async (db) => {
    await prepare(db);
    // 仕入先の表示を確かめるため、加算ありの明細に仕入先を付ける
    await db.execute(
      sql`UPDATE legacy.sales_lines SET source_partner_id = ${I.partnerSupplier} WHERE id = ${I.salesLineSurcharge}`,
    );
    await buildSettlementVersions(db, await loadLegacyStore(db, TODAY));
    const all = await versions(db);
    const latest = snap(all.get(`${I.invoice}#2`));
    const first = snap(all.get(`${I.invoice}#1`));

    expect(latest.header).toEqual({
      unitNumber: "INV-202612-001",
      side: "receivable",
      partnerId: I.partnerCustomer,
      name: "12 月分",
      issueDate: "2026-12-10",
      transferDueDate: "2026-12-31",
      sealChoice: "square",
      deliveryStatus: "delivered",
      memo: "メモ",
      internalMemo: "内部",
    });
    // 繰越の元なので繰越は −100。対象額 = 1309 − 300 − 100（旧の列は 0・1009 で、ずれは Task 9 の照合で出る）
    expect(latest.amounts).toEqual({
      documentsTotal: 1290,
      adjustmentsTotal: -100,
      taxTotal: 119,
      clearingAmount: 1309,
      offsetAmount: 300,
      carryoverAmount: -100,
      targetAmount: 909,
      amountUnconfirmed: false,
    });
    // 2 明細をまとめたマージ行: 数量 3 + 2、金額 690 + 600、単価 = 1290 ÷ 5。仕入先は先頭のメンバーの仕入先
    expect(latest.lines).toEqual([
      {
        ...printLine,
        kind: "merge",
        date: "2026-12-05",
        name: "箱：標準",
        supplierName: "仕入先",
        quantity: "5.0000",
        unitPrice: "258.0000",
        amountExcludingTax: 1290,
        contribution: 1290,
        memo: "まとめ",
      },
    ]);
    // 値引は減算なので寄与は負。税率は発行日（12/10）の標準税率
    expect(latest.adjustments).toEqual([
      {
        ...printLine,
        kind: "adjustment",
        name: "値引",
        signLabel: "減算",
        quantity: "1.0000",
        unitPrice: "100.0000",
        amountExcludingTax: 100,
        contribution: -100,
      },
    ]);
    expect(latest.taxBuckets).toEqual([
      {
        taxCategoryId: I.taxStandard,
        name: "標準税率",
        ratePercent: "10.00",
        taxExcluded: 1190,
        taxAmount: 119,
        taxIncluded: 1309,
      },
    ]);

    // rev1 はマージなし。加算ありの単価は 200 + 30。加算なしの明細は加算の値が残っていても 300 のまま。区分が規格を使わないので品名だけ
    const line = { ...printLine, documentNumber: "S-202612-002", date: "2026-12-05", name: "箱" };
    expect(first.lines).toEqual([
      {
        ...line,
        supplierName: "仕入先",
        quantity: "3.0000",
        unitPrice: "230.0000",
        amountExcludingTax: 690,
        contribution: 690,
      },
      { ...line, quantity: "2.0000", unitPrice: "300.0000", amountExcludingTax: 600, contribution: 600 },
    ]);
    expect(first.adjustments).toEqual([]);
    expect(first.header.deliveryStatus).toBe("undelivered");
    expect(first.header.sealChoice).toBe("round");
  });
});

test("支払の版は振込期日を持たない", async () => {
  await withRollback(async (db) => {
    await prepare(db);
    await db.execute(
      sql`UPDATE legacy.settlement_unit_revisions SET transfer_due_date = '2026-12-31' WHERE id = ${I.payableRev2}`,
    );
    await buildSettlementVersions(db, await loadLegacyStore(db, TODAY));
    expect(snap((await versions(db)).get(`${I.payable}#2`)).header.transferDueDate).toBeNull();
  });
});
