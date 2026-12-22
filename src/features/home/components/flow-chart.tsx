"use client";
// 責務: ホームの「今月の流れ」。仕入と販売の月初からの累計を、先月（灰の破線）と比べる小さな折れ線 2 つ。縦の目盛りは 2 つで共通。数字は今月の端の 1 つだけ、細かい値はツールチップと「数字で見る」の表
import Link from "next/link";
import { useId } from "react";
import { CartesianGrid, Line, LineChart, ReferenceLine, XAxis, YAxis, type TooltipContentProps } from "recharts";

import { ChartContainer, ChartTooltip, type ChartConfig } from "@/components/ui/chart";
import { formatYen } from "@/core/decimal";

import { flowTicks, formatFlowAmount, type Flow, type FlowPoint, type FlowSeries } from "../rules/flow";
import { HOME_COPY } from "../rules/todo";

const STREAMS = [
  { key: "purchase", label: "仕入", color: "var(--flow-purchase)", href: null },
  { key: "sales", label: "販売", color: "var(--flow-sales)", href: "/sales" },
] as const;

export function FlowChart({ flow }: { flow: Flow }) {
  return (
    <div className="flex flex-col gap-2">
      <p className="text-xs text-muted-foreground">
        {flow.month}/1〜{flow.month}/{flow.day}
      </p>
      <div className="grid gap-3 md:grid-cols-2">
        {STREAMS.map((s) => (
          <SeriesCard key={s.key} label={s.label} color={s.color} href={s.href} series={flow[s.key]} flow={flow} />
        ))}
      </div>
    </div>
  );
}

function SeriesCard({
  label,
  color,
  href,
  series,
  flow,
}: {
  label: string;
  color: string;
  href: string | null;
  series: FlowSeries;
  flow: Flow;
}) {
  const title = href ? (
    <Link href={href} className="underline-offset-4 hover:underline">
      {label}
    </Link>
  ) : (
    label
  );
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="flex min-w-0 flex-col gap-2 rounded-lg border p-3">
      <div className="flex items-center justify-between gap-2">
        <h3 id={headingId} className="text-sm font-medium">
          {title}
        </h3>
        {series.hasCurrent && <Legend color={color} />}
      </div>
      {series.hasCurrent ? (
        <>
          <Chart label={label} color={color} series={series} flow={flow} />
          <Table series={series} />
        </>
      ) : (
        <p className="py-6 text-sm text-muted-foreground">{HOME_COPY.flowEmpty(label)}</p>
      )}
    </section>
  );
}

function Legend({ color }: { color: string }) {
  const swatch = (stroke: string, dash?: string) => (
    <svg width="16" height="8" aria-hidden="true">
      <line x1="0" y1="4" x2="16" y2="4" stroke={stroke} strokeWidth="2" strokeDasharray={dash} />
    </svg>
  );
  return (
    <div className="flex items-center gap-3 text-xs text-muted-foreground">
      <span className="flex items-center gap-1">{swatch(color)}今月</span>
      <span className="flex items-center gap-1">{swatch("var(--muted-foreground)", "3 3")}先月</span>
    </div>
  );
}

