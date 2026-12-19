// 責務: コードが知っている最新のマイグレーションの名前（drizzle/meta/_journal.json の最後の tag。バックアップの schemaVersion）
import journal from "../../../drizzle/meta/_journal.json";

export function latestSchemaVersion(): string {
  return journal.entries[journal.entries.length - 1].tag;
}
