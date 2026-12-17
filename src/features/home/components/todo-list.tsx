// 責務: ホーム（やること）の行の一覧。行全体が押した先へのリンク。題と件数、題の下に金額と補足を小さく。空なら文言だけ
import Link from "next/link";

import { HOME_COPY, type TodoItem } from "../rules/todo";

/** labelledBy: 見出しの id（一覧の名前を見出しから取り、同じ文言を二重に読ませない） */
export function TodoList({ items, labelledBy }: { items: TodoItem[]; labelledBy: string }) {
  if (items.length === 0) return <p className="text-sm text-muted-foreground">{HOME_COPY.empty}</p>;
  // list-style: none だと Safari／VoiceOver がリストと読まないので role を明示
  return (
    <ul role="list" aria-labelledby={labelledBy} className="divide-y rounded-lg border">
      {items.map((i) => (
        <li key={i.key}>
          <Link
            href={i.href}
            className="flex min-h-12 items-center gap-3 px-4 py-3 outline-none transition-colors hover:bg-muted/60 focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            <div className="min-w-0 flex-1">
              <div className="font-medium break-words">{i.title}</div>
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
