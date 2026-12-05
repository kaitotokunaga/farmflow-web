import { describe, expect, it } from "vitest";
import { fromDigits, isValidNumber, normalize } from "./invoice-registration";

// C# に直接のテストがないため、ソースの規則どおりの値で 1 件ずつ
describe("InvoiceRegistration", () => {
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
  });
});
