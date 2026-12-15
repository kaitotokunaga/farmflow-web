"use client";

// 責務: 請求／支払の詳細（新規・編集）。基本情報・対象取引（選択のダイアログ）・調整項目・浮かぶサマリ・保存／キャンセル／削除・交付の切替（設計 §6.3・§6.4、WinUI SettlementUnitDetailPage）
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import type { z } from "zod";

import { BusyOverlay } from "@/components/form/busy-overlay";
import { ConfirmDialog } from "@/components/form/confirm-dialog";
import { DANGER_BUTTON } from "@/components/form/danger";
import { Field, FormMessage } from "@/components/form/field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Decimal } from "@/core/decimal";
import { tryParseDecimalInput } from "@/core/decimal-input-parsing";
import { AMOUNT_TOO_LARGE_MESSAGE } from "@/core/document-amounts";
import { needsRenumber } from "@/core/document-number";
import { resolveRoundingMethod } from "@/core/money-rounding";
import type { Overpay } from "@/core/overpay";
import { resolveUnitPrice } from "@/core/unit-price";
import { REDUCED_TAX_CATEGORY_ID } from "@/core/tax-categories";
import type { ActionResult } from "@/platform/action-result";
import { NO_FORM_ERRORS, toFormErrors, type FormErrors } from "@/platform/errors";

import { closeSettlement } from "../rules/settlement-close";
import {
  CANNOT_UNINVOICE,
  editedAdjustmentAmount,
  firstSaveIssue,
  newSettlementDefaults,
  partnerLabel,
  payableWeightBlocked,
  RENUMBER_REQUIRED_MESSAGE,
  SaveSettlementUnitInput,
  sideLabel,
  statusResetWarningCopy,
  unitNumberLabel,
} from "../rules/settlement-input";
import {
  adjustmentRowAmountText,
  CANCEL_CONFIRM_COPY,
  deleteConfirmCopy,
  deliveryToggleCopy,
  DOCUMENT_PICKER_COPY,
  EMPTY_TEXT,
  INPUT_ERROR_CAPTION,
  NUMBER_AFTER_SAVE,
  renumberConfirmCopy,
  saveConfirmCopy,
  SEAL_LABEL,
  STATUS_RESET_WARNING_DIALOG,
  summaryLines,
  taxRateText,
} from "../rules/settlement-text";
import { rateOn, type SourceDocument } from "../rules/version-content";
import type { SettlementFormData } from "../server/settlement-forms";
import { AdjustmentLines, type AdjustmentRow } from "./adjustment-lines";
import { DocumentLinesTable, DocumentPickerDialog, type ListCandidates } from "./document-picker-dialog";
import { SettlementSummary } from "./settlement-summary";

/** 送る前の入力（数量は文字列）。検証と変換はサーバーでもう一度する */
type RawSaveInput = z.input<typeof SaveSettlementUnitInput>;
type Dialog = "renumber" | "statusReset" | "save" | "delete" | "cancel" | "delivery" | null;
type Amount = { sign: "add" | "subtract"; amount: number };

const SEALS = Object.keys(SEAL_LABEL) as (keyof typeof SEAL_LABEL)[];

