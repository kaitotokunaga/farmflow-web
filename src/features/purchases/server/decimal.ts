// 責務: 仕入の server で使う十進値の小さな共通部品
import { Decimal } from "@/core/decimal";

export const decOrNull = (s: string | null) => (s === null ? null : Decimal.parse(s));
