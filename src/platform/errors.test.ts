// 責務: toFormErrors（Action の誤り → フォームの誤り）の単体テスト
import { describe, expect, it } from "vitest";
import { INVALID_INPUT_MESSAGE, toFormErrors } from "@/platform/errors";

describe("toFormErrors", () => {
  it("欄の誤りがあれば、決まり文句の全体の文言は出さない", () => {
    expect(toFormErrors({ message: INVALID_INPUT_MESSAGE, fieldErrors: { name: ["名称を入力してください"] } })).toEqual(
      {
        fields: { name: ["名称を入力してください"] },
      },
    );
  });

  it("欄に出る文言と同じなら全体には出さない（重複名など）", () => {
    expect(toFormErrors({ message: "同じ名前があります", fieldErrors: { name: ["同じ名前があります"] } })).toEqual({
      fields: { name: ["同じ名前があります"] },
    });
  });

  it("欄に付かない文言は、欄の誤りと一緒でも全体に出す", () => {
    expect(toFormErrors({ message: "必須です。", fieldErrors: { invoiceDigits: ["13桁"] } })).toEqual({
      message: "必須です。",
      fields: { invoiceDigits: ["13桁"] },
    });
  });

  it("欄の誤りが無ければ全体の文言だけ（競合など）", () => {
    expect(toFormErrors({ message: "先に保存されました" })).toEqual({ message: "先に保存されました", fields: {} });
  });
});
