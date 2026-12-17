// 責務: ホーム（やること）。見出しを先に出し、行は読み取りを待って流し込む（Suspense）。表示は機能の部品に任せる
import { Suspense } from "react";

import { Skeleton } from "@/components/ui/skeleton";
import { todayJst } from "@/core/date-only";
import { HOME_COPY, readHomeTodos, TodoList } from "@/features/home";
import { requireUser } from "@/platform/auth/require-user";

export default async function HomePage() {
  await requireUser();
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-base font-semibold">{HOME_COPY.heading}</h2>
      <Suspense fallback={<Skeleton className="h-48 w-full rounded-lg" />}>
        <Todos />
      </Suspense>
    </section>
  );
}

async function Todos() {
  return <TodoList items={await readHomeTodos(todayJst(new Date()))} />;
}
