// 責務: ホーム（やること）。見出しを先に出し、行は読み取りを待って流し込む（Suspense）。表示は機能の部品に任せる
import { Suspense } from "react";

import { Skeleton } from "@/components/ui/skeleton";
import { todayJst } from "@/core/date-only";
import { HOME_COPY, readHomeTodos, TodoList } from "@/features/home";
import { requireUser } from "@/platform/auth/require-user";

const HEADING_ID = "home-todo-heading";

export default async function HomePage() {
  await requireUser();
  return (
    <section className="flex flex-col gap-3">
      <h2 id={HEADING_ID} className="text-base font-semibold">
        {HOME_COPY.heading}
      </h2>
      <Suspense
        fallback={
          <div aria-busy="true">
            <span className="sr-only">読み込み中</span>
            <Skeleton className="h-48 w-full rounded-lg" />
          </div>
        }
      >
        <Todos />
      </Suspense>
    </section>
  );
}

async function Todos() {
  return <TodoList items={await readHomeTodos(todayJst(new Date()))} labelledBy={HEADING_ID} />;
}
