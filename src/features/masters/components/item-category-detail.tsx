"use client";

// 責務: 区分の詳細。旗（依存は normalizeCategoryFlags で固定）・既定税率区分・加算区分／付帯数量区分の表・停止／再開。保存は区分と子を 1 回で
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import type { ActionResult } from "@/platform/action-result";

import { AuxiliaryRowInput, SurchargeRowInput, type UpdateItemCategoryInput } from "../rules/item-category-input";
import {
  normalizeCategoryFlags,
  PRICING_MODE_LABEL,
  PRICING_MODES,
  type CategoryFlags,
  type PricingMode,
} from "../rules/item-category-rules";
import type { SetSuspendedInput } from "../rules/master-input";
import { BusyOverlay } from "./busy-overlay";
import { CategoryChildTable, type ChildRow } from "./category-child-table";
import { ConfirmDialog } from "./confirm-dialog";
import { Field } from "./field";
import { PastNamesDialog } from "./past-names-dialog";
import { SuspendButton } from "./suspend-button";

type Option = { id: string; name: string };
type Detail = CategoryFlags & {
  id: string;
  name: string;
  defaultTaxCategoryId: string;
  isSuspended: boolean;
  version: number;
  surcharges: { id: string; name: string; surchargeUnitPrice: number; isSuspended: boolean }[];
  auxiliaries: { id: string; name: string; unitId: string; isSuspended: boolean }[];
  taxCategoryOptions: Option[];
  unitOptions: Option[];
};
type SurchargeRow = ChildRow & { surchargeUnitPrice: string };
type AuxiliaryRow = ChildRow & { unitId: string };
type FlagKey = Exclude<keyof CategoryFlags, "pricingMode">;

const NEW_SURCHARGE_NAME = "新しい加算";
const NEW_AUXILIARY_NAME = "新しい付帯";
const SELECT_CLASS = "h-9 rounded-lg border border-input bg-background px-2 text-sm disabled:opacity-50";

