import { describe, expect, it } from "vitest";

import {
  CreatePartnerInput,
  INVOICE_DATE_MESSAGE,
  INVOICE_DIGITS_MESSAGE,
  PARTNER_ROLE_MESSAGE,
  PHONE_MESSAGE,
  POSTAL_MESSAGE,
  UpdatePartnerInput,
  joinPhone,
  joinPostal,
  splitPhone,
  splitPostal,
  partnerRoles,
} from "./partner-input";

describe("郵便番号", () => {
  it("joinPostal", () => {
    expect(joinPostal("123", "4567")).toBe("123-4567");
    expect(joinPostal(" 123 ", " 4567 ")).toBe("123-4567");
    expect(joinPostal("12", "4567")).toBeNull();
    expect(joinPostal("123", "")).toBeNull();
    expect(joinPostal("12a", "4567")).toBeNull();
  });

  it("splitPostal", () => {
    expect(splitPostal("1234567")).toEqual(["123", "4567"]);
    expect(splitPostal("123-4567")).toEqual(["123", "4567"]);
    expect(splitPostal("12345678")).toEqual(["123", "4567"]);
    expect(splitPostal("12")).toEqual(["12", ""]);
    expect(splitPostal("123")).toEqual(["123", ""]);
    expect(splitPostal(null)).toEqual(["", ""]);
  });
});

describe("電話", () => {
  it("joinPhone", () => {
    expect(joinPhone("0985", "12", "3456")).toBe("0985-12-3456");
    expect(joinPhone("", "12", "3456")).toBeNull();
    expect(joinPhone("0985", " ", "3456")).toBeNull();
    expect(joinPhone("0985", "12", "")).toBeNull();
    expect(joinPhone("09a5", "12", "3456")).toBeNull();
  });

  it("splitPhone: ハイフンが 3 つ以上に分かれるならそれで分ける（数字以外は落とす）", () => {
    expect(splitPhone("0985-12-3456")).toEqual(["0985", "12", "3456"]);
    expect(splitPhone(" 0985 - 12 - 3456 ")).toEqual(["0985", "12", "3456"]);
    expect(splitPhone("0985-12-3456-789")).toEqual(["0985", "12", "3456"]);
    expect(splitPhone("0985--12-3456")).toEqual(["0985", "12", "3456"]);
    expect(splitPhone("09a5-1b2-34c56")).toEqual(["095", "12", "3456"]);
  });

  it("splitPhone: 数字 10 桁以上は 3-4-残り、それ未満は 1 欄目に全部", () => {
    expect(splitPhone("0312345678")).toEqual(["031", "2345", "678"]);
    expect(splitPhone("09012345678")).toEqual(["090", "1234", "5678"]);
    expect(splitPhone("(090) 1234 5678")).toEqual(["090", "1234", "5678"]);
    expect(splitPhone("0985-123456")).toEqual(["098", "5123", "456"]);
    expect(splitPhone("098512345")).toEqual(["098512345", "", ""]);
    expect(splitPhone("0985-12")).toEqual(["098512", "", ""]);
    expect(splitPhone(null)).toEqual(["", "", ""]);
    expect(splitPhone("")).toEqual(["", "", ""]);
  });
});

const id = "11111111-1111-1111-1111-111111111111";
const base = {
  id,
  version: 1,
  name: " 山田商店 ",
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
};

function issues(input: unknown) {
  const r = UpdatePartnerInput.safeParse(input);
  return r.success ? [] : r.error.issues.map((i) => [i.path.join("."), i.message]);
}

describe("CreatePartnerInput", () => {
  it("名前は trim、どちらか一方以上の旗が必要", () => {
    expect(CreatePartnerInput.parse({ name: " A ", isSupplier: true, isCustomer: false })).toEqual({
      name: "A",
      isSupplier: true,
      isCustomer: false,
    });
    expect(CreatePartnerInput.parse({ name: "A", isSupplier: true, isCustomer: true }).isCustomer).toBe(true);
    const r = CreatePartnerInput.safeParse({ name: "A", isSupplier: false, isCustomer: false });
    expect(r.success).toBe(false);
    expect(r.error?.issues.map((i) => [i.path.join("."), i.message])).toEqual([["isCustomer", PARTNER_ROLE_MESSAGE]]);
    expect(CreatePartnerInput.safeParse({ name: " ", isSupplier: true, isCustomer: false }).success).toBe(false);
  });
});

