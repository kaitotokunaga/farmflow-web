// 責務: 結合テスト用。失敗するはずの文を savepoint の中で流し、違反した制約の名前（無ければメッセージ）を返す
import type { Db } from "@/platform/db/client";

export async function violated(db: Db, run: (tx: Db) => Promise<unknown>): Promise<string> {
  try {
    await db.transaction(async (tx) => {
      await run(tx);
    });
  } catch (e) {
    const cause = (e as { cause?: { constraint_name?: string; message?: string } }).cause;
    return cause?.constraint_name ?? cause?.message ?? String(e);
  }
  return "(成功した)";
}
