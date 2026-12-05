// 責務: 端数処理の世代の読み書き（支払・請求の 2 対象。追加と編集。消さない・後勝ち。設計 §4.3.1）
import "server-only";

import { and, desc, eq } from "drizzle-orm";

import type { DateOnly } from "@/core/primitives";
import { getDb, type Db } from "@/platform/db/client";
import { roundingRules } from "@/platform/db/schema";
import { runInTransaction } from "@/platform/tx/run-in-transaction";

import {
  appliedRoundingLabel,
  classifyGeneration,
  currentFrom,
  ROUNDING_METHOD_LABEL,
  ROUNDING_TARGET_LABEL,
  ROUNDING_TARGETS,
  type GenerationStatus,
  type RoundingMethod,
  type RoundingTarget,
} from "../rules/generations";
import type { RoundingRuleInput, UpdateRoundingRuleInput } from "../rules/rounding-input";
import { guardUnique } from "./guard-unique";

export type RoundingTargetListItem = { target: RoundingTarget; label: string; subtitle: string };
export type RoundingRuleRow = {
  id: string;
  method: RoundingMethod;
  effectiveFrom: DateOnly;
  label: string;
  status: GenerationStatus;
};
export type RoundingTargetDetail = RoundingTargetListItem & { applied: string; rules: RoundingRuleRow[] };

const guardSameDay = <T>(run: () => Promise<T>) =>
  guardUnique(
    {
      rounding_rules_target_effective_from_key: {
        field: "effectiveFrom",
        message: "同じ対象・適用開始日の端数処理が既にあります。",
      },
    },
    run,
  );

const rulesOf = (db: Db) =>
  db
    .select({
      id: roundingRules.id,
      target: roundingRules.target,
      method: roundingRules.method,
      effectiveFrom: roundingRules.effectiveFrom,
    })
    .from(roundingRules)
    .orderBy(desc(roundingRules.effectiveFrom));

export async function listRoundingTargets(today: DateOnly, db: Db = getDb()): Promise<RoundingTargetListItem[]> {
  const rules = await rulesOf(db);
  return ROUNDING_TARGETS.map((target) => ({
    target,
    label: ROUNDING_TARGET_LABEL[target],
    subtitle: appliedRoundingLabel(
      rules.filter((r) => r.target === target),
      today,
    ),
  }));
}

export async function getRoundingTarget(
  target: RoundingTarget,
  today: DateOnly,
  db: Db = getDb(),
): Promise<RoundingTargetDetail> {
  const rules = (await rulesOf(db)).filter((r) => r.target === target);
  const current = currentFrom(
    rules.map((r) => r.effectiveFrom),
    today,
  );
  const applied = appliedRoundingLabel(rules, today);
  return {
    target,
    label: ROUNDING_TARGET_LABEL[target],
    subtitle: applied,
    applied,
    rules: rules.map((r) => ({
      id: r.id,
      method: r.method,
      effectiveFrom: r.effectiveFrom,
      label: ROUNDING_METHOD_LABEL[r.method],
      status: classifyGeneration(r.effectiveFrom, today, current),
    })),
  };
}

export async function addRoundingRule(userId: string, input: RoundingRuleInput, db: Db = getDb()): Promise<void> {
  await guardSameDay(() =>
    runInTransaction(db, userId, async (tx) => {
      await tx.insert(roundingRules).values(input);
    }),
  );
}

export async function updateRoundingRule(
  userId: string,
  input: UpdateRoundingRuleInput,
  db: Db = getDb(),
): Promise<void> {
  await guardSameDay(() =>
    runInTransaction(db, userId, async (tx) => {
      await tx
        .update(roundingRules)
        .set({ method: input.method, effectiveFrom: input.effectiveFrom })
        .where(and(eq(roundingRules.id, input.id), eq(roundingRules.target, input.target)));
    }),
  );
}
