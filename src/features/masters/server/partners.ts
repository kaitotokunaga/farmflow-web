// 責務: 取引先マスタの読み書き（一覧・詳細・作る・直す・停止／再開・インボイス登録の確認）。自社（is_system_company）は対象外
import "server-only";

import { and, asc, desc, eq, sql } from "drizzle-orm";

import { getDb, type Db } from "@/platform/db/client";
import { partners } from "@/platform/db/schema";
import { notFound } from "@/platform/errors";
import { runInTransaction } from "@/platform/tx/run-in-transaction";
import { bumpVersion } from "@/platform/tx/version";

import type { SetSuspendedInput } from "../rules/master-input";
import { fromDigits } from "../rules/invoice-registration";
import type { ConfirmInvoiceInput, CreatePartnerInput, UpdatePartnerInput } from "../rules/partner-input";

type PartnerRow = typeof partners.$inferSelect;
export type PartnerListItem = Pick<PartnerRow, "id" | "name" | "isSupplier" | "isCustomer" | "isSuspended">;
export type PartnerDetailData = Pick<
  PartnerRow,
  | "id"
  | "name"
  | "isSupplier"
  | "isCustomer"
  | "postalCode"
  | "address"
  | "phone"
  | "memo"
  | "hasInvoiceRegistration"
  | "invoiceRegistrationNumber"
  | "invoiceEffectiveFrom"
  | "isSuspended"
  | "version"
>;

/** 自社は画面に出さず、書き込みも拒む */
async function assertNotSystemCompany(tx: Db, id: string): Promise<void> {
  const [row] = await tx
    .select({ id: partners.id })
    .from(partners)
    .where(and(eq(partners.id, id), eq(partners.isSystemCompany, false)));
  if (!row) throw notFound();
}

/** 停止中も返す。作成の新しい順、同時刻は名前 */
export async function listPartners(db: Db = getDb()): Promise<PartnerListItem[]> {
  return db
    .select({
      id: partners.id,
      name: partners.name,
      isSupplier: partners.isSupplier,
      isCustomer: partners.isCustomer,
      isSuspended: partners.isSuspended,
    })
    .from(partners)
    .where(eq(partners.isSystemCompany, false))
    .orderBy(desc(partners.createdAt), asc(partners.name));
}

export async function getPartner(id: string, db: Db = getDb()): Promise<PartnerDetailData | null> {
  const [row] = await db
    .select({
      id: partners.id,
      name: partners.name,
      isSupplier: partners.isSupplier,
      isCustomer: partners.isCustomer,
      postalCode: partners.postalCode,
      address: partners.address,
      phone: partners.phone,
      memo: partners.memo,
      hasInvoiceRegistration: partners.hasInvoiceRegistration,
      invoiceRegistrationNumber: partners.invoiceRegistrationNumber,
      invoiceEffectiveFrom: partners.invoiceEffectiveFrom,
      isSuspended: partners.isSuspended,
      version: partners.version,
    })
    .from(partners)
    .where(and(eq(partners.id, id), eq(partners.isSystemCompany, false)));
  return row ?? null;
}

export async function createPartner(
  userId: string,
  input: CreatePartnerInput,
  db: Db = getDb(),
): Promise<{ id: string }> {
  return runInTransaction(db, userId, async (tx) => {
    const [row] = await tx
      .insert(partners)
      .values({
        name: input.name,
        isSupplier: input.isSupplier,
        isCustomer: input.isCustomer,
        // 同じトランザクション内でも作成順が付くよう、開始時刻でなく今の時刻にする
        createdAt: sql`clock_timestamp()`,
      })
      .returning({ id: partners.id });
    return row;
  });
}

export async function updatePartner(userId: string, input: UpdatePartnerInput, db: Db = getDb()): Promise<void> {
  await runInTransaction(db, userId, async (tx) => {
    await assertNotSystemCompany(tx, input.id);
    await bumpVersion(tx, partners, input.id, input.version);
    await tx
      .update(partners)
      .set({
        name: input.name,
        isSupplier: input.isSupplier,
        isCustomer: input.isCustomer,
        postalCode: input.postalCode,
        address: input.address,
        phone: input.phone,
        memo: input.memo,
        hasInvoiceRegistration: input.hasInvoiceRegistration,
        invoiceRegistrationNumber: input.invoiceRegistrationNumber,
        invoiceEffectiveFrom: input.invoiceEffectiveFrom,
      })
      .where(eq(partners.id, input.id));
  });
}

export async function setPartnerSuspended(userId: string, input: SetSuspendedInput, db: Db = getDb()): Promise<void> {
  await runInTransaction(db, userId, async (tx) => {
    await assertNotSystemCompany(tx, input.id);
    await bumpVersion(tx, partners, input.id, input.version);
    await tx.update(partners).set({ isSuspended: input.isSuspended }).where(eq(partners.id, input.id));
  });
}

/** 仕入の画面から、未登録の仕入先をインボイス登録済みにする */
export async function confirmInvoiceRegistration(
  userId: string,
  input: ConfirmInvoiceInput,
  db: Db = getDb(),
): Promise<void> {
  await runInTransaction(db, userId, async (tx) => {
    await assertNotSystemCompany(tx, input.partnerId);
    await bumpVersion(tx, partners, input.partnerId, input.version);
    await tx
      .update(partners)
      .set({
        hasInvoiceRegistration: true,
        invoiceRegistrationNumber: fromDigits(input.digits),
        invoiceEffectiveFrom: input.effectiveFrom,
      })
      .where(eq(partners.id, input.partnerId));
  });
}
