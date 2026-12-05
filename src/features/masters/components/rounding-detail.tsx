"use client";

// 責務: 端数処理の詳細（適用中・適用履歴。世代は足して直すだけで、消さない。WinUI 版と同じ）
import type { ActionResult } from "@/platform/action-result";

import {
  DEFAULT_ROUNDING_METHOD,
  type GenerationStatus,
  type RoundingMethod,
  type RoundingTarget,
} from "../rules/generations";
import { GenerationHistory } from "./generation-history";
import { RoundingRuleDialog, type RoundingRuleValues } from "./rounding-rule-dialog";

type Detail = {
  target: RoundingTarget;
  applied: string;
  rules: { id: string; method: RoundingMethod; effectiveFrom: string; label: string; status: GenerationStatus }[];
};

export function RoundingDetail({
  detail,
  today,
  add,
  update,
}: {
  detail: Detail;
  today: string;
  add: (input: RoundingRuleValues & { target: RoundingTarget }) => Promise<ActionResult<void>>;
  update: (input: RoundingRuleValues & { target: RoundingTarget; id: string }) => Promise<ActionResult<void>>;
}) {
  const { target } = detail;
  return (
    <div className="flex max-w-xl flex-col gap-4">
      <h2 className="text-base font-semibold">詳細</h2>
      <GenerationHistory
        applied={detail.applied}
        rows={detail.rules}
        addButton={
          <RoundingRuleDialog
            mode="add"
            initial={{ method: DEFAULT_ROUNDING_METHOD[target], effectiveFrom: today }}
            save={(v) => add({ target, ...v })}
          />
        }
        actions={(rule) => (
          <RoundingRuleDialog
            mode="edit"
            initial={{ method: rule.method, effectiveFrom: rule.effectiveFrom }}
            save={(v) => update({ target, id: rule.id, ...v })}
          />
        )}
      />
    </div>
  );
}
