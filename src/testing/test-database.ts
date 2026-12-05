// 責務: 結合テスト用 DB（farm_flow_web_test）の URL。TEST_DATABASE_URL のデータベース名だけ替える
export const TEST_DB_NAME = "farm_flow_web_test";

export function testDatabaseUrl(): string {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error("TEST_DATABASE_URL が無い");
  const u = new URL(url);
  u.pathname = `/${TEST_DB_NAME}`;
  return u.toString();
}
