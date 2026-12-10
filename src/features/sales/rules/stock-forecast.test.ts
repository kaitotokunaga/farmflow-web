import { describe, expect, it } from "vitest";
import { Decimal } from "@/core/decimal";
import { formatStockBadge, stockForecast } from "./stock-forecast";

const d = Decimal.parse;

describe("stockForecast", () => {
  it("足りる", () => {
    const f = stockForecast(d("100"), d("30"));
    expect(f.ok).toBe(true);
    expect(f.after.toKey()).toBe("70");
    expect(formatStockBadge(f, "kg")).toBe("在庫あり（現在個：100kg / 残り：70kg）");
  });
  it("足りない", () => {
    const f = stockForecast(d("10"), d("30"));
    expect(f.ok).toBe(false);
    expect(formatStockBadge(f, "kg")).toBe("在庫不足（現在個：10kg / 不足：20kg）");
  });
  it("ちょうど 0 は足りる", () => expect(stockForecast(d("30"), d("30")).ok).toBe(true));
  it("表示は小数 1 桁（0 から遠い方へ丸め、末尾の 0 は落とす）", () => {
    expect(formatStockBadge(stockForecast(d("10"), d("0.25")), "kg")).toBe("在庫あり（現在個：10kg / 残り：9.8kg）");
    expect(formatStockBadge(stockForecast(d("1"), d("0.04")), "kg")).toBe("在庫あり（現在個：1kg / 残り：1kg）");
  });
});
