// 責務: 取引先詳細（カードとログ）。URL の条件を検証して読み、表示は機能の部品に任せる。自社・無い id は 404。
//       ?entry= は その取引先の入出金だけ修正／内容のダイアログを、?refund= は未充当が正で ?entry= のダイアログが無いときだけ返金のダイアログを出す
import { notFound } from "next/navigation";

import { todayJst } from "@/core/date-only";
import { Id } from "@/core/id";
import {
  getPartnerSummary,
  listPartnerLogs,
  parsePartnerLogFilter,
  PartnerActivityDetail,
  toPartnerLogQuery,
} from "@/features/partners";
import { CashEditDialog, getCashEntryDetail, RefundDialog } from "@/features/settlements";
import { requireUser } from "@/platform/auth/require-user";
import {
  cancelCashEntryAction,
  refundPartnerBalanceAction,
  replaceCashEntryAction,
} from "@/app/(app)/settlement-actions";

export default async function PartnerDetailPage({ params, searchParams }: PageProps<"/partners/[id]">) {
  await requireUser();
  const [{ id: rawId }, query] = await Promise.all([params, searchParams]);
  const id = Id.safeParse(rawId).data;
  if (!id) notFound();
  const summary = await getPartnerSummary(id);
  if (!summary) notFound();
  const filter = parsePartnerLogFilter(query);
  const entryId = Id.safeParse(query.entry).data;
  const [{ rows, hasNext }, entry] = await Promise.all([
    listPartnerLogs(id, filter),
    entryId ? getCashEntryDetail(entryId) : null,
  ]);
  // 別の取引先の入出金は開かない（getCashEntryDetail は取引先を見ない）
  const detail = entry?.partnerId === id ? entry : null;
  const refundSide = query.refund === "receivable" || query.refund === "payable" ? query.refund : null;
  const balance = refundSide === "receivable" ? summary.depositBalance : summary.prepaidBalance;
  const q = toPartnerLogQuery(filter);
  const closeHref = q ? `/partners/${id}?${q}` : `/partners/${id}`;
  return (
    <>
      <PartnerActivityDetail summary={summary} filter={filter} logs={rows} hasNext={hasNext} />
      {detail && (
        <CashEditDialog
          key={detail.id}
          detail={detail}
          replace={replaceCashEntryAction}
          cancel={cancelCashEntryAction}
          closeHref={closeHref}
        />
      )}
      {/* 入出金のダイアログと重ねない */}
      {!detail && refundSide && balance > 0 && (
        <RefundDialog
          partnerId={id}
          partnerName={summary.partnerName}
          side={refundSide}
          balance={balance}
          refund={refundPartnerBalanceAction}
          closeHref={closeHref}
          today={todayJst(new Date())}
        />
      )}
    </>
  );
}
