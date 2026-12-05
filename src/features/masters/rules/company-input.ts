// 責務: 組織情報の入力の規則（画面の欄 → 保存の形）。郵便番号・電話・登録番号は取引先と同じ規則を使う
import { z } from "zod";

import { fromDigits, isValidDigits } from "./invoice-registration";
import { INVOICE_DATE_MESSAGE, INVOICE_DIGITS_MESSAGE, joinPhone, joinPostal } from "./partner-input";

export const BANK_ACCOUNT_TYPES = ["普通", "当座"] as const;
export const COMPANY_REQUIRED_MESSAGE = "組織名、郵便番号、住所、電話番号、代表氏名は必須です。";

const nullIfEmpty = (s: string): string | null => s.trim() || null;

/** 画面の欄のまま受け、保存の形にする。必須の誤りは欄に付けず全体に 1 つだけ */
export const UpdateCompanyInput = z
  .object({
    version: z.number().int().min(0),
    organizationName: z.string(),
    postalLeft: z.string(),
    postalRight: z.string(),
    address: z.string(),
    phone1: z.string(),
    phone2: z.string(),
    phone3: z.string(),
    representativeName: z.string(),
    hasInvoiceRegistration: z.boolean(),
    invoiceDigits: z.string(),
    invoiceEffectiveFrom: z.string(),
    bankName: z.string(),
    bankBranchName: z.string(),
    bankAccountType: z.enum(["", ...BANK_ACCOUNT_TYPES]),
    bankAccountNumber: z.string(),
    bankAccountHolder: z.string(),
  })
  .transform((v, ctx) => {
    const issue = (message: string, path: string[]) => ctx.addIssue({ code: "custom", message, path });
    const organizationName = v.organizationName.trim();
    const address = v.address.trim();
    const representativeName = v.representativeName.trim();
    const postalCode = joinPostal(v.postalLeft, v.postalRight);
    const phone = joinPhone(v.phone1, v.phone2, v.phone3);
    if (!organizationName || !address || !representativeName || postalCode === null || phone === null) {
      issue(COMPANY_REQUIRED_MESSAGE, []);
    }

    let invoiceRegistrationNumber: string | null = null;
    let invoiceEffectiveFrom: string | null = null;
    if (v.hasInvoiceRegistration) {
      const digits = v.invoiceDigits.trim();
      if (isValidDigits(digits)) invoiceRegistrationNumber = fromDigits(digits);
      else issue(INVOICE_DIGITS_MESSAGE, ["invoiceDigits"]);
      if (z.iso.date().safeParse(v.invoiceEffectiveFrom).success) invoiceEffectiveFrom = v.invoiceEffectiveFrom;
      else issue(INVOICE_DATE_MESSAGE, ["invoiceEffectiveFrom"]);
    }

    return {
      version: v.version,
      organizationName,
      postalCode,
      address,
      phone,
      representativeName,
      hasInvoiceRegistration: v.hasInvoiceRegistration,
      invoiceRegistrationNumber,
      invoiceEffectiveFrom,
      bankName: nullIfEmpty(v.bankName),
      bankBranchName: nullIfEmpty(v.bankBranchName),
      bankAccountType: v.bankAccountType || null,
      bankAccountNumber: nullIfEmpty(v.bankAccountNumber),
      bankAccountHolder: nullIfEmpty(v.bankAccountHolder),
    };
  });
export type UpdateCompanyInput = z.infer<typeof UpdateCompanyInput>;
