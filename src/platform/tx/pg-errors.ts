// 責務: postgres の制約違反（一意 23505・外部キー 23503）を見分け、違反した制約名を返す。待ちの輪（40P01）も見分ける
import "server-only";

/** Drizzle が包んだエラーは .cause に元のエラーを持つので、たどって探す */
function violatedConstraint(err: unknown, sqlState: string): string | null {
  for (let e = err, i = 0; e && typeof e === "object" && i < 5; e = (e as { cause?: unknown }).cause, i++) {
    const { code, constraint_name } = e as { code?: unknown; constraint_name?: unknown };
    if (code === sqlState) return typeof constraint_name === "string" ? constraint_name : "";
  }
  return null;
}

export const uniqueViolationConstraint = (err: unknown) => violatedConstraint(err, "23505");
export const foreignKeyViolationConstraint = (err: unknown) => violatedConstraint(err, "23503");
/** その SQLSTATE のエラーか（.cause をたどる） */
function hasSqlState(err: unknown, sqlState: string): boolean {
  for (let e = err, i = 0; e && typeof e === "object" && i < 5; e = (e as { cause?: unknown }).cause, i++)
    if ((e as { code?: unknown }).code === sqlState) return true;
  return false;
}

/** 待ちの輪で止められた（deadlock_detected）。READ COMMITTED なので 40001 は起きない */
export const isDeadlock = (err: unknown) => hasSqlState(err, "40P01");
