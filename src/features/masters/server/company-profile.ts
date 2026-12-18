// 責務: 組織情報（1 件だけの表）の読み書きと、自社取引先（システム）への一方向の同期
import "server-only";

import { eq, sql } from "drizzle-orm";

import { getDb, type Db } from "@/platform/db/client";
import { companyProfile, partners } from "@/platform/db/schema";
import { conflict } from "@/platform/errors";
import { runInTransaction } from "@/platform/tx/run-in-transaction";
import { bumpVersion } from "@/platform/tx/version";

import type { UpdateCompanyInput } from "../rules/company-input";

const SYSTEM_PARTNER_ID = "00000000-0000-0000-0000-000000000001";

type Row = typeof companyProfile.$inferSelect;
export type CompanyProfileData = Pick<
  Row,
  | "organizationName"
  | "postalCode"
  | "address"
  | "phone"
  | "representativeName"
  | "hasInvoiceRegistration"
  | "invoiceRegistrationNumber"
  | "invoiceEffectiveFrom"
  | "bankName"
  | "bankBranchName"
  | "bankAccountType"
  | "bankAccountNumber"
  | "bankAccountHolder"
  | "version"
> & { id: string | null };

const EMPTY: CompanyProfileData = {
  id: null,
  organizationName: "",
  postalCode: null,
  address: null,
  phone: null,
  representativeName: null,
  hasInvoiceRegistration: false,
  invoiceRegistrationNumber: null,
  invoiceEffectiveFrom: null,
  bankName: null,
  bankBranchName: null,
  bankAccountType: null,
  bankAccountNumber: null,
  bankAccountHolder: null,
  version: 0,
};

/** 行が無ければ空の値（id: null・version: 0）。印影・ロゴの列は読まない */
export async function getCompanyProfile(db: Db = getDb()): Promise<CompanyProfileData> {
  const [row] = await db
    .select({
      id: companyProfile.id,
      organizationName: companyProfile.organizationName,
      postalCode: companyProfile.postalCode,
      address: companyProfile.address,
      phone: companyProfile.phone,
      representativeName: companyProfile.representativeName,
      hasInvoiceRegistration: companyProfile.hasInvoiceRegistration,
      invoiceRegistrationNumber: companyProfile.invoiceRegistrationNumber,
      invoiceEffectiveFrom: companyProfile.invoiceEffectiveFrom,
      bankName: companyProfile.bankName,
      bankBranchName: companyProfile.bankBranchName,
      bankAccountType: companyProfile.bankAccountType,
      bankAccountNumber: companyProfile.bankAccountNumber,
      bankAccountHolder: companyProfile.bankAccountHolder,
      version: companyProfile.version,
    })
    .from(companyProfile);
  return row ?? EMPTY;
}

/** 帳票に出す組織情報（印鑑・ロゴのパスと大きさを含む） */
export type CompanyPrintProfile = Pick<
  Row,
  | "postalCode"
  | "address"
  | "phone"
  | "hasInvoiceRegistration"
  | "invoiceRegistrationNumber"
  | "invoiceEffectiveFrom"
  | "bankName"
  | "bankBranchName"
  | "bankAccountType"
  | "bankAccountNumber"
  | "bankAccountHolder"
  | "roundSealPath"
  | "roundSealSizeMm"
  | "squareSealPath"
  | "squareSealSizeMm"
  | "logoPath"
> & { organizationName: string | null };

/** 帳票用の組織情報。行が無ければ全部 null・登録なし */
export async function getCompanyPrintProfile(db: Db = getDb()): Promise<CompanyPrintProfile> {
  const [row] = await db
    .select({
      organizationName: companyProfile.organizationName,
      postalCode: companyProfile.postalCode,
      address: companyProfile.address,
      phone: companyProfile.phone,
      hasInvoiceRegistration: companyProfile.hasInvoiceRegistration,
      invoiceRegistrationNumber: companyProfile.invoiceRegistrationNumber,
      invoiceEffectiveFrom: companyProfile.invoiceEffectiveFrom,
      bankName: companyProfile.bankName,
      bankBranchName: companyProfile.bankBranchName,
      bankAccountType: companyProfile.bankAccountType,
      bankAccountNumber: companyProfile.bankAccountNumber,
      bankAccountHolder: companyProfile.bankAccountHolder,
      roundSealPath: companyProfile.roundSealPath,
      roundSealSizeMm: companyProfile.roundSealSizeMm,
      squareSealPath: companyProfile.squareSealPath,
      squareSealSizeMm: companyProfile.squareSealSizeMm,
      logoPath: companyProfile.logoPath,
    })
    .from(companyProfile);
  return (
    row ?? {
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
    }
  );
}

export async function updateCompanyProfile(userId: string, input: UpdateCompanyInput, db: Db = getDb()): Promise<void> {
  await runInTransaction(db, userId, async (tx) => {
    const fields = {
      organizationName: input.organizationName,
      postalCode: input.postalCode,
      address: input.address,
      phone: input.phone,
      representativeName: input.representativeName,
      hasInvoiceRegistration: input.hasInvoiceRegistration,
      invoiceRegistrationNumber: input.invoiceRegistrationNumber,
      invoiceEffectiveFrom: input.invoiceEffectiveFrom,
      bankName: input.bankName,
      bankBranchName: input.bankBranchName,
      bankAccountType: input.bankAccountType,
      bankAccountNumber: input.bankAccountNumber,
      bankAccountHolder: input.bankAccountHolder,
    };
    const [existing] = await tx.select({ id: companyProfile.id }).from(companyProfile);
    if (input.version === 0) {
      if (existing) throw conflict();
      await tx.insert(companyProfile).values(fields);
    } else {
      if (!existing) throw conflict();
      await bumpVersion(tx, companyProfile, existing.id, input.version);
      await tx.update(companyProfile).set(fields).where(eq(companyProfile.id, existing.id));
    }

    // WinUI 版 SyncSystemCompanyPartner: 自社取引先へ名前・郵便番号・住所・電話を写す
    const synced = {
      name: input.organizationName || "自社",
      postalCode: input.postalCode,
      address: input.address,
      phone: input.phone,
      isSupplier: true,
      isSuspended: false,
    };
    const updated = await tx
      .update(partners)
      .set({ ...synced, version: sql`${partners.version} + 1` })
      .where(eq(partners.isSystemCompany, true))
      .returning({ id: partners.id });
    if (updated.length === 0) {
      await tx.insert(partners).values({ id: SYSTEM_PARTNER_ID, ...synced, isSystemCompany: true });
    }
  });
}
