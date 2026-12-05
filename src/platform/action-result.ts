// 責務: Server Action の標準の結果の形。入力検証 → ユースケース実行 → 想定内の失敗を ok:false に変える
// UI からは型だけ `import type { ActionResult }` で使う（型のみの import はビルドで消えるので client から可。実行時の import は Server Action のみ）
import "server-only";
import { z } from "zod";
import { BusinessError, conflict, type ErrorCode } from "@/platform/errors";
import { uniqueViolationConstraint } from "@/platform/tx/pg-errors";
import { VERSION_UNIQUE_CONSTRAINTS } from "@/platform/tx/version";

// 版の (親, version) 一意違反は同時保存の競合。bumpVersion が先に弾くので念のための網
const CONFLICT_CONSTRAINTS: ReadonlySet<string> = new Set(VERSION_UNIQUE_CONSTRAINTS);

export type ActionResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: { code: ErrorCode; message: string; fieldErrors?: Record<string, string[]> } };

/** 入力を検証し、通れば run を呼ぶ。BusinessError と 版の一意違反は ok:false に、ほかは投げ直す */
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
        message: "入力を確かめてください",
        // 全体の誤り（path []）は "" のキーで返す
        fieldErrors: { ...(formErrors.length ? { "": formErrors } : {}), ...fieldErrors } as Record<string, string[]>,
      },
    };
  }
  try {
    return { ok: true, data: await run(parsed.data) };
  } catch (err) {
    const e =
      err instanceof BusinessError
        ? err
        : CONFLICT_CONSTRAINTS.has(uniqueViolationConstraint(err) ?? "")
          ? conflict()
          : null;
    if (!e) throw err;
    return {
      ok: false,
      error: { code: e.code, message: e.message, ...(e.fieldErrors ? { fieldErrors: e.fieldErrors } : {}) },
    };
  }
}
