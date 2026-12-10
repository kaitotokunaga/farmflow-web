"use client";
// 責務: 仕入先ごとの流れ（左に仕入・右に販売と合計。仕入の行でその場に清算重量・単価を入れて確定、総重量の一部を振り分け）。設計 2026-12-09-supplier-flow §4・2026-12-10-purchase-line-split §4.5
import Link from "next/link";
import { Fragment, useState, useTransition } from "react";

import { BusyOverlay } from "@/components/form/busy-overlay";
import { FormMessage } from "@/components/form/field";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDateSlash } from "@/core/date-only";
import { Decimal } from "@/core/decimal";
import type { DateOnly } from "@/core/primitives";
import type { ActionResult } from "@/platform/action-result";
import { NO_FORM_ERRORS, toFormErrors, type FormErrors } from "@/platform/errors";
import {
  flowAmountText,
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
}) => Promise<ActionResult<{ id: string; version: number }>>;
type Split = (input: {
  documentId: string;
  version: number;
  lineId: string;
  grossQuantity: string;
  inboundQuantity: string;
  quantity: string;
  unitPrice: string;
}) => Promise<ActionResult<{ id: string; version: number }>>;
type SplitValues = { grossQuantity: string; inboundQuantity: string; quantity: string; unitPrice: string };
type Editing = { lineId: string; mode: "settle" | "split" } | null;

const num = "text-right tabular-nums";
const total = "rounded-lg bg-amount px-3 py-1.5 text-sm text-amount-foreground tabular-nums";

export function SupplierFlowView({
  today,
  filter,
  choices,
  flow,
  settle,
  split,
}: {
  today: DateOnly;
  filter: Filter;
  choices: FlowChoices;
  /** 仕入先・品目を選んでいなければ null */
  flow: SupplierFlow | null;
  settle: Settle;
  split: Split;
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
            <Purchases flow={flow} categoryId={categoryId} settle={settle} split={split} />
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
}: {
  flow: SupplierFlow;
  categoryId: string;
  settle: Settle;
  split: Split;
}) {
  const [editing, setEditing] = useState<Editing>(null);
  const [errors, setErrors] = useState<FormErrors>(NO_FORM_ERRORS);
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

  return (
    <section aria-labelledby="flow-purchases" className="flex min-w-0 flex-col gap-2">
      <BusyOverlay show={pending} />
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
              <TableHead className={num}>入庫重量</TableHead>
              <TableHead className={num}>清算重量</TableHead>
              <TableHead className={num}>単価</TableHead>
              <TableHead className={num}>金額</TableHead>
              <TableHead>紐づいた販売</TableHead>
              <TableHead />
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
                  onSave={(quantity, unitPrice) => run(() => settle({ ...key(r), quantity, unitPrice }))}
                  onCancel={() => edit(null)}
                />
              ) : (
                <Fragment key={r.lineId}>
                  <TableRow>
                    <RowHead row={r} categoryId={categoryId} />
                    <TableCell className={num}>{r.quantity ?? "未確定"}</TableCell>
                    <TableCell className={num}>{flowUnitPriceText(r.unitPrice)}</TableCell>
                    <TableCell className={num}>{flowAmountText(r.lineAmount, r.unitPriceTaxMode)}</TableCell>
                    <TableCell>
                      <LinkedSalesCell sales={r.linkedSales} />
                    </TableCell>
                    <TableCell>
                      {r.paid ? (
                        <Badge variant="secondary">支払済み</Badge>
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

/** 振り分けは支払前の行だけ（設計 2026-12-10-purchase-line-split §4.1） */
const canSplit = (r: FlowPurchaseRow) =>
  !r.paid &&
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

/** 元の行の下に開く。振り分けた分が確定した明細として元の明細の後ろに足される */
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
    inboundQuantity: "",
    quantity: "",
    unitPrice: row.unitPrice,
  });
  const set = (k: keyof SplitValues) => (value: string) => setV((o) => ({ ...o, [k]: value }));
  return (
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
      {row.requiresStrictInboundQuantity ? (
        <NumField
          label="振り分ける入庫重量"
          placeholder="総重量と同じ"
          value={v.inboundQuantity}
          onChange={set("inboundQuantity")}
          errors={errors.fields.inboundQuantity}
        />
      ) : (
        <TableCell />
      )}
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
      <TableCell />
      <SaveCancel pending={pending} onSave={() => onSave(v)} onCancel={onCancel} />
    </TableRow>
  );
}

/** 件数と kg の合計。押すとリンクの一覧（紐づけは仕入の側では外せない） */
function LinkedSalesCell({ sales }: { sales: FlowPurchaseRow["linkedSales"] }) {
  if (sales.length === 0) return null;
  const kg = sales.reduce((sum, s) => sum.add(Decimal.parse(s.quantity)), Decimal.ZERO).toKey();
  return (
    <Popover>
      <PopoverTrigger render={<Button size="sm" variant="outline" />}>
        {sales.length} 件・{kg}kg
      </PopoverTrigger>
      <PopoverContent className="w-auto">
        <LinkedSalesLinks sales={sales} />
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
      <TableCell className={num}>{r.inboundQuantity}</TableCell>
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
