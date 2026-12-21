"use client";

// 責務: 請求／支払の詳細（新規・編集）。基本情報・対象取引（選択のダイアログ）・調整項目・繰越・相殺・入金情報・浮かぶサマリ・保存／キャンセル／削除・交付の切替・入金／出金の登録と未充当の充当・繰越の取込・過入金の知らせ（設計 §6、WinUI SettlementUnitDetailPage）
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
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Decimal, formatYen } from "@/core/decimal";
import { tryParseDecimalInput } from "@/core/decimal-input-parsing";
import { AMOUNT_TOO_LARGE_MESSAGE } from "@/core/document-amounts";
import { needsRenumber } from "@/core/document-number";
import { resolveRoundingMethod } from "@/core/money-rounding";
import { partnerDetailHref, type Overpay } from "@/core/overpay";
import { resolveUnitPrice } from "@/core/unit-price";
import { REDUCED_TAX_CATEGORY_ID } from "@/core/tax-categories";
import type { ActionResult } from "@/platform/action-result";
import { NO_FORM_ERRORS, toFormErrors, type FormErrors } from "@/platform/errors";

import {
  balanceApplyAmount,
  balanceBandCopy,
  canApplyBalance,
  isCashClosed,
  needsSettlementText,
  noRoomCopy,
  registerCashLabel,
  SETTLE_LABEL,
  settleWithCash,
} from "../rules/cash";
import { CARRYOVER_COPY, carryoverBandText, carryoverSummaryLines, cashCarryoverApplied } from "../rules/carryover";
import { CancelOffsetInput, OFFSET_COPY } from "../rules/offsets";
import { printWeightUnconfirmed } from "../rules/print-text";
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
  adjustmentTaxOptions,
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
} from "../rules/settlement-text";
import type { SourceDocument } from "../rules/version-content";
import type { SettlementFormData } from "../server/settlement-forms";
import { AdjustmentLines, type AdjustmentRow } from "./adjustment-lines";
import { ApplyBalanceDialog, type ApplyBalance } from "./apply-balance-dialog";
import { CarryoverCard } from "./carryover-card";
import { CarryoverImportDialog, type ImportCarryovers } from "./carryover-import-dialog";
import { CashCard } from "./cash-card";
import { CashEntryDialog, type PostCash } from "./cash-entry-dialog";
import { DocumentLinesTable, DocumentPickerDialog, type ListCandidates } from "./document-picker-dialog";
import { OffsetCard } from "./offset-card";
import { OffsetSelectDialog, type SelectOffsets } from "./offset-select-dialog";
import { PrintLayoutDialog, type SavePrintLayout } from "./print-layout-dialog";
import { SettlementSummary } from "./settlement-summary";

/** 送る前の入力（数量は文字列）。検証と変換はサーバーでもう一度する */
type RawSaveInput = z.input<typeof SaveSettlementUnitInput>;
const printLabel = (side: "receivable" | "payable") => (side === "receivable" ? "請求書を印刷" : "支払明細書を印刷");

type Dialog = "renumber" | "statusReset" | "save" | "delete" | "cancel" | "delivery" | "print" | null;
type Amount = { sign: "add" | "subtract"; amount: number };

const SEALS = Object.keys(SEAL_LABEL) as (keyof typeof SEAL_LABEL)[];

type Props = {
  data: SettlementFormData;
  today: string;
  save: (
    input: RawSaveInput,
  ) => Promise<ActionResult<{ id: string; unitNumber: string; version: number; overpay: Overpay | null }>>;
  remove: (input: { id: string; version: number }) => Promise<ActionResult<{ overpay: Overpay | null }>>;
  setDelivery: (input: {
    id: string;
    version: number;
    to: "undelivered" | "delivered";
  }) => Promise<ActionResult<{ version: number }>>;
  listCandidates: ListCandidates;
  postCash: PostCash;
  applyBalance: ApplyBalance;
  selectOffsets: SelectOffsets;
  cancelOffset: (input: z.input<typeof CancelOffsetInput>) => Promise<ActionResult<{ version: number }>>;
  importCarryovers: ImportCarryovers;
  savePrintLayout: SavePrintLayout;
  /** 一覧の条件（検証済み）。戻る・削除のあとに一覧へ渡して条件を残す */
  listQuery?: string;
};
type Notify = (overpay: Overpay, then?: () => void) => void;

/**
 * 版が上がると（保存・交付の切替）中身を作り直す。過入金の知らせはその外に持ち、保存で作り直しても消えない。
 * 知らせを閉じてから移る（設計 §9.1 の 1）
 */
