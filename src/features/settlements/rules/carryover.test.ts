import { describe, expect, it } from "vitest";

import { cashCarryoverApplied } from "./carryover";

const a = (o: {
  entryDate: string;
  allocationDate: string;
  amount: number;
  entryAmount?: number;
  entryCancelled?: boolean;
}) => ({
  entryAmount: 1000,
  entryCancelled: false,
  ...o,
});

describe("SettlementBalanceServiceTests", () => {
  it("Cash_carryover_applied_counts_only_later_allocations", () => {
    expect(
      cashCarryoverApplied([
        a({ entryDate: "2098-08-15", allocationDate: "2098-08-20", amount: 700, entryAmount: 1000 }),
        a({ entryDate: "2098-08-20", allocationDate: "2098-08-20", amount: 300, entryAmount: 500 }),
      ]),
    ).toBe(700);
  });

  it("Web 版のみ: 取り消した入金・負の入金の充当は数えない", () => {
    expect(
      cashCarryoverApplied([
        a({ entryDate: "2098-08-15", allocationDate: "2098-08-20", amount: 700, entryCancelled: true }),
        a({ entryDate: "2098-08-15", allocationDate: "2098-08-20", amount: 200, entryAmount: -500 }),
        a({ entryDate: "2098-08-15", allocationDate: "2098-08-20", amount: 100, entryAmount: 0 }),
      ]),
    ).toBe(0);
  });
});
