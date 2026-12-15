// 責務: 取引先詳細（カードとログ）。URL の条件を検証して読み、表示は機能の部品に任せる。自社・無い id は 404
import { notFound } from "next/navigation";

import { Id } from "@/core/id";
import { getPartnerSummary, listPartnerLogs, parsePartnerLogFilter, PartnerActivityDetail } from "@/features/partners";
import { requireUser } from "@/platform/auth/require-user";

export default async function PartnerDetailPage({ params, searchParams }: PageProps<"/partners/[id]">) {
  await requireUser();
  const [{ id }, query] = await Promise.all([params, searchParams]);
  if (!Id.safeParse(id).success) notFound();
  const summary = await getPartnerSummary(id);
  if (!summary) notFound();
  const filter = parsePartnerLogFilter(query);
  const { rows, hasNext } = await listPartnerLogs(id, filter);
  return <PartnerActivityDetail summary={summary} filter={filter} logs={rows} hasNext={hasNext} />;
}
