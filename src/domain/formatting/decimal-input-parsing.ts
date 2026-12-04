// 責務: 数量・単価入力テキストの解析。入力途中（空・単独符号・末尾小数点）は null。WinUI 版 DecimalInputParsing（FarmFlow.Domain/Formatting/DecimalInputParsing.cs）。ja-JP 固定のため culture 引数は持たない
import { Decimal } from "../decimal";

// NumberStyles.Number: 前後の空白・先頭または末尾の符号（両方は不可）・`,` 区切り・`.` 小数点。末尾 `.`（"12."・"1,000."）は途中入力なので通さない
const NUMBER = String.raw`(\d[\d,]*(?:\.\d+)?|\.\d+)`;
const COMPLETE = new RegExp(`^(?:([+-])${NUMBER}|${NUMBER}([+-])?)$`);

export function tryParseDecimalInput(text: string | null | undefined): Decimal | null {
  const m = COMPLETE.exec((text ?? "").trim());
  if (m === null) return null;
  const sign = m[1] ?? m[4];
  const body = (m[2] ?? m[3])!.replace(/,/g, "");
  return Decimal.parse(`${sign === "-" ? "-" : ""}${body.startsWith(".") ? "0" : ""}${body}`);
}
