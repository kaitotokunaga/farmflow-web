import { readFileSync } from "node:fs";

import { expect, it } from "vitest";

import { latestSchemaVersion } from "./schema-version";

it("latestSchemaVersion は _journal.json の最後の tag", () => {
  const journal = JSON.parse(readFileSync("drizzle/meta/_journal.json", "utf8")) as { entries: { tag: string }[] };
  expect(latestSchemaVersion()).toMatch(/^\d{4}_/);
  expect(latestSchemaVersion()).toBe(journal.entries.at(-1)?.tag);
});
