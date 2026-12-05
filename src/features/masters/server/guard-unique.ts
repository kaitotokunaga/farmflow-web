// 責務: DB の一意違反を、入力のその欄の誤りに変える（名前の重複・同じ日の世代など）
import "server-only";

import { BusinessError } from "@/platform/errors";
import { uniqueViolationConstraint } from "@/platform/tx/pg-errors";

/** constraint 名 → 欄と文言。合わない一意違反とほかのエラーはそのまま投げる */
export async function guardUnique<T>(
  rules: Record<string, { field: string; message: string }>,
  run: () => Promise<T>,
): Promise<T> {
  try {
    return await run();
  } catch (err) {
    const rule = rules[uniqueViolationConstraint(err) ?? ""];
    if (rule) throw new BusinessError("invalid_input", rule.message, { [rule.field]: [rule.message] });
    throw err;
  }
}

export const duplicateName = (constraint: string) => ({
  [constraint]: { field: "name", message: "同じ名前があります" },
});
