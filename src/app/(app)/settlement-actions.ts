// 責務: 請求／支払と入金／出金（登録・充当・返金・取消・修正）・相殺（選択・取消）・繰越の取込・精算の Server Action（セッション → 入力の検証 → settlements のユースケース → 画面の読み直し）
"use server";

import { z } from "zod";

import { refreshOnOk } from "@/app/(app)/refresh-on-ok";
import { todayJst } from "@/core/date-only";
import { Id } from "@/core/id";
import type { Overpay } from "@/core/overpay";
import {
  ApplyPartnerBalanceInput,
  applyPartnerBalance,
  AutoCreateInput,
  autoCreateSettlementUnits,
  CancelCashEntryInput,
  cancelCashEntry,
  CancelOffsetInput,
  cancelOffset,
  countUnpricedLines,
  DeleteSettlementUnitInput,
  ImportCarryoversInput,
  importCarryovers,
  listSettlementCandidates,
  PostCashInput,
  postCash,
  RefundPartnerBalanceInput,
  refundPartnerBalance,
  ReplaceCashEntryInput,
  replaceCashEntry,
  SavePrintLayoutInput,
  savePrintLayout,
  SaveSettlementUnitInput,
  saveSettlementUnit,
  SelectOffsetsInput,
  selectOffsets,
  SettlePartnerInput,
  settlePartner,
  type SettleResult,
  SetDeliveryStatusInput,
  setDeliveryStatus,
  voidSettlementUnit,
  type SourceDocument,
} from "@/features/settlements";
import { handleAction, type ActionResult } from "@/platform/action-result";
import { requireUser } from "@/platform/auth/require-user";

const CandidatesInput = z.object({ side: z.enum(["receivable", "payable"]), partnerId: Id, unitId: Id.nullable() });

export async function setDeliveryStatusAction(input: unknown): Promise<ActionResult<{ version: number }>> {
  const { userId } = await requireUser();
  return refreshOnOk(await handleAction(SetDeliveryStatusInput, input, (i) => setDeliveryStatus(userId, i)));
}

/** 印刷内容調整の［完了］（請求だけ。中身が同じなら版は増えない） */
export async function savePrintLayoutAction(input: unknown): Promise<ActionResult<{ version: number }>> {
  const { userId } = await requireUser();
  return refreshOnOk(await handleAction(SavePrintLayoutInput, input, (i) => savePrintLayout(userId, i)));
}

export async function saveSettlementUnitAction(
  input: unknown,
): Promise<ActionResult<{ id: string; unitNumber: string; version: number; overpay: Overpay | null }>> {
  const { userId } = await requireUser();
  return refreshOnOk(await handleAction(SaveSettlementUnitInput, input, (i) => saveSettlementUnit(userId, i)));
}

export async function deleteSettlementUnitAction(input: unknown): Promise<ActionResult<{ overpay: Overpay | null }>> {
  const { userId } = await requireUser();
  return refreshOnOk(await handleAction(DeleteSettlementUnitInput, input, (i) => voidSettlementUnit(userId, i)));
}

/** 読むだけ（書き込みが無いので画面は読み直さない） */
export async function listSettlementCandidatesAction(input: unknown): Promise<ActionResult<SourceDocument[]>> {
  await requireUser();
  return handleAction(CandidatesInput, input, (i) => listSettlementCandidates(i));
}

/** 今日（発行日・番号の年月）はサーバーで決める。画面からは受けない */
export async function autoCreateSettlementUnitsAction(
  input: unknown,
): Promise<ActionResult<{ createdCount: number; importedCount: number }>> {
  const { userId } = await requireUser();
  return refreshOnOk(
    await handleAction(AutoCreateInput, input, (i) => autoCreateSettlementUnits(userId, i, todayJst(new Date()))),
  );
}

/** 読むだけ（確認に出す単価未入力の数） */
export async function countUnpricedLinesAction(input: unknown): Promise<ActionResult<number>> {
  await requireUser();
  return handleAction(AutoCreateInput, input, (i) => countUnpricedLines(i));
}

export async function postCashAction(input: unknown): Promise<ActionResult<{ overpay: Overpay | null }>> {
  const { userId } = await requireUser();
  return refreshOnOk(await handleAction(PostCashInput, input, (i) => postCash(userId, i)));
}

export async function applyPartnerBalanceAction(input: unknown): Promise<ActionResult<void>> {
  const { userId } = await requireUser();
  return refreshOnOk(await handleAction(ApplyPartnerBalanceInput, input, (i) => applyPartnerBalance(userId, i)));
}

export async function refundPartnerBalanceAction(input: unknown): Promise<ActionResult<void>> {
  const { userId } = await requireUser();
  return refreshOnOk(await handleAction(RefundPartnerBalanceInput, input, (i) => refundPartnerBalance(userId, i)));
}

export async function cancelCashEntryAction(input: unknown): Promise<ActionResult<{ overpay: Overpay | null }>> {
  const { userId } = await requireUser();
  return refreshOnOk(await handleAction(CancelCashEntryInput, input, (i) => cancelCashEntry(userId, i)));
}

export async function replaceCashEntryAction(
  input: unknown,
): Promise<ActionResult<{ id: string; overpay: Overpay | null }>> {
  const { userId } = await requireUser();
  return refreshOnOk(await handleAction(ReplaceCashEntryInput, input, (i) => replaceCashEntry(userId, i)));
}

/** 今日（新しい相殺の日付）はサーバーで決める */
export async function selectOffsetsAction(input: unknown): Promise<ActionResult<{ version: number }>> {
  const { userId } = await requireUser();
  return refreshOnOk(
    await handleAction(SelectOffsetsInput, input, (i) => selectOffsets(userId, i, todayJst(new Date()))),
  );
}

export async function cancelOffsetAction(input: unknown): Promise<ActionResult<{ version: number }>> {
  const { userId } = await requireUser();
  return refreshOnOk(await handleAction(CancelOffsetInput, input, (i) => cancelOffset(userId, i)));
}

/** 今日（繰越の日付）はサーバーで決める */
export async function importCarryoversAction(input: unknown): Promise<ActionResult<{ version: number }>> {
  const { userId } = await requireUser();
  return refreshOnOk(
    await handleAction(ImportCarryoversInput, input, (i) => importCarryovers(userId, i, todayJst(new Date()))),
  );
}

/** お金 › 精算（相殺 → 入金／出金 → 未充当の充当を 1 トランザクションで） */
export async function settlePartnerAction(input: unknown): Promise<ActionResult<SettleResult>> {
  const { userId } = await requireUser();
  return refreshOnOk(await handleAction(SettlePartnerInput, input, (i) => settlePartner(userId, i)));
}
