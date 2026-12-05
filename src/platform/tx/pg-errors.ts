// 責務: postgres の一意制約違反（23505）を見分け、違反した制約名を返す
import "server-only";

/** Drizzle が包んだエラーは .cause に元のエラーを持つので、たどって探す */
export function uniqueViolationConstraint(err: unknown): string | null {
  for (let e = err, i = 0; e && typeof e === "object" && i < 5; e = (e as { cause?: unknown }).cause, i++) {
    const { code, constraint_name } = e as { code?: unknown; constraint_name?: unknown };
    if (code === "23505") return typeof constraint_name === "string" ? constraint_name : "";
  }
  return null;
}
