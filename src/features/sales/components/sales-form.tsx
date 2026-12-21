"use client";

// 責務: 販売の詳細（新規・編集）。ヘッダ・明細のカード（仕入の紐づけ・在庫見込み）・合計・保存／キャンセル／取引を削除／出荷の切替（設計 §5.2–§5.8、WinUI functional/sales.md）
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import type { z } from "zod";

import { BusyOverlay } from "@/components/form/busy-overlay";
import { ConfirmDialog } from "@/components/form/confirm-dialog";
import { OverpayNotice } from "@/components/form/overpay-notice";
import { DANGER_BUTTON } from "@/components/form/danger";
import { Field, FormMessage } from "@/components/form/field";
import { useLeaveGuard } from "@/components/form/leave-guard";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Decimal } from "@/core/decimal";
import { partnerDetailHref, type Overpay } from "@/core/overpay";
import { tryParseDecimalInput } from "@/core/decimal-input-parsing";
import { AMOUNT_TOO_LARGE_MESSAGE, documentTotals, formatLineAmount, totalLines } from "@/core/document-amounts";
import { needsRenumber } from "@/core/document-number";
import { resolveRoundingMethod, resolveTaxRatePercent } from "@/core/money-rounding";
import { excessOffsetWarning } from "@/core/offset-excess";
import type { ActionResult } from "@/platform/action-result";
import { NO_FORM_ERRORS, toFormErrors, type FormErrors } from "@/platform/errors";

import { categoryDefaultTax, type OrderPrefill, salesSpecUnitPrice } from "../rules/order-prefill";
import { salesLineAmount } from "../rules/sales-amounts";
import {
  RENUMBER_REQUIRED_MESSAGE,
  SALES_VOIDED_MESSAGE,
  SaveSalesInput,
  salesLineIssues,
  SHORTAGE_CONFIRM_REQUIRED_MESSAGE,
} from "../rules/sales-input";
import { formatStockBadge, lineStockForecasts, stockUses, type StockUse } from "../rules/stock-forecast";
import type { AllocationCandidate } from "../server/allocation-candidates";
import type { SalesFormCategory, SalesFormData, SalesFormLine } from "../server/sales-forms";
import { AllocationEditor } from "./allocation-editor";
import { SalesLineCard, type LineState } from "./sales-line-card";
import { ShippingBadge } from "./shipping-badge";

/** 送る前の入力（数量は文字列）。検証と変換はサーバーでもう一度する */
type RawSaveInput = z.input<typeof SaveSalesInput>;
type Dialog = "statusReset" | "renumber" | "save" | "shortage" | "delete" | "cancel" | null;

const HIGHLIGHT_MS = 3000;

const fromLine = (l: SalesFormLine, weight: boolean): LineState => ({
  key: l.id,
  id: l.id,
  categoryId: l.categoryId,
  specId: l.specId,
  quantity: l.quantity,
  unitPrice: l.unitPrice,
  unitPriceTaxMode: l.unitPriceTaxMode,
  taxCategoryId: l.taxCategoryId,
  surchargeTypeId: l.surchargeTypeId ?? "",
  surchargeUnitPrice: l.surchargeUnitPrice === null ? "" : String(l.surchargeUnitPrice),
  sourcePartnerId: l.sourcePartnerId ?? "",
  memo: l.memo ?? "",
  internalMemo: l.internalMemo ?? "",
  auxiliaries: Object.fromEntries(l.auxiliaries.map((a) => [a.typeId, a.quantity])),
  // 紐づけないで保存した重量清算の明細は、紐づけないのまま開く
  allocate: !weight || l.allocations.length > 0,
  allocations: l.allocations.map((a) => ({ ...a })),
  deleted: false,
});

type Notify = (overpay: Overpay, then: () => void) => void;

/**
 * 版が上がると（保存・出荷の切替）中身を作り直す。過入金の知らせはその外に持ち、保存で作り直しても消えない。
 * 知らせを閉じてから移る（設計 §9.1 の 1。削除・出荷の切替では出さない）
 */
