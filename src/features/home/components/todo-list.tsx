// 責務: ホーム（やること）の行の一覧。行全体が押した先へのリンク。題と件数、題の下に金額と補足を小さく。空なら文言だけ
import Link from "next/link";

import { HOME_COPY, type TodoItem } from "../rules/todo";

export function TodoList({ items }: { items: TodoItem[] }) {
  if (items.length === 0) return <p className="text-sm text-muted-foreground">{HOME_COPY.empty}</p>;
  return (
    <ul aria-label={HOME_COPY.heading} className="divide-y rounded-lg border">
      {items.map((i) => (
        <li key={i.key}>
          <Link
            href={i.href}
            className="flex min-h-12 items-center gap-3 px-4 py-3 outline-none transition-colors hover:bg-muted/60 focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            <div className="min-w-0 flex-1">
              <div className="font-medium break-all">{i.title}</div>
              {i.amountLines.map((l, n) => (
                <div key={n} className="text-xs text-muted-foreground">
                  {l}
                </div>
              ))}
              {i.note && <div className="text-xs text-muted-foreground">{i.note}</div>}
            </div>
            <span className="shrink-0 text-right tabular-nums">{i.count} 件</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
