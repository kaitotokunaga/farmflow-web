// 責務: 請求／支払の印刷調整（マージのグループ・規格表示の上書き）から、対象取引から外れた伝票とマージ済みの行を落とす。WinUI 版 SettlementPrintMergeService.Prune・PruneLineSpecs と同じ結果
import type { PrintLayout } from "./version-snapshot";

const key = (x: { documentId: string; lineId: string }) => `${x.documentId}|${x.lineId}`;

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
  const last = new Map<string, PrintLayout["lineSpecs"][number]>();
  for (const s of layout.lineSpecs) if (allowed.has(s.documentId) && !merged.has(key(s))) last.set(key(s), s);
  return { mergeGroups, lineSpecs: [...last.values()] };
}
