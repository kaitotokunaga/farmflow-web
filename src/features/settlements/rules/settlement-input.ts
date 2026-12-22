// 責務: 請求／支払の入力（保存・削除・交付の切替）の検証と変換、調整行の金額、振込期日・新規の既定、side ごとの語と文言。画面とサーバーで同じものを使う
import { z } from "zod";

import { Decimal } from "@/core/decimal";
import { DecimalText, Version } from "@/core/decimal-text";
import type { TaxMode } from "@/core/document-amounts";
import { Id } from "@/core/id";
import { roundYen, type RoundingMethod } from "@/core/money-rounding";
import type { DateOnly } from "@/core/primitives";
import { REDUCED_TAX_CATEGORY_ID } from "@/core/tax-categories";

import type { Side } from "./settlement-close";
import { printLayout } from "./version-snapshot";

// side ごとの語
const bySide = (receivable: string, payable: string) => (side: Side) => (side === "receivable" ? receivable : payable);
export const sideLabel = bySide("請求", "支払");
export const cashLabel = bySide("入金", "出金");
export const documentKindLabel = bySide("販売", "仕入");
export const printTitle = bySide("請求書", "支払明細書");
export const partnerLabel = bySide("得意先", "仕入先");
export const unitNumberLabel = bySide("請求番号", "支払番号");

// 文言（WinUI の SettlementUnitDetailPage・UiCopy と同じ）
export const SAVE_MESSAGES = {
  customerRequired: "得意先は必須です。",
  supplierRequired: "仕入先は必須です。",
  nameRequired: "名称は必須です。",
  adjustmentQuantity: "調整明細の数量は0以外を入力してください。",
  /** Web で足す。画面は品目の無い新しい行を送らない（WinUI IsCompleteLine）ので、サーバーに直接来たときだけ */
  adjustmentItemRequired: "調整明細の品目を選んでください。",
  issueDateRequired: "発行日は必須です。",
  transferDueDateRequired: "振込期日は必須です。",
  transferDueBeforeIssue: "振込期日は発行日以降を選んでください。",
} as const;
/** 保存で確認が要るときのサーバーの文言（仕入・販売と同じ文字列） */
export const RENUMBER_REQUIRED_MESSAGE = "番号の付け直しの確認が要ります";
/** Web で足す文言。選んだ伝票がほかに入った・変わった・細工された */
export const SELECTION_CHANGED_MESSAGE =
  "選んだ取引の一部が、ほかの請求／支払に入ったか変わりました。選び直してください。";
/** Web で足す文言。有効な充当・相殺・繰越のある請求／支払は取引先を変える保存を止める */
export const partnerLockedMessage = (side: Side) =>
  `${cashLabel(side)}・相殺・繰越のある${sideLabel(side)}は、${partnerLabel(side)}を変えられません。`;
export const CANNOT_UNINVOICE = {
  title: "変更できません",
  fact: "再交付が必要な帳票は未交付に戻せません。内容を渡したら交付済にしてください。",
} as const;
/** 清算重量が未確定の支払に、action（交付・出金・充当）はできない */
export const payableWeightBlocked = (action: string) => ({
  title: "清算重量未確定",
  fact: `所属の仕入に清算重量未確定の明細があるため、${action}できません。`,
  caption: "仕入詳細で清算重量を入力し、重量を確定してから操作してください。",
});

/** 要精算の確認（保存の形）。削除は caption だけを削除の確認に続ける */
export const statusResetWarningCopy = (side: Side) => ({
  fact: `交付済み、または${cashLabel(side)}や相殺がある${sideLabel(side)}の内容を変えます。`,
  caption: `相殺額は必要に応じて自動で調整されます。${cashLabel(side)}のあとで差額が残れば要精算になります。`,
  prompt: "この内容で保存しますか？",
});

export type AdjustmentLine = {
  specId: string | null;
  name: string;
  quantity: string;
  unitName: string;
  unitPrice: string;
  unitPriceTaxMode: TaxMode;
  sign: "add" | "subtract";
  amount: number;
  taxCategoryId: string;
  memo: string | null;
};

