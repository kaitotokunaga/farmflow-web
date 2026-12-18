// 責務: 請求／支払の印刷調整（マージのグループ・規格表示の上書き）の操作・検証・保存の形と、対象取引から外れた伝票とマージ済みの行を落とす。
//       WinUI 版 SettlementPrintMergeService（CanMergeSameItem・Prune・PruneLineSpecs・ShowsSpec）・SettlementPrintMergeEditor の操作と同じ結果
import type { TaxMode } from "@/core/document-amounts";
import type { DateOnly } from "@/core/primitives";
import { isNullOrWhiteSpace } from "@/core/strings";

import type { SourceDocument } from "./version-content";
import { printLayout, type PrintLayout } from "./version-snapshot";

type Group = PrintLayout["mergeGroups"][number];
type LineSpec = PrintLayout["lineSpecs"][number];

const key = (x: { documentId: string; lineId: string }) => `${x.documentId}|${x.lineId}`;

/** 対象取引の明細（印刷調整に要る値だけ） */
export type LayoutLine = {
  documentId: string;
  lineId: string;
  /** 品目なし（切替で入りうる）は null。マージできない */
  itemId: string | null;
  specId: string;
  sourcePartnerId: string | null;
  unitPriceTaxMode: TaxMode;
  date: DateOnly;
  /** 区分が規格を使うか。偽なら帳票は規格を出さない（buildVersionContent） */
  usesSpecs: boolean;
  /** 区分の既定（usesSpecs && printSpecOnDocuments） */
  defaultShowSpec: boolean;
};

/** 対象取引の伝票（readSourceDocuments）から印刷調整の明細へ。伝票の順 → 明細の順 */
export const layoutLinesOf = (documents: readonly SourceDocument[]): LayoutLine[] =>
  documents.flatMap((d) =>
    d.lines.map((l) => ({
      documentId: d.id,
      lineId: l.lineId,
      itemId: l.itemId,
      specId: l.specId,
      sourcePartnerId: l.sourcePartnerId,
      unitPriceTaxMode: l.unitPriceTaxMode,
      date: d.date,
      usesSpecs: l.usesSpecs,
      defaultShowSpec: l.usesSpecs && l.printSpecOnDocuments,
    })),
  );

export const MERGE_NEEDS_TWO = "マージするには明細を2件以上選んでください。";
export const MERGE_SAME_ITEM = "同じ単価税区分かつ同じ品目の明細だけマージできます。規格が違っても構いません。";
export const DUPLICATE_GROUP = "同じマージが2つあります。";
const MEMO_MAX = 2000;

type MergeKey = Pick<LayoutLine, "itemId" | "unitPriceTaxMode">;

/** 品目があり、同じ品目かつ同じ単価税区分（規格は違ってよい） */
export const canMerge = (a: MergeKey, b: MergeKey): boolean =>
  a.itemId !== null && a.itemId === b.itemId && a.unitPriceTaxMode === b.unitPriceTaxMode;

/** まだチェックが無ければ品目のある行、あれば anchor（チェックのある行のうち表でいちばん上）と canMerge の行 */
export const canCheck = (line: LayoutLine, anchor: LayoutLine | null): boolean =>
  line.itemId !== null && (anchor === null || canMerge(anchor, line));

const newest = (dates: readonly DateOnly[]) => dates.reduce((a, b) => (a > b ? a : b));

/** selected は表の順。成功は新しいグループを足し、メンバーの lineSpecs を捨てた layout */
export function addMergeGroup(
  layout: PrintLayout,
  selected: readonly LayoutLine[],
  newId: string,
): { ok: true; layout: PrintLayout } | { ok: false; message: string } {
  if (selected.length < 2) return { ok: false, message: MERGE_NEEDS_TWO };
  const [first] = selected;
  if (selected.some((l) => !canMerge(first, l))) return { ok: false, message: MERGE_SAME_ITEM };
  const group: Group = {
    id: newId,
    sortOrder: layout.mergeGroups.length,
    displayDate: newest(selected.map((l) => l.date)),
    displayItemId: first.itemId,
    displayPartnerId: first.sourcePartnerId,
    memo: null,
    showSpec: first.defaultShowSpec,
    members: selected.map((l) => ({
      documentId: l.documentId,
      lineId: l.lineId,
      specId: l.specId,
      sourcePartnerId: l.sourcePartnerId,
    })),
  };
  const merged = new Set(selected.map(key));
  return {
    ok: true,
    layout: {
      mergeGroups: [...layout.mergeGroups, group],
      lineSpecs: layout.lineSpecs.filter((s) => !merged.has(key(s))),
    },
  };
}

export const removeMergeGroup = (layout: PrintLayout, groupId: string): PrintLayout => ({
  ...layout,
  mergeGroups: layout.mergeGroups.filter((g) => g.id !== groupId),
});

/** 上書きが無ければ区分の既定 */
export const showsSpec = (layout: PrintLayout, line: LayoutLine): boolean =>
  layout.lineSpecs.find((s) => key(s) === key(line))?.showSpec ?? line.defaultShowSpec;

