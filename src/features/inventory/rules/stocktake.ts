// 責務: 棚卸の入力の検証・まとめて棚卸の行の拾い上げ・確認と画面の文言。純粋関数。画面と server はここの文言を使う
import { z } from "zod";

import { tryParseDecimalInput } from "@/core/decimal-input-parsing";
import { Decimal } from "@/core/decimal";
import { DECIMAL_DIGITS_MESSAGE, fitsColumn } from "@/core/decimal-text";
import { formatDateSlash } from "@/core/date-only";
import type { DateOnly } from "@/core/primitives";
import { Id } from "@/core/id";

export const STOCKTAKE_AFTER_MESSAGE = "棚卸後数量を入力してください。";
export const STOCKTAKE_PARTNER_MESSAGE = "仕入先を選択してください。";
export const STOCKTAKE_SPEC_MESSAGE = "規格を選択してください。";
export const NO_SPECS_MESSAGE = "この品目に規格がありません。";
/** 修正で記録のメモが空なら入れる（WinUI StocktakeDialog の修正と同じ。修正のダイアログにメモの欄は無い） */
export const STOCKTAKE_EDIT_MEMO = "棚卸を修正";
export const DUPLICATE_AUX_MESSAGE = "同じ付帯が 2 つあります。開き直してください";
export const STOCKTAKE_STALE_MESSAGE = "在庫が変わりました。棚卸前の数量を確かめて、もう一度記録してください。";
export const STOCKTAKE_DIALOG_TITLE = "棚卸をする";
export const STOCKTAKE_EDIT_TITLE = "棚卸を修正";
export const STOCKTAKE_RECORD_LABEL = "記録する";
export const STOCKTAKE_UPDATE_LABEL = "更新する";
export const THRESHOLD_DIALOG_TITLE = "閾値を変更";
export const THRESHOLD_MAX_LABEL = "上限（過多の目安）";
export const THRESHOLD_LOW_LABEL = "下限（在庫小の目安）";
export const STOCKTAKE_DELETE_CONFIRM = {
  fact: "この棚卸の記録を削除します。",
  caption: "在庫数量は、棚卸前の状態に戻ります。",
  prompt: "この内容で削除しますか？",
};

/** まとめて棚卸: 誤り・食い違いの行が絞り込みで隠れているとき、ページの上に出す（行は「品目 ラベル」） */
export const hiddenRowsMessage = (rows: string[]): string =>
  `絞り込みで隠れている行に誤りがあります：${rows.join("、")}`;
/** まとめて棚卸: 食い違いの後の読み直しで在庫の行が無くなった（動きが全部消えた）入力を外したとき */
export const goneRowsMessage = (rows: string[]): string =>
  `${rows.join("、")} は在庫の行が無くなったため、入力を外しました。`;
export const bulkRecordedToast = (n: number): string => `${n} 件の棚卸を記録しました。`;
export const lastStocktakeText = (d: DateOnly | null): string => (d ? `最終棚卸 ${formatDateSlash(d)}` : "棚卸なし");

export const STOCKTAKE_CONFIRM_FACT = "棚卸の結果を記録します。";
export const STOCKTAKE_CONFIRM_PROMPT = "この内容で記録しますか？";

export function stocktakeConfirm(before: string, after: string): { fact: string; detail: string; prompt: string } {
  return {
    fact: STOCKTAKE_CONFIRM_FACT,
    detail: `棚卸前：${before}\n棚卸後：${after}`,
    prompt: STOCKTAKE_CONFIRM_PROMPT,
  };
}

export type StocktakeKey = { specId: string; partnerId: string | null };
export const stocktakeKey = (k: StocktakeKey): string => `${k.specId}:${k.partnerId ?? "-"}`;
export type AuxBefore = { typeId: string; name: string; unitName: string; quantity: Decimal };

