"use client";
// 責務: 仕入先ごとの流れ（左に仕入・右に販売と合計。仕入の行でその場に清算重量・単価を入れる、総重量の一部を振り分け、明細の確定と取り消し）。設計 2026-12-09-supplier-flow §4・2026-12-10-purchase-line-split §4.5・2026-12-11-purchase-fix-and-inbound-removal §4.1
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useState, useTransition } from "react";

import { BusyOverlay } from "@/components/form/busy-overlay";
import { ConfirmDialog } from "@/components/form/confirm-dialog";
import { FormMessage } from "@/components/form/field";
import { OverpayNotice } from "@/components/form/overpay-notice";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDateSlash } from "@/core/date-only";
import { Decimal } from "@/core/decimal";
import { partnerDetailHref, type Overpay } from "@/core/overpay";
import type { DateOnly } from "@/core/primitives";
import { cn } from "@/lib/utils";
import type { ActionResult } from "@/platform/action-result";
import { NO_FORM_ERRORS, toFormErrors, type FormErrors } from "@/platform/errors";
import {
  flowAmountText,
  flowDifferenceText,
  flowPurchaseTotalText,
  flowUnitPriceText,
  type SupplierFlowFilter as Filter,
} from "../rules/supplier-flow";
import { isSplittable } from "../rules/line-split";
import type { FlowPurchaseRow, SupplierFlow } from "../server/supplier-flow";
import { LinkedSalesLinks } from "./linked-sales-links";
import { SupplierFlowFilter, type FlowChoices } from "./supplier-flow-filter";

type Settle = (input: {
  documentId: string;
  version: number;
  lineId: string;
  quantity: string;
  unitPrice: string;
}) => Promise<ActionResult<{ id: string; version: number; overpay: Overpay | null }>>;
type SplitValues = {
  grossQuantity: string;
  quantity: string;
  unitPrice: string;
  auxiliaries: { auxiliaryQuantityTypeId: string; quantity: string }[];
  moveAllocationIds: string[];
};
type Split = (
  input: { documentId: string; version: number; lineId: string } & SplitValues,
) => Promise<ActionResult<{ id: string; version: number }>>;
type Fix = (input: { documentId: string; version: number; lineId: string }) => Promise<ActionResult<unknown>>;
type Editing = { lineId: string; mode: "settle" | "split" } | null;
type StatusResetCopy = { fact: string; caption: string; prompt: string };

const num = "text-right tabular-nums";
// 操作の列は右に固定して、横にはみ出しても押せるようにする（行の hover の色も合わせる）
const edge = "sticky right-0 bg-background group-hover/row:bg-muted";
const total = "rounded-lg bg-amount px-3 py-1.5 text-sm text-amount-foreground tabular-nums";

export function SupplierFlowView({
  today,
  filter,
  choices,
  flow,
  settle,
  split,
  fix,
  unfix,
  statusResetCopy,
}: {
  today: DateOnly;
  filter: Filter;
  choices: FlowChoices;
  /** 仕入先・品目を選んでいなければ null */
  flow: SupplierFlow | null;
  settle: Settle;
  split: Split;
  fix: Fix;
  unfix: Fix;
  /** 要精算の確認の文言（ページが settlements から渡す。出すかは行の statusResetWarning） */
  statusResetCopy: StatusResetCopy;
}) {
  const categoryId = choices.items.find((i) => i.id === filter.itemId)?.categoryId;
  return (
    <div className="flex flex-col gap-4">
      <SupplierFlowFilter today={today} filter={filter} choices={choices} />
      {!flow || !categoryId ? (
        <p className="text-center text-sm text-muted-foreground">仕入先と品目を選んでください</p>
      ) : (
        <>
          {flow.truncated && (
            <p
              role="status"
              className="rounded-lg border border-notice-border bg-notice px-3 py-2 text-sm text-notice-foreground"
            >
              件数が多いので期間を絞ってください
            </p>
          )}
          <div className="grid min-w-0 gap-4 2xl:grid-cols-[3fr_2fr]">
            <Purchases
              flow={flow}
              categoryId={categoryId}
              settle={settle}
              split={split}
              fix={fix}
              unfix={unfix}
              statusResetCopy={statusResetCopy}
            />
            <Sales flow={flow} />
          </div>
        </>
      )}
    </div>
  );
}

