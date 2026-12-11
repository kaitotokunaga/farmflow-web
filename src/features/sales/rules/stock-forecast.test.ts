import { describe, expect, it } from "vitest";
import { Decimal } from "@/core/decimal";
import { formatStockBadge, lineStockForecasts, stockForecast } from "./stock-forecast";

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

describe("lineStockForecasts（1 明細の在庫見込みを在庫のキーごとに）", () => {
  const stock: Record<string, string> = { "S:A": "400", "S:B": "250", "S:": "400" };
  const balance = (specId: string, partnerId: string | null) => d(stock[`${specId}:${partnerId ?? ""}`] ?? "0");
  const use = (partnerId: string | null, q: string) => ({ specId: "S", partnerId, quantity: d(q) });

  it("同じキーの 2 つの紐づけ（同じ仕入先の 2 つの仕入）は足してから見る: 300 + 200 を 400 に対して → 100 不足", () => {
    const r = lineStockForecasts([use("A", "300"), use("A", "200")], [], balance);
    expect(r).toHaveLength(1);
    expect(r[0].forecast.ok).toBe(false);
    expect(r[0].forecast.after.toKey()).toBe("-100");
  });
  it("仕入先で分けない区分（仕入先 null）も同じキーで足す", () => {
    const r = lineStockForecasts([use(null, "300"), use(null, "200")], [], balance);
    expect(r.map((x) => x.forecast.after.toKey())).toEqual(["-100"]);
  });
  it("別のキーは別々に見る（A は足り、B は足りない）", () => {
    const r = lineStockForecasts([use("A", "300"), use("B", "300")], [], balance);
    expect(r.map((x) => [x.use.partnerId, x.forecast.ok, x.forecast.after.toKey()])).toEqual([
      ["A", true, "100"],
      ["B", false, "-50"],
    ]);
  });
  it("編集: 同じ明細の保存済みの量を同じキーに足し戻す", () => {
    const r = lineStockForecasts([use("A", "300"), use("A", "200")], [use("A", "150")], balance);
    expect(r[0].forecast.current.toKey()).toBe("550");
    expect(r[0].forecast.ok).toBe(true);
  });
});