function Chart({ label, color, series, flow }: { label: string; color: string; series: FlowSeries; flow: Flow }) {
  const config = { current: { label: "今月", color }, previous: { label: "先月" } } satisfies ChartConfig;
  const last = series.points.length;
  const endIndex = flow.day - 1;
  const yTicks = flowTicks(flow.yMax, flow.yMin);
  return (
    <div
      role="img"
      aria-label={`${label} 今月 ${formatFlowAmount(series.total)}、先月の同じ日まで ${formatFlowAmount(series.previousSameDay)}`}
    >
      <ChartContainer config={config} className="aspect-auto h-44 w-full">
        <LineChart data={series.points} margin={{ top: 22, right: 12, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} />
          <XAxis
            dataKey="day"
            type="number"
            domain={[1, last]}
            ticks={[1, 8, 15, 22, last]}
            tickLine={false}
            axisLine={false}
            tickMargin={6}
          />
          <YAxis
            domain={[yTicks[0], yTicks[yTicks.length - 1]]}
            ticks={yTicks}
            tickFormatter={(v: number) => formatFlowAmount(v)}
            tickLine={false}
            axisLine={false}
            width={72}
          />
          {/* 累計が負の月だけ 0 の線（既定の色は ChartContainer が grid と同じ border の色にそろえる） */}
          {yTicks[0] < 0 && <ReferenceLine y={0} />}
          <ChartTooltip
            cursor={{ strokeWidth: 1 }}
            content={(p: TooltipContentProps) => <Tip {...p} month={flow.month} />}
          />
          <Line
            dataKey="previous"
            stroke="var(--muted-foreground)"
            strokeWidth={1.5}
            strokeDasharray="4 4"
            dot={false}
            activeDot={false}
            isAnimationActive={false}
          />
          <Line
            dataKey="current"
            stroke="var(--color-current)"
            strokeWidth={2}
            isAnimationActive={false}
            activeDot={{ r: 4 }}
            dot={({ index, cx, cy }) =>
              index === endIndex && cx != null && cy != null ? (
                <EndMark key="end" cx={cx} cy={cy} right={index > last / 2} text={formatFlowAmount(series.total)} />
              ) : (
                <g key={index} />
              )
            }
          />
        </LineChart>
      </ChartContainer>
    </div>
  );
}

/** 今月の端の点（8px）と累計のラベル。右半分なら点の左に、上の端に近ければ点の下に置く */
function EndMark({ cx, cy, right, text }: { cx: number; cy: number; right: boolean; text: string }) {
  return (
    <g>
      <circle cx={cx} cy={cy} r={4} fill="var(--color-current)" stroke="var(--background)" strokeWidth={2} />
      <text
        x={right ? cx - 8 : cx + 8}
        y={cy < 20 ? cy + 18 : cy - 10}
        textAnchor={right ? "end" : "start"}
        // 先月の線の上に重なっても読めるよう、地の色で縁取る
        stroke="var(--background)"
        strokeWidth={3}
        paintOrder="stroke"
        className="fill-foreground text-xs font-medium tabular-nums"
      >
        {text}
      </text>
    </g>
  );
}

function Tip({ active, payload, month }: TooltipContentProps & { month: number }) {
  const p = payload?.[0]?.payload as FlowPoint | undefined;
  if (!active || !p) return null;
  return (
    <div className="grid gap-0.5 rounded-lg border bg-background px-2.5 py-1.5 text-xs shadow-xl">
      <div className="font-medium">
        {/* 今日より後は今月の日付とは限らない（今月が先月より短い月の 31 日など）ので日だけ */}
        {p.current !== null ? `${month}/${p.day} まで` : `${p.day} 日まで`}
      </div>
      {p.current !== null && (
        <div className="tabular-nums">
          今月 {formatFlowAmount(p.current)}（外税 {formatFlowAmount(p.ex)}／内税 {formatFlowAmount(p.inc)}）
        </div>
      )}
      {p.previous !== null && (
        <div className="tabular-nums text-muted-foreground">先月 {formatFlowAmount(p.previous)}</div>
      )}
    </div>
  );
}

function Table({ series }: { series: FlowSeries }) {
  const yen = (n: number | null) => (n === null ? "—" : formatYen(n));
  return (
    <details className="text-xs">
      <summary className="cursor-pointer text-muted-foreground">数字で見る</summary>
      <table className="mt-2 w-full tabular-nums">
        <thead className="text-muted-foreground">
          <tr>
            <th className="text-left font-normal">日</th>
            <th className="text-right font-normal">今月の累計</th>
            <th className="text-right font-normal">先月の累計</th>
          </tr>
        </thead>
        <tbody>
          {series.points.map((p) => (
            <tr key={p.day}>
              <td>{p.day}</td>
              <td className="text-right">{yen(p.current)}</td>
              <td className="text-right">{yen(p.previous)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}
