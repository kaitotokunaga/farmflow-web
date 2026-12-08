"use client";

// 責務: スマホのクイック仕入（新規と下書きの続き）。1 列の大きな入力で、仕入として保存（伝票 1 の保存）か下書きとして保存（設計 2026-12-07-quick-purchase-drafts §4.2）
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import type { z } from "zod";

import { BusyOverlay } from "@/components/form/busy-overlay";
import { Field, FormMessage } from "@/components/form/field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { todayJst } from "@/core/date-only";
import { resolveUnitPrice, type RevisionPrice } from "@/core/unit-price";
import type { ActionResult } from "@/platform/action-result";
import { NO_FORM_ERRORS, toFormErrors, type FormErrors } from "@/platform/errors";

import type { PricingMode } from "../rules/purchase-amounts";
import {
  canSaveAsPurchase,
  orderByRecent,
  quickToPurchaseLine,
  type QuickValues,
  type SavePurchaseDraftInput,
} from "../rules/purchase-draft";
import type { SavePurchaseInput } from "../rules/purchase-input";
import { defaultTaxCategoryId } from "../rules/tax-default";

// server の型は components から import できないので、画面が使う形だけ受ける（getQuickPurchaseData の戻り値が当てはまる）
export type QuickFormData = {
  categories: { id: string; name: string }[];
  form: {
    category: {
      id: string;
      pricingMode: PricingMode;
      requiresStrictInboundQuantity: boolean;
      allowsAuxiliaryQuantity: boolean;
      defaultTaxCategoryId: string;
    };
    partners: { id: string; name: string; hasInvoiceRegistration: boolean }[];
    specs: {
      id: string;
      categoryId: string;
      itemId: string;
      itemName: string;
      specName: string | null;
      unitName: string;
    }[];
    auxiliaryTypes: { id: string; categoryId: string; name: string; unitName: string }[];
    prices: RevisionPrice[];
  } | null;
  recentPartnerIds: string[];
  recentSpecIds: string[];
};
export type QuickInitial = QuickValues & { id: string | null; itemId: string | null };

const ITEM_ONLY = "item:";
// 片手で押しやすい高さ（44px 以上）。選択の欄は中の select に効かせる
const BIG = "h-11 text-base";
const BIG_SELECT = "[&>select]:h-11 [&>select]:text-base";

