// 責務: 取引先の入力の規則（郵便番号・電話の分割と結合、インボイス）。画面とサーバーで同じものを使う
import { z } from "zod";

import { Id } from "@/core/id";

import { MasterName } from "./master-input";
import { fromDigits, isValidDigits } from "./invoice-registration";

export const PARTNER_ROLE_MESSAGE = "仕入先・得意先のどちらか一方以上をオンにしてください。";
export const POSTAL_MESSAGE = "郵便番号は3桁-4桁で入力してください。";
export const PHONE_MESSAGE = "電話番号は数値-数値-数値で入力してください。";
export const INVOICE_DIGITS_MESSAGE = "登録番号は数字13桁で入力してください。";
export const INVOICE_DATE_MESSAGE = "適用開始日を入力してください。その日から適格事業者として扱います。";

// C# の char.IsDigit（Unicode の Nd）
const digitsIn = (s: string): string => s.replace(/\P{Nd}/gu, "");
const allDigits = (s: string): boolean => /^\p{Nd}+$/u.test(s);

/** WinUI 版 SplitPostal。数字だけにして 3 桁 + 最大 4 桁 */
export function splitPostal(value: string | null): [string, string] {
  const d = digitsIn(value ?? "");
  return [d.slice(0, 3), d.length > 3 ? d.slice(3, 7) : ""];
}

/** WinUI 版 JoinPostal。3 桁 + 4 桁の数字でなければ null */
export function joinPostal(left: string | null, right: string | null): string | null {
  const a = (left ?? "").trim();
  const b = (right ?? "").trim();
  return a.length === 3 && b.length === 4 && allDigits(a) && allDigits(b) ? `${a}-${b}` : null;
}

/** WinUI 版 SplitPhone。ハイフンで 3 つ以上に分かれればそれで、無ければ数字 10 桁以上を 3-4-残りに */
export function splitPhone(value: string | null): [string, string, string] {
  const parts = (value ?? "")
    .split("-")
    .map((p) => p.trim())
    .filter((p) => p !== "");
  if (parts.length >= 3) return [digitsIn(parts[0]), digitsIn(parts[1]), digitsIn(parts[2])];
  const d = digitsIn(value ?? "");
  return d.length >= 10 ? [d.slice(0, 3), d.slice(3, 7), d.slice(7)] : [d, "", ""];
}

/** WinUI 版 JoinPhone。3 欄とも数字で空でなければ a-b-c、そうでなければ null */
export function joinPhone(p1: string | null, p2: string | null, p3: string | null): string | null {
  const [a, b, c] = [p1, p2, p3].map((p) => (p ?? "").trim());
  return allDigits(a) && allDigits(b) && allDigits(c) ? `${a}-${b}-${c}` : null;
}

export const CreatePartnerInput = z
  .object({ name: MasterName, isSupplier: z.boolean(), isCustomer: z.boolean() })
  .refine((v) => v.isSupplier || v.isCustomer, { message: PARTNER_ROLE_MESSAGE, path: ["isCustomer"] });
export type CreatePartnerInput = z.infer<typeof CreatePartnerInput>;

const nullIfEmpty = (s: string): string | null => s.trim() || null;

/** 画面の欄のまま受け、保存の形（郵便番号・電話は 1 つの文字列、空は null）にする。誤りは欄に付ける */
export const UpdatePartnerInput = z
  .object({
    id: Id,
    version: z.number().int().min(1),
    name: MasterName,
    isSupplier: z.boolean(),
    isCustomer: z.boolean(),
    postalLeft: z.string(),
    postalRight: z.string(),
    address: z.string(),
    phone1: z.string(),
    phone2: z.string(),
    phone3: z.string(),
    memo: z.string(),
    hasInvoiceRegistration: z.boolean(),
    invoiceDigits: z.string(),
    invoiceEffectiveFrom: z.string(),
  })
  .transform((v, ctx) => {
    const issue = (message: string, path: string) => ctx.addIssue({ code: "custom", message, path: [path] });
    if (!v.isSupplier && !v.isCustomer) issue(PARTNER_ROLE_MESSAGE, "isCustomer");

    const postalEmpty = !v.postalLeft.trim() && !v.postalRight.trim();
    const postalCode = postalEmpty ? null : joinPostal(v.postalLeft, v.postalRight);
    if (!postalEmpty && postalCode === null) issue(POSTAL_MESSAGE, "postalRight");

    const phoneEmpty = ![v.phone1, v.phone2, v.phone3].some((p) => p.trim());
    const phone = phoneEmpty ? null : joinPhone(v.phone1, v.phone2, v.phone3);
    if (!phoneEmpty && phone === null) issue(PHONE_MESSAGE, "phone3");

    let invoiceRegistrationNumber: string | null = null;
    let invoiceEffectiveFrom: string | null = null;
    if (v.hasInvoiceRegistration) {
      const digits = v.invoiceDigits.trim();
      if (isValidDigits(digits)) invoiceRegistrationNumber = fromDigits(digits);
      else issue(INVOICE_DIGITS_MESSAGE, "invoiceDigits");
      if (z.iso.date().safeParse(v.invoiceEffectiveFrom).success) invoiceEffectiveFrom = v.invoiceEffectiveFrom;
      else issue(INVOICE_DATE_MESSAGE, "invoiceEffectiveFrom");
    }

    return {
      id: v.id,
      version: v.version,
      name: v.name,
      isSupplier: v.isSupplier,
      isCustomer: v.isCustomer,
      postalCode,
      address: nullIfEmpty(v.address),
      phone,
      memo: nullIfEmpty(v.memo),
      hasInvoiceRegistration: v.hasInvoiceRegistration,
      invoiceRegistrationNumber,
      invoiceEffectiveFrom,
    };
  });
export type UpdatePartnerInput = z.infer<typeof UpdatePartnerInput>;

/** 仕入の画面からのインボイス登録の確認。登録番号は数字 13 桁で受ける */
export const ConfirmInvoiceInput = z.object({
  partnerId: Id,
  version: z.number().int().min(1),
  digits: z.string().trim().refine(isValidDigits, INVOICE_DIGITS_MESSAGE),
  effectiveFrom: z.iso.date(INVOICE_DATE_MESSAGE),
});
export type ConfirmInvoiceInput = z.infer<typeof ConfirmInvoiceInput>;

/** 一覧の行の下の役割（WinUI 版 DisplayLabels.PartnerRoles） */
export function partnerRoles(p: { isSupplier: boolean; isCustomer: boolean }): string {
  const roles = [p.isSupplier && "仕入先", p.isCustomer && "得意先"].filter(Boolean);
  return roles.length === 0 ? "(なし)" : roles.join("/");
}
