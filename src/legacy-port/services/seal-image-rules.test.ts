import { describe, expect, it } from "vitest";
import { SealKind } from "../enums/domain-enums";
import {
  DEFAULT_SIZE_MM,
  buildLogoObjectPath,
  buildObjectPath,
  isJpeg,
  isPng,
  normalizeSizeMm,
} from "./seal-image-rules";

// C# に直接のテストがないため、ソースの定数どおりの値で 1 件ずつ
describe("SealImageRules", () => {
  it("normalizeSizeMm", () => {
    expect(DEFAULT_SIZE_MM).toBe(20);
    expect(normalizeSizeMm(null)).toBe(20);
    expect(normalizeSizeMm(Number.NaN)).toBe(20);
    expect(normalizeSizeMm(5)).toBe(10);
    expect(normalizeSizeMm(50)).toBe(40);
    expect(normalizeSizeMm(25)).toBe(25);
  });

  it("isPng / isJpeg", () => {
    const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
    const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]);
    expect(isPng(png)).toBe(true);
    expect(isPng(jpeg)).toBe(false);
    expect(isJpeg(jpeg)).toBe(true);
    expect(isJpeg(png)).toBe(false);
    expect(isPng(Uint8Array.from([0x89, 0x50]))).toBe(false);
  });

  it("buildObjectPath", () => {
    const id = "AAAAAAAA-0001-0002-0003-000000000004";
    expect(buildObjectPath(id)).toBe("seal/aaaaaaaa000100020003000000000004.png");
    expect(buildObjectPath(id, SealKind.Square)).toBe("seal/aaaaaaaa000100020003000000000004-square.png");
  });

  it("buildLogoObjectPath", () => {
    const id = "aaaaaaaa-0001-0002-0003-000000000004";
    expect(buildLogoObjectPath(id, Uint8Array.from([0xff, 0xd8, 0xff]))).toBe(
      "logo/aaaaaaaa000100020003000000000004.jpg",
    );
    expect(buildLogoObjectPath(id, Uint8Array.from([0x89]))).toBe("logo/aaaaaaaa000100020003000000000004.png");
  });
});