export function SettlementForm({
  data,
  today,
  save,
  remove,
  setDelivery,
  listCandidates,
  listQuery = "",
}: {
  data: SettlementFormData;
  today: string;
  save: (input: RawSaveInput) => Promise<ActionResult<{ id: string; unitNumber: string; version: number }>>;
  remove: (input: { id: string; version: number }) => Promise<ActionResult<{ overpay: Overpay | null }>>;
  setDelivery: (input: {
    id: string;
    version: number;
    to: "undelivered" | "delivered";
  }) => Promise<ActionResult<{ version: number }>>;
  listCandidates: ListCandidates;
  /** 一覧の条件（検証済み）。戻る・削除のあとに一覧へ渡して条件を残す */
  listQuery?: string;
}) {
  const router = useRouter();
  const { side, unit } = data;
  const label = sideLabel(side);
  const base = side === "receivable" ? "/invoices" : "/payments";
  const listHref = listQuery ? `${base}?${listQuery}` : base;
  const detailHref = (id: string) => `${base}/${id}${listQuery ? `?${new URLSearchParams({ list: listQuery })}` : ""}`;

  const defaults = newSettlementDefaults(today);
  const [header, setHeader] = useState({
    partnerId: unit?.partnerId ?? data.partners[0]?.id ?? "",
    name: unit?.name ?? "",
    issueDate: unit?.issueDate ?? defaults.issueDate,
    transferDueDate: unit?.transferDueDate ?? defaults.transferDueDate,
    sealChoice: unit?.sealChoice ?? defaults.sealChoice,
    memo: unit?.memo ?? "",
    internalMemo: unit?.internalMemo ?? "",
  });
  const [documents, setDocuments] = useState<SourceDocument[]>(data.documents);
  const categoryOf = (specId: string | null) =>
    data.adjustmentItems.find((i) => i.specId === specId)?.categoryName ?? "";
  const [rows, setRows] = useState<AdjustmentRow[]>(() =>
    (unit?.adjustments ?? []).map((a) => ({
      key: a.id,
      id: a.id,
      categoryName: categoryOf(a.specId),
      specId: a.specId ?? "",
      snapshotName: a.name,
      quantity: Decimal.parse(a.quantity).toKey(),
      unitPrice: Decimal.parse(a.unitPrice).toKey(),
      unitPriceTaxMode: a.unitPriceTaxMode,
      taxCategoryId: a.taxCategoryId,
    })),
  );
  // 交付の切替は版が上がって画面を作り直すので、直しかけの間は切り替えさせない（入力が黙って消えるため。販売の出荷と同じ）
  const snapshot = JSON.stringify({ header, documents: documents.map((d) => d.id), rows });
  const [opened] = useState(snapshot);
  const dirty = snapshot !== opened;

  const [errors, setErrors] = useState<FormErrors>(NO_FORM_ERRORS);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [pendingInput, setPendingInput] = useState<RawSaveInput | null>(null);
  const [picker, setPicker] = useState(false);
  const [pending, startTransition] = useTransition();

  // 調整行の金額: 発行日の端数処理。保存済みの行は変えていなければ保存済みの金額（サーバーの保存と同じ）
  const issueDate = header.issueDate || today;
  const method = resolveRoundingMethod(data.roundingRules, side, issueDate);
  const stored = new Map((unit?.adjustments ?? []).map((a) => [a.id, a]));
  const amountOf = (r: AdjustmentRow): Amount | null | "too_large" => {
    const quantity = tryParseDecimalInput(r.quantity);
    // 空の単価は 0（サーバーと同じ）
    const unitPrice = r.unitPrice.trim() === "" ? Decimal.ZERO : tryParseDecimalInput(r.unitPrice);
    if (quantity === null || unitPrice === null) return null;
    try {
      return editedAdjustmentAmount(
        { specId: r.specId, quantity, unitPrice },
        (r.id === null ? undefined : stored.get(r.id)) ?? null,
        method,
      );
    } catch {
      return "too_large";
    }
  };
  const amountText = (r: AdjustmentRow) => {
    const a = amountOf(r);
    return a === null ? "" : a === "too_large" ? AMOUNT_TOO_LARGE_MESSAGE : adjustmentRowAmountText(a);
  };
  // 品目の無い新しい行は保存の入力に入れない（WinUI IsCompleteLine）。数量が空・0 の行は送り「調整明細の数量は0以外を入力してください。」で止める
  const sentRows = rows.filter((r) => r.id !== null || r.specId !== "");

  const summaryAdjustments = sentRows.flatMap((r) => {
    const a = amountOf(r);
    return a === null || a === "too_large"
      ? []
      : [{ ...a, taxCategoryId: r.taxCategoryId, unitPriceTaxMode: r.unitPriceTaxMode }];
  });
  let close: ReturnType<typeof closeSettlement> | null = null;
  try {
    close = closeSettlement({
      side,
      issueDate,
      roundingRules: data.roundingRules,
      taxCategories: data.taxCategories,
      documents,
      adjustments: summaryAdjustments,
      allocations: [],
      offsets: [],
      carryovers: [],
      hasBeenFullySettled: unit?.hasBeenFullySettled ?? false,
    });
  } catch {
    close = null;
  }
  const lines = close
    ? summaryLines(close)
    : {
        subtotal: AMOUNT_TOO_LARGE_MESSAGE,
        subtotalByRate: [],
        tax: AMOUNT_TOO_LARGE_MESSAGE,
        taxByRate: [],
        total: AMOUNT_TOO_LARGE_MESSAGE,
        offset: AMOUNT_TOO_LARGE_MESSAGE,
        cash: AMOUNT_TOO_LARGE_MESSAGE,
        target: AMOUNT_TOO_LARGE_MESSAGE,
        remaining: AMOUNT_TOO_LARGE_MESSAGE,
      };
  const amountUnconfirmed = close?.amounts.amountUnconfirmed ?? false;

  // 調整行の税率は今日の率で出す（WinUI Detail.xaml.cs:3461。設計 §6.11）
  const taxOptions = data.taxOptions.map((o) => {
    const { category, ratePercent } = rateOn(data.taxCategories, o.id, today);
    return { id: o.id, label: category ? taxRateText(category, ratePercent) : o.name };
  });

  /** 区分を選ぶと品目を外し税率を区分の既定に、品目を選ぶと単価を単価マスタから入れる（WinUI Detail.xaml.cs:1731-1736・1756-1771） */
  function linePatch(patch: Partial<AdjustmentRow>): Partial<AdjustmentRow> {
    if (patch.categoryName !== undefined) {
      const item = data.adjustmentItems.find((i) => i.categoryName === patch.categoryName);
      return { ...patch, taxCategoryId: item?.categoryDefaultTaxCategoryId ?? REDUCED_TAX_CATEGORY_ID };
    }
    if (patch.specId) {
      const price = resolveUnitPrice(
        data.prices,
        patch.specId,
        issueDate,
        side === "receivable" ? "sales" : "purchase",
      );
      return { ...patch, unitPrice: String(price) };
    }
    return patch;
  }

  function selectPartner(partnerId: string) {
    setHeader((h) => ({ ...h, partnerId }));
    setDocuments([]);
  }

  function openPicker() {
    if (header.partnerId === "") {
      toast.error(DOCUMENT_PICKER_COPY.noPartner.title, { description: DOCUMENT_PICKER_COPY.noPartner.message });
      return;
    }
    setPicker(true);
  }

  const confirmDialog = (): Dialog => (unit?.statusResetWarning ? "statusReset" : "save");

  function startSave() {
    const input: RawSaveInput = {
      id: unit?.id ?? null,
      version: unit?.version ?? null,
      side,
      partnerId: header.partnerId,
      name: header.name,
      issueDate: header.issueDate,
      transferDueDate: side === "receivable" ? header.transferDueDate : "",
      sealChoice: header.sealChoice,
      memo: header.memo,
      internalMemo: header.internalMemo,
      documentIds: documents.map((d) => d.id),
      adjustments: sentRows.map((r) => ({
        id: r.id,
        specId: r.specId,
        quantity: r.quantity,
        unitPrice: r.unitPrice,
        unitPriceTaxMode: r.unitPriceTaxMode,
        taxCategoryId: r.taxCategoryId,
      })),
      renumberConfirmed: false,
    };
    const issue = firstSaveIssue(input);
    if (issue) {
      toast.error(issue.title, { description: `${issue.message}${INPUT_ERROR_CAPTION}` });
      return;
    }
    // 金額が円の範囲を越える間は送らない（サーバーも同じ文言で止める）
    if (close === null || sentRows.some((r) => amountOf(r) === "too_large")) {
      toast.error("入力エラー", { description: `${AMOUNT_TOO_LARGE_MESSAGE}${INPUT_ERROR_CAPTION}` });
      return;
    }
    setErrors(NO_FORM_ERRORS);
    setPendingInput(input);
    // 番号の付け直し → 要精算の確認（あれば保存の確認の代わり）／保存の確認（WinUI Detail.xaml.cs:3468-3503 の後）
    setDialog(unit && needsRenumber(unit.unitNumber, input.issueDate) ? "renumber" : confirmDialog());
  }

  function runSave() {
    const input = pendingInput!;
    setDialog(null);
    startTransition(async () => {
      const r = await save(input);
      if (r.ok) {
        toast.success(`${label}を保存しました。`);
        router.push(detailHref(r.data.id));
      } else if (r.error.message === RENUMBER_REQUIRED_MESSAGE) setDialog("renumber");
      else setErrors(toFormErrors(r.error));
    });
  }

  function runDelete() {
    setDialog(null);
    startTransition(async () => {
      const r = await remove({ id: unit!.id, version: unit!.version });
      if (r.ok) router.push(listHref);
      else setErrors(toFormErrors(r.error));
    });
  }

  const deliveryTo = unit?.deliveryStatus === "delivered" ? "undelivered" : "delivered";
  function startDelivery() {
    if (deliveryTo === "delivered" && side === "payable" && amountUnconfirmed) {
      const blocked = payableWeightBlocked("交付");
      toast.error(blocked.title, {
        description: `${blocked.fact}${blocked.caption}`,
      });
      return;
    }
    setDialog("delivery");
  }

  function runDelivery() {
    setDialog(null);
    startTransition(async () => {
      const r = await setDelivery({ id: unit!.id, version: unit!.version, to: deliveryTo });
      if (!r.ok && r.error.message === CANNOT_UNINVOICE.fact)
        toast.error(CANNOT_UNINVOICE.title, { description: CANNOT_UNINVOICE.fact });
      else if (!r.ok) setErrors(toFormErrors(r.error));
    });
  }

  const deleteCopy = deleteConfirmCopy(side);
  const resetCopy = statusResetWarningCopy(side);
  const deliveryCopy = deliveryToggleCopy(side, deliveryTo);

  return (
    <div className="flex flex-col gap-4 pb-28">
      <BusyOverlay show={pending} />
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="flex-1 text-base font-semibold">{unit ? `${label}詳細` : `${label} 新規`}</h2>
        {unit && (
          <>
            {dirty && <span className="text-sm text-muted-foreground">保存してから交付を変えられます</span>}
            <Button type="button" variant="outline" disabled={pending || dirty} onClick={startDelivery}>
              {deliveryCopy.confirmLabel}
            </Button>
          </>
        )}
        <Button type="button" variant="outline" disabled={pending} onClick={() => setDialog("cancel")}>
          キャンセル
        </Button>
        <Button type="button" disabled={pending} onClick={startSave}>
          保存
        </Button>
      </div>
      <FormMessage message={errors.message} />

      <section aria-label="基本情報" className="flex flex-col gap-4 rounded-xl border bg-card p-4">
        <div
          className={
            side === "receivable" ? "grid grid-cols-1 gap-4 sm:grid-cols-5" : "grid grid-cols-1 gap-4 sm:grid-cols-4"
          }
        >
          <Field id="unit-number" label={unitNumberLabel(side)}>
            <Input id="unit-number" value={unit?.unitNumber ?? ""} placeholder={NUMBER_AFTER_SAVE} disabled />
          </Field>
          <Field id="unit-partner" label={`${partnerLabel(side)}＊`} errors={errors.fields.partnerId}>
            <NativeSelect
              id="unit-partner"
              value={header.partnerId}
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
          <Field id="unit-name" label="名称＊" errors={errors.fields.name}>
            <Input
              id="unit-name"
              value={header.name}
              aria-invalid={!!errors.fields.name}
              onChange={(e) => setHeader((h) => ({ ...h, name: e.target.value }))}
            />
          </Field>
          <Field id="unit-issue-date" label="発行日＊" errors={errors.fields.issueDate}>
            <Input
              id="unit-issue-date"
              type="date"
              value={header.issueDate}
              aria-invalid={!!errors.fields.issueDate}
              onChange={(e) => setHeader((h) => ({ ...h, issueDate: e.target.value }))}
            />
          </Field>
          {side === "receivable" && (
            <Field id="unit-transfer-due" label="振込期日＊" errors={errors.fields.transferDueDate}>
              <Input
                id="unit-transfer-due"
                type="date"
                value={header.transferDueDate}
                aria-invalid={!!errors.fields.transferDueDate}
                onChange={(e) => setHeader((h) => ({ ...h, transferDueDate: e.target.value }))}
              />
            </Field>
          )}
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-[10rem_1fr_1fr]">
          <Field id="unit-seal" label="印鑑">
            <NativeSelect
              id="unit-seal"
              value={header.sealChoice}
              onChange={(e) => setHeader((h) => ({ ...h, sealChoice: e.target.value as keyof typeof SEAL_LABEL }))}
            >
              {SEALS.map((s) => (
                <option key={s} value={s}>
                  {SEAL_LABEL[s]}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field id="unit-memo" label="メモ">
            <Input
              id="unit-memo"
              value={header.memo}
              onChange={(e) => setHeader((h) => ({ ...h, memo: e.target.value }))}
            />
          </Field>
          <Field id="unit-internal-memo" label="内部メモ">
            <Input
              id="unit-internal-memo"
              value={header.internalMemo}
              onChange={(e) => setHeader((h) => ({ ...h, internalMemo: e.target.value }))}
            />
          </Field>
        </div>
      </section>

      <section aria-label="対象取引" className="flex flex-col gap-2 rounded-xl border bg-card p-4">
        <div className="flex items-center">
          <h3 className="flex-1 font-semibold">対象取引</h3>
          <Button type="button" variant="outline" size="sm" onClick={openPicker}>
            選択
          </Button>
        </div>
        {documents.length === 0 ? (
          <p className="py-2 text-sm text-muted-foreground">{EMPTY_TEXT.documents}</p>
        ) : (
          <DocumentLinesTable side={side} documents={documents} taxCategories={data.taxCategories} withDocument />
        )}
      </section>

      <AdjustmentLines
        rows={rows}
        items={data.adjustmentItems}
        taxOptions={taxOptions}
        amountText={amountText}
        onChange={(key, patch) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...linePatch(patch) } : r)))}
        onAdd={() =>
          setRows((rs) => [
            ...rs,
            {
              key: `new-${crypto.randomUUID()}`,
              id: null,
              categoryName: "",
              specId: "",
              snapshotName: null,
              // 数量の既定は 1（WinUI Detail.xaml.cs:103）
              quantity: "1",
              unitPrice: "",
              unitPriceTaxMode: "exclusive",
              taxCategoryId: REDUCED_TAX_CATEGORY_ID,
            },
          ])
        }
        onRemove={(key) => setRows((rs) => rs.filter((r) => r.key !== key))}
      />

      {unit && (
        <div>
          <Button type="button" className={DANGER_BUTTON} disabled={pending} onClick={() => setDialog("delete")}>
            {deleteCopy.buttonLabel}
          </Button>
        </div>
      )}

      <SettlementSummary
        side={side}
        lines={lines}
        unitNumber={unit?.unitNumber ?? null}
        deliveryStatus={unit?.deliveryStatus ?? "undelivered"}
        cashProgress={unit?.cashProgress ?? "unpaid"}
        amountUnconfirmed={amountUnconfirmed}
      />

      {picker && (
        <DocumentPickerDialog
          side={side}
          partnerId={header.partnerId}
          unitId={unit?.id ?? null}
          selectedIds={documents.map((d) => d.id)}
          taxCategories={data.taxCategories}
          listCandidates={listCandidates}
          onApply={(docs) => {
            setDocuments(docs);
            setPicker(false);
          }}
          onClose={() => setPicker(false)}
        />
      )}

      <ConfirmDialog
        open={dialog === "renumber"}
        {...renumberConfirmCopy(side, unit?.unitNumber ?? "")}
        warning
        onConfirm={() => {
          setPendingInput((p) => p && { ...p, renumberConfirmed: true });
          setDialog(confirmDialog());
        }}
        onCancel={() => setDialog(null)}
      />
      <ConfirmDialog
        open={dialog === "statusReset"}
        {...STATUS_RESET_WARNING_DIALOG}
        {...resetCopy}
        warning
        onConfirm={runSave}
        onCancel={() => setDialog(null)}
      />
      <ConfirmDialog
        open={dialog === "save"}
        {...saveConfirmCopy(side)}
        onConfirm={runSave}
        onCancel={() => setDialog(null)}
      />
      <ConfirmDialog
        open={dialog === "delete"}
        title={deleteCopy.title}
        fact={deleteCopy.fact}
        caption={unit?.statusResetWarning ? `${deleteCopy.caption}${resetCopy.caption}` : deleteCopy.caption}
        prompt={deleteCopy.prompt}
        confirmLabel={deleteCopy.confirmLabel}
        cancelLabel={deleteCopy.cancelLabel}
        irreversible
        onConfirm={runDelete}
        onCancel={() => setDialog(null)}
      />
      <ConfirmDialog
        open={dialog === "delivery"}
        {...deliveryCopy}
        onConfirm={runDelivery}
        onCancel={() => setDialog(null)}
      />
      <ConfirmDialog
        open={dialog === "cancel"}
        {...CANCEL_CONFIRM_COPY}
        onConfirm={() => router.push(listHref)}
        onCancel={() => setDialog(null)}
      />
    </div>
  );
}