/** 調整行の金額 = 数量 × 単価を発行日の端数処理で円にし、負なら減算に寄せる */
export function adjustmentAmount(
  quantity: Decimal,
  unitPrice: Decimal,
  method: RoundingMethod,
): { sign: "add" | "subtract"; amount: number } {
  const raw = roundYen(quantity.mul(unitPrice), method);
  return { sign: raw >= 0 ? "add" : "subtract", amount: Math.abs(raw) };
}

/**
 * 保存する調整行の金額。保存済みの行で規格・数量・単価が読んだときのままなら保存済みの金額のまま（発行日・端数処理が変わっても）、
 * 新しい行と変えた行だけ発行日の端数処理で計算する（WinUI Detail.xaml.cs:722・1758・1840・1848）。画面の入力中とサーバーの保存で同じ
 */
export function editedAdjustmentAmount(
  row: { specId: string | null; quantity: Decimal; unitPrice: Decimal },
  stored: {
    specId: string | null;
    quantity: string;
    unitPrice: string;
    sign: "add" | "subtract";
    amount: number;
  } | null,
  method: RoundingMethod,
): { sign: "add" | "subtract"; amount: number } {
  return stored !== null &&
    // 品目の無い行（spec_id NULL・区分を変えて品目が外れた行）は品目を変えていないと見る（WinUI は区分の変更で計算し直さない。Detail.xaml.cs:1731-1736）
    (!row.specId || stored.specId === row.specId) &&
    Decimal.parse(stored.quantity).eq(row.quantity) &&
    Decimal.parse(stored.unitPrice).eq(row.unitPrice)
    ? { sign: stored.sign, amount: stored.amount }
    : adjustmentAmount(row.quantity, row.unitPrice, method);
}

/** 請求は振込期日を発行日以上にそろえ（無ければ発行日）、支払は持たない */
export function normalizeTransferDueDate(side: Side, issueDate: DateOnly, due: DateOnly | null): DateOnly | null {
  if (side === "payable") return null;
  return due === null || due < issueDate ? issueDate : due;
}

export const DEFAULT_SEAL_CHOICE = "round";

export const newSettlementDefaults = (
  today: DateOnly,
): { issueDate: DateOnly; transferDueDate: DateOnly; sealChoice: typeof DEFAULT_SEAL_CHOICE } => ({
  issueDate: today,
  transferDueDate: today,
  sealChoice: DEFAULT_SEAL_CHOICE,
});

const isDate = (s: string) => z.iso.date().safeParse(s).success;
const trimOrNull = (s: string) => s.trim() || null;

