// 責務: 請求／支払の自動作成の名称・束ね方・入力の検証、締め待ち画面の条件と文言。WinUI 版 SettlementAutoCreateService と UiCopy と同じ結果。純関数（今日は引数）
import { z } from "zod";

import { addDays, addMonths, formatDateSlash } from "@/core/date-only";
import { Id } from "@/core/id";
import { first, parsePeriod, summaryText, type Query } from "@/core/list-query";
import type { DateOnly } from "@/core/primitives";

import type { Side } from "./settlement-close";
import { documentKindLabel, partnerLabel, sideLabel } from "./settlement-input";
import { INPUT_ERROR_CAPTION } from "./settlement-text";

// 締め待ちの URL
export type ClosingQuery = { side: Side; from: DateOnly; to: DateOnly };

export function parseClosingQuery(query: Query, today: DateOnly): ClosingQuery {
  return { side: first(query.side) === "payable" ? "payable" : "receivable", ...parsePeriod(query, today) };
}

export function closingHref(q: Partial<ClosingQuery>): string {
  const p = new URLSearchParams();
  for (const k of ["side", "from", "to"] as const) if (q[k] !== undefined) p.set(k, q[k]);
  const s = p.toString();
  return s ? `/closing?${s}` : "/closing";
}

// 入力の検証
export const AUTO_CREATE_MESSAGES = {
  periodRequired: "開始日・終了日を選んでください。",
  periodOrder: "開始日は終了日以前にしてください。",
  categoryRequired: "区分を1件以上選んでください。",
} as const;
export const partnerRequiredMessage = (side: Side) => `${partnerLabel(side)}を1件以上選んでください。`;

const isDate = (s: string) => z.iso.date().safeParse(s).success;

export const AutoCreateInput = z
  .object({
    side: z.enum(["receivable", "payable"]),
    from: z.string(),
    to: z.string(),
    selections: z.array(z.object({ partnerId: Id, categoryIds: z.array(Id) })),
    importCarryovers: z.boolean().default(true),
  })
  .superRefine((v, ctx) => {
    const issue = (message: string) => ctx.addIssue({ code: "custom", message, path: [] });
    if (!isDate(v.from) || !isDate(v.to)) return issue(AUTO_CREATE_MESSAGES.periodRequired);
    if (v.from > v.to) return issue(AUTO_CREATE_MESSAGES.periodOrder);
    if (v.selections.some((s) => s.categoryIds.length === 0)) return issue(AUTO_CREATE_MESSAGES.categoryRequired);
    if (v.selections.length === 0) return issue(partnerRequiredMessage(v.side));
  })
  .transform((v) => {
    const byPartner = new Map<string, Set<string>>();
    for (const s of v.selections) {
      const set = byPartner.get(s.partnerId) ?? new Set<string>();
      s.categoryIds.forEach((c) => set.add(c));
      byPartner.set(s.partnerId, set);
    }
    return {
      side: v.side,
      from: v.from as DateOnly,
      to: v.to as DateOnly,
      selections: [...byPartner].map(([partnerId, c]) => ({ partnerId, categoryIds: [...c] })),
      importCarryovers: v.importCarryovers,
    };
  });
export type AutoCreateInput = z.infer<typeof AutoCreateInput>;

// 名称: 同じ月の 1 日〜末日なら月の形、それ以外は範囲の形
export function autoCreateName(side: Side, partnerName: string, from: DateOnly, to: DateOnly): string {
  const wholeMonth = from.endsWith("-01") && to === addDays(addMonths(from, 1), -1);
  const span = wholeMonth ? `${Number(from.slice(5, 7))}月` : `${formatDateSlash(from)}〜${formatDateSlash(to)}`;
  return `${partnerName} ${span}分${sideLabel(side)}`;
}

// 束ね方
export type PendingDocument = {
  id: string;
  partnerId: string;
  partnerName: string;
  date: DateOnly;
  categoryIds: readonly string[];
};

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export function bundleForAutoCreate(
  documents: readonly PendingDocument[],
  selections: AutoCreateInput["selections"],
): { partnerId: string; partnerName: string; documentIds: string[] }[] {
  const chosen = new Map(selections.map((s) => [s.partnerId, new Set(s.categoryIds)]));
  const bundles = new Map<string, { partnerId: string; partnerName: string; oldest: string; documentIds: string[] }>();
  for (const doc of documents) {
    const cats = chosen.get(doc.partnerId);
    if (!cats || !doc.categoryIds.some((c) => cats.has(c))) continue;
    const b = bundles.get(doc.partnerId);
    if (!b)
      bundles.set(doc.partnerId, {
        partnerId: doc.partnerId,
        partnerName: doc.partnerName,
        oldest: doc.date,
        documentIds: [doc.id],
      });
    else {
      b.documentIds.push(doc.id);
      if (doc.date < b.oldest) b.oldest = doc.date;
    }
  }
  return [...bundles.values()]
    .sort((a, b) => cmp(a.oldest, b.oldest) || cmp(a.partnerName, b.partnerName) || cmp(a.partnerId, b.partnerId))
    .map(({ partnerId, partnerName, documentIds }) => ({ partnerId, partnerName, documentIds: documentIds.sort(cmp) }));
}