/** 既定と同じなら上書きを消し、違えば置く（あれば位置を保って置き換える） */
export function setLineShowSpec(layout: PrintLayout, line: LayoutLine, showSpec: boolean): PrintLayout {
  const k = key(line);
  if (showSpec === line.defaultShowSpec) return { ...layout, lineSpecs: layout.lineSpecs.filter((s) => key(s) !== k) };
  const spec: LineSpec = { documentId: line.documentId, lineId: line.lineId, showSpec };
  const exists = layout.lineSpecs.some((s) => key(s) === k);
  return {
    ...layout,
    lineSpecs: exists ? layout.lineSpecs.map((s) => (key(s) === k ? spec : s)) : [...layout.lineSpecs, spec],
  };
}

/**
 * 保存の形: 明細のあるメンバーは specId・sourcePartnerId を明細から入れ直す。明細が消えたメンバーも、伝票が対象取引にあれば残す
 * （WinUI の Prune は伝票の id でしか落とさない）。メモは trim して空なら null。規格表示は既定と違うものだけを明細の順に残す。
 * 最後に pruneLayout（対象取引に無い伝票のメンバーを落とし、2 件未満のグループを消し、並びを振り直す）
 */
export function normalizeLayout(
  layout: PrintLayout,
  lines: readonly LayoutLine[],
  documentIds: readonly string[],
): PrintLayout {
  const byKey = new Map(lines.map((l) => [key(l), l]));
  const mergeGroups = layout.mergeGroups.map((g) => ({
    ...g,
    memo: isNullOrWhiteSpace(g.memo) ? null : g.memo.trim(),
    members: g.members.map((m) => {
      const l = byKey.get(key(m));
      return l
        ? { documentId: l.documentId, lineId: l.lineId, specId: l.specId, sourcePartnerId: l.sourcePartnerId }
        : m;
    }),
  }));
  const lineSpecs = lines.flatMap((l): LineSpec[] => {
    const show = showsSpec(layout, l);
    return show === l.defaultShowSpec ? [] : [{ documentId: l.documentId, lineId: l.lineId, showSpec: show }];
  });
  return pruneLayout({ mergeGroups, lineSpecs }, documentIds);
}

/**
 * 保存の検証（表示品目・表示仕入先の実在の確認はサーバー）。違反の文を返す。無ければ null。
 * 伝票が対象取引にあって明細が消えたメンバーは、保存済み（saved）に同じメンバーがあるときだけ通す
 * （数には入れ、品目・税区分は明細のあるメンバーだけで見る）。保存済みにも無い明細は元から無いものとして拒否
 */
export function layoutViolation(
  layout: PrintLayout,
  lines: readonly LayoutLine[],
  documentIds: readonly string[],
  saved: PrintLayout,
): string | null {
  const byKey = new Map(lines.map((l) => [key(l), l]));
  const docs = new Set(documentIds);
  const savedMembers = new Set(saved.mergeGroups.flatMap((g) => g.members.map(key)));
  const known = (m: { documentId: string; lineId: string }) =>
    docs.has(m.documentId) && (byKey.has(key(m)) || savedMembers.has(key(m)));
  const seen = new Set<string>();
  const groupIds = new Set<string>();
  for (const g of layout.mergeGroups) {
    if (groupIds.has(g.id)) return DUPLICATE_GROUP;
    groupIds.add(g.id);
    if (!g.members.every(known)) return "対象取引に無い明細はマージできません。";
    if (g.members.length < 2) return MERGE_NEEDS_TWO;
    const ls = g.members.map((m) => byKey.get(key(m))).filter((l) => l !== undefined);
    if (ls.some((l) => !canMerge(ls[0], l))) return MERGE_SAME_ITEM;
    for (const m of g.members) {
      if (seen.has(key(m))) return "同じ明細を2つのマージに入れることはできません。";
      seen.add(key(m));
    }
    if ((g.memo?.length ?? 0) > MEMO_MAX) return `メモは ${MEMO_MAX} 文字以内で入力してください。`;
  }
  for (const s of layout.lineSpecs) {
    if (!byKey.has(key(s))) return "対象取引に無い明細の規格表示は変えられません。";
    if (seen.has(key(s))) return "マージした明細の規格表示は変えられません。";
  }
  return null;
}

// jsonb から読んだ値はキーの並びが変わるので、zod で形の順にそろえてから比べる
export const sameLayout = (a: PrintLayout, b: PrintLayout): boolean =>
  JSON.stringify(printLayout.parse(a)) === JSON.stringify(printLayout.parse(b));

/** 外した伝票のメンバーと重なるメンバーを落とし、2 つ未満のグループを消して並びを振り直す。規格表示はマージ済みの行と外した伝票の行を落とし、同じ行は最後の 1 つ */
export function pruneLayout(layout: PrintLayout, documentIds: readonly string[]): PrintLayout {
  const allowed = new Set(documentIds);
  const mergeGroups: PrintLayout["mergeGroups"] = [];
  for (const group of layout.mergeGroups) {
    const seen = new Set<string>();
    const members = group.members.filter((m) => {
      if (!allowed.has(m.documentId) || seen.has(key(m))) return false;
      seen.add(key(m));
      return true;
    });
    if (members.length >= 2) mergeGroups.push({ ...group, sortOrder: mergeGroups.length, members });
  }

  const merged = new Set(mergeGroups.flatMap((g) => g.members.map(key)));
  // C# の GroupBy(...).Select(g => g.Last()): 同じ行は最後の値、並びは初出の順（Map の set は位置を保つ）
  const last = new Map<string, LineSpec>();
  for (const s of layout.lineSpecs) if (allowed.has(s.documentId) && !merged.has(key(s))) last.set(key(s), s);
  return { mergeGroups, lineSpecs: [...last.values()] };
}
