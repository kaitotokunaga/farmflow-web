import { describe, expect, it } from "vitest";
import { DashboardPeriod } from "../enums/domain-enums";
import { resolve } from "./dashboard-period-rules";

describe("DashboardPeriodRulesTests", () => {
  it("Week_is_monday_through_sunday", () => {
    expect(resolve(DashboardPeriod.Week, "2026-08-29")).toEqual({
      from: "2026-08-24",
      to: "2026-08-30",
      label: "週次",
    });
  });
});
