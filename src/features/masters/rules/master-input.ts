// 責務: マスタに共通する入力の規則（名前・停止・並べ替え）と、一覧の名前の絞り込み
import { z } from "zod";

import { Id } from "@/core/id";

export const MasterName = z.string().trim().min(1, "名称を入力してください");

export const SetSuspendedInput = z.object({
  id: Id,
  version: z.number().int().min(1),
  isSuspended: z.boolean(),
});
export type SetSuspendedInput = z.infer<typeof SetSuspendedInput>;

/** 並べ替えた後の行の並び（見えている一覧の上から） */
export const ReorderInput = z
  .array(Id)
  .min(1)
  .refine((ids) => new Set(ids).size === ids.length, "並びに同じ行が 2 回あります");

const fold = (s: string) => s.normalize("NFKC").toLowerCase();

/** 一覧の即時の絞り込み。全角半角・大文字小文字をそろえた部分一致。空の検索はすべて通す */
export function matchesName(name: string, query: string): boolean {
  const q = query.trim();
  return q === "" || fold(name).includes(fold(q));
}