function Purchases({
  flow,
  categoryId,
  settle,
  split,
  fix,
  unfix,
  statusResetCopy,
}: {
  flow: SupplierFlow;
  categoryId: string;
  settle: Settle;
  split: Split;
  fix: Fix;
  unfix: Fix;
  statusResetCopy: StatusResetCopy;
}) {
  const [editing, setEditing] = useState<Editing>(null);
  const [errors, setErrors] = useState<FormErrors>(NO_FORM_ERRORS);
  // 清算重量・単価の直しは仕入の保存なので、支払の超過を外したら知らせる（WinUI の仕入詳細の保存と同じ）。同じ画面にとどまる
  const [overpay, setOverpay] = useState<Overpay | null>(null);
  const router = useRouter();
  // 要精算の確認を待っている［入力］の保存（WinUI の仕入詳細の保存と同じく、確認してから保存する）
  const [confirming, setConfirming] = useState<{ row: FlowPurchaseRow; quantity: string; unitPrice: string } | null>(
    null,
  );
  const [pending, startTransition] = useTransition();
  const t = flow.purchaseTotals;

  const edit = (next: Editing) => {
    setEditing(next);
    setErrors(NO_FORM_ERRORS);
  };
  const run = (call: () => Promise<ActionResult<unknown>>) =>
    startTransition(async () => {
      const res = await call();
      if (res.ok) edit(null);
      else setErrors(toFormErrors(res.error));
    });
  const key = (r: FlowPurchaseRow) => ({ documentId: r.documentId, version: r.version, lineId: r.lineId });
  const saveSettle = (r: FlowPurchaseRow, quantity: string, unitPrice: string) =>
    run(async () => {
      const res = await settle({ ...key(r), quantity, unitPrice });
      if (res.ok) setOverpay(res.data.overpay);
      return res;
    });

  return (
    <section aria-labelledby="flow-purchases" className="flex min-w-0 flex-col gap-2">
      <BusyOverlay show={pending} />
      <OverpayNotice
        overpay={overpay}
        onClose={() => setOverpay(null)}
        onOpenPartner={() => {
          setOverpay(null);
          if (overpay) router.push(partnerDetailHref(overpay.partnerId));
        }}
      />
      <ConfirmDialog
        open={confirming !== null}
        title="要精算の確認"
        {...statusResetCopy}
        confirmLabel="続行して保存"
        cancelLabel="キャンセル"
        warning
        onConfirm={() => {
          if (confirming) saveSettle(confirming.row, confirming.quantity, confirming.unitPrice);
          setConfirming(null);
        }}
        onCancel={() => setConfirming(null)}
      />
      <h2 id="flow-purchases" className="text-base font-semibold">
        仕入
      </h2>
      <FormMessage message={errors.message} />
      <div className="rounded-xl border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>仕入日</TableHead>
              <TableHead>仕入番号</TableHead>
              <TableHead>規格</TableHead>
              <TableHead className={num}>総重量</TableHead>
              <TableHead>紐づいた kg</TableHead>
              <TableHead className={num}>差</TableHead>
              <TableHead className={num}>清算重量</TableHead>
              <TableHead className={num}>単価</TableHead>
              <TableHead className={num}>金額</TableHead>
              <TableHead className={edge}>操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {flow.purchases.length === 0 && (
              <TableRow>
                <TableCell colSpan={10} className="text-center text-muted-foreground">
                  条件に合う仕入はありません
                </TableCell>
              </TableRow>
            )}
            {flow.purchases.map((r) =>
              editing?.lineId === r.lineId && editing.mode === "settle" ? (
                <EditRow
                  key={r.lineId}
                  row={r}
                  categoryId={categoryId}
                  errors={errors}
                  pending={pending}
                  onSave={(quantity, unitPrice) =>
                    r.statusResetWarning
                      ? setConfirming({ row: r, quantity, unitPrice })
                      : saveSettle(r, quantity, unitPrice)
                  }
                  onCancel={() => edit(null)}
                />
              ) : (
                <Fragment key={r.lineId}>
                  <TableRow className="group/row">
                    <RowHead row={r} categoryId={categoryId} />
                    <TableCell className={num}>{r.quantity ?? "未確定"}</TableCell>
                    <TableCell className={num}>{flowUnitPriceText(r.unitPrice)}</TableCell>
                    <TableCell className={num}>{flowAmountText(r.lineAmount, r.unitPriceTaxMode)}</TableCell>
                    <TableCell className={edge}>
                      {r.paid ? (
                        // 支払に入っていても清算重量は入れられる（支払を締め直す）。確定と振り分けは支払前だけ
                        <div className="flex gap-1">
                          {r.fixed && <Badge variant="outline">確定済み</Badge>}
                          <Badge variant="secondary">支払済み</Badge>
                          {!r.fixed && (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={pending}
                              onClick={() => edit({ lineId: r.lineId, mode: "settle" })}
                            >
                              入力
                            </Button>
                          )}
                        </div>
                      ) : r.fixed ? (
                        // 縦に積んで列を狭くする（1280px で金額を隠さない）
                        <div className="flex flex-col items-start gap-1">
                          <Badge variant="outline">確定済み</Badge>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={pending}
                            onClick={() => run(() => unfix(key(r)))}
                          >
                            確定を取り消す
                          </Button>
                        </div>
                      ) : (
                        <div className="flex gap-1">
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={pending}
                            onClick={() => edit({ lineId: r.lineId, mode: "settle" })}
                          >
                            入力
                          </Button>
                          {canSplit(r) && (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={pending}
                              onClick={() => edit({ lineId: r.lineId, mode: "split" })}
                            >
                              振り分け
                            </Button>
                          )}
                          {r.quantity !== null && (
                            <Button size="sm" disabled={pending} onClick={() => run(() => fix(key(r)))}>
                              確定
                            </Button>
                          )}
                        </div>
                      )}
                    </TableCell>
                  </TableRow>
                  {editing?.lineId === r.lineId && editing.mode === "split" && (
                    <SplitRow
                      row={r}
                      errors={errors}
                      pending={pending}
                      onSave={(v) => run(() => split({ ...key(r), ...v }))}
                      onCancel={() => edit(null)}
                    />
                  )}
                </Fragment>
              ),
            )}
          </TableBody>
        </Table>
      </div>
      <p role="status" aria-label="仕入の合計" className={total}>
        {flowPurchaseTotalText(t)}
      </p>
    </section>
  );
}

