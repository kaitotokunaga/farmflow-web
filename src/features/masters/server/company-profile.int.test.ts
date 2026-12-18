// 責務: 組織情報の読み書きと自社取引先への同期を実 Postgres で確かめる（ロールバックで後片付け）
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { companyProfile, partners } from "@/platform/db/schema";
import { CONFLICT_MESSAGE } from "@/platform/errors";
import { withRollback } from "@/testing/with-rollback";

import { UpdateCompanyInput } from "../rules/company-input";
import { getCompanyPrintProfile, getCompanyProfile, updateCompanyProfile } from "./company-profile";

const USER = "44444444-4444-4444-8444-444444444444";
type D = NonNullable<Parameters<typeof getCompanyProfile>[0]>;
const form = (version: number, o: Record<string, unknown> = {}) =>
  UpdateCompanyInput.parse({
    version,
    organizationName: "テスト農園",
    postalLeft: "123",
    postalRight: "4567",
    address: "東京都千代田区",
    phone1: "03",
    phone2: "1234",
    phone3: "5678",
    representativeName: "山田",
    hasInvoiceRegistration: false,
    invoiceDigits: "",
    invoiceEffectiveFrom: "",
    bankName: "",
    bankBranchName: "",
    bankAccountType: "",
    bankAccountNumber: "",
    bankAccountHolder: "",
    ...o,
  });
const clearProfile = (db: D) => db.delete(companyProfile);
const systemPartner = async (db: D) => (await db.select().from(partners).where(eq(partners.isSystemCompany, true)))[0];

describe("company profile", () => {
  it("行が無ければ空の値・version 0。保存で作られ version 1", () =>
    withRollback(async (db) => {
      await clearProfile(db);
      expect(await getCompanyProfile(db)).toMatchObject({ id: null, version: 0, organizationName: "" });
      await updateCompanyProfile(USER, form(0, { bankAccountType: "普通" }), db);
      const got = await getCompanyProfile(db);
      expect(got).toMatchObject({
        version: 1,
        organizationName: "テスト農園",
        postalCode: "123-4567",
        phone: "03-1234-5678",
        bankAccountType: "普通",
      });
      expect(got.id).not.toBeNull();
    }));

  it("更新で version が上がり、古い version は競合、行があるのに version 0 も競合", () =>
    withRollback(async (db) => {
      await clearProfile(db);
      await updateCompanyProfile(USER, form(0), db);
      await updateCompanyProfile(USER, form(1, { organizationName: "改名農園" }), db);
      expect(await getCompanyProfile(db)).toMatchObject({ version: 2, organizationName: "改名農園" });
      await expect(updateCompanyProfile(USER, form(1), db)).rejects.toThrow(CONFLICT_MESSAGE);
      await expect(updateCompanyProfile(USER, form(0), db)).rejects.toThrow(CONFLICT_MESSAGE);
    }));

  it("自社取引先へ写し、停止中なら再開する。version も上がる", () =>
    withRollback(async (db) => {
      await clearProfile(db);
      await db.delete(partners).where(eq(partners.isSystemCompany, true));
      await db.insert(partners).values({ name: "旧自社", isSystemCompany: true, isSuspended: true });
      await updateCompanyProfile(USER, form(0), db);
      expect(await systemPartner(db)).toMatchObject({
        name: "テスト農園",
        postalCode: "123-4567",
        address: "東京都千代田区",
        phone: "03-1234-5678",
        isSupplier: true,
        isSuspended: false,
        version: 2,
      });
    }));

  it("自社取引先が無ければ固定 ID で作る", () =>
    withRollback(async (db) => {
      await clearProfile(db);
      await db.delete(partners).where(eq(partners.isSystemCompany, true));
      await updateCompanyProfile(USER, form(0), db);
      expect(await systemPartner(db)).toMatchObject({
        id: "00000000-0000-0000-0000-000000000001",
        name: "テスト農園",
        isSupplier: true,
      });
    }));

  it("印影・ロゴの列は保存の後も残る", () =>
    withRollback(async (db) => {
      await clearProfile(db);
      await db.insert(companyProfile).values({ roundSealPath: "r.png", squareSealPath: "s.png", logoPath: "l.png" });
      await updateCompanyProfile(USER, form(1), db);
      const [row] = await db.select().from(companyProfile);
      expect(row).toMatchObject({ roundSealPath: "r.png", squareSealPath: "s.png", logoPath: "l.png", version: 2 });
    }));
});

describe("getCompanyPrintProfile", () => {
  it("行が無ければ全部 null・登録なし", () =>
    withRollback(async (db) => {
      await clearProfile(db);
      expect(await getCompanyPrintProfile(db)).toEqual({
        organizationName: null,
        postalCode: null,
        address: null,
        phone: null,
        hasInvoiceRegistration: false,
        invoiceRegistrationNumber: null,
        invoiceEffectiveFrom: null,
        bankName: null,
        bankBranchName: null,
        bankAccountType: null,
        bankAccountNumber: null,
        bankAccountHolder: null,
        roundSealPath: null,
        roundSealSizeMm: null,
        squareSealPath: null,
        squareSealSizeMm: null,
        logoPath: null,
      });
    }));

  it("印鑑・ロゴのパスと大きさ・登録番号・振込先を読む", () =>
    withRollback(async (db) => {
      await clearProfile(db);
      await db.insert(companyProfile).values({
        organizationName: "テスト農園",
        hasInvoiceRegistration: true,
        invoiceRegistrationNumber: "T1234567890123",
        invoiceEffectiveFrom: "2023-10-01",
        bankName: "農協",
        bankAccountHolder: "テスト",
        roundSealPath: "r.png",
        roundSealSizeMm: "24",
        squareSealPath: "s.png",
        squareSealSizeMm: "30.5",
        logoPath: "l.png",
      });
      expect(await getCompanyPrintProfile(db)).toMatchObject({
        organizationName: "テスト農園",
        hasInvoiceRegistration: true,
        invoiceRegistrationNumber: "T1234567890123",
        invoiceEffectiveFrom: "2023-10-01",
        bankName: "農協",
        bankBranchName: null,
        bankAccountHolder: "テスト",
        roundSealPath: "r.png",
        roundSealSizeMm: "24.00",
        squareSealPath: "s.png",
        squareSealSizeMm: "30.50",
        logoPath: "l.png",
      });
    }));
});
