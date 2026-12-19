import { describe, expect, it } from "vitest";

import { dumpFileName } from "./dump-file-name";

describe("dumpFileName", () => {
  it("日本時間の farmflow-YYYYMMDD-HHmmss.dump", () => {
    expect(dumpFileName(new Date("2026-12-19T03:04:05Z"))).toBe("farmflow-20261219-120405.dump");
  });

  it("日本時間で日付をまたぐ", () => {
    expect(dumpFileName(new Date("2026-12-31T15:00:00Z"))).toBe("farmflow-20270101-000000.dump");
  });
});
