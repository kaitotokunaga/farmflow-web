// 責務: 取引先の読み書きを実 Postgres で確かめる（ロールバックで後片付け）
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { partners } from "@/platform/db/schema";
import { BusinessError, CONFLICT_MESSAGE } from "@/platform/errors";
import { withRollback } from "@/testing/with-rollback";

import { ConfirmInvoiceInput, CreatePartnerInput, UpdatePartnerInput } from "../rules/partner-input";
import {
  confirmInvoiceRegistration,
  createPartner,
  getPartner,
  listPartners,
  setPartnerSuspended,
  updatePartner,
} from "./partners";

const USER = "44444444-4444-4444-8444-444444444444";
type D = Parameters<typeof listPartners>[0];
const create = (db: D, name: string, o: { isSupplier?: boolean; isCustomer?: boolean } = {}) =>
  createPartner(USER, CreatePartnerInput.parse({ name, isSupplier: true, isCustomer: false, ...o }), db);
const form = (id: string, version: number, o: Record<string, unknown> = {}) =>
  UpdatePartnerInput.parse({
    id,
    version,
    name: "テスト取引先",
    isSupplier: true,
    isCustomer: false,
    postalLeft: "",
    postalRight: "",
    address: "",
    phone1: "",
    phone2: "",
    phone3: "",
    memo: "",
    hasInvoiceRegistration: false,
    invoiceDigits: "",
    invoiceEffectiveFrom: "",
    ...o,
  });
const systemId = async (db: NonNullable<D>) => {
  const [row] = await db
    .insert(partners)
    .values({ name: "テスト自社", isSystemCompany: true })
    .onConflictDoNothing()
    .returning({ id: partners.id });
  if (row) return row.id;
  const [existing] = await db.select({ id: partners.id }).from(partners).where(eq(partners.isSystemCompany, true));
  return existing.id;
};

describe("partners", () => {
  it("作ると既定の旗で保存され、詳細で読める", () =>
    withRollback(async (db) => {
      const { id } = await create(db, "テスト取引先A", { isSupplier: false, isCustomer: true });
      expect(await getPartner(id, db)).toEqual({
        id,
        name: "テスト取引先A",
        isSupplier: false,
        isCustomer: true,
        postalCode: null,
        address: null,
        phone: null,
        memo: null,
        hasInvoiceRegistration: false,
        invoiceRegistrationNumber: null,
        invoiceEffectiveFrom: null,
        isSuspended: false,
        version: 1,
      });
    }));

  it("一覧は新しい順で、自社は出ない", () =>
    withRollback(async (db) => {
      const sys = await systemId(db!);
      const a = await create(db, "テスト取引先A");
      const b = await create(db, "テスト取引先B");
      const ids = (await listPartners(db)).map((p) => p.id);
      expect(ids).not.toContain(sys);
      expect(ids.indexOf(b.id)).toBeLessThan(ids.indexOf(a.id));
    }));

  it("保存で連絡先とインボイスが保存の形になる", () =>
    withRollback(async (db) => {
      const { id } = await create(db, "テスト取引先A");
      await updatePartner(
        USER,
        form(id, 1, {
          postalLeft: "123",
          postalRight: "4567",
          phone1: "090",
          phone2: "1234",
          phone3: "5678",
          address: "どこか",
          hasInvoiceRegistration: true,
          invoiceDigits: "1234567890123",
          invoiceEffectiveFrom: "2023-10-01",
        }),
        db,
      );
      expect(await getPartner(id, db)).toMatchObject({
        postalCode: "123-4567",
        phone: "090-1234-5678",
        address: "どこか",
        hasInvoiceRegistration: true,
        invoiceRegistrationNumber: "T1234567890123",
        invoiceEffectiveFrom: "2023-10-01",
        version: 2,
      });
    }));

  it("インボイスを OFF にすると番号と日付は null", () =>
    withRollback(async (db) => {
      const { id } = await create(db, "テスト取引先A");
      const on = { hasInvoiceRegistration: true, invoiceDigits: "1234567890123", invoiceEffectiveFrom: "2023-10-01" };
      await updatePartner(USER, form(id, 1, on), db);
      await updatePartner(USER, form(id, 2, { ...on, hasInvoiceRegistration: false }), db);
      expect(await getPartner(id, db)).toMatchObject({
        hasInvoiceRegistration: false,
        invoiceRegistrationNumber: null,
        invoiceEffectiveFrom: null,
      });
    }));

  it("古い version は競合", () =>
    withRollback(async (db) => {
      const { id } = await create(db, "テスト取引先A");
      await updatePartner(USER, form(id, 1), db);
      const err = await updatePartner(USER, form(id, 1), db).catch((e: unknown) => e);
      expect((err as Error).message).toBe(CONFLICT_MESSAGE);
    }));

  it("自社の id では更新も停止も拒む", () =>
    withRollback(async (db) => {
      const sys = await systemId(db!);
      expect(await getPartner(sys, db)).toBeNull();
      for (const run of [
        () => updatePartner(USER, form(sys, 1), db),
        () => setPartnerSuspended(USER, { id: sys, version: 1, isSuspended: true }, db),
      ]) {
        const err = await run().catch((e: unknown) => e);
        expect(err).toBeInstanceOf(BusinessError);
        expect((err as BusinessError).code).toBe("rule_violation");
        expect((err as BusinessError).message).toBe("その行は見つかりません。開き直してください");
      }
    }));

  it("停止と再開", () =>
    withRollback(async (db) => {
      const { id } = await create(db, "テスト取引先A");
      await setPartnerSuspended(USER, { id, version: 1, isSuspended: true }, db);
      expect((await listPartners(db)).find((p) => p.id === id)?.isSuspended).toBe(true);
      await setPartnerSuspended(USER, { id, version: 2, isSuspended: false }, db);
      expect(await getPartner(id, db)).toMatchObject({ isSuspended: false, version: 3 });
    }));

  it("インボイス登録の確認: 登録番号と適用開始日が入り、古い版は競合", () =>
    withRollback(async (db) => {
      const { id } = await create(db, "テスト取引先A");
      const input = ConfirmInvoiceInput.parse({
        partnerId: id,
        version: 1,
        digits: "1234567890123",
        effectiveFrom: "2023-10-01",
      });
      await confirmInvoiceRegistration(USER, input, db);
      expect(await getPartner(id, db)).toMatchObject({
        hasInvoiceRegistration: true,
        invoiceRegistrationNumber: "T1234567890123",
        invoiceEffectiveFrom: "2023-10-01",
        version: 2,
      });
      await expect(confirmInvoiceRegistration(USER, input, db)).rejects.toThrow(CONFLICT_MESSAGE);
    }));
});
