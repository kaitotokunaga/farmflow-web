// 責務: 単位の入力の規則（作る・直す）。画面とサーバーで同じものを使う
import { z } from "zod";

import { MasterId, MasterName } from "./master-input";

export const CreateUnitInput = z.object({ name: MasterName });
export type CreateUnitInput = z.infer<typeof CreateUnitInput>;

export const UpdateUnitInput = z.object({ id: MasterId, version: z.number().int().min(1), name: MasterName });
export type UpdateUnitInput = z.infer<typeof UpdateUnitInput>;