/** 振り分けは支払前・確定前の行だけ（設計 2026-12-10-purchase-line-split §4.1・2026-12-11 §4.1） */
const canSplit = (r: FlowPurchaseRow) =>
  !r.paid &&
  !r.fixed &&
  isSplittable({
    weightSettlement: true, // この画面は重量清算の区分だけ
    settled: r.quantity !== null,
    grossQuantity: r.grossQuantity === null ? null : Decimal.parse(r.grossQuantity),
  });

function NumField({
  label,
  value,
  onChange,
  errors,
  placeholder,
}: {
  label: string;
  placeholder?: string;
  value: string;
  onChange: (v: string) => void;
  errors?: string[];
}) {
  return (
    <TableCell className="align-top">
      <Input
        aria-label={label}
        inputMode="decimal"
        className="w-24 text-right tabular-nums"
        value={value}
        placeholder={placeholder}
        aria-invalid={errors ? true : undefined}
        onChange={(e) => onChange(e.target.value)}
      />
      {errors?.map((m) => (
        <p key={m} className="max-w-48 pt-1 text-xs whitespace-normal text-destructive">
          {m}
        </p>
      ))}
    </TableCell>
  );
}

function SaveCancel({ pending, onSave, onCancel }: { pending: boolean; onSave: () => void; onCancel: () => void }) {
  return (
    <TableCell className="align-top">
      <div className="flex gap-1">
        <Button size="sm" disabled={pending} onClick={onSave}>
          保存
        </Button>
        <Button size="sm" variant="outline" disabled={pending} onClick={onCancel}>
          やめる
        </Button>
      </div>
    </TableCell>
  );
}

