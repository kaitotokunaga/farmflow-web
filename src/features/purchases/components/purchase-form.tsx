"use client";

// 責務: 仕入の詳細（新規・編集）。ヘッダ・インボイスの確認・明細のカード・合計・保存／キャンセル／取引を削除（設計 §4.2–§4.8、SPEC-003 §3 の 7〜12）
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import type { z } from "zod";

import { BusyOverlay } from "@/components/form/busy-overlay";
import { ConfirmDialog } from "@/components/form/confirm-dialog";
import { OverpayNotice } from "@/components/form/overpay-notice";
import { DANGER_BUTTON } from "@/components/form/danger";
import { Field, FormMessage } from "@/components/form/field";
import { useLeaveGuard } from "@/components/form/leave-guard";
import { NativeSelect } from "@/components/ui/native-select";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Decimal } from "@/core/decimal";
import { partnerDetailHref, type Overpay } from "@/core/overpay";
import { tryParseDecimalInput } from "@/core/decimal-input-parsing";
import { resolveRoundingMethod, resolveTaxRatePercent } from "@/core/money-rounding";
import { excessOffsetWarning } from "@/core/offset-excess";
import { resolveUnitPrice } from "@/core/unit-price";
import type { ActionResult } from "@/platform/action-result";
import { NO_FORM_ERRORS, toFormErrors, type FormErrors } from "@/platform/errors";

import {
  AMOUNT_TOO_LARGE_MESSAGE,
  documentTotals,
  formatLineAmount,
  lineAmount,
  totalLines,
} from "@/core/document-amounts";
import { settledQuantity, weightStatus } from "../rules/purchase-amounts";
import { quickToPurchaseLine, type QuickValues } from "../rules/purchase-draft";
import { SavePurchaseInput, VOIDED_MESSAGE } from "../rules/purchase-input";
import { needsRenumber } from "@/core/document-number";
import { defaultTaxCategoryId } from "../rules/tax-default";
import type { PurchaseFormData, PurchaseFormLine } from "../server/purchase-forms";
import { InvoiceConfirmDialog, type ConfirmInvoiceValues } from "./invoice-confirm-dialog";
import { PurchaseLineCard, type LineState } from "./purchase-line-card";

/** 送る前の入力（数量は文字列）。検証と変換はサーバーでもう一度する */
type RawSaveInput = z.input<typeof SavePurchaseInput>;

type Dialog = "statusReset" | "renumber" | "save" | "delete" | "cancel" | null;

const fromLine = (l: PurchaseFormLine): LineState => ({
  key: l.id,
  id: l.id,
  categoryId: l.categoryId,
  specId: l.specId,
  quantity: l.quantity ?? "",
  grossQuantity: l.grossQuantity ?? "",
  unitPrice: l.unitPrice,
  unitPriceTaxMode: l.unitPriceTaxMode,
  taxCategoryId: l.taxCategoryId,
  memo: l.memo ?? "",
  internalMemo: l.internalMemo ?? "",
  auxiliaries: Object.fromEntries(l.auxiliaries.map((a) => [a.typeId, a.quantity])),
  deleted: false,
});

type Notify = (overpay: Overpay, then: () => void) => void;

/**
 * 版が上がると（保存）中身を作り直す。過入金の知らせはその外に持ち、保存で作り直しても消えない。
 * 知らせを閉じてから移る（設計 §9.1 の 1。削除では出さない）
 */
export function PurchaseForm(props: Omit<Parameters<typeof PurchaseFormBody>[0], "notify">) {
  const [notice, setNotice] = useState<{ overpay: Overpay; then: () => void } | null>(null);
  const router = useRouter();
  const doc = props.data.document;
  return (
    <>
      <PurchaseFormBody
        key={doc ? `${doc.id}:${doc.version}` : "new"}
        {...props}
        notify={(overpay, then) => setNotice({ overpay, then })}
      />
      <OverpayNotice
        overpay={notice?.overpay ?? null}
        onOpenPartner={() => {
          setNotice(null);
          if (notice) router.push(partnerDetailHref(notice.overpay.partnerId));
        }}
        onClose={() => {
          setNotice(null);
          notice?.then();
        }}
      />
    </>
  );
}

