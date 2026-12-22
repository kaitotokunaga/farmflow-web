// 責務: ホームの「今月の流れ」。日ごとの伝票の合計から、今月（1 日〜今日）と先月（1 日〜月末）の累計の線を作る。純粋関数（今日は引数）
import { addMonths } from "@/core/date-only";

export type FlowStream = "purchase" | "sales";
export type FlowRow = { bizDate: string; stream: FlowStream; amountTaxExcluded: number; amountTaxIncluded: number };
export type FlowPoint = { day: number; current: number | null; previous: number | null; ex: number; inc: number };
export type FlowSeries = { points: FlowPoint[]; total: number; previousSameDay: number; hasCurrent: boolean };
/** month・day: 今日の月と日（見出しの期間とツールチップの日付） */
/** yMax・yMin: 2 つの図で共通の縦の上端・下端の元（yMin は 0 以下。累計が負の月だけ負） */
export type Flow = { purchase: FlowSeries; sales: FlowSeries; yMax: number; yMin: number; month: number; day: number };

const daysIn = (ym: string) => {
  const [y, m] = ym.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
};

function buildSeries(rows: readonly FlowRow[], thisMonth: string, prevMonth: string, today: number): FlowSeries {
  const length = Math.max(daysIn(thisMonth), daysIn(prevMonth));
  const prevDays = daysIn(prevMonth);
  const cur = Array.from({ length }, () => ({ ex: 0, inc: 0 }));
  const prev = Array<number>(length).fill(0);
  let hasCurrent = false;
  for (const r of rows) {
    const ym = r.bizDate.slice(0, 7);
    const i = Number(r.bizDate.slice(8, 10)) - 1;
    if (ym === thisMonth && i < today) {
      cur[i].ex += r.amountTaxExcluded;
      cur[i].inc += r.amountTaxIncluded;
      if (r.amountTaxExcluded + r.amountTaxIncluded !== 0) hasCurrent = true;
    } else if (ym === prevMonth) prev[i] += r.amountTaxExcluded + r.amountTaxIncluded;
  }
  let ex = 0;
  let inc = 0;
  let p = 0;
  const points = cur.map((c, i) => {
    ex += c.ex;
    inc += c.inc;
    p += prev[i];
    const day = i + 1;
    return { day, current: day <= today ? ex + inc : null, previous: day <= prevDays ? p : null, ex, inc };
  });
  return {
    points,
    total: ex + inc,
    previousSameDay: points[Math.min(today, prevDays) - 1].previous ?? 0,
    hasCurrent,
  };
}

export function buildFlow(rows: readonly FlowRow[], today: string): Flow {
  const thisMonth = today.slice(0, 7);
  const prevMonth = addMonths(`${thisMonth}-01`, -1).slice(0, 7);
  const day = Number(today.slice(8, 10));
  const series = (stream: FlowStream) =>
    buildSeries(
      rows.filter((r) => r.stream === stream),
      thisMonth,
      prevMonth,
      day,
    );
  const purchase = series("purchase");
  const sales = series("sales");
  // 最大・最小は今月と先月の累計から（返品で減る月があるので点ごとに見る）。0 は必ず含む。「まだありません」の図は数えない
  const values = [purchase, sales]
    .filter((x) => x.hasCurrent)
    .flatMap((x) => x.points.flatMap((pt) => [pt.current ?? 0, pt.previous ?? 0]));
  const yMax = Math.max(0, ...values);
  const yMin = Math.min(0, ...values);
  return { purchase, sales, yMax, yMin, month: Number(thisMonth.slice(5)), day };
}

/**
 * 縦の目盛り（2 つの図で共通）: 幅（max - min）の半分以上の 1・2・5 × 10^k の刻みで、0 を通って min から max までを覆う。
 * min は 0 以下（累計が負の月だけ負）
 */
export function flowTicks(max: number, min = 0): number[] {
  const half = (max - min) / 2;
  if (half <= 0) return [0];
  const mag = 10 ** Math.floor(Math.log10(half));
  const step = [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= half)!;
  const lo = Math.floor(min / step);
  return Array.from({ length: Math.ceil(max / step) - lo + 1 }, (_, i) => (lo + i) * step);
}

/** 図の値: 絶対値が 1 万円以上は「312 万円」、未満は「8,500 円」。負は同じ書式に - を付ける */
export function formatFlowAmount(n: number): string {
  const sign = n < 0 ? "-" : "";
  const a = Math.abs(n);
  return (
    sign + (a >= 10000 ? `${Math.round(a / 10000).toLocaleString("ja-JP")} 万円` : `${a.toLocaleString("ja-JP")} 円`)
  );
}
