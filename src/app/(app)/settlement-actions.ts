// 責務: 請求／支払の Server Action（セッション → 入力の検証 → settlements のユースケース → 画面の読み直し）
"use server";

import { z } from "zod";

import { refreshOnOk } from "@/app/(app)/refresh-on-ok";
import { Id } from "@/core/id";
import {
  DeleteSettlementUnitInput,
  listSettlementCandidates,
  SaveSettlementUnitInput,
  saveSettlementUnit,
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

export async function saveSettlementUnitAction(
  input: unknown,
): Promise<ActionResult<{ id: string; unitNumber: string; version: number }>> {
  const { userId } = await requireUser();
  return refreshOnOk(await handleAction(SaveSettlementUnitInput, input, (i) => saveSettlementUnit(userId, i)));
}

export async function deleteSettlementUnitAction(input: unknown): Promise<ActionResult<void>> {
  const { userId } = await requireUser();
  return refreshOnOk(await handleAction(DeleteSettlementUnitInput, input, (i) => voidSettlementUnit(userId, i)));
}

/** 読むだけ（書き込みが無いので画面は読み直さない） */
export async function listSettlementCandidatesAction(input: unknown): Promise<ActionResult<SourceDocument[]>> {
  await requireUser();
  return handleAction(CandidatesInput, input, (i) => listSettlementCandidates(i));
}
