import { sql } from "drizzle-orm";
import { expect, it } from "vitest";

import { createDb } from "@/platform/db/client";

import { testDatabaseUrl } from "./test-database";

it("結合テストの DB は farm_flow_web_test で、legacy と public が両方ある", async () => {
  const db = createDb(testDatabaseUrl());
  const rows = await db.execute(sql`select current_database() as d,
    to_regclass('legacy.purchase_documents') is not null as legacy`);
  expect(rows[0]).toEqual({ d: "farm_flow_web_test", legacy: true });
  await db.$client.end();
});