export function SalesForm(props: Omit<Parameters<typeof SalesFormBody>[0], "notify">) {
  const [notice, setNotice] = useState<{ overpay: Overpay; then: () => void } | null>(null);
  const router = useRouter();
  const doc = props.data.document;
  return (
    <>
      <SalesFormBody
        key={doc ? `${doc.id}:${doc.version}` : `new:${props.prefill?.orderIds.join(",") ?? ""}`}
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

function SalesFormBody({
  data,
  today,
  save,
  remove,
  setShipping,
  listCandidates,
  focusLineId = null,
  listQuery = "",
  statusResetCopy = null,
  excessOffsetCopy = null,
  prefill = null,
  notices = [],
  notify,
}: {
  data: SalesFormData;
  today: string;
  save: (input: RawSaveInput) => Promise<ActionResult<{ id: string; documentNumber: string; overpay: Overpay | null }>>;
  notify: Notify;
  remove: (input: { id: string; version: number }) => Promise<ActionResult<void>>;
  setShipping: (input: {
    id: string;
    version: number;
    status: "pending" | "shipped";
  }) => Promise<ActionResult<{ version: number }>>;
  listCandidates: (input: {
    specId: string;
    excludeSalesDocumentId: string | null;
  }) => Promise<ActionResult<AllocationCandidate[]>>;
  /** 仕入の画面のリンクから開いたときの明細。そこまでスクロールし、紐づけの区画を目立たせる */
  focusLineId?: string | null;
  /** 一覧の条件（検証済み）。戻る・削除のあとに一覧へ渡して条件を残す */
  listQuery?: string;
  /** 要精算の確認の文言（請求が交付済・決済・入金のどれかに当たるときだけ。ページが settlements から渡す） */
  statusResetCopy?: { fact: string; caption: string; prompt: string } | null;
  /** 相殺の超過の確認の文言（ページが settlements から渡す。削除の補足だけに使う。超えるかは data.document.offsetGuard で見る） */
  excessOffsetCopy?: { fact: string; caption: string; prompt: string } | null;
  /** 受注（1 件以上）から販売にするときの初期値（新規だけ）。保存すると受注が全部済みになる */
  prefill?: OrderPrefill | null;
  /** 開いたときのお知らせ（受注の停止された値を空にした、など） */
  notices?: string[];
}) {
  const router = useRouter();
  const listHref = listQuery ? `/sales?${listQuery}` : "/sales";
  // 受注から開いた新規のキャンセルは受注ボードへ
  const cancelHref = prefill ? "/orders" : listHref;
  const doc = data.document;
  const readOnlyMessage = doc?.voided ? SALES_VOIDED_MESSAGE : null;
  const readOnly = readOnlyMessage !== null;
  const categories = new Map(data.categories.map((c) => [c.id, c]));
  const categoryOf = (l: LineState) => categories.get(l.categoryId);
  const isWeight = (l: LineState) => categoryOf(l)?.pricingMode === "weight_settlement";

  const [header, setHeader] = useState({
    salesDate: doc?.salesDate ?? today,
    customerId: doc?.customerId ?? prefill?.customerId ?? "",
    memo: doc?.memo ?? prefill?.memo ?? "",
    internalMemo: doc?.internalMemo ?? "",
  });
  const newLine = (key: string): LineState => ({
    key,
    id: null,
    categoryId: "",
    specId: "",
    quantity: "",
    unitPrice: "",
    unitPriceTaxMode: "exclusive",
    taxCategoryId: data.taxCategories[0]?.id ?? "",
    surchargeTypeId: "",
    surchargeUnitPrice: "",
    sourcePartnerId: "",
    memo: "",
    internalMemo: "",
    auxiliaries: {},
    allocate: true,
    allocations: [],
    deleted: false,
  });
  const [lines, setLines] = useState<LineState[]>(() =>
    doc
      ? doc.lines.map((l) => fromLine(l, categories.get(l.categoryId)?.pricingMode === "weight_settlement"))
      : prefill
        ? prefill.lines.map((l, i) => ({ ...newLine(`new-${i}`), ...l }))
        : [newLine("new-0")],
  );
  // 開いた時の値。出荷の切替は版が上がって画面を作り直すので、直しかけの間は切り替えさせない（入力が黙って消えるため）
  const [opened] = useState(() => JSON.stringify({ header, lines }));
  const dirty = JSON.stringify({ header, lines }) !== opened;
  const [errors, setErrors] = useState<FormErrors>(NO_FORM_ERRORS);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [pendingInput, setPendingInput] = useState<{ input: RawSaveInput; keys: string[] } | null>(null);
  const [highlightLineId, setHighlightLineId] = useState<string | null>(focusLineId);
  const [pending, startTransition] = useTransition();
  // 保存が通ったら、作り直されるまで（版が上がる・詳細へ移る）離れる確認を出さない
  const [saved, setSaved] = useState(false);
  useLeaveGuard(dirty && !pending && !saved);

  // 仕入の画面から開いたら、その明細までスクロールして紐づけの区画を数秒目立たせる
  useEffect(() => {
    if (!focusLineId) return;
    document.getElementById(`line-${focusLineId}`)?.scrollIntoView({ block: "start" });
    const t = setTimeout(() => {
      setHighlightLineId(null);
      // 作り直し（保存・出荷）のたびにまた目立たせないよう、?line= を外す
      router.replace(`${window.location.pathname}${listQuery ? `?list=${encodeURIComponent(listQuery)}` : ""}`, {
        scroll: false,
      });
    }, HIGHLIGHT_MS);
    return () => clearTimeout(t);
  }, [focusLineId, listQuery, router]);

  const date = header.salesDate || today;
  // 既存は記録した端数処理、新規は保存のときサーバーが引くのと同じ（販売日以前で一番新しい売掛の端数処理）
  const method =
    doc?.roundingMethod ??
    resolveRoundingMethod(
      data.receivableRoundingRules.map((r) => ({ ...r, target: "receivable" as const })),
      "receivable",
      date,
    );
  const taxOptions = data.taxCategories.map((t) => {
    const rates = data.taxRates
      .filter((r) => r.taxCategoryId === t.id)
      .map((r) => ({ effectiveFrom: r.effectiveFrom, ratePercent: Decimal.parse(r.ratePercent) }));
    return { id: t.id, label: `${t.name}（${resolveTaxRatePercent(t, rates, date).formatMaxFraction(1)}%）` };
  });

  const specsOf = (l: LineState) =>
    data.specs
      .filter((s) => s.categoryId === l.categoryId)
      .map((s) => ({
        id: s.id,
        label: s.specName ? `${s.itemName}：${s.specName}` : s.itemName,
        unitName: s.unitName,
      }));
  const unitOf = (l: LineState) => data.specs.find((s) => s.id === l.specId)?.unitName ?? "kg";
  // 区分の付帯を後からオフにしても、保存済みの付帯は出し続ける（出さないと保存で黙って消える）
  const auxTypesOf = (l: LineState) =>
    data.auxiliaryTypes.filter(
      (t) => t.categoryId === l.categoryId && (!!categoryOf(l)?.allowsAuxiliaryQuantity || t.id in l.auxiliaries),
    );
  const surchargePriceOf = (l: LineState): number | null => {
    if (l.surchargeTypeId === "") return null;
    const typed = tryParseDecimalInput(l.surchargeUnitPrice);
    if (typed === null) return data.surchargeTypes.find((s) => s.id === l.surchargeTypeId)?.surchargeUnitPrice ?? null;
    const n = Number(typed.toKey());
    return Number.isInteger(n) ? n : null;
  };
  /** 明細金額。"too_large" は円の範囲を越える入力（保存はサーバーも止める） */
  const amountOf = (l: LineState): number | "too_large" => {
    try {
      return salesLineAmount(
        tryParseDecimalInput(l.quantity) ?? Decimal.ZERO,
        tryParseDecimalInput(l.unitPrice) ?? Decimal.ZERO,
        surchargePriceOf(l),
        method,
      );
    } catch {
      return "too_large";
    }
  };
  const active = lines.filter((l) => !l.deleted);
  const amounts = active.flatMap((l) => {
    const a = amountOf(l);
    return a === "too_large" ? [] : [{ lineAmount: a, unitPriceTaxMode: l.unitPriceTaxMode }];
  });
  // 削除の確認の補足: いま既に相殺が相殺上限を超えているときだけ超過の補足（WinUI SalesDetailPage:1184-1189）
  const deleteExceedsOffsets = excessOffsetWarning(excessOffsetCopy === null ? null : (doc?.offsetGuard ?? null));
  const totalTexts = amounts.length < active.length ? [AMOUNT_TOO_LARGE_MESSAGE] : totalLines(documentTotals(amounts));

  const allocating = (l: LineState) => isWeight(l) && l.allocate;
  // この販売（画面の今の値）が仕入の明細ごとに紐づけた重量。残りから引く
  const usedInForm = new Map<string, Decimal>();
  for (const l of active)
    if (allocating(l))
      for (const a of l.allocations)
        usedInForm.set(
          a.purchaseLineId,
          (usedInForm.get(a.purchaseLineId) ?? Decimal.ZERO).add(tryParseDecimalInput(a.quantity) ?? Decimal.ZERO),
        );

  /** 在庫見込み（WinUI 版と同じ明細ごと。サーバーの在庫不足の判定と同じ数え方）。紐づけは仕入先ごとに見て、どれかが不足なら赤 */
  // 紐づけない重量清算の明細・確定した明細への紐づけは在庫を減らさないので出さない（stockUses。設計 2026-12-11 §4.2）
  type Allocated = { partnerId: string; partnerName: string; quantity: Decimal; fixed: boolean };
  const usesOf = (
    c: SalesFormCategory,
    specId: string,
    quantity: Decimal,
    sourcePartnerId: string | null,
    allocs: Allocated[],
  ): (StockUse & { partnerName: string })[] => {
    // 仕入先で分ける区分で仕入先を選んでいなければ、見る在庫が決まらない
    if (c.splitInventoryBySupplier && allocs.length === 0 && sourcePartnerId === null) return [];
    return stockUses(c, specId, quantity, sourcePartnerId, allocs).map((u) => ({
      ...u,
      partnerName: allocs.find((a) => a.partnerId === u.partnerId)?.partnerName ?? "",
    }));
  };
  const savedUses = (id: string | null): StockUse[] => {
    const s = id === null ? undefined : doc?.lines.find((x) => x.id === id);
    const c = s && categories.get(s.categoryId);
    if (!s || !c) return [];
    const allocs = s.allocations.map((a) => ({ ...a, quantity: Decimal.parse(a.quantity) }));
    return usesOf(c, s.specId, Decimal.parse(s.quantity), s.sourcePartnerId, allocs);
  };
  const stockOf = (l: LineState): { ok: boolean; text: string } | null => {
    const c = categoryOf(l);
    // 数量が空でも品目を選んだら 0 として出す（WinUI 版と同じ）
    const quantity = tryParseDecimalInput(l.quantity) ?? Decimal.ZERO;
    if (!c || l.specId === "") return null;
    const uses = usesOf(
      c,
      l.specId,
      quantity,
      l.sourcePartnerId || null,
      allocating(l)
        ? l.allocations.map((a) => ({ ...a, quantity: tryParseDecimalInput(a.quantity) ?? Decimal.ZERO }))
        : [],
    );
    if (uses.length === 0) return null;
    // 同じキー（同じ仕入先の 2 つの仕入など）は足してから見る（サーバーの在庫不足の判定と同じ）
    const forecasts = lineStockForecasts(uses, savedUses(l.id), (specId, partnerId) =>
      Decimal.parse(data.stock.find((b) => b.specId === specId && b.partnerId === partnerId)?.quantity ?? "0"),
    );
    const shown = forecasts.find((x) => !x.forecast.ok) ?? forecasts[0];
    const text = formatStockBadge(shown.forecast, unitOf(l));
    return { ok: shown.forecast.ok, text: forecasts.length > 1 ? `${shown.use.partnerName}: ${text}` : text };
  };

  const patchLine = (key: string, patch: Partial<LineState>) =>
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  function selectCategory(l: LineState, categoryId: string) {
    // 区分が変わると品目・加算・付帯・紐づけの候補が変わるので空にする
    patchLine(l.key, {
      categoryId,
      specId: "",
      surchargeTypeId: "",
      surchargeUnitPrice: "",
      auxiliaries: {},
      allocations: [],
      allocate: true,
      taxCategoryId: categoryDefaultTax(data.categories, categoryId, l.taxCategoryId),
    });
  }

  function selectSpec(l: LineState, specId: string) {
    patchLine(l.key, {
      specId,
      // 販売日を後で変えても引き直さない（仕入と同じ）
      // 外税／内税はそのまま（WinUI 版は単価と税率だけを入れ直す）
      unitPrice: specId === "" ? l.unitPrice : salesSpecUnitPrice(data.prices, specId, date),
      taxCategoryId: categoryDefaultTax(data.categories, l.categoryId, l.taxCategoryId),
      // 規格が変わると紐づけの候補が変わる
      allocations: [],
    });
  }

  function selectSurcharge(l: LineState, surchargeTypeId: string) {
    const master = data.surchargeTypes.find((s) => s.id === surchargeTypeId);
    patchLine(l.key, { surchargeTypeId, surchargeUnitPrice: master ? String(master.surchargeUnitPrice) : "" });
  }

  /** 画面で先に確かめ、誤りは明細のその欄に出す。通れば送る値と、明細の並び（サーバーの誤りを明細へ戻す） */
  function validate(): { input: RawSaveInput; keys: string[] } | null {
    const sent = active.map((l) => {
      const alloc = allocating(l);
      return {
        line: l,
        input: {
          id: l.id,
          categoryId: l.categoryId,
          specId: l.specId,
          quantity: l.quantity,
          unitPrice: l.unitPrice,
          unitPriceTaxMode: l.unitPriceTaxMode,
          taxCategoryId: l.taxCategoryId,
          surchargeTypeId: l.surchargeTypeId || null,
          surchargeUnitPrice: l.surchargeTypeId ? l.surchargeUnitPrice : "",
          // 紐づける明細は仕入先を持たない（仕入先は紐づけから出る）
          sourcePartnerId: alloc ? null : l.sourcePartnerId || null,
          memo: l.memo,
          internalMemo: l.internalMemo,
          auxiliaries: auxTypesOf(l).map((t) => ({ typeId: t.id, quantity: l.auxiliaries[t.id] ?? "" })),
          allocate: alloc,
          allocations: alloc
            ? l.allocations.map((a) => ({ purchaseLineId: a.purchaseLineId, quantity: a.quantity }))
            : [],
        },
      };
    });
    const input: RawSaveInput = {
      id: doc?.id ?? null,
      version: doc?.version ?? null,
      salesDate: header.salesDate,
      customerId: header.customerId,
      memo: header.memo,
      internalMemo: header.internalMemo,
      lines: sent.map((s) => s.input),
      renumberConfirmed: false,
      shortageConfirmed: false,
      orderIds: prefill?.orderIds ?? [],
    };
    const keys = sent.map((s) => s.line.key);
    const fields: Record<string, string[]> = {};
    let message: string | undefined;
    const add = (key: string, m: string) => (fields[key] ??= []).push(m);
    const r = SaveSalesInput.safeParse(input);
    if (r.success) {
      r.data.lines.forEach((line, i) => {
        const c = categoryOf(sent[i].line);
        if (!c) return;
        for (const issue of salesLineIssues({ ...c, unitName: unitOf(sent[i].line) }, line))
          add(`${keys[i]}.${issue.field}`, issue.message);
      });
    } else {
      for (const issue of r.error.issues) {
        const [head, i, field, j] = issue.path;
        if (head === undefined) message ??= issue.message;
        else if (head === "lines" && typeof i === "number") {
          const s = sent[i];
          add(
            field === "auxiliaries" && typeof j === "number"
              ? `${s.line.key}.aux-${s.input.auxiliaries[j].typeId}`
              : `${s.line.key}.${issue.path.slice(2).join(".")}`,
            issue.message,
          );
        } else add(String(head), issue.message);
      }
    }
    if (message === undefined && Object.keys(fields).length === 0) return { input, keys };
    setErrors({ message, fields });
    return null;
  }

  function startSave() {
    const v = validate();
    if (!v) return;
    setErrors(NO_FORM_ERRORS);
    setPendingInput(v);
    // 要精算の確認 → 番号の付け直し → 保存の確認。在庫不足の確認はサーバーが不足を返したとき（WinUI SalesDetailPage の順）
    setDialog(statusResetCopy ? "statusReset" : renumberOrSave());
  }

  const renumberOrSave = (): Dialog =>
    doc && needsRenumber(doc.documentNumber, header.salesDate) ? "renumber" : "save";

  function runSave(p = pendingInput!) {
    setDialog(null);
    startTransition(async () => {
      const r = await save(p.input);
      if (r.ok) {
        setSaved(true);
        toast.success("販売を保存しました。");
        const go = () => router.push(`/sales/${r.data.id}${listQuery ? `?list=${encodeURIComponent(listQuery)}` : ""}`);
        if (r.data.overpay) notify(r.data.overpay, go);
        else go();
        return;
      }
      if (r.error.message === RENUMBER_REQUIRED_MESSAGE) {
        setDialog("renumber");
        return;
      }
      if (r.error.message === SHORTAGE_CONFIRM_REQUIRED_MESSAGE) {
        setDialog("shortage");
        return;
      }
      // サーバーの明細の誤り（lines.<i>.<欄>）を画面の明細のキーへ
      const fields = Object.fromEntries(
        Object.entries(r.error.fieldErrors ?? {}).map(([k, v]) => {
          const m = /^lines\.(\d+)\.(.+)$/.exec(k);
          return [m && p.keys[Number(m[1])] ? `${p.keys[Number(m[1])]}.${m[2]}` : k, v];
        }),
      );
      setErrors(toFormErrors({ ...r.error, fieldErrors: fields }));
    });
  }

  function confirmAndSave(patch: Partial<RawSaveInput>) {
    const next = pendingInput && { ...pendingInput, input: { ...pendingInput.input, ...patch } };
    setPendingInput(next);
    return next;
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

  function runShipping(status: "pending" | "shipped") {
    startTransition(async () => {
      const r = await setShipping({ id: doc!.id, version: doc!.version, status });
      if (r.ok) toast.success(status === "shipped" ? "出荷を完了にしました。" : "出荷を取り消しました。");
      else setErrors(toFormErrors(r.error));
    });
  }

  return (
    <div className="flex flex-col gap-4">
      <BusyOverlay show={pending} />
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="flex flex-1 items-center gap-2 text-base font-semibold">
          販売 › {doc ? doc.documentNumber : "新規"}
          <ShippingBadge status={doc?.shippingStatus ?? "pending"} />
        </h2>
        {doc && !readOnly && (
          <>
            {dirty && <span className="text-sm text-muted-foreground">保存してから出荷を変えられます</span>}
            <Button
              type="button"
              variant="outline"
              disabled={pending || dirty}
              onClick={() => runShipping(doc.shippingStatus === "shipped" ? "pending" : "shipped")}
            >
              {doc.shippingStatus === "shipped" ? "出荷を取消" : "出荷を完了"}
            </Button>
          </>
        )}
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
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Field id="sales-number" label="販売番号">
            <Input id="sales-number" value={doc?.documentNumber ?? ""} placeholder="保存後採番" disabled />
          </Field>
          <Field id="sales-date" label="販売日" errors={errors.fields.salesDate}>
            <Input
              id="sales-date"
              type="date"
              value={header.salesDate}
              disabled={readOnly}
              aria-invalid={!!errors.fields.salesDate}
              onChange={(e) => setHeader((h) => ({ ...h, salesDate: e.target.value }))}
            />
          </Field>
          <Field id="sales-customer" label="得意先" errors={errors.fields.customerId}>
            <NativeSelect
              id="sales-customer"
              value={header.customerId}
              disabled={readOnly}
              aria-invalid={!!errors.fields.customerId}
              onChange={(e) => setHeader((h) => ({ ...h, customerId: e.target.value }))}
            >
              <option value="">（選択）</option>
              {data.customers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </NativeSelect>
          </Field>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field id="sales-memo" label="メモ">
            <Input
              id="sales-memo"
              value={header.memo}
              disabled={readOnly}
              onChange={(e) => setHeader((h) => ({ ...h, memo: e.target.value }))}
            />
          </Field>
          <Field id="sales-internal-memo" label="内部メモ">
            <Input
              id="sales-internal-memo"
              value={header.internalMemo}
              disabled={readOnly}
              onChange={(e) => setHeader((h) => ({ ...h, internalMemo: e.target.value }))}
            />
          </Field>
        </div>
      </section>

      <FormMessage message={errors.fields.lines?.[0]} />
      {lines.map((l, i) => {
        const lineErrors = (field: string) => errors.fields[`${l.key}.${field}`];
        return (
          <SalesLineCard
            key={l.key}
            no={i + 1}
            line={l}
            category={categoryOf(l)}
            categories={data.categories}
            specs={specsOf(l)}
            suppliers={data.suppliers}
            surchargeTypes={data.surchargeTypes.filter((s) => s.categoryId === l.categoryId)}
            auxiliaryTypes={auxTypesOf(l)}
            taxOptions={taxOptions}
            amountText={(() => {
              const a = amountOf(l);
              return a === "too_large" ? AMOUNT_TOO_LARGE_MESSAGE : formatLineAmount(a, l.unitPriceTaxMode);
            })()}
            stock={stockOf(l)}
            allocation={
              <AllocationEditor
                lineKey={l.key}
                categoryId={l.categoryId}
                quantity={l.quantity}
                unitName={unitOf(l)}
                allocate={l.allocate}
                allocations={l.allocations}
                sourcePartnerId={l.sourcePartnerId}
                suppliers={data.suppliers}
                usedInForm={usedInForm}
                specChosen={l.specId !== ""}
                disabled={readOnly || l.deleted}
                highlight={l.id !== null && l.id === highlightLineId}
                errors={lineErrors}
                loadCandidates={() => listCandidates({ specId: l.specId, excludeSalesDocumentId: doc?.id ?? null })}
                onChange={(patch) => patchLine(l.key, patch)}
              />
            }
            errors={lineErrors}
            readOnly={readOnly}
            onChange={(patch) => patchLine(l.key, patch)}
            onCategoryChange={(categoryId) => selectCategory(l, categoryId)}
            onSpecChange={(specId) => selectSpec(l, specId)}
            onSurchargeChange={(id) => selectSurcharge(l, id)}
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
          {doc && !readOnly && (
            <Button type="button" className={DANGER_BUTTON} disabled={pending} onClick={() => setDialog("delete")}>
              取引を削除
            </Button>
          )}
        </div>
        <section aria-label="合計" className="ml-auto flex min-w-72 flex-col gap-2 rounded-xl border bg-card p-4">
          <div className="flex gap-2">
            <ShippingBadge status={doc?.shippingStatus ?? "pending"} />
            <Badge variant={doc?.settlementUnitNumber ? "default" : "secondary"}>
              {doc?.settlementUnitNumber ? "算入済" : "未算入"}
            </Badge>
          </div>
          <div className="flex justify-between gap-8 text-sm">
            <span>請求番号</span>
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
          {...statusResetCopy}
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
        fact="販売日の年月が変わったため、番号を付け直します。"
        caption={`いまの番号「${doc?.documentNumber ?? ""}」は使われなくなり、欠番になります。新しい番号は保存したときに決まります。元の番号には戻せません。`}
        prompt="この販売取引の番号を付け直して保存しますか？"
        confirmLabel="付け直す"
        cancelLabel="戻る"
        warning
        onConfirm={() => {
          confirmAndSave({ renumberConfirmed: true });
          setDialog("save");
        }}
        onCancel={() => setDialog(null)}
      />
      <ConfirmDialog
        open={dialog === "save"}
        title="保存の確認"
        fact="この販売取引を保存します。"
        prompt="この内容で保存しますか？"
        confirmLabel="保存する"
        cancelLabel="戻る"
        onConfirm={() => runSave()}
        onCancel={() => setDialog(null)}
      />
      <ConfirmDialog
        open={dialog === "shortage"}
        title="在庫不足の確認"
        fact="在庫が足りない明細があります。"
        caption="保存すると在庫がマイナスになります。各明細の在庫見込みを確かめてください。"
        prompt="このまま保存しますか？"
        confirmLabel="保存する"
        cancelLabel="戻る"
        warning
        onConfirm={() => {
          const next = confirmAndSave({ shortageConfirmed: true });
          if (next) runSave(next);
        }}
        onCancel={() => setDialog(null)}
      />
      <ConfirmDialog
        open={dialog === "delete"}
        title="削除の確認"
        fact="この販売取引を削除します。"
        caption={`一覧に表示されなくなります。紐づけた仕入の残りに戻ります。${deleteExceedsOffsets ? excessOffsetCopy!.caption : (statusResetCopy?.caption ?? "")}`}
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
        onConfirm={() => router.push(cancelHref)}
        onCancel={() => setDialog(null)}
      />
    </div>
  );
}
