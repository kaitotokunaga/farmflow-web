// 責務: 仕入の明細に紐づいた販売へのリンクの並び（販売の画面で紐づけを外す。設計 2026-12-10-sales-entry-allocation §5.7）
import Link from "next/link";

import type { LinkedSale } from "../server/line-allocations";

export function LinkedSalesLinks({ sales }: { sales: LinkedSale[] }) {
  return (
    <ul className="flex flex-col gap-1 text-sm">
      {sales.map((s) => (
        <li key={s.salesLineId}>
          <Link href={`/sales/${s.salesDocumentId}?line=${s.salesLineId}`} className="underline underline-offset-4">
            販売 {s.documentNumber} {s.customerName} {s.quantity}kg
          </Link>
        </li>
      ))}
    </ul>
  );
}