function PurchaseFormBody({
  data,
  today,
  save,
  remove,
  confirmInvoice,
  listQuery = "",
  draft = null,
  notices = [],
  statusResetCopy = null,
  excessOffsetCopy = null,
  notify,
}: {
  data: PurchaseFormData;
  today: string;
  save: (input: RawSaveInput) => Promise<ActionResult<{ id: string; documentNumber: string; overpay: Overpay | null }>>;
  notify: Notify;
  remove: (input: { id: string; version: number }) => Promise<ActionResult<void>>;
  confirmInvoice: (input: ConfirmInvoiceValues) => Promise<ActionResult<void>>;
  /** 一覧の条件（検証済みの toListQuery）。戻り先と、保存後の詳細の URL に引き継ぐ */
  listQuery?: string;
  /** 下書きから仕上げるときの中身（新規だけ）。保存で同じトランザクションに下書きを仕上げ済みにする */
  draft?: (QuickValues & { id: string }) | null;
  /** 下書きの停止された値を外したときの文言（F-030） */
  notices?: string[];
  /** 要精算の確認の文言（支払が交付・決済・出金のどれかに当たるときだけ。ページが settlements から渡す） */
  statusResetCopy?: { fact: string; caption: string; prompt: string } | null;
  /** 相殺の超過の確認の文言（ページが settlements から渡す。超えるかは data.document.offsetGuard で見る） */
  excessOffsetCopy?: { fact: string; caption: string; prompt: string } | null;
}) {
  const router = useRouter();
  const doc = data.document;
  const base = `/purchases/${data.category.id}`;
  const listHref = listQuery ? `${base}?${listQuery}` : base;
  const readOnlyMessage = doc?.voided ? VOIDED_MESSAGE : null;
  const readOnly = readOnlyMessage !== null;
  const categories = new Map([data.category, ...data.otherCategories].map((c) => [c.id, c]));

  const [header, setHeader] = useState({
    purchaseDate: doc?.purchaseDate ?? draft?.purchaseDate ?? today,
    deliveryDate: doc?.deliveryDate ?? "",
    partnerId: doc?.partnerId ?? draft?.partnerId ?? "",
    memo: doc?.memo ?? draft?.memo ?? "",
    internalMemo: doc?.internalMemo ?? "",
  });
  const partner = data.partners.find((p) => p.id === header.partnerId);
  const taxDefault = (categoryId: string, hasInvoice: boolean | null) =>
    defaultTaxCategoryId({
      categoryDefaultTaxCategoryId: categories.get(categoryId)!.defaultTaxCategoryId,
      partnerHasInvoiceRegistration: hasInvoice,
    });
  const newLine = (key: string): LineState => ({
    key,
    id: null,
    categoryId: data.category.id,
    specId: "",
    quantity: "",
    grossQuantity: "",
    unitPrice: "",
    unitPriceTaxMode: "exclusive",
    taxCategoryId: taxDefault(data.category.id, partner?.hasInvoiceRegistration ?? null),
    memo: "",
    internalMemo: "",
    auxiliaries: {},
    deleted: false,
  });
  const fromDraft = (d: QuickValues): LineState => {
    const q = quickToPurchaseLine(d, data.category);
    return {
      ...newLine("new-0"),
      specId: d.specId ?? "",
      quantity: q.quantity ?? "",
      grossQuantity: q.grossQuantity ?? "",
      unitPrice: q.unitPrice,
      auxiliaries: d.auxiliaries,
    };
  };
  const [lines, setLines] = useState<LineState[]>(() =>
    doc ? doc.lines.map(fromLine) : [draft ? fromDraft(draft) : newLine("new-0")],
  );
  const [opened] = useState(() => JSON.stringify({ header, lines }));
  const dirty = JSON.stringify({ header, lines }) !== opened;
  const [errors, setErrors] = useState<FormErrors>(NO_FORM_ERRORS);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [pendingInput, setPendingInput] = useState<RawSaveInput | null>(null);
  const [pending, startTransition] = useTransition();
  // 保存が通ったら、作り直されるまで（版が上がる・詳細へ移る）離れる確認を出さない
  const [saved, setSaved] = useState(false);
  useLeaveGuard(dirty && !pending && !saved);

  const date = header.purchaseDate || today;
  // 既存は記録した端数処理、新規は保存のときサーバーが引くのと同じ（仕入日以前で一番新しい支払の端数処理）
  const method =
    doc?.roundingMethod ??
    resolveRoundingMethod(
      data.payableRoundingRules.map((r) => ({ ...r, target: "payable" as const })),
      "payable",
      date,
    );
  // WinUI TaxCategoryUi.Format と同じ「名前（率%）」。率は C# の `0.#`（0 の区分も「（0%）」）
  const taxOptions = data.taxCategories.map((t) => {
    const rates = data.taxRates
      .filter((r) => r.taxCategoryId === t.id)
      .map((r) => ({ effectiveFrom: r.effectiveFrom, ratePercent: Decimal.parse(r.ratePercent) }));
    return { id: t.id, label: `${t.name}（${resolveTaxRatePercent(t, rates, date).formatMaxFraction(1)}%）` };
  });

  const categoryOf = (l: LineState) => categories.get(l.categoryId)!;
  // 区分の付帯を後からオフにしても、保存済みの付帯は出し続ける（出さないと保存で黙って消える）
  const auxTypesOf = (l: LineState) =>
    data.auxiliaryTypes.filter(
      (t) => t.categoryId === l.categoryId && (categoryOf(l).allowsAuxiliaryQuantity || t.id in l.auxiliaries),
    );
  const quantityOf = (l: LineState) => settledQuantity(categoryOf(l).pricingMode, tryParseDecimalInput(l.quantity));
  /** 明細金額。null は未確定、"too_large" は円の範囲（int32）を越える入力（保存はサーバーも止める） */
  const amountOf = (l: LineState): number | null | "too_large" => {
    try {
      return lineAmount(quantityOf(l), tryParseDecimalInput(l.unitPrice) ?? Decimal.ZERO, method);
    } catch {
      return "too_large";
    }
  };
  const amountText = (l: LineState) => {
    const a = amountOf(l);
    return a === "too_large" ? AMOUNT_TOO_LARGE_MESSAGE : formatLineAmount(a, l.unitPriceTaxMode);
  };
  const active = lines.filter((l) => !l.deleted);
  const amounts = active.flatMap((l) => {
    const a = amountOf(l);
    return a === "too_large" ? [] : [{ lineAmount: a, unitPriceTaxMode: l.unitPriceTaxMode }];
  });
  const totalTexts = amounts.length < active.length ? [AMOUNT_TOO_LARGE_MESSAGE] : totalLines(documentTotals(amounts));
  // 相殺の超過（WinUI: 保存は いま超えている か 見込み〔保存済みの外税を外し、入力中の全明細を足す〕で超える、削除は いま超えている だけ）
  const guard = excessOffsetCopy === null ? null : (doc?.offsetGuard ?? null);
  const inputTotals = documentTotals(amounts);
  const saveExceedsOffsets = excessOffsetWarning(guard, {
    removedTaxExcluded: doc ? documentTotals(doc.lines).taxExcluded : 0,
    newLineTotal: inputTotals.taxExcluded + inputTotals.taxIncluded,
  });
  const deleteExceedsOffsets = excessOffsetWarning(guard);
  const weight = weightStatus(active.map((l) => ({ pricingMode: categoryOf(l).pricingMode, quantity: quantityOf(l) })));

  const patchLine = (key: string, patch: Partial<LineState>) =>
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  /** 仕入先を変えた・インボイスを登録したとき、消していない明細の税率を既定に入れ直す（手で変えたものも） */
  const resetTaxes = (hasInvoice: boolean | null) =>
    setLines((ls) => ls.map((l) => (l.deleted ? l : { ...l, taxCategoryId: taxDefault(l.categoryId, hasInvoice) })));

  function selectSpec(l: LineState, specId: string) {
    patchLine(l.key, {
      specId,
      // 仕入日を後で変えても引き直さない（WinUI 版と同じ）
      unitPrice: specId === "" ? l.unitPrice : String(resolveUnitPrice(data.prices, specId, date, "purchase")),
      unitPriceTaxMode: "exclusive",
      taxCategoryId: taxDefault(l.categoryId, partner?.hasInvoiceRegistration ?? null),
    });
  }

  function selectPartner(partnerId: string) {
    setHeader((h) => ({ ...h, partnerId }));
    resetTaxes(data.partners.find((p) => p.id === partnerId)?.hasInvoiceRegistration ?? null);
  }

  /** 画面で先に確かめ、誤りは明細のその欄に出す。通れば送る値 */
  function validate(): RawSaveInput | null {
    const sent = active.map((l) => {
      const c = categoryOf(l);
      return {
        line: l,
        input: {
          id: l.id,
          specId: l.specId,
          pricingMode: c.pricingMode,
          quantity: l.quantity,
          grossQuantity: c.pricingMode === "standard" ? "" : l.grossQuantity,
          unitPrice: l.unitPrice,
          unitPriceTaxMode: l.unitPriceTaxMode,
          taxCategoryId: l.taxCategoryId,
          memo: l.memo,
          internalMemo: l.internalMemo,
          auxiliaries: auxTypesOf(l).map((t) => ({ typeId: t.id, quantity: l.auxiliaries[t.id] ?? "" })),
        },
      };
    });
    const input: RawSaveInput = {
      id: doc?.id ?? null,
      version: doc?.version ?? null,
      categoryId: data.category.id,
      purchaseDate: header.purchaseDate,
      deliveryDate: header.deliveryDate === "" ? null : header.deliveryDate,
      partnerId: header.partnerId,
      memo: header.memo,
      internalMemo: header.internalMemo,
      lines: sent.map((s) => s.input),
      renumberConfirmed: false,
      draftId: draft?.id ?? null,
    };
    const r = SavePurchaseInput.safeParse(input);
    if (r.success) return input;
    const fields: Record<string, string[]> = {};
    let message: string | undefined;
    for (const issue of r.error.issues) {
      const [head, i, field, j] = issue.path;
      let key = head === undefined ? null : String(head);
      if (head === "lines" && typeof i === "number") {
        const s = sent[i];
        key =
          field === "auxiliaries" && typeof j === "number"
            ? `${s.line.key}.aux-${s.input.auxiliaries[j].typeId}`
            : `${s.line.key}.${String(field)}`;
      }
      if (key === null) message ??= issue.message;
      else (fields[key] ??= []).push(issue.message);
    }
    setErrors({ message, fields });
    return null;
  }

  function startSave() {
    const input = validate();
    if (!input) return;
    setErrors(NO_FORM_ERRORS);
    setPendingInput(input);
    // 要精算の確認 → 番号の付け直し → 保存の確認（WinUI PurchaseDetailPage の順）
    setDialog(statusResetCopy ? "statusReset" : renumberOrSave());
  }

  const renumberOrSave = (): Dialog =>
    doc && needsRenumber(doc.documentNumber, header.purchaseDate) ? "renumber" : "save";

  function runSave() {
    const input = pendingInput!;
    setDialog(null);
    startTransition(async () => {
      const r = await save(input);
      if (r.ok) {
        setSaved(true);
        toast.success("仕入を保存しました。");
        const go = () =>
          router.push(`${base}/${r.data.id}${listQuery ? `?list=${encodeURIComponent(listQuery)}` : ""}`);
        if (r.data.overpay) notify(r.data.overpay, go);
        else go();
      } else setErrors(toFormErrors(r.error));
    });
  }

  function runDelete() {
    setDialog(null);
    startTransition(async () => {
      const r = await remove({ id: doc!.id, version: doc!.version });
      if (r.ok) {
        setSaved(true);
        router.push(listHref);
      } else setErrors(toFormErrors(r.error));
    });
  }

  return (
    <div className="flex flex-col gap-4">
      <BusyOverlay show={pending} />
      <div className="flex items-center gap-2">
        <h2 className="flex-1 text-base font-semibold">
          仕入 › {data.category.name} › {doc ? doc.documentNumber : "新規"}
        </h2>
        <Button
          type="button"
          variant="outline"
          disabled={pending}
          onClick={() => (readOnly ? router.push(listHref) : setDialog("cancel"))}
        >
          キャンセル
        </Button>
        {!readOnly && (
          <Button type="button" disabled={pending} onClick={startSave}>
            保存
          </Button>
        )}
      </div>
      {readOnlyMessage && (
        <p role="status" className="rounded-lg border bg-muted px-4 py-3 text-sm">
          {readOnlyMessage}
        </p>
      )}
      {notices.map((m) => (
        <p key={m} role="status" className="rounded-lg border bg-notice px-4 py-2 text-sm text-notice-foreground">
          {m}
        </p>
      ))}
      <FormMessage message={errors.message} />

      <section aria-label="取引" className="flex flex-col gap-4 rounded-xl border bg-card p-4">
        {partner && !partner.hasInvoiceRegistration && (
          <div className="flex items-center gap-2 rounded-lg border border-notice-border bg-notice px-4 py-2 text-sm text-notice-foreground">
            <span className="flex-1">この仕入先はインボイス未登録です。</span>
            {!readOnly && (
              <InvoiceConfirmDialog partner={partner} confirm={confirmInvoice} onDone={() => resetTaxes(true)} />
            )}
          </div>
        )}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
          <Field id="purchase-number" label="仕入番号">
            <Input id="purchase-number" value={doc?.documentNumber ?? ""} placeholder="保存後採番" disabled />
          </Field>
          <Field id="purchase-date" label="仕入日" errors={errors.fields.purchaseDate}>
            <Input
              id="purchase-date"
              type="date"
              value={header.purchaseDate}
              disabled={readOnly}
              aria-invalid={!!errors.fields.purchaseDate}
              onChange={(e) => setHeader((h) => ({ ...h, purchaseDate: e.target.value }))}
            />
          </Field>
          <Field id="purchase-partner" label="仕入先" errors={errors.fields.partnerId}>
            <NativeSelect
              id="purchase-partner"
              value={header.partnerId}
              // 確定した明細があれば仕入先は変えられない（サーバーも拒む）
              disabled={readOnly || (doc?.lines.some((l) => l.fixed) ?? false)}
              aria-invalid={!!errors.fields.partnerId}
              onChange={(e) => selectPartner(e.target.value)}
            >
              <option value="">（選択）</option>
              {data.partners.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field id="purchase-delivery" label="納品日" errors={errors.fields.deliveryDate}>
            <Input
              id="purchase-delivery"
              type="date"
              value={header.deliveryDate}
              disabled={readOnly}
              onChange={(e) => setHeader((h) => ({ ...h, deliveryDate: e.target.value }))}
            />
          </Field>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field id="purchase-memo" label="メモ">
            <Input
              id="purchase-memo"
              value={header.memo}
              disabled={readOnly}
              onChange={(e) => setHeader((h) => ({ ...h, memo: e.target.value }))}
            />
          </Field>
          <Field id="purchase-internal-memo" label="内部メモ">
            <Input
              id="purchase-internal-memo"
              value={header.internalMemo}
              disabled={readOnly}
              onChange={(e) => setHeader((h) => ({ ...h, internalMemo: e.target.value }))}
            />
          </Field>
        </div>
      </section>

      <FormMessage message={errors.fields.lines?.[0]} />
      {lines.map((l, i) => {
        const c = categoryOf(l);
        return (
          <PurchaseLineCard
            key={l.key}
            no={i + 1}
            line={l}
            category={c}
            specs={data.specs
              .filter((s) => s.categoryId === l.categoryId)
              .map((s) => ({
                id: s.id,
                label: s.specName ? `${s.itemName}：${s.specName}` : s.itemName,
                unitName: s.unitName,
              }))}
            auxiliaryTypes={auxTypesOf(l)}
            taxOptions={taxOptions}
            amountText={amountText(l)}
            errors={(field) => errors.fields[`${l.key}.${field}`]}
            readOnly={readOnly}
            linkedSales={doc?.lines.find((x) => x.id === l.id)?.linkedSales ?? []}
            fixed={doc?.lines.find((x) => x.id === l.id)?.fixed ?? false}
            onChange={(patch) => patchLine(l.key, patch)}
            onSpecChange={(specId) => selectSpec(l, specId)}
            onToggleDeleted={() => patchLine(l.key, { deleted: !l.deleted })}
          />
        );
      })}
      {!readOnly && (
        <Button
          type="button"
          variant="outline"
          className="border-dashed"
          onClick={() => setLines((ls) => [...ls, newLine(`new-${crypto.randomUUID()}`)])}
        >
          ＋ 明細を追加
        </Button>
      )}

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          {doc && !readOnly && !doc.lines.some((l) => l.fixed) && (
            <Button type="button" className={DANGER_BUTTON} disabled={pending} onClick={() => setDialog("delete")}>
              取引を削除
            </Button>
          )}
        </div>
        <section aria-label="合計" className="ml-auto flex min-w-72 flex-col gap-2 rounded-xl border bg-card p-4">
          <div className="flex gap-2">
            <Badge variant={doc?.settlementUnitNumber ? "default" : "secondary"}>
              {doc?.settlementUnitNumber ? "算入済" : "未算入"}
            </Badge>
            {weight === "unconfirmed" && <Badge variant="outline">清算重量未確定</Badge>}
          </div>
          <div className="flex justify-between gap-8 text-sm">
            <span>支払番号</span>
            <span>{doc?.settlementUnitNumber ?? "-"}</span>
          </div>
          <div className="flex justify-between gap-8">
            <span>合計</span>
            <div className="text-right font-semibold tabular-nums">
              {totalTexts.map((t) => (
                <div key={t}>{t}</div>
              ))}
            </div>
          </div>
        </section>
      </div>

      {statusResetCopy && (
        <ConfirmDialog
          open={dialog === "statusReset"}
          title="要精算の確認"
          {...(saveExceedsOffsets ? excessOffsetCopy! : statusResetCopy)}
          confirmLabel="続行して保存"
          cancelLabel="キャンセル"
          warning
          onConfirm={() => setDialog(renumberOrSave())}
          onCancel={() => setDialog(null)}
        />
      )}
      <ConfirmDialog
        open={dialog === "renumber"}
        title="番号の付け直し"
        fact="仕入日の年月が変わったため、番号を付け直します。"
        caption={`いまの番号「${doc?.documentNumber ?? ""}」は使われなくなり、欠番になります。新しい番号は保存したときに決まります。元の番号には戻せません。`}
        prompt="この仕入取引の番号を付け直して保存しますか？"
        confirmLabel="付け直す"
        cancelLabel="戻る"
        warning
        onConfirm={() => {
          setPendingInput((p) => p && { ...p, renumberConfirmed: true });
          setDialog("save");
        }}
        onCancel={() => setDialog(null)}
      />
      <ConfirmDialog
        open={dialog === "save"}
        title="保存の確認"
        fact="この仕入取引を保存します。"
        prompt="この内容で保存しますか？"
        confirmLabel="保存する"
        cancelLabel="戻る"
        onConfirm={runSave}
        onCancel={() => setDialog(null)}
      />
      <ConfirmDialog
        open={dialog === "delete"}
        title="削除の確認"
        fact="この仕入取引を削除します。"
        caption={`一覧に表示されなくなります。${deleteExceedsOffsets ? excessOffsetCopy!.caption : (statusResetCopy?.caption ?? "")}`}
        prompt="この内容で削除しますか？"
        confirmLabel="削除する"
        cancelLabel="戻る"
        irreversible
        onConfirm={runDelete}
        onCancel={() => setDialog(null)}
      />
      <ConfirmDialog
        open={dialog === "cancel"}
        title="キャンセルの確認"
        fact="入力内容は保存されません。"
        prompt="一覧へ戻りますか？"
        confirmLabel="一覧へ戻る"
        cancelLabel="編集を続ける"
        onConfirm={() => router.push(listHref)}
        onCancel={() => setDialog(null)}
      />
    </div>
  );
}
