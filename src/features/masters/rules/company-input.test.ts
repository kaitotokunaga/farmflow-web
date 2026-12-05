import { describe, expect, it } from "vitest";

import { COMPANY_REQUIRED_MESSAGE, UpdateCompanyInput } from "./company-input";
import { INVOICE_DATE_MESSAGE, INVOICE_DIGITS_MESSAGE } from "./partner-input";

const base = {
  version: 0,
  organizationName: "テスト農園",
  postalLeft: "123",
  postalRight: "4567",
  address: "東京都",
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
};
const errors = (o: Record<string, unknown>) => {
  const r = UpdateCompanyInput.safeParse({ ...base, ...o });
  return r.success ? [] : r.error.issues.map((i) => [i.message, i.path]);
};

describe("UpdateCompanyInput", () => {
  it("保存の形にする。振込先の空は null", () => {
    expect(UpdateCompanyInput.parse(base)).toEqual({
      version: 0,
      organizationName: "テスト農園",
      postalCode: "123-4567",
      address: "東京都",
      phone: "03-1234-5678",
      representativeName: "山田",
      hasInvoiceRegistration: false,
      invoiceRegistrationNumber: null,
      invoiceEffectiveFrom: null,
      bankName: null,
      bankBranchName: null,
      bankAccountType: null,
      bankAccountNumber: null,
      bankAccountHolder: null,
    });
    expect(UpdateCompanyInput.parse({ ...base, bankAccountType: "当座", bankName: "A銀行" })).toMatchObject({
      bankAccountType: "当座",
      bankName: "A銀行",
    });
  });

  it.each([
    { organizationName: " " },
    { address: "" },
    { representativeName: "" },
    { postalRight: "" },
    { postalLeft: "12" },
    { phone2: "" },
    { phone3: "ab" },
  ])("必須の誤りは全体に 1 つだけ %j", (o) => {
    expect(errors(o)).toEqual([[COMPANY_REQUIRED_MESSAGE, []]]);
  });

  it("全部欠けても必須の文言は 1 つ", () => {
    expect(errors({ organizationName: "", address: "", postalLeft: "", phone1: "" })).toHaveLength(1);
  });

  it("インボイス ON は番号と日付が要る", () => {
    expect(errors({ hasInvoiceRegistration: true })).toEqual([
      [INVOICE_DIGITS_MESSAGE, ["invoiceDigits"]],
      [INVOICE_DATE_MESSAGE, ["invoiceEffectiveFrom"]],
    ]);
    expect(
      UpdateCompanyInput.parse({
        ...base,
        hasInvoiceRegistration: true,
        invoiceDigits: "1234567890123",
        invoiceEffectiveFrom: "2023-10-01",
      }),
    ).toMatchObject({ invoiceRegistrationNumber: "T1234567890123", invoiceEffectiveFrom: "2023-10-01" });
  });

  it("OFF なら番号と日付は null", () => {
    expect(
      UpdateCompanyInput.parse({ ...base, invoiceDigits: "1234567890123", invoiceEffectiveFrom: "2023-10-01" }),
    ).toMatchObject({
      invoiceRegistrationNumber: null,
      invoiceEffectiveFrom: null,
    });
  });

  it("口座種別は 普通・当座 か空", () => {
    expect(UpdateCompanyInput.safeParse({ ...base, bankAccountType: "定期" }).success).toBe(false);
  });
});
