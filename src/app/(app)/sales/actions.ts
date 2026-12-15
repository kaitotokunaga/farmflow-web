// 責務: 販売の詳細の Server Action（セッション → 入力の検証 → sales のユースケース → 画面の読み直し）
"use server";

import { z } from "zod";

import { refreshOnOk } from "@/app/(app)/refresh-on-ok";
import { Id } from "@/core/id";
import type { Overpay } from "@/core/overpay";
import {
  type AllocationCandidate,
  DeleteSalesInput,
  deleteSales,
  listAllocationCandidates,
  SaveSalesInput,
  saveSales,
  SetShippingInput,
  setShippingStatus,
} from "@/features/sales";
import { handleAction, type ActionResult } from "@/platform/action-result";
import { requireUser } from "@/platform/auth/require-user";

const CandidatesInput = z.object({ specId: Id, excludeSalesDocumentId: Id.nullable() });

export async function saveSalesAction(
  input: unknown,
): Promise<ActionResult<{ id: string; documentNumber: string; overpay: Overpay | null }>> {
  const { userId } = await requireUser();
  return refreshOnOk(await handleAction(SaveSalesInput, input, (i) => saveSales(userId, i)));
}

export async function deleteSalesAction(input: unknown): Promise<ActionResult<void>> {
  const { userId } = await requireUser();
  return refreshOnOk(await handleAction(DeleteSalesInput, input, (i) => deleteSales(userId, i)));
}

export async function setShippingAction(input: unknown): Promise<ActionResult<{ version: number }>> {
  const { userId } = await requireUser();
  return refreshOnOk(await handleAction(SetShippingInput, input, (i) => setShippingStatus(userId, i)));
}

/** 読むだけ（書き込みが無いので画面は読み直さない） */
export async function listAllocationCandidatesAction(input: unknown): Promise<ActionResult<AllocationCandidate[]>> {
  await requireUser();
  return handleAction(CandidatesInput, input, (i) => listAllocationCandidates(i));
}