export function QuickPurchaseForm({
  data,
  initial,
  notices,
  saveDraft,
  savePurchase,
}: {
  data: QuickFormData;
  initial: QuickInitial;
  /** 下書きの停止された値を外したときの文言（F-030） */
  notices: string[];
  saveDraft: (input: z.input<typeof SavePurchaseDraftInput>) => Promise<ActionResult<{ id: string }>>;
  savePurchase: (input: z.input<typeof SavePurchaseInput>) => Promise<ActionResult<{ id: string }>>;
}) {
  const router = useRouter();
  const [v, setV] = useState(initial);
  const [errors, setErrors] = useState<FormErrors>(NO_FORM_ERRORS);
  const [pending, startTransition] = useTransition();
  const patch = (p: Partial<QuickInitial>) => setV((x) => ({ ...x, ...p }));

  // 区分を替えた直後は、読み直すまで前の区分の選択肢を出さない
  const form = data.form && data.form.category.id === v.categoryId ? data.form : null;
  const category = form?.category ?? null;
  const partners = form ? orderByRecent(form.partners, data.recentPartnerIds) : [];
  const specs = form ? orderByRecent(form.specs, data.recentSpecIds) : [];
  // 規格を使う区分では品目だけ選んで規格を未定にできる（裏の規格は specName が null）
  const itemOnly = [
    ...new Map(form?.specs.filter((s) => s.specName !== null).map((s) => [s.itemId, s.itemName])).entries(),
  ];
  const spec = specs.find((s) => s.id === v.specId);
  const unitName = spec?.unitName ?? form?.specs.find((s) => s.itemId === v.itemId)?.unitName;
  const auxTypes =
    form && category?.allowsAuxiliaryQuantity ? form.auxiliaryTypes.filter((t) => t.categoryId === category.id) : [];
  const weight = category?.pricingMode === "weight_settlement";
  const canSave = canSaveAsPurchase(v, category);

  function selectCategory(categoryId: string) {
    patch({ categoryId: categoryId || null, itemId: null, specId: null, unitPrice: "", auxiliaries: {} });
    startTransition(() => router.replace(categoryId ? `/purchases/quick?category=${categoryId}` : "/purchases/quick"));
  }

  function selectItem(value: string) {
    if (value.startsWith(ITEM_ONLY)) return patch({ itemId: value.slice(ITEM_ONLY.length), specId: null });
    const s = specs.find((x) => x.id === value);
    patch({
      itemId: s?.itemId ?? null,
      specId: s?.id ?? null,
      // 単価表（ADR 013）を仕入日で引く。仕入日を後で変えても引き直さない（仕入の新規と同じ）
      unitPrice:
        s && form
          ? String(resolveUnitPrice(form.prices, s.id, v.purchaseDate ?? todayJst(new Date()), "purchase"))
          : v.unitPrice,
    });
  }

  const sentAuxiliaries = auxTypes.map((t) => ({ typeId: t.id, quantity: v.auxiliaries[t.id] ?? "" }));

  function runDraft() {
    setErrors(NO_FORM_ERRORS);
    startTransition(async () => {
      const r = await saveDraft({
        id: v.id,
        categoryId: v.categoryId ?? "",
        purchaseDate: v.purchaseDate,
        partnerId: v.partnerId,
        itemId: v.itemId,
        specId: v.specId,
        grossQuantity: weight ? v.grossQuantity : "",
        quantity: weight ? "" : v.quantity,
        unitPrice: v.unitPrice,
        memo: v.memo,
        auxiliaries: sentAuxiliaries,
      });
      if (r.ok) {
        toast.success("下書きを保存しました。");
        router.push("/purchases/drafts");
      } else setErrors(toFormErrors(r.error));
    });
  }

  function runPurchase() {
    if (!category || !canSave) return;
    const partner = partners.find((p) => p.id === v.partnerId);
    const line = quickToPurchaseLine(v, category);
    setErrors(NO_FORM_ERRORS);
    startTransition(async () => {
      const r = await savePurchase({
        id: null,
        version: null,
        categoryId: category.id,
        purchaseDate: v.purchaseDate ?? "",
        deliveryDate: null,
        partnerId: v.partnerId ?? "",
        memo: v.memo,
        internalMemo: "",
        lines: [
          {
            id: null,
            specId: v.specId ?? "",
            pricingMode: category.pricingMode,
            requiresStrictInboundQuantity: category.requiresStrictInboundQuantity,
            grossQuantity: line.grossQuantity ?? "",
            inboundQuantity: line.inboundQuantity,
            quantity: line.quantity ?? "",
            unitPrice: line.unitPrice,
            unitPriceTaxMode: "exclusive",
            taxCategoryId: defaultTaxCategoryId({
              categoryDefaultTaxCategoryId: category.defaultTaxCategoryId,
              partnerHasInvoiceRegistration: partner?.hasInvoiceRegistration ?? null,
            }),
            memo: "",
            internalMemo: "",
            auxiliaries: sentAuxiliaries,
          },
        ],
        renumberConfirmed: false,
        draftId: v.id,
      });
      if (r.ok) {
        toast.success("仕入を保存しました。");
        router.push(`/purchases/${category.id}/${r.data.id}`);
      } else setErrors(toFormErrors(r.error));
    });
  }

  const fieldErrors = Object.values(errors.fields).flatMap((m) => m ?? []);
  const numberInput = (id: string, label: string, key: "grossQuantity" | "quantity" | "unitPrice") => (
    <Field id={id} label={label}>
      <Input
        id={id}
        value={v[key]}
        inputMode="decimal"
        className={`${BIG} text-right tabular-nums`}
        onChange={(e) => patch({ [key]: e.target.value })}
      />
    </Field>
  );
  const withUnit = (label: string) => (unitName ? `${label}(${unitName})` : label);

  return (
    <div className="mx-auto flex w-full max-w-md flex-col gap-4">
      <BusyOverlay show={pending} />
      <h2 className="text-base font-semibold">{v.id ? "下書きの続き" : "クイック仕入"}</h2>
      {notices.map((m) => (
        <p key={m} role="status" className="rounded-lg border bg-notice px-4 py-2 text-sm text-notice-foreground">
          {m}
        </p>
      ))}
      <FormMessage message={errors.message} />
      {fieldErrors.map((m) => (
        <FormMessage key={m} message={m} />
      ))}

      <Field id="quick-category" label="区分">
        <NativeSelect
          id="quick-category"
          className={BIG_SELECT}
          value={v.categoryId ?? ""}
          // 下書きの続きは区分を固定（仕上げはサーバーが下書きの区分との一致を求める。区分を替えるなら仕入の新規で）
          disabled={v.id !== null}
          onChange={(e) => selectCategory(e.target.value)}
        >
          <option value="">（選択）</option>
          {data.categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <Field id="quick-partner" label="仕入先">
        <NativeSelect
          id="quick-partner"
          className={BIG_SELECT}
          value={v.partnerId ?? ""}
          disabled={!form}
          onChange={(e) => patch({ partnerId: e.target.value || null })}
        >
          <option value="">（選択）</option>
          {partners.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <Field id="quick-item" label="品目：規格">
        <NativeSelect
          id="quick-item"
          className={BIG_SELECT}
          value={v.specId ?? (v.itemId ? `${ITEM_ONLY}${v.itemId}` : "")}
          disabled={!form}
          onChange={(e) => selectItem(e.target.value)}
        >
          <option value="">（選択）</option>
          {specs.map((s) => (
            <option key={s.id} value={s.id}>
              {s.specName ? `${s.itemName}：${s.specName}` : s.itemName}
            </option>
          ))}
          {itemOnly.map(([itemId, itemName]) => (
            <option key={itemId} value={`${ITEM_ONLY}${itemId}`}>
              {`${itemName} 規格未定`}
            </option>
          ))}
        </NativeSelect>
      </Field>
      {weight
        ? numberInput("quick-gross", withUnit("総重量"), "grossQuantity")
        : numberInput("quick-quantity", withUnit("数量"), "quantity")}
      {auxTypes.map((t) => (
        <Field key={t.id} id={`quick-aux-${t.id}`} label={`${t.name}(${t.unitName})`}>
          <Input
            id={`quick-aux-${t.id}`}
            value={v.auxiliaries[t.id] ?? ""}
            inputMode="decimal"
            className={`${BIG} text-right tabular-nums`}
            onChange={(e) => patch({ auxiliaries: { ...v.auxiliaries, [t.id]: e.target.value } })}
          />
        </Field>
      ))}
      {numberInput("quick-unit-price", "単価(円)", "unitPrice")}
      <Field id="quick-date" label="仕入日">
        <Input
          id="quick-date"
          type="date"
          className={BIG}
          value={v.purchaseDate ?? ""}
          onChange={(e) => patch({ purchaseDate: e.target.value || null })}
        />
      </Field>
      <Field id="quick-memo" label="メモ">
        <Input id="quick-memo" className={BIG} value={v.memo} onChange={(e) => patch({ memo: e.target.value })} />
      </Field>

      <div className="flex flex-col gap-2 pt-2">
        <Button type="button" className="h-11 text-base" disabled={pending || !canSave} onClick={runPurchase}>
          仕入として保存
        </Button>
        <Button type="button" variant="outline" className="h-11 text-base" disabled={pending} onClick={runDraft}>
          下書きとして保存
        </Button>
      </div>
    </div>
  );
}