export function SettlementForm(props: Props) {
  const [notice, setNotice] = useState<{ overpay: Overpay; then?: () => void } | null>(null);
  const router = useRouter();
  const { unit } = props.data;
  return (
    <>
      <SettlementFormBody
        key={unit ? `${unit.id}:${unit.version}` : "new"}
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
          notice?.then?.();
        }}
      />
    </>
  );
}

function SettlementFormBody({
  data,
  today,
  save,
  remove,
  setDelivery,
  listCandidates,
  postCash,
  applyBalance,
  selectOffsets,
  cancelOffset,
  importCarryovers,
  savePrintLayout,
  listQuery = "",
  notify,
}: Props & { notify: Notify }) {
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
  // 保存が通ったら、作り直されるまで（版が上がる・詳細へ移る）離れる確認を出さない
  const [saved, setSaved] = useState(false);
  useLeaveGuard(dirty && !pending && !saved);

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
      // 保存済みの相殺・繰越で見込む（再充当はしない。保存すると額が変わることがある。設計 §5.7）
      offsets: (unit?.offsets ?? []).map((o) => ({ latestAmount: o.amount })),
      carryovers: unit?.carryoverAmount
        ? [{ amount: Math.abs(unit.carryoverAmount), direction: unit.carryoverAmount > 0 ? "in" : "out" }]
        : [],
      hasBeenFullySettled: unit?.hasBeenFullySettled ?? false,
    });
  } catch {
    close = null;
  }
  // 入金額・残額・決済のバッジは下書きの対象額と今の充当から（保存と同じ 2 回の計算。設計 §5.2）。帯・カード・ボタンの可否は保存済みの状態の列（props）
  const preview = close
    ? settleWithCash({
        targetAmount: close.amounts.targetAmount,
        amountUnconfirmed: close.amounts.amountUnconfirmed,
        hasBeenFullySettled: unit?.hasBeenFullySettled ?? false,
        allocations: unit?.allocations ?? [],
      }).state
    : null;
  // 繰越の受入・払出の行は保存済みの繰越から（設計 §4.7）。新規は無し
  const carryoverRows = unit?.carryovers ?? [];
  const carryover = unit
    ? carryoverSummaryLines(
        unit.id,
        carryoverRows.map((c) => ({
          id: c.id,
          fromUnitId: c.direction === "in" ? c.counterpartId : unit.id,
          toUnitId: c.direction === "in" ? unit.id : c.counterpartId,
          amount: c.amount,
          date: c.date,
        })),
        (id) => carryoverRows.find((c) => c.counterpartId === id)?.counterpartNumber ?? null,
      )
    : { receive: [], payout: [] };
  const lines =
    close && preview
      ? summaryLines({ ...close, state: preview }, cashCarryoverApplied(unit?.allocations ?? []), carryover)
      : {
          subtotal: AMOUNT_TOO_LARGE_MESSAGE,
          subtotalByRate: [],
          tax: AMOUNT_TOO_LARGE_MESSAGE,
          taxByRate: [],
          total: AMOUNT_TOO_LARGE_MESSAGE,
          offset: AMOUNT_TOO_LARGE_MESSAGE,
          cashCarryover: null,
          cash: AMOUNT_TOO_LARGE_MESSAGE,
          target: AMOUNT_TOO_LARGE_MESSAGE,
          remaining: AMOUNT_TOO_LARGE_MESSAGE,
          carryoverReceive: carryover.receive.map((r) => ({ label: r.label, amount: formatYen(r.amount) })),
          carryoverPayout: carryover.payout.map((r) => ({ label: r.label, amount: formatYen(r.amount) })),
        };
  const amountUnconfirmed = close?.amounts.amountUnconfirmed ?? false;

  const taxOptions = adjustmentTaxOptions(data.taxOptions, data.taxCategories, issueDate);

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
        setSaved(true);
        toast.success(`${label}を保存しました。`);
        const go = () => router.push(detailHref(r.data.id));
        if (r.data.overpay) notify(r.data.overpay, go);
        else go();
      } else if (r.error.message === RENUMBER_REQUIRED_MESSAGE) setDialog("renumber");
      else setErrors(toFormErrors(r.error));
    });
  }

  function runDelete() {
    setDialog(null);
    startTransition(async () => {
      const r = await remove({ id: unit!.id, version: unit!.version });
      if (r.ok) {
        setSaved(true);
        router.push(listHref);
      } else setErrors(toFormErrors(r.error));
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

  // 入出金（設計 §6.1）。値は保存済みの状態の列（props）。入出金の後は版が変わらないので画面は作り直さず、props だけが新しくなる
  const cashClosed = unit === null || isCashClosed(unit);
  const canApply =
    unit !== null &&
    canApplyBalance(side, {
      balance: unit.partnerBalance,
      difference: unit.difference,
      cashProgress: unit.cashProgress,
    });
  const band = canApply
    ? balanceBandCopy(side, unit.partnerBalance, balanceApplyAmount(unit.partnerBalance, unit.difference))
    : null;
  const [cashOpen, setCashOpen] = useState(false);
  const [offsetOpen, setOffsetOpen] = useState(false);
  // 相殺の選択・取消で額が変わると版が上がって画面を作り直すので、直しかけの間は押させない（交付の切替と同じ）
  const offsetWeightBlocked = side === "payable" && !!unit?.amountUnconfirmed;
  const weightCopy = offsetWeightBlocked ? payableWeightBlocked("相殺") : null;
  const offsetNote =
    [weightCopy && `${weightCopy.title}\n${weightCopy.fact}\n${weightCopy.caption}`, dirty && OFFSET_COPY.afterSave]
      .filter(Boolean)
      .join("\n") || null;
  const [applyOpen, setApplyOpen] = useState(false);
  // 繰越の取込は先の版が上がって画面を作り直すので、直しかけの間は押させない。清算重量未確定の支払でも押せる（仮決定 38）
  const carryoverCandidates = unit?.carryoverCandidates ?? [];
  const [carryoverOpen, setCarryoverOpen] = useState(false);
  // 印刷内容調整は請求の保存済みの対象取引だけを扱う（印刷 B 設計 §3.1）
  const [layoutOpen, setLayoutOpen] = useState(false);
  const layoutNote = dirty
    ? "保存してから印刷内容調整できます"
    : data.documents.length === 0
      ? "先に「選択」で対象取引を選んでください。"
      : null;

  /** 未確定の支払は画面が先に止める（サーバーの文言に頼らない）。判定は保存済みの所属（WinUI と同じ。下書きの対象取引ではない） */
  function blockedByWeight(action: "出金" | "充当") {
    if (side !== "payable" || !unit?.amountUnconfirmed) return false;
    const blocked = payableWeightBlocked(action);
    toast.error(blocked.title, { description: `${blocked.fact}\n${blocked.caption}` });
    return true;
  }

  function startCash() {
    if (!blockedByWeight("出金")) setCashOpen(true);
  }

  function startApply() {
    if (blockedByWeight("充当")) return;
    if (balanceApplyAmount(unit!.partnerBalance, unit!.difference) <= 0) {
      const c = noRoomCopy(side);
      toast.error(c.title, { description: c.message });
      return;
    }
    setApplyOpen(true);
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
            {dirty && (
              <span id="print-save-first" className="text-sm text-muted-foreground">
                保存してから印刷できます
              </span>
            )}
            {/* 印刷は保存済みの版から。清算重量未確定の支払は帳票を開かず知らせる（WinUI Print_Click） */}
            {dirty || (side === "payable" && unit.amountUnconfirmed) ? (
              <Button
                type="button"
                variant="outline"
                disabled={pending || dirty}
                aria-describedby={dirty ? "print-save-first" : undefined}
                onClick={() => setDialog("print")}
              >
                {printLabel(side)}
              </Button>
            ) : (
              <Button
                variant="outline"
                render={
                  <a
                    href={`/${side === "receivable" ? "invoices" : "payments"}/${unit.id}/print`}
                    target="_blank"
                    rel="noopener"
                  />
                }
              >
                {printLabel(side)}
                <span className="sr-only">（新しいタブで開きます）</span>
              </Button>
            )}
          </>
        )}
        {/* 新規・クローズ扱いでは押せない（要精算中は押せる）。直しかけでも押せる */}
        <Button type="button" variant="outline" disabled={pending || cashClosed} onClick={startCash}>
          {registerCashLabel(side)}
        </Button>
        <Button type="button" variant="outline" disabled={pending} onClick={() => setDialog("cancel")}>
          キャンセル
        </Button>
        <Button type="button" disabled={pending} onClick={startSave}>
          保存
        </Button>
      </div>
      <FormMessage message={errors.message} />

      {unit?.needsSettlement && (
        <div
          role="alert"
          className="flex flex-col gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-2 text-sm text-destructive sm:flex-row sm:items-center"
        >
          <p className="flex-1">
            <span className="mr-2 font-semibold">要精算</span>
            {needsSettlementText(side, unit.difference)}
          </p>
          <Button type="button" size="sm" className="self-end sm:self-auto" disabled={pending} onClick={startCash}>
            {SETTLE_LABEL}
          </Button>
        </div>
      )}
      {carryoverCandidates.length > 0 && (
        <div
          role="status"
          className="flex flex-col gap-2 rounded-lg border border-notice-border bg-notice px-4 py-2 text-sm text-notice-foreground sm:flex-row sm:items-center"
        >
          <p className="flex-1">
            <span className="mr-2 font-semibold">{CARRYOVER_COPY.bandTitle}</span>
            {carryoverBandText(
              side,
              carryoverCandidates.length,
              carryoverCandidates.reduce((sum, c) => sum + c.difference, 0),
            )}
          </p>
          <div className="flex flex-col gap-1 sm:items-end">
            {dirty && <span id="carryover-save-first">{CARRYOVER_COPY.saveFirstNote}</span>}
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="w-full sm:w-auto"
              disabled={pending || dirty}
              aria-describedby={dirty ? "carryover-save-first" : undefined}
              onClick={() => setCarryoverOpen(true)}
            >
              {CARRYOVER_COPY.bandButton}
            </Button>
          </div>
        </div>
      )}
      {band && (
        <div
          role="status"
          className="flex flex-col gap-2 rounded-lg border border-notice-border bg-notice px-4 py-2 text-sm text-notice-foreground sm:flex-row sm:items-center"
        >
          <p className="flex-1">
            <span className="mr-2 font-semibold">{band.title}</span>
            {band.text}
          </p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="self-end sm:self-auto"
            disabled={pending}
            onClick={startApply}
          >
            {band.confirmLabel}
          </Button>
        </div>
      )}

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
              // 充当・相殺・繰越のある請求／支払は取引先を変えられない（サーバーも止める）
              disabled={
                unit !== null && (unit.allocations.length > 0 || unit.offsets.length > 0 || unit.carryovers.length > 0)
              }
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
        <div className="flex flex-wrap items-center gap-y-2">
          <h3 className="flex-1 font-semibold">対象取引</h3>
          {side === "receivable" && unit && (
            <>
              {layoutNote && (
                <span id="print-layout-note" className="mr-2 text-sm text-muted-foreground">
                  {layoutNote}
                </span>
              )}
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="mr-2"
                disabled={pending || layoutNote !== null}
                aria-describedby={layoutNote ? "print-layout-note" : undefined}
                onClick={() => setLayoutOpen(true)}
              >
                印刷内容調整
              </Button>
            </>
          )}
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

      <CarryoverCard side={side} rows={carryoverRows} saved={unit !== null} />
      <OffsetCard
        side={side}
        rows={unit?.offsets ?? []}
        ownClearingAmount={unit?.offsetDialog.clearingAmount ?? 0}
        canSelect={!offsetWeightBlocked && !dirty}
        canCancel={!dirty}
        saved={unit !== null}
        note={offsetNote}
        onSelect={() => setOffsetOpen(true)}
        cancel={(offsetId) => cancelOffset({ offsetId, unitId: unit!.id, side, version: unit!.version })}
      />
      <CashCard side={side} unit={unit} canApply={canApply} onApply={startApply} />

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
        // 新規は今のまま（清算 1 から。WinUI は対象 0 で決済済み）
        cashProgress={unit && preview ? preview.cashProgress : (unit?.cashProgress ?? "unpaid")}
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
      {unit && cashOpen && (
        <CashEntryDialog
          side={side}
          unit={unit}
          postCash={postCash}
          onDone={(overpay) => {
            setCashOpen(false);
            if (overpay) notify(overpay);
          }}
          onClose={() => setCashOpen(false)}
        />
      )}
      {unit && offsetOpen && (
        <OffsetSelectDialog
          side={side}
          unitId={unit.id}
          version={unit.version}
          dialog={unit.offsetDialog}
          existing={unit.offsets}
          select={selectOffsets}
          onClose={() => setOffsetOpen(false)}
        />
      )}
      {unit?.printLayoutOptions && layoutOpen && (
        <PrintLayoutDialog
          unitId={unit.id}
          version={unit.version}
          documents={data.documents}
          printLayout={unit.printLayout}
          options={unit.printLayoutOptions}
          save={savePrintLayout}
          onClose={() => setLayoutOpen(false)}
        />
      )}
      {unit && carryoverOpen && (
        <CarryoverImportDialog
          side={side}
          unitId={unit.id}
          version={unit.version}
          candidates={carryoverCandidates}
          importCarryovers={importCarryovers}
          onClose={() => setCarryoverOpen(false)}
        />
      )}
      {unit && applyOpen && (
        <ApplyBalanceDialog
          side={side}
          unit={unit}
          balance={unit.partnerBalance}
          applyBalance={applyBalance}
          onDone={() => setApplyOpen(false)}
          onClose={() => setApplyOpen(false)}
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
        open={dialog === "print"}
        {...printWeightUnconfirmed}
        confirmLabel="閉じる"
        cancelLabel="閉じる"
        confirm="hidden"
        onConfirm={() => setDialog(null)}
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
