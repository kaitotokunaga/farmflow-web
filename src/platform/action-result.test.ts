// 責務: handleAction（Server Action の結果の形）の単体テスト
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { handleAction } from "@/platform/action-result";
import { BusinessError, CONFLICT_MESSAGE } from "@/platform/errors";

vi.mock("server-only", () => ({}));

const schema = z.object({ name: z.string().min(1) });
const pgError = (constraint_name: string) => ({ code: "23505", constraint_name });

describe("handleAction", () => {
  it("returns data on success", async () => {
    expect(await handleAction(schema, { name: "a" }, async (i) => i.name)).toEqual({ ok: true, data: "a" });
  });

  it("returns invalid_input with field errors", async () => {
    const run = vi.fn();
    const r = await handleAction(schema, { name: "" }, run);
    expect(r).toMatchObject({ ok: false, error: { code: "invalid_input", message: "入力を確かめてください" } });
    expect(!r.ok && r.error.fieldErrors?.name).toHaveLength(1);
    expect(run).not.toHaveBeenCalled();
  });

  it("uses a form-level (path []) error as the message", async () => {
    const whole = z.object({ a: z.string() }).refine(() => false, "全体の誤り");
    const r = await handleAction(whole, { a: "x" }, vi.fn());
    expect(r).toMatchObject({ ok: false, error: { code: "invalid_input", message: "全体の誤り" } });
  });

  it("maps BusinessError", async () => {
    const r = await handleAction(schema, { name: "a" }, async () => {
      throw new BusinessError("rule_violation", "だめです");
    });
    expect(r).toEqual({ ok: false, error: { code: "rule_violation", message: "だめです" } });
  });

  it("BusinessError の fieldErrors を返す", async () => {
    const r = await handleAction(schema, { name: "a" }, async () => {
      throw new BusinessError("invalid_input", "同じ名前があります", { name: ["同じ名前があります"] });
    });
    expect(r).toEqual({
      ok: false,
      error: { code: "invalid_input", message: "同じ名前があります", fieldErrors: { name: ["同じ名前があります"] } },
    });
  });

  it.each([
    "purchase_document_versions_document_id_version_key",
    "sales_document_versions_document_id_version_key",
    "settlement_unit_versions_unit_id_version_key",
  ])("maps unique violation to conflict (%s)", async (name) => {
    const r = await handleAction(schema, { name: "a" }, async () => {
      throw Object.assign(new Error("wrapped"), { cause: pgError(name) });
    });
    expect(r).toEqual({ ok: false, error: { code: "conflict", message: CONFLICT_MESSAGE } });
  });

  it("maps deadlock_detected (40P01) to conflict", async () => {
    const r = await handleAction(schema, { name: "a" }, async () => {
      throw Object.assign(new Error("Failed query"), { cause: { code: "40P01" } });
    });
    expect(r).toEqual({ ok: false, error: { code: "conflict", message: CONFLICT_MESSAGE } });
  });

  it("rethrows unknown errors", async () => {
    await expect(
      handleAction(schema, { name: "a" }, async () => {
        throw pgError("IX_item_categories_name");
      }),
    ).rejects.toMatchObject({ code: "23505" });
    await expect(
      handleAction(schema, { name: "a" }, async () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
  });
});
