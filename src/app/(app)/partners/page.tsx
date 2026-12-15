// 責務: 取引先一覧。URL の条件を検証して読み、表示は機能の部品に任せる（並びは読み取りの順のまま）
import {
  listPartnerOptions,
  listPartnerSummaries,
  parsePartnerListFilter,
  PartnerActivityList,
  sumPartnerSummaries,
} from "@/features/partners";
import { requireUser } from "@/platform/auth/require-user";

export default async function PartnersPage({ searchParams }: PageProps<"/partners">) {
  await requireUser();
  const filter = parsePartnerListFilter(await searchParams);
  const [rows, totals, options] = await Promise.all([
    listPartnerSummaries(filter),
    sumPartnerSummaries(),
    listPartnerOptions(),
  ]);
  return <PartnerActivityList filter={filter} rows={rows} totals={totals} options={options} />;
}
