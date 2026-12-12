// 責務: 品目と規格の入力の規則。画面とサーバーで同じものを使う
import { z } from "zod";

import { tryParseDecimalInput } from "@/core/decimal-input-parsing";

import { BASE_SPEC_NAME } from "./spec-rules";
import { Id } from "@/core/id";

import { MasterName } from "./master-input";

const INT32_MAX = 2_147_483_647;
export const UNIT_PRICE_MESSAGE = "0 以上の整数で入力してください。";
export const THRESHOLD_PAIR_MESSAGE = "上限と下限を両方入力してください。";
export const THRESHOLD_ORDER_MESSAGE = "下限は上限以下にしてください。";
export const THRESHOLD_FORMAT_MESSAGE = "在庫閾値は 0 以上・小数 4 桁までの数で入力してください。";

export const UnitPrice = z
  .number({ error: UNIT_PRICE_MESSAGE })
  .int(UNIT_PRICE_MESSAGE)
  .min(0, UNIT_PRICE_MESSAGE)
  .max(INT32_MAX, UNIT_PRICE_MESSAGE);

type Threshold = { stockLow: string; stockMax: string };
type ThresholdOut = { stockLow: string | null; stockMax: string | null };

/** 空は null。誤りは path ["stockLow"] / ["stockMax"] の issue にする（片方だけ・下限 > 上限は stockMax に付ける） */
function normalizeThreshold(v: Threshold, ctx: z.RefinementCtx): ThresholdOut {
  const out: ThresholdOut = { stockLow: null, stockMax: null };
  for (const key of ["stockLow", "stockMax"] as const) {
    const text = v[key].trim();
    if (text === "") continue;
    const d = tryParseDecimalInput(text);
    const str = d?.toString() ?? "";
    if (d === null || d.sign() < 0 || (str.split(".")[1]?.length ?? 0) > 4) {
      ctx.addIssue({ code: "custom", message: THRESHOLD_FORMAT_MESSAGE, path: [key] });
      return out;
    }
    out[key] = str;
  }
  if ((out.stockLow === null) !== (out.stockMax === null)) {
    ctx.addIssue({ code: "custom", message: THRESHOLD_PAIR_MESSAGE, path: ["stockMax"] });
  } else if (out.stockLow !== null && out.stockMax !== null) {
    if (tryParseDecimalInput(out.stockLow)!.compare(tryParseDecimalInput(out.stockMax)!) > 0)
      ctx.addIssue({ code: "custom", message: THRESHOLD_ORDER_MESSAGE, path: ["stockMax"] });
  }
  return out;
}

const thresholdFields = { stockLow: z.string(), stockMax: z.string() };

export const StockThreshold = z.object(thresholdFields).transform(normalizeThreshold);

export const THRESHOLD_REQUIRED_MESSAGE = "上限・下限を入力してください。";

/** 閾値のダイアログ（品目・規格）。両方必須。誤りは stockMax に付ける */
export const StockThresholdInput = z
  .object({ target: z.enum(["item", "spec"]), id: Id, version: z.number().int().min(1), ...thresholdFields })
  .transform((v, ctx) => {
    const fail = (message: string) => {
      ctx.addIssue({ code: "custom", message, path: ["stockMax"] });
      return z.NEVER;
    };
    if (v.stockMax.trim() === "" || v.stockLow.trim() === "") return fail(THRESHOLD_REQUIRED_MESSAGE);
    const max = tryParseDecimalInput(v.stockMax);
    const low = tryParseDecimalInput(v.stockLow);
    if (max === null || low === null || max.sign() < 0 || low.sign() < 0) return fail(THRESHOLD_FORMAT_MESSAGE);
    if ([max, low].some((d) => (d.toString().split(".")[1]?.length ?? 0) > 4)) return fail(THRESHOLD_FORMAT_MESSAGE);
    if (low.compare(max) > 0) return fail(THRESHOLD_ORDER_MESSAGE);
    return { ...v, stockMax: max.toString(), stockLow: low.toString() };
  });

export const CreateItemInput = z.object({ name: MasterName, categoryId: Id, unitId: Id });
export type CreateItemInput = z.infer<typeof CreateItemInput>;

export const SpecRowInput = z
  .object({
    id: Id.optional(),
    name: z
      .string()
      .trim()
      .min(1, "規格名を入力してください")
      .refine((n) => n !== BASE_SPEC_NAME, "この規格名は使えません"),
    memo: z.string(),
    isSuspended: z.boolean(),
    ...thresholdFields,
  })
  .transform((v, ctx) => ({ ...v, ...normalizeThreshold(v, ctx) }));
export type SpecRowInput = z.infer<typeof SpecRowInput>;

export const UpdateItemInput = z
  .object({
    id: Id,
    version: z.number().int().min(1),
    name: MasterName,
    categoryId: Id,
    unitId: Id,
    memo: z.string(),
    specs: z.array(SpecRowInput).refine((rows) => {
      const ids = rows.flatMap((r) => (r.id ? [r.id] : []));
      return new Set(ids).size === ids.length;
    }, "並びに同じ行が 2 回あります"),
    ...thresholdFields,
  })
  .transform((v, ctx) => ({ ...v, ...normalizeThreshold(v, ctx) }));
export type UpdateItemInput = z.infer<typeof UpdateItemInput>;

export const ReorderSpecsInput = z.object({ itemId: Id, ids: z.array(Id).min(1) });
export type ReorderSpecsInput = z.infer<typeof ReorderSpecsInput>;
