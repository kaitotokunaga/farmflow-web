import { describe, expect, it } from "vitest";

import { digitsOnly, fromDigits, isValidDigits, isValidNumber, normalize } from "./invoice-registration";

// C# に直接のテストがないため、ソースの規則どおりの値で 1 件ずつ（legacy-port から移した）
describe("invoice-registration", () => {
  it("isValidNumber", () => {
    expect(isValidNumber(" T1234567890123 ")).toBe(true);
    expect(isValidNumber("T123456789012")).toBe(false);
    expect(isValidNumber("1234567890123")).toBe(false);
    expect(isValidNumber(null)).toBe(false);
  });

  it("normalize", () => {
    expect(normalize(" t1234567890123 ")).toBe("T1234567890123");
    expect(normalize("1234567890123")).toBe("T1234567890123");
    expect(normalize("  ")).toBeNull();
  });

  it("fromDigits", () => {
    expect(fromDigits("123-4567-890123")).toBe("T1234567890123");
    expect(fromDigits("abc")).toBeNull();
    expect(fromDigits(null)).toBeNull();
  });

  it("isValidDigits", () => {
    expect(isValidDigits("1234567890123")).toBe(true);
    expect(isValidDigits("123456789012")).toBe(false);
    expect(isValidDigits("123456789012a")).toBe(false);
    expect(isValidDigits("")).toBe(false);
    expect(isValidDigits(null)).toBe(false);
  });

  it("digitsOnly", () => {
    expect(digitsOnly("T1234567890123")).toBe("1234567890123");
    expect(digitsOnly(" t123 ")).toBe("123");
    expect(digitsOnly(null)).toBe("");
  });
});
