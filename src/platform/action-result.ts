// 責務: Server Action の標準の結果の形。入力検証 → ユースケース実行 → 想定内の失敗を ok:false に変える
// UI からは型だけ `import type { ActionResult }` で使う（型のみの import はビルドで消えるので client から可。実行時の import は Server Action のみ）
import "server-only";
import { z } from "zod";
import { BusinessError, conflict, INVALID_INPUT_MESSAGE, type ErrorCode } from "@/platform/errors";
import { isDeadlock, uniqueViolationConstraint } from "@/platform/tx/pg-errors";
import { CONFLICT_UNIQUE_CONSTRAINTS } from "@/platform/tx/version";

// 版の (親, version) 一意違反と相殺・繰越の部分一意違反、待ちの輪で止められたトランザクションは同時操作の競合（やり直してもらう）
const CONFLICT_CONSTRAINTS: ReadonlySet<string> = new Set(CONFLICT_UNIQUE_CONSTRAINTS);

export type ActionResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: { code: ErrorCode; message: string; fieldErrors?: Record<string, string[]> } };

/** 入力を検証し、通れば run を呼ぶ。BusinessError と 版の一意違反・待ちの輪は ok:false に、ほかは投げ直す */
export async function handleAction<I, T>(
  schema: z.ZodType<I>,
  input: unknown,
  run: (input: I) => Promise<T>,
): Promise<ActionResult<T>> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    const { fieldErrors, formErrors } = z.flattenError(parsed.error);
    return {
      ok: false,
      error: {
        code: "invalid_input",
        // 欄に付かない誤り（path []）があれば、それを全体の文言にする
        message: formErrors[0] ?? INVALID_INPUT_MESSAGE,
        fieldErrors: fieldErrors as Record<string, string[]>,
      },
    };
  }
  try {
    return { ok: true, data: await run(parsed.data) };
  } catch (err) {
    const e =
      err instanceof BusinessError
        ? err
        : CONFLICT_CONSTRAINTS.has(uniqueViolationConstraint(err) ?? "") || isDeadlock(err)
          ? conflict()
          : null;
    if (!e) throw err;
    return {
      ok: false,
      error: { code: e.code, message: e.message, ...(e.fieldErrors ? { fieldErrors: e.fieldErrors } : {}) },
    };
  }
}