export const SaveSettlementUnitInput = z
  .object({
    id: Id.nullable(),
    version: Version.nullable(),
    side: z.enum(["receivable", "payable"]),
    partnerId: z.string().toLowerCase(),
    name: z.string(),
    issueDate: z.string(),
    transferDueDate: z.string(),
    sealChoice: z.enum(["round", "square", "none"]),
    memo: z.string(),
    internalMemo: z.string(),
    documentIds: z.array(Id),
    adjustments: z.array(
      z.object({
        /** 保存済みの行の id（新しい行は null）。金額を計算し直すかの判定に使う */
        id: Id.nullable().default(null),
        /** 品目の無い保存済みの行（旧データ・区分を変えて品目が外れた行）だけ null（WinUI は名前の写しで保存する） */
        specId: z.preprocess((x) => (x === "" ? null : x), Id.nullable()),
        quantity: DecimalText,
        // 空の単価は 0（WinUI と同じ）
        unitPrice: DecimalText,
        unitPriceTaxMode: z.enum(["exclusive", "inclusive"]),
        taxCategoryId: Id.nullable(),
      }),
    ),
    renumberConfirmed: z.boolean(),
  })
  // WinUI の保存の検証と同じ順
  .superRefine((v, ctx) => {
    const issue = (message: string, path: (string | number)[]) => ctx.addIssue({ code: "custom", message, path });
    if (!Id.safeParse(v.partnerId).success)
      issue(v.side === "receivable" ? SAVE_MESSAGES.customerRequired : SAVE_MESSAGES.supplierRequired, ["partnerId"]);
    if (v.name.trim() === "") issue(SAVE_MESSAGES.nameRequired, ["name"]);
    v.adjustments.forEach((a, i) => {
      if (a.specId === null && a.id === null) issue(SAVE_MESSAGES.adjustmentItemRequired, ["adjustments", i, "specId"]);
      if (a.quantity === null || a.quantity.isZero())
        issue(SAVE_MESSAGES.adjustmentQuantity, ["adjustments", i, "quantity"]);
    });
    if (!isDate(v.issueDate)) issue(SAVE_MESSAGES.issueDateRequired, ["issueDate"]);
    if (v.side === "receivable") {
      if (!isDate(v.transferDueDate)) issue(SAVE_MESSAGES.transferDueDateRequired, ["transferDueDate"]);
      else if (isDate(v.issueDate) && v.transferDueDate < v.issueDate)
        issue(SAVE_MESSAGES.transferDueBeforeIssue, ["transferDueDate"]);
    }
    if (new Set(v.documentIds).size !== v.documentIds.length) issue(SELECTION_CHANGED_MESSAGE, ["documentIds"]);
  })
  .transform((v) => ({
    ...v,
    name: v.name.trim(),
    memo: trimOrNull(v.memo),
    internalMemo: trimOrNull(v.internalMemo),
    transferDueDate: normalizeTransferDueDate(v.side, v.issueDate, v.transferDueDate || null),
    adjustments: v.adjustments.map((a) => ({
      ...a,
      quantity: a.quantity ?? Decimal.ZERO,
      unitPrice: a.unitPrice ?? Decimal.ZERO,
      taxCategoryId: a.taxCategoryId ?? REDUCED_TAX_CATEGORY_ID,
    })),
  }));
export type SaveSettlementUnitInput = z.infer<typeof SaveSettlementUnitInput>;

const REQUIRED_MESSAGES: readonly string[] = [
  SAVE_MESSAGES.customerRequired,
  SAVE_MESSAGES.supplierRequired,
  SAVE_MESSAGES.nameRequired,
  SAVE_MESSAGES.adjustmentItemRequired,
  SAVE_MESSAGES.adjustmentQuantity,
  SAVE_MESSAGES.issueDateRequired,
  SAVE_MESSAGES.transferDueDateRequired,
];

/** 画面のダイアログ用。保存の入力の最初の誤り（足りない入力は「入力不足」、それ以外は「入力エラー」） */
export function firstSaveIssue(input: unknown): { title: "入力不足" | "入力エラー"; message: string } | null {
  const r = SaveSettlementUnitInput.safeParse(input);
  if (r.success) return null;
  const message = r.error.issues[0].message;
  return { title: REQUIRED_MESSAGES.includes(message) ? "入力不足" : "入力エラー", message };
}

export const DeleteSettlementUnitInput = z.object({ id: Id, version: Version });
export type DeleteSettlementUnitInput = z.infer<typeof DeleteSettlementUnitInput>;

/** 再交付必要は締め直しで付くだけで、人は選べない */
export const SetDeliveryStatusInput = z.object({ id: Id, version: Version, to: z.enum(["undelivered", "delivered"]) });
export type SetDeliveryStatusInput = z.infer<typeof SetDeliveryStatusInput>;

/** 印刷内容調整の保存（請求だけ）。中身の検証と整えはサーバーが対象取引の明細で行う */
// 版の読みにも使う printLayout は変えず、入力にだけ上限を掛ける（大きすぎる入力で検証と保存を重くしない）
export const SavePrintLayoutInput = z.object({
  id: Id,
  version: Version,
  layout: printLayout.refine(
    (l) =>
      l.mergeGroups.length <= 500 && l.mergeGroups.every((g) => g.members.length <= 500) && l.lineSpecs.length <= 5000,
    "印刷内容調整の行が多すぎます。",
  ),
});
export type SavePrintLayoutInput = z.infer<typeof SavePrintLayoutInput>;
