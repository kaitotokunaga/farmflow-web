// 責務: ホーム（やることと今月の流れ）。見出しを先に出し、中身はそれぞれの読み取りを待って別々に流し込む（Suspense）。表示は機能の部品に任せる
import { Suspense } from "react";

import { Skeleton } from "@/components/ui/skeleton";
import { todayJst } from "@/core/date-only";
import { FlowChart, HOME_COPY, readHomeFlow, readHomeTodos, TodoList } from "@/features/home";
import { requireUser } from "@/platform/auth/require-user";

const HEADING_ID = "home-todo-heading";

export default async function HomePage() {
  await requireUser();
  return (
    <div className="flex flex-col gap-8">
      <section className="flex flex-col gap-3">
        <h2 id={HEADING_ID} className="text-base font-semibold">
          {HOME_COPY.heading}
        </h2>
        <Suspense fallback={<Loading className="h-48" />}>
          <Todos />
        </Suspense>
      </section>
      <section className="flex flex-col gap-3">
        <h2 className="text-base font-semibold">{HOME_COPY.flowHeading}</h2>
        <Suspense fallback={<Loading className="h-56" />}>
          <Flow />
        </Suspense>
      </section>
    </div>
  );
}

function Loading({ className }: { className: string }) {
  return (
    <div aria-busy="true">
      <span className="sr-only">読み込み中</span>
      <Skeleton className={`${className} w-full rounded-lg`} />
    </div>
  );
}

async function Todos() {
  return <TodoList items={await readHomeTodos(todayJst(new Date()))} labelledBy={HEADING_ID} />;
}

async function Flow() {
  return <FlowChart flow={await readHomeFlow(todayJst(new Date()))} />;
}
