"use client";

// 責務: 受注の入力（新規と直し）。1 列で得意先 → 区分 → 品目：規格 → 数量 → 予定日 → メモ。直しには確認して削除。設計 2026-12-20-sales-orders §4.2
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import type { z } from "zod";

import { BusyOverlay } from "@/components/form/busy-overlay";
import { ConfirmDialog } from "@/components/form/confirm-dialog";
import { Field, FormMessage } from "@/components/form/field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import type { ActionResult } from "@/platform/action-result";
import { NO_FORM_ERRORS, toFormErrors, type FormErrors } from "@/platform/errors";

import type { SaveSalesOrderInput } from "../rules/sales-order";
import type { getOrderFormOptions } from "../server/sales-orders";

export type OrderFormValues = {
  id: string | null;
  partnerId: string;
  categoryId: string;
  specId: string;
  /** 十進数の文字列。空は数量未定 */
  quantity: string;
  dueDate: string | null;
  memo: string;
};

// 片手で押しやすい高さ（クイック仕入と同じ）
const BIG = "h-11 text-base";
const BIG_SELECT = "[&>select]:h-11 [&>select]:text-base";

export function OrderForm({
  options,
  initial,
  notices = [],
  save,
  remove,
}: {
  options: Awaited<ReturnType<typeof getOrderFormOptions>>;
  initial: OrderFormValues;
  /** 停止された値を外したときの文言（ADR 017） */
  notices?: string[];
  save: (input: z.input<typeof SaveSalesOrderInput>) => Promise<ActionResult<{ id: string }>>;
  remove: (input: { id: string }) => Promise<ActionResult<void>>;
}) {
  const router = useRouter();
  const [v, setV] = useState(initial);
  const [errors, setErrors] = useState<FormErrors>(NO_FORM_ERRORS);
  const [confirming, setConfirming] = useState(false);
  const [pending, startTransition] = useTransition();
  const patch = (p: Partial<OrderFormValues>) => setV((x) => ({ ...x, ...p }));

  const specs = options.specs.filter((s) => s.categoryId === v.categoryId);
  const unitName = specs.find((s) => s.id === v.specId)?.unitName;

  function runSave() {
    setErrors(NO_FORM_ERRORS);
    startTransition(async () => {
      const r = await save(v);
      if (r.ok) {
        toast.success("受注を保存しました。");
        router.push("/orders");
      } else setErrors(toFormErrors(r.error));
    });
  }

  function runDelete() {
    setConfirming(false);
    setErrors(NO_FORM_ERRORS);
    startTransition(async () => {
      const r = await remove({ id: v.id! });
      if (r.ok) {
        toast.success("受注を削除しました。");
        router.push("/orders");
      } else setErrors(toFormErrors(r.error));
    });
  }

  return (
    <div className="mx-auto flex w-full max-w-md flex-col gap-4">
      <BusyOverlay show={pending} />
      <h2 className="text-base font-semibold">{v.id ? "受注の直し" : "受注の入力"}</h2>
      {notices.map((m) => (
        <p key={m} role="status" className="rounded-lg border bg-notice px-4 py-2 text-sm text-notice-foreground">
          {m}
        </p>
      ))}
      <FormMessage message={errors.message} />

      <Field id="order-partner" label="得意先" errors={errors.fields.partnerId}>
        <NativeSelect
          id="order-partner"
          className={BIG_SELECT}
          value={v.partnerId}
          onChange={(e) => patch({ partnerId: e.target.value })}
        >
          <option value="">（選択）</option>
          {options.customers.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <Field id="order-category" label="区分" errors={errors.fields.categoryId}>
        <NativeSelect
          id="order-category"
          className={BIG_SELECT}
          value={v.categoryId}
          onChange={(e) => patch({ categoryId: e.target.value, specId: "" })}
        >
          <option value="">（選択）</option>
          {options.categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <Field id="order-spec" label="品目：規格" errors={errors.fields.specId}>
        <NativeSelect
          id="order-spec"
          className={BIG_SELECT}
          value={v.specId}
          disabled={!v.categoryId}
          onChange={(e) => patch({ specId: e.target.value })}
        >
          <option value="">（選択）</option>
          {specs.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <Field id="order-quantity" label="数量" errors={errors.fields.quantity}>
        <div className="flex items-center gap-2">
          <Input
            id="order-quantity"
            value={v.quantity}
            inputMode="decimal"
            className={`${BIG} text-right tabular-nums`}
            onChange={(e) => patch({ quantity: e.target.value })}
          />
          <span className="w-12 shrink-0 text-sm text-muted-foreground">{unitName}</span>
        </div>
      </Field>
      <Field id="order-due" label="予定日" errors={errors.fields.dueDate}>
        <Input
          id="order-due"
          type="date"
          className={BIG}
          value={v.dueDate ?? ""}
          onChange={(e) => patch({ dueDate: e.target.value || null })}
        />
      </Field>
      <Field id="order-memo" label="メモ" errors={errors.fields.memo}>
        <Input id="order-memo" className={BIG} value={v.memo} onChange={(e) => patch({ memo: e.target.value })} />
      </Field>

      <div className="flex flex-col gap-2 pt-2">
        <Button type="button" className="h-11 text-base" disabled={pending} onClick={runSave}>
          保存
        </Button>
        {v.id && (
          <Button
            type="button"
            variant="outline"
            className="h-11 text-base"
            disabled={pending}
            onClick={() => setConfirming(true)}
          >
            削除
          </Button>
        )}
      </div>
      <ConfirmDialog
        open={confirming}
        title="削除の確認"
        fact="この受注を削除します。"
        caption="元には戻せません。"
        prompt="この受注を削除しますか？"
        confirmLabel="削除する"
        cancelLabel="戻る"
        irreversible
        onConfirm={runDelete}
        onCancel={() => setConfirming(false)}
      />
    </div>
  );
}
