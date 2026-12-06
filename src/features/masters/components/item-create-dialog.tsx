"use client";

// 責務: 品目の新規ダイアログ（名称・区分・単位）。保存したときだけ作り、作った行を開く（WinUI 版「品目を追加」）
import { useRouter } from "next/navigation";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { ActionResult } from "@/platform/action-result";

import { Field } from "@/components/form/field";
import { FormDialog } from "./form-dialog";

type Option = { id: string; name: string };
const SELECT_CLASS = "h-9 rounded-lg border border-input bg-background px-2 text-sm";

export function ItemCreateDialog({
  create,
  categories,
  units,
  defaultCategoryId,
}: {
  create: (input: { name: string; categoryId: string; unitId: string }) => Promise<ActionResult<{ id: string }>>;
  /** 停止していない区分 */
  categories: Option[];
  /** 停止していない単位 */
  units: Option[];
  defaultCategoryId: string;
}) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [categoryId, setCategoryId] = useState(defaultCategoryId);
  const [unitId, setUnitId] = useState(units[0]?.id ?? "");
  const lacking = categories.length === 0 || units.length === 0;
  return (
    <FormDialog
      trigger={<Button size="sm" />}
      triggerLabel="新規"
      title="品目を追加"
      onOpen={() => {
        setName("");
        setCategoryId(
          categories.some((c) => c.id === defaultCategoryId) ? defaultCategoryId : (categories[0]?.id ?? ""),
        );
        setUnitId(units[0]?.id ?? "");
      }}
      submit={async () =>
        lacking
          ? { ok: false, error: { code: "invalid_input", message: "区分と単位を先に登録してください。" } }
          : create({ name, categoryId, unitId })
      }
      onDone={({ id }) => router.push(`/settings/items/${id}`)}
    >
      {(errors) => (
        <>
          <Field id="item-create-name" label="名称" errors={errors.fields.name}>
            <Input id="item-create-name" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
          </Field>
          <Field id="item-create-category" label="区分" errors={errors.fields.categoryId}>
            <select
              id="item-create-category"
              className={SELECT_CLASS}
              value={categoryId}
              onChange={(e) => setCategoryId(e.target.value)}
            >
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>
          <Field id="item-create-unit" label="単位" errors={errors.fields.unitId}>
            <select
              id="item-create-unit"
              className={SELECT_CLASS}
              value={unitId}
              onChange={(e) => setUnitId(e.target.value)}
            >
              {units.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </select>
          </Field>
        </>
      )}
    </FormDialog>
  );
}