/**
 * 元の行の下に開く。振り分けた分が清算重量の入った明細として元の明細の後ろに足される。
 * 付帯数量は区分ごとに分ける数（既定 0）、紐づけは丸ごと元に残すか新しい明細へ移す（既定は元に残す。設計 2026-12-11 §4.5）
 */
function SplitRow({
  row,
  errors,
  pending,
  onSave,
  onCancel,
}: {
  row: FlowPurchaseRow;
  errors: FormErrors;
  pending: boolean;
  onSave: (v: SplitValues) => void;
  onCancel: () => void;
}) {
  const [v, setV] = useState<SplitValues>({
    grossQuantity: "",
    quantity: "",
    unitPrice: row.unitPrice,
    auxiliaries: row.auxiliaries.map((a) => ({ auxiliaryQuantityTypeId: a.typeId, quantity: "0" })),
    moveAllocationIds: [],
  });
  const set = (k: "grossQuantity" | "quantity" | "unitPrice") => (value: string) => setV((o) => ({ ...o, [k]: value }));
  const setAux = (typeId: string) => (quantity: string) =>
    setV((o) => ({
      ...o,
      auxiliaries: o.auxiliaries.map((a) => (a.auxiliaryQuantityTypeId === typeId ? { ...a, quantity } : a)),
    }));
  const setMove = (allocationId: string, move: boolean) =>
    setV((o) => ({
      ...o,
      moveAllocationIds: move
        ? [...o.moveAllocationIds, allocationId]
        : o.moveAllocationIds.filter((id) => id !== allocationId),
    }));
  const extra = row.auxiliaries.length > 0 || row.linkedSales.length > 0;
  return (
    <>
      <TableRow className="bg-muted/40 hover:bg-muted/40">
        <TableCell colSpan={3} className="align-top text-sm text-muted-foreground">
          振り分け（残りは未確定のまま）
        </TableCell>
        <NumField
          label="振り分ける総重量"
          value={v.grossQuantity}
          onChange={set("grossQuantity")}
          errors={errors.fields.grossQuantity}
        />
        <TableCell colSpan={2} />
        <NumField
          label="振り分けの清算重量"
          value={v.quantity}
          onChange={set("quantity")}
          errors={errors.fields.quantity}
        />
        <NumField
          label="振り分けの単価"
          value={v.unitPrice}
          onChange={set("unitPrice")}
          errors={errors.fields.unitPrice}
        />
        <TableCell />
        <SaveCancel pending={pending} onSave={() => onSave(v)} onCancel={onCancel} />
      </TableRow>
      {extra && (
        <TableRow className="bg-muted/40 hover:bg-muted/40">
          <TableCell colSpan={10} className="align-top whitespace-normal">
            <div className="flex flex-wrap items-start gap-4">
              {row.auxiliaries.map((a) => {
                const label = `振り分ける${a.name}(${a.unitName})`;
                const fieldErrors = errors.fields[`auxiliaries.${a.typeId}`] ?? errors.fields.auxiliaries;
                return (
                  <label key={a.typeId} className="flex flex-col gap-1 text-sm">
                    <span>
                      {label}（元 {a.quantity}）
                    </span>
                    <Input
                      aria-label={label}
                      inputMode="decimal"
                      className="w-24 text-right tabular-nums"
                      value={v.auxiliaries.find((x) => x.auxiliaryQuantityTypeId === a.typeId)?.quantity ?? ""}
                      aria-invalid={fieldErrors ? true : undefined}
                      onChange={(e) => setAux(a.typeId)(e.target.value)}
                    />
                    {fieldErrors?.map((m) => (
                      <span key={m} className="max-w-48 text-xs text-destructive">
                        {m}
                      </span>
                    ))}
                  </label>
                );
              })}
              {row.linkedSales.map((s) => {
                const label = `販売 ${s.documentNumber} ${s.customerName} ${s.quantity}kg の紐づけ`;
                return (
                  <label key={s.allocationId} className="flex flex-col gap-1 text-sm">
                    <span>
                      販売 {s.documentNumber} {s.customerName} {s.quantity}kg
                    </span>
                    <NativeSelect
                      aria-label={label}
                      className="w-44"
                      value={v.moveAllocationIds.includes(s.allocationId) ? "move" : "keep"}
                      onChange={(e) => setMove(s.allocationId, e.target.value === "move")}
                    >
                      <option value="keep">元に残す</option>
                      <option value="move">新しい明細へ移す</option>
                    </NativeSelect>
                  </label>
                );
              })}
            </div>
          </TableCell>
        </TableRow>
      )}
    </>
  );
}

