"use client";
// 責務: 仕入先ごとの流れ（左に仕入・右に販売と合計。仕入の行でその場に清算重量・単価を入れて確定）。設計 2026-12-09-supplier-flow §4
import Link from "next/link";
import { useState, useTransition } from "react";

import { BusyOverlay } from "@/components/form/busy-overlay";
import { FormMessage } from "@/components/form/field";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDateSlash } from "@/core/date-only";
import { Decimal, formatN0 } from "@/core/decimal";
import type { DateOnly } from "@/core/primitives";
import type { ActionResult } from "@/platform/action-result";
import { NO_FORM_ERRORS, toFormErrors, type FormErrors } from "@/platform/errors";
import type { SupplierFlowFilter as Filter } from "../rules/supplier-flow";
import type { FlowPurchaseRow, SupplierFlow } from "../server/supplier-flow";
import { SupplierFlowFilter, type FlowChoices } from "./supplier-flow-filter";

type Settle = (input: {
  documentId: string;
  version: number;
  lineId: string;
  quantity: string;
  unitPrice: string;
}) => Promise<ActionResult<{ id: string; version: number }>>;

const num = "text-right tabular-nums";
const yen = (s: string) => formatN0(Decimal.parse(s));
const total = "rounded-lg bg-amount px-3 py-1.5 text-sm text-amount-foreground tabular-nums";

export function SupplierFlowView({
  today,
  filter,
  choices,
  flow,
  settle,
}: {
  today: DateOnly;
  filter: Filter;
  choices: FlowChoices;
  /** 仕入先・品目を選んでいなければ null */
  flow: SupplierFlow | null;
  settle: Settle;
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
            <Purchases flow={flow} categoryId={categoryId} settle={settle} />
            <Sales flow={flow} />
          </div>
        </>
      )}
    </div>
  );
}

function Purchases({ flow, categoryId, settle }: { flow: SupplierFlow; categoryId: string; settle: Settle }) {
  const [editing, setEditing] = useState<string | null>(null);
  const [errors, setErrors] = useState<FormErrors>(NO_FORM_ERRORS);
  const [pending, startTransition] = useTransition();
  const t = flow.purchaseTotals;

  const edit = (lineId: string | null) => {
    setEditing(lineId);
    setErrors(NO_FORM_ERRORS);
  };
  const save = (r: FlowPurchaseRow, quantity: string, unitPrice: string) =>
    startTransition(async () => {
      const res = await settle({ documentId: r.documentId, version: r.version, lineId: r.lineId, quantity, unitPrice });
      if (res.ok) edit(null);
      else setErrors(toFormErrors(res.error));
    });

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
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {flow.purchases.length === 0 && (
              <TableRow>
                <TableCell colSpan={9} className="text-center text-muted-foreground">
                  条件に合う仕入はありません
                </TableCell>
              </TableRow>
            )}
            {flow.purchases.map((r) =>
              editing === r.lineId ? (
                <EditRow
                  key={r.lineId}
                  row={r}
                  categoryId={categoryId}
                  errors={errors}
                  pending={pending}
                  onSave={(q, p) => save(r, q, p)}
                  onCancel={() => edit(null)}
                />
              ) : (
                <TableRow key={r.lineId}>
                  <RowHead row={r} categoryId={categoryId} />
                  <TableCell className={num}>{r.quantity ?? "未確定"}</TableCell>
                  <TableCell className={num}>{r.unitPrice === "0" ? "単価未入力" : r.unitPrice}</TableCell>
                  <TableCell className={num}>
                    {r.lineAmount === null ? "" : formatN0(Decimal.fromInt(r.lineAmount))}
                  </TableCell>
                  <TableCell>
                    {r.paid ? (
                      <Badge variant="secondary">支払済み</Badge>
                    ) : (
                      <Button size="sm" variant="outline" disabled={pending} onClick={() => edit(r.lineId)}>
                        入力
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ),
            )}
          </TableBody>
        </Table>
      </div>
      <p role="status" aria-label="仕入の合計" className={total}>
        総重量 {t.gross}・入庫重量 {t.inbound}・清算重量 {t.settled}・金額 {yen(t.amount)} 円・未確定 {t.unsettledCount}{" "}
        件
      </p>
    </section>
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
  const field = (label: string, value: string, set: (v: string) => void, errs?: string[]) => (
    <TableCell className="align-top">
      <Input
        aria-label={label}
        inputMode="decimal"
        className="w-24 text-right tabular-nums"
        value={value}
        aria-invalid={errs ? true : undefined}
        onChange={(e) => set(e.target.value)}
      />
      {errs?.map((m) => (
        <p key={m} className="pt-1 text-xs whitespace-normal text-destructive">
          {m}
        </p>
      ))}
    </TableCell>
  );
  return (
    <TableRow>
      <RowHead row={row} categoryId={categoryId} />
      {field("清算重量", quantity, setQuantity, errors.fields.quantity)}
      {field("単価", unitPrice, setUnitPrice, errors.fields.unitPrice)}
      <TableCell />
      <TableCell className="align-top">
        <div className="flex gap-1">
          <Button size="sm" disabled={pending} onClick={() => onSave(quantity, unitPrice)}>
            保存
          </Button>
          <Button size="sm" variant="outline" disabled={pending} onClick={onCancel}>
            やめる
          </Button>
        </div>
      </TableCell>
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