// 画面の行の選択
export type PendingRowKey = string;
export const pendingRowKey = (r: { partnerId: string; categoryId: string }): PendingRowKey =>
  `${r.partnerId}\u0000${r.categoryId}`;

export function toSelections(
  rows: readonly { partnerId: string; categoryId: string }[],
  excluded: ReadonlySet<PendingRowKey>,
): AutoCreateInput["selections"] {
  const byPartner = new Map<string, string[]>();
  for (const r of rows) {
    if (excluded.has(pendingRowKey(r))) continue;
    byPartner.set(r.partnerId, [...(byPartner.get(r.partnerId) ?? []), r.categoryId]);
  }
  return [...byPartner].map(([partnerId, categoryIds]) => ({ partnerId, categoryIds }));
}

export const pendingRowText = (
  side: Side,
  r: { documentCount: number; taxExcluded: number; taxIncluded: number; unconfirmedCount: number },
): string => `${documentKindLabel(side)} ${summaryText({ count: r.documentCount, ...r })}`;

// 文言（WinUI の UiCopy・SettlementUnitListPage と同じ）
export const pendingDescription = (side: Side) =>
  `対象期間中に未算入の${documentKindLabel(side)}がある${partnerLabel(side)}から、作成する相手を選べます。未算入の${documentKindLabel(side)}だけを束ねます。`;
export const pendingEmptyText = (side: Side) =>
  `対象期間中に未算入の${documentKindLabel(side)}がある${partnerLabel(side)}はありません。`;
export const beforePeriodText = (side: Side, count: number, oldest: DateOnly) =>
  `期間より前に未算入の${documentKindLabel(side)}が ${count} 件あります（最古 ${formatDateSlash(oldest)}）。`;
export const INCLUDE_BEFORE_LABEL = "期間に含める";
export const SELECT_ALL_LABEL = "すべて選択";
export const CLEAR_ALL_LABEL = "すべて解除";
export const SIDE_TAB_LABEL = { receivable: "請求側", payable: "支払側" } as const;
export const selectedCountText = (side: Side, n: number) => `${partnerLabel(side)} ${n} 件を選んでいます`;

export const autoCreateConfirmCopy = (side: Side, partnerCount: number, unpricedCount: number) => ({
  title: `${sideLabel(side)}の自動作成`,
  fact: `${partnerLabel(side)} ${partnerCount} 件に${sideLabel(side)}を作成します。`,
  ...(unpricedCount > 0 ? { caption: `単価未入力が ${unpricedCount} 件あります` } : {}),
  confirmLabel: "実行" as const,
  cancelLabel: "キャンセル" as const,
});

export const AUTO_CREATE_BUSY = "自動作成しています…";
export const IMPORT_CARRYOVERS_LABEL = "未解消の差額を繰越として取り込む（既定オン）";
/** 取り込んだ繰越は n > 0 のときだけ改行で足す（WinUI List:654-655） */
export const autoCreateResultText = (side: Side, createdCount: number, importedCount = 0) =>
  (createdCount === 0 ? "作成対象はありませんでした。" : `${createdCount} 件の${sideLabel(side)}を作成しました。`) +
  (importedCount > 0 ? `\n繰越取込 ${importedCount} 件。` : "");
export const openListLabel = (side: Side) => `${sideLabel(side)}一覧を開く`;

const INPUT_SHORTAGE: readonly string[] = Object.values(AUTO_CREATE_MESSAGES);

/** rules は platform を import しない（C2）ので誤りの種類はここに書く */
export function autoCreateErrorCopy(
  side: Side,
  error: { code: "invalid_input" | "conflict" | "rule_violation"; message: string },
): { title: string; description: string } {
  if (error.code === "invalid_input") {
    if (INPUT_SHORTAGE.includes(error.message))
      return { title: "入力不足", description: `${error.message}\n${INPUT_ERROR_CAPTION}` };
    if (error.message === partnerRequiredMessage(side)) return { title: "自動作成", description: error.message };
  }
  return {
    title: "自動作成に失敗しました",
    description: `${error.message}\n内容を確認して、もう一度操作してください。`,
  };
}