/** 紐づいた kg の合計。押すとリンクの一覧（紐づけは仕入の側では外せない） */
function LinkedSalesCell({ row: r }: { row: FlowPurchaseRow }) {
  if (r.linkedSales.length === 0) return null;
  return (
    <Popover>
      <PopoverTrigger render={<Button size="sm" variant="outline" />}>{r.allocatedQuantity}kg</PopoverTrigger>
      <PopoverContent className="w-auto">
        <LinkedSalesLinks sales={r.linkedSales} />
      </PopoverContent>
    </Popover>
  );
}

function RowHead({ row: r, categoryId }: { row: FlowPurchaseRow; categoryId: string }) {
  return (
    <>
      <TableCell className="tabular-nums">{formatDateSlash(r.purchaseDate)}</TableCell>
      <TableCell className="tabular-nums">
        <Link href={`/purchases/${categoryId}/${r.documentId}`} className="underline underline-offset-4">
          {r.number}
        </Link>
      </TableCell>
      <TableCell className="min-w-24 whitespace-normal">{r.specLabel}</TableCell>
      <TableCell className={num}>{r.grossQuantity ?? ""}</TableCell>
      <TableCell>
        <LinkedSalesCell row={r} />
      </TableCell>
      <TableCell className={cn(num, "text-muted-foreground")}>
        {flowDifferenceText(r.grossQuantity, r.allocatedQuantity)}
      </TableCell>
    </>
  );
}

function EditRow({
  row,
  categoryId,
  errors,
  pending,
  onSave,
  onCancel,
}: {
  row: FlowPurchaseRow;
  categoryId: string;
  errors: FormErrors;
  pending: boolean;
  onSave: (quantity: string, unitPrice: string) => void;
  onCancel: () => void;
}) {
  const [quantity, setQuantity] = useState(row.quantity ?? "");
  const [unitPrice, setUnitPrice] = useState(row.unitPrice);
  return (
    <TableRow>
      <RowHead row={row} categoryId={categoryId} />
      <NumField label="清算重量" value={quantity} onChange={setQuantity} errors={errors.fields.quantity} />
      <NumField label="単価" value={unitPrice} onChange={setUnitPrice} errors={errors.fields.unitPrice} />
      <TableCell />
      <SaveCancel pending={pending} onSave={() => onSave(quantity, unitPrice)} onCancel={onCancel} />
    </TableRow>
  );
}

function Sales({ flow }: { flow: SupplierFlow }) {
  return (
    <section aria-labelledby="flow-sales" className="flex min-w-0 flex-col gap-2">
      <h2 id="flow-sales" className="text-base font-semibold">
        販売
      </h2>
      <div className="rounded-xl border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>販売日</TableHead>
              <TableHead>販売番号</TableHead>
              <TableHead>得意先</TableHead>
              <TableHead>規格</TableHead>
              <TableHead className={num}>数量</TableHead>
              <TableHead className={num}>単価</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {flow.sales.length === 0 && (
              <TableRow>
                <TableCell colSpan={6} className="text-center text-muted-foreground">
                  条件に合う販売はありません
                </TableCell>
              </TableRow>
            )}
            {flow.sales.map((r) => (
              <TableRow key={r.lineId}>
                <TableCell className="tabular-nums">{formatDateSlash(r.salesDate)}</TableCell>
                <TableCell className="tabular-nums">{r.number}</TableCell>
                <TableCell className="min-w-24 whitespace-normal">{r.customerName}</TableCell>
                <TableCell className="min-w-24 whitespace-normal">{r.specLabel}</TableCell>
                <TableCell className={num}>{r.quantity}</TableCell>
                <TableCell className={num}>{r.unitPrice}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <p role="status" aria-label="販売の合計" className={total}>
        数量 {flow.salesTotal}
      </p>
    </section>
  );
}
