// 責務: 収穫の入力（保存）の検証。画面とサーバーで同じものを使う。仕入先・税・端数は固定なので入力に持たない
import { z } from "zod";
import { Id, requiredId } from "@/core/id";
import { Decimal } from "@/core/decimal";
import { DECIMAL_MESSAGE, DecimalText } from "@/core/decimal-text";
import { LINES_REQUIRED, QUANTITY_MESSAGE } from "./purchase-input";

export const HARVEST_DATE_REQUIRED = "収穫日は必須です。";

const HarvestLineInput = z.object({
  id: Id.nullable(),
  specId: requiredId(LINES_REQUIRED), // 品目を選んでいない明細
  quantity: DecimalText.refine((d) => d !== null && !d.isZero(), QUANTITY_MESSAGE),
  unitPrice: DecimalText.refine((d) => d !== null, DECIMAL_MESSAGE),
  unitPriceTaxMode: z.enum(["exclusive", "inclusive"]),
  memo: z.string().nullable(),
  auxiliaries: z.array(z.object({ typeId: Id, quantity: DecimalText.transform((d) => d ?? Decimal.ZERO) })),
});

export const SaveHarvestInput = z.object({
  id: Id.nullable(),
  version: z.number().int().min(1).nullable(),
  purchaseDate: z.iso.date(HARVEST_DATE_REQUIRED),
  deliveryDate: z.iso.date().nullable(),
  memo: z.string().nullable(),
  lines: z.array(HarvestLineInput).min(1, LINES_REQUIRED),
});
export type SaveHarvestInput = z.infer<typeof SaveHarvestInput>;

/** 自社の取引先（収穫の仕入先）が無い。組織情報を保存すると作られる */
export const COMPANY_PARTNER_MISSING = "自社の取引先がありません。組織情報を保存してください。";