describe("UpdatePartnerInput", () => {
  it("空の欄は null、インボイス OFF なら番号と日付も null", () => {
    expect(
      UpdatePartnerInput.parse({ ...base, invoiceDigits: "1234567890123", invoiceEffectiveFrom: "2023-10-01" }),
    ).toEqual({
      id,
      version: 1,
      name: "山田商店",
      isSupplier: true,
      isCustomer: false,
      postalCode: null,
      address: null,
      phone: null,
      memo: null,
      hasInvoiceRegistration: false,
      invoiceRegistrationNumber: null,
      invoiceEffectiveFrom: null,
    });
  });

  it("入力がそろっていれば保存の形になる", () => {
    expect(
      UpdatePartnerInput.parse({
        ...base,
        postalLeft: "880",
        postalRight: "0001",
        address: " 宮崎市 ",
        phone1: "0985",
        phone2: "12",
        phone3: "3456",
        memo: " m ",
        hasInvoiceRegistration: true,
        invoiceDigits: "1234567890123",
        invoiceEffectiveFrom: "2023-10-01",
      }),
    ).toMatchObject({
      postalCode: "880-0001",
      address: "宮崎市",
      phone: "0985-12-3456",
      memo: "m",
      hasInvoiceRegistration: true,
      invoiceRegistrationNumber: "T1234567890123",
      invoiceEffectiveFrom: "2023-10-01",
    });
  });

  it("両方 OFF", () => {
    expect(issues({ ...base, isSupplier: false })).toEqual([["isCustomer", PARTNER_ROLE_MESSAGE]]);
  });

  it("郵便番号の片方だけ・桁違い", () => {
    expect(issues({ ...base, postalLeft: "123" })).toEqual([["postalRight", POSTAL_MESSAGE]]);
    expect(issues({ ...base, postalLeft: "12", postalRight: "4567" })).toEqual([["postalRight", POSTAL_MESSAGE]]);
  });

  it("電話の 1 欄だけ・数字以外", () => {
    expect(issues({ ...base, phone1: "0985" })).toEqual([["phone3", PHONE_MESSAGE]]);
    expect(issues({ ...base, phone1: "0985", phone2: "1a", phone3: "3456" })).toEqual([["phone3", PHONE_MESSAGE]]);
  });

  it("インボイス ON で番号が空・12 桁・英字", () => {
    const on = { ...base, hasInvoiceRegistration: true, invoiceEffectiveFrom: "2023-10-01" };
    for (const invoiceDigits of ["", "123456789012", "123456789012a"])
      expect(issues({ ...on, invoiceDigits })).toEqual([["invoiceDigits", INVOICE_DIGITS_MESSAGE]]);
  });

  it("インボイス ON で日付が空・不正", () => {
    const on = { ...base, hasInvoiceRegistration: true, invoiceDigits: "1234567890123" };
    expect(issues({ ...on, invoiceEffectiveFrom: "" })).toEqual([["invoiceEffectiveFrom", INVOICE_DATE_MESSAGE]]);
    expect(issues({ ...on, invoiceEffectiveFrom: "2023-02-30" })).toEqual([
      ["invoiceEffectiveFrom", INVOICE_DATE_MESSAGE],
    ]);
  });
});

describe("partnerRoles", () => {
  it("WinUI 版 PartnerRoles と同じ", () => {
    expect(partnerRoles({ isSupplier: true, isCustomer: true })).toBe("仕入先/得意先");
    expect(partnerRoles({ isSupplier: true, isCustomer: false })).toBe("仕入先");
    expect(partnerRoles({ isSupplier: false, isCustomer: true })).toBe("得意先");
  });
});
