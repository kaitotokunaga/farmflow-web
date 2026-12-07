// 責務: 収穫の一覧。URL の条件を検証して読み、表示は機能の部品に任せる
import { todayJst } from "@/core/date-only";
import {
  HarvestList,
  listHarvestCategories,
  listHarvests,
  listHarvestSpecs,
  parseHarvestFilter,
} from "@/features/purchases";
import { requireUser } from "@/platform/auth/require-user";

export default async function HarvestsPage({ searchParams }: PageProps<"/harvests">) {
  await requireUser();
  const query = await searchParams;
  const today = todayJst(new Date());
  const filter = parseHarvestFilter(query, today);
  const [page, categories] = await Promise.all([listHarvests(filter), listHarvestCategories()]);
  // 絞り込みで区分を替えたらすぐ選べるよう、対象の区分の品目：規格をまとめて読む（区分は少ない）
  const specs = Object.fromEntries(
    await Promise.all(categories.map(async (c) => [c.id, await listHarvestSpecs(c.id)] as const)),
  );
  return <HarvestList today={today} filter={filter} categories={categories} specs={specs} page={page} />;
}