/** 数量の入力。空・数でない・負は棚卸後の文言、列（numeric(18,4)）に入らない桁は桁の文言 */
function nonNegative(text: string): { value: Decimal } | { message: string } {
  const d = tryParseDecimalInput(text);
  if (d === null || d.sign() < 0) return { message: STOCKTAKE_AFTER_MESSAGE };
  return fitsColumn(d) ? { value: d } : { message: DECIMAL_DIGITS_MESSAGE };
}

/** 棚卸前は画面が持つ値（誤りなら 0 を出さず止める） */
const Before = z.string().transform((t, ctx) => {
  const d = tryParseDecimalInput(t);
  if (d === null || !fitsColumn(d)) ctx.addIssue({ code: "custom", message: "棚卸前の数量が正しくありません。" });
  return d ?? Decimal.ZERO;
});

const After = z.string().transform((t, ctx) => {
  const r = nonNegative(t);
  if ("message" in r) {
    ctx.addIssue({ code: "custom", message: r.message });
    return Decimal.ZERO;
  }
  return r.value;
});

const Memo = z
  .string()
  .transform((t) => t.trim())
  .pipe(z.string().max(500, "メモは 500 文字以内で入力してください。"))
  .transform((t) => (t === "" ? null : t));

/** 付帯の棚卸後。空は 0（WinUI StocktakeDialog.ReadAuxiliaries）。まとめて棚卸の「空なら前と同じ」は pickBulkRows が前の値を入れる */
const AuxRow = z.object({ typeId: Id, before: Before, after: z.string() }).transform((v, ctx) => {
  if (v.after.trim() === "") return { typeId: v.typeId, before: v.before, after: Decimal.ZERO };
  const r = nonNegative(v.after);
  if ("message" in r) {
    ctx.addIssue({ code: "custom", message: r.message, path: ["after"] });
    return z.NEVER;
  }
  return { typeId: v.typeId, before: v.before, after: r.value };
});

/** 1 行の付帯。同じ種類が 2 つあれば誤り（子行は (調整, 種類) で一意） */
const AuxRows = z
  .array(AuxRow)
  .refine((list) => new Set(list.map((a) => a.typeId)).size === list.length, DUPLICATE_AUX_MESSAGE);

export const StocktakeRowInput = z.object({
  itemId: Id,
  specId: Id,
  partnerId: Id.nullable(),
  before: Before,
  after: After,
  memo: Memo,
  aux: AuxRows,
});
export type StocktakeRowInput = z.input<typeof StocktakeRowInput>;
export type StocktakeRow = z.output<typeof StocktakeRowInput>;

export const RecordStocktakesInput = z.object({ rows: z.array(StocktakeRowInput).min(1).max(1000) });

export const UpdateStocktakeInput = z.object({
  id: Id,
  version: z.number().int().min(1),
  after: After,
  aux: AuxRows,
});
export const DeleteStocktakeInput = z.object({ id: Id, version: z.number().int().min(1) });

export type BulkDraft = {
  key: StocktakeKey;
  itemId: string;
  before: Decimal;
  after: string;
  aux: { typeId: string; before: Decimal; after: string }[];
};

/** まとめて棚卸: 本体も付帯も空の行は除く。本体が空で付帯だけの行は errors に載せる。付帯の空は棚卸前の値を入れる（空なら前と同じ） */
export function pickBulkRows(drafts: BulkDraft[]): { rows: StocktakeRowInput[]; errors: Record<string, string> } {
  const rows: StocktakeRowInput[] = [];
  const errors: Record<string, string> = {};
  for (const d of drafts) {
    const bodyEmpty = d.after.trim() === "";
    if (bodyEmpty) {
      if (d.aux.some((a) => a.after.trim() !== "")) errors[stocktakeKey(d.key)] = STOCKTAKE_AFTER_MESSAGE;
      continue;
    }
    rows.push({
      itemId: d.itemId,
      specId: d.key.specId,
      partnerId: d.key.partnerId,
      before: d.before.toString(),
      after: d.after,
      memo: "",
      aux: d.aux.map((a) => ({
        typeId: a.typeId,
        before: a.before.toString(),
        after: a.after.trim() === "" ? a.before.toString() : a.after,
      })),
    });
  }
  return { rows, errors };
}
