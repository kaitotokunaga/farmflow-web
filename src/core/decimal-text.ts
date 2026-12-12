// 責務: 十進数の文字列入力（空は null、桁あふれは誤り）と版番号の入力検証。仕入と販売で共通
import { z } from "zod";

import { Decimal } from "@/core/decimal";
import { tryParseDecimalInput } from "@/core/decimal-input-parsing";

// 旧データの固定 ID は RFC に合わないので Id は guid。版は 1 以上の整数
export const Version = z.number().int().min(1);

export const DECIMAL_MESSAGE = "数値で入力してください。";
export const DECIMAL_DIGITS_MESSAGE = "整数は14桁、小数は4桁までで入力してください。";

// DB の numeric(18,4) に丸めずに入る桁。末尾の 0 は数えない
export const fitsColumn = (d: Decimal): boolean => {
  const [int, frac = ""] = d.abs().toKey().split(".");
  return int.length <= 14 && frac.length <= 4;
};

/** 空・空白は null、十進数は Decimal、それ以外と桁あふれは誤り */
export const DecimalText = z.string().transform((text, ctx): Decimal | null => {
  if (text.trim() === "") return null;
  const d = tryParseDecimalInput(text);
  if (d === null) ctx.addIssue({ code: "custom", message: DECIMAL_MESSAGE });
  else if (!fitsColumn(d)) ctx.addIssue({ code: "custom", message: DECIMAL_DIGITS_MESSAGE });
  return d;
});