export function ItemCategoryDetail({
  detail,
  update,
  setSuspended,
}: {
  detail: Detail;
  update: (input: UpdateItemCategoryInput) => Promise<ActionResult<void>>;
  setSuspended: (input: SetSuspendedInput) => Promise<ActionResult<void>>;
}) {
  const [name, setName] = useState(detail.name);
  const [taxId, setTaxId] = useState(detail.defaultTaxCategoryId);
  const [flags, setFlags] = useState<CategoryFlags>(() => normalizeCategoryFlags(detail));
  const [surcharges, setSurcharges] = useState<SurchargeRow[]>(() =>
    detail.surcharges.map((r) => ({ ...r, key: r.id, surchargeUnitPrice: String(r.surchargeUnitPrice) })),
  );
  const [auxiliaries, setAuxiliaries] = useState<AuxiliaryRow[]>(() =>
    detail.auxiliaries.map((r) => ({ ...r, key: r.id })),
  );
  const [confirmAdjust, setConfirmAdjust] = useState(false);
  const [pastNames, setPastNames] = useState(false);
  const [errors, setErrors] = useState<{ message?: string; name?: string[] }>({});
  const [rowErrors, setRowErrors] = useState<Record<string, string | undefined>>({});
  const [pending, startTransition] = useTransition();

  const setFlag = (patch: Partial<CategoryFlags>) => setFlags((f) => normalizeCategoryFlags({ ...f, ...patch }));
  const flag = (key: FlagKey, label: string, disabled = false) => (
    <label className="flex items-center gap-2 text-sm">
      <Checkbox
        checked={flags[key]}
        disabled={disabled || flags.allowsSettlementAdjustment}
        onCheckedChange={(v) => setFlag({ [key]: v === true })}
      />
      {label}
    </label>
  );

  function toPayload(updatePastNames: boolean): UpdateItemCategoryInput {
    return {
      id: detail.id,
      version: detail.version,
      name,
      defaultTaxCategoryId: taxId,
      ...flags,
      surcharges: surcharges.map(({ id, name, isSuspended, surchargeUnitPrice }) => ({
        id,
        name,
        isSuspended,
        // 空欄を 0 にしない（誤りとして見せる）
        surchargeUnitPrice: String(surchargeUnitPrice).trim() === "" ? NaN : Number(surchargeUnitPrice),
      })),
      auxiliaries: auxiliaries.map(({ id, name, isSuspended, unitId }) => ({ id, name, isSuspended, unitId })),
      updatePastNames,
    };
  }

  /** 画面に出ている表の行だけ確かめる（出さない表の行はサーバーも触らない） */
  function validateRows() {
    const found: Record<string, string> = {};
    if (flags.allowsSurcharge)
      for (const [i, row] of toPayload(false).surcharges.entries()) {
        const p = SurchargeRowInput.safeParse(row);
        if (!p.success) found[surcharges[i].key] = p.error.issues[0].message;
      }
    if (flags.allowsAuxiliaryQuantity)
      for (const [i, row] of toPayload(false).auxiliaries.entries()) {
        const p = AuxiliaryRowInput.safeParse(row);
        if (!p.success) found[auxiliaries[i].key] = p.error.issues[0].message;
      }
    setRowErrors(found);
    return Object.keys(found).length === 0;
  }

  function namesChanged() {
    const s = flags.allowsSurcharge
      ? surcharges.some((r) => r.id && r.name.trim() !== detail.surcharges.find((o) => o.id === r.id)?.name)
      : false;
    const a = flags.allowsAuxiliaryQuantity
      ? auxiliaries.some((r) => {
          const old = detail.auxiliaries.find((o) => o.id === r.id);
          return r.id && (r.name.trim() !== old?.name || r.unitId !== old?.unitId);
        })
      : false;
    return s || a;
  }

  function save(updatePastNames: boolean) {
    setPastNames(false);
    startTransition(async () => {
      const r = await update(toPayload(updatePastNames));
      if (r.ok) {
        setErrors({});
        toast.success("区分を保存しました。");
      } else if (r.error.fieldErrors?.name) setErrors({ name: r.error.fieldErrors.name });
      else setErrors({ message: r.error.message });
    });
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!validateRows()) return;
    if (namesChanged()) setPastNames(true);
    else save(false);
  }

  return (
    <div className="flex max-w-xl flex-col gap-4">
      <form onSubmit={submit} className="flex flex-col gap-4">
        <BusyOverlay show={pending} />
        <div className="flex items-center gap-2">
          <h2 className="flex-1 text-base font-semibold">詳細</h2>
          {detail.isSuspended && <span className="text-sm text-destructive">利用停止中</span>}
          <Button type="submit" disabled={pending}>
            保存
          </Button>
        </div>
        {errors.message && (
          <p role="alert" className="text-sm text-destructive">
            {errors.message}
          </p>
        )}
        <Field id="item-category-name" label="名称" errors={errors.name}>
          <Input id="item-category-name" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field id="item-category-tax" label="既定税率区分">
          <select
            id="item-category-tax"
            className={SELECT_CLASS}
            value={taxId}
            onChange={(e) => setTaxId(e.target.value)}
          >
            {detail.taxCategoryOptions.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        </Field>
        <Field id="item-category-pricing" label="金額計算方式">
          <select
            id="item-category-pricing"
            className={SELECT_CLASS}
            value={flags.pricingMode}
            disabled={flags.allowsSettlementAdjustment}
            onChange={(e) => setFlag({ pricingMode: e.target.value as PricingMode })}
          >
            {PRICING_MODES.map((m) => (
              <option key={m} value={m}>
                {PRICING_MODE_LABEL[m]}
              </option>
            ))}
          </select>
        </Field>

        {flag("allowsOwnHarvest", "自組織で収穫・生産を行う")}
        {flag("usesSpecs", "規格を利用する")}
        {flags.usesSpecs && flag("printSpecOnDocuments", "帳票印刷時に規格を印字する")}
        {flag("tracksInventory", "在庫管理を利用する")}
        {flags.tracksInventory && (
          <div className="flex flex-col gap-2 pl-6">
            {flag("splitInventoryBySupplier", "在庫を仕入先で分ける")}
            {flag(
              "requiresStrictInboundQuantity",
              "入庫重量を厳密に管理する",
              flags.pricingMode !== "weight_settlement",
            )}
          </div>
        )}
        {flag("allowsSurcharge", "加算を利用する")}
        {flags.allowsSurcharge && (
          <CategoryChildTable
            title="加算区分"
            rows={surcharges}
            errors={rowErrors}
            onChange={setSurcharges}
            onAdd={() =>
              setSurcharges((rows) => [
                ...rows,
                { key: crypto.randomUUID(), name: NEW_SURCHARGE_NAME, surchargeUnitPrice: "0", isSuspended: false },
              ])
            }
            renderFields={(row, patch) => (
              <label className="flex w-32 flex-col gap-1 text-xs">
                加算単価（円）
                <Input
                  inputMode="numeric"
                  value={row.surchargeUnitPrice}
                  onChange={(e) => patch({ surchargeUnitPrice: e.target.value })}
                />
              </label>
            )}
          />
        )}
        {flag("allowsAuxiliaryQuantity", "付帯数量を利用する")}
        {flags.allowsAuxiliaryQuantity && (
          <CategoryChildTable
            title="付帯数量区分"
            rows={auxiliaries}
            errors={rowErrors}
            onChange={setAuxiliaries}
            onAdd={() =>
              setAuxiliaries((rows) => [
                ...rows,
                {
                  key: crypto.randomUUID(),
                  name: NEW_AUXILIARY_NAME,
                  unitId: detail.unitOptions[0]?.id ?? "",
                  isSuspended: false,
                },
              ])
            }
            renderFields={(row, patch) => (
              <label className="flex w-28 flex-col gap-1 text-xs">
                単位
                <select className={SELECT_CLASS} value={row.unitId} onChange={(e) => patch({ unitId: e.target.value })}>
                  {!detail.unitOptions.some((u) => u.id === row.unitId) && <option value="" />}
                  {detail.unitOptions.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
          />
        )}
        <label className="flex items-center gap-2 text-sm">
          <Checkbox
            checked={flags.allowsSettlementAdjustment}
            onCheckedChange={(v) =>
              v === true ? setConfirmAdjust(true) : setFlag({ allowsSettlementAdjustment: false })
            }
          />
          調整項目として利用する
        </label>
      </form>

      <div>
        <SuspendButton
          name={detail.name}
          isSuspended={detail.isSuspended}
          onToggle={() => setSuspended({ id: detail.id, version: detail.version, isSuspended: !detail.isSuspended })}
        />
      </div>

      <ConfirmDialog
        open={confirmAdjust}
        title="調整項目として利用する"
        fact="この区分を、請求／支払の調整項目として使います。"
        caption="金額計算方式は標準に固定され、在庫・規格・収穫・加算・付帯などの他のオプションはオフになります。仕入・販売の数量計算と混ざると帳尻が合わなくなるためです。"
        confirmLabel="オンにする"
        cancelLabel="キャンセル"
        onConfirm={() => {
          setFlag({ allowsSettlementAdjustment: true });
          setConfirmAdjust(false);
        }}
        onCancel={() => setConfirmAdjust(false)}
      />
      <PastNamesDialog open={pastNames} onChoose={save} onCancel={() => setPastNames(false)} />
    </div>
  );
}
