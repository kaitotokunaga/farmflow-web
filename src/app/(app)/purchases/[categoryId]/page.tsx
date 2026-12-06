// 責務: 仕入の一覧（区分ごと）。?month=YYYY-MM（既定は今月・JST）と ?page= を検証して読み、表示は機能の部品に任せる
import { notFound } from "next/navigation";

import { addMonths, todayJst } from "@/core/date-only";
import type { DateOnly } from "@/core/primitives";
import { listPurchaseCategories, listPurchases, PurchaseList } from "@/features/purchases";
import { requireUser } from "@/platform/auth/require-user";

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const PAGE = /^[1-9]\d{0,5}$/;

const shift = (month: string, n: number) => addMonths(`${month}-01` as DateOnly, n).slice(0, 7);

export default async function PurchasesPage({ params, searchParams }: PageProps<"/purchases/[categoryId]">) {
  await requireUser();
  const [{ categoryId }, query] = await Promise.all([params, searchParams]);
  const category = (await listPurchaseCategories()).find((c) => c.id === categoryId);
  if (!category) notFound();
  // 不正な値は既定に戻す（listPurchases は検証しない）
  const m = typeof query.month === "string" && MONTH.test(query.month) ? query.month : null;
  const month = m ?? todayJst(new Date()).slice(0, 7);
  const page = typeof query.page === "string" && PAGE.test(query.page) ? Number(query.page) : 1;
  const { rows, hasNext } = await listPurchases(categoryId, month, page);
  return (
    <PurchaseList
      categoryId={categoryId}
      month={month}
      prevMonth={shift(month, -1)}
      nextMonth={shift(month, 1)}
      page={page}
      hasNext={hasNext}
      rows={rows}
    />
  );
}
