"use client";

// 責務: 1 件ずつの棚卸のダイアログ。カードの［棚卸をする］（記録）と、変化ログの棚卸の摘要（修正・削除）。設計 2026-12-12-inventory-stocktake §5.1・5.2
import { useState, useTransition, type ReactNode } from "react";
import { toast } from "sonner";
import type { z } from "zod";

import { BusyOverlay } from "@/components/form/busy-overlay";
import { ConfirmDialog } from "@/components/form/confirm-dialog";
import { DANGER_BUTTON } from "@/components/form/danger";
import { Field, FormMessage } from "@/components/form/field";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { Decimal, formatN1 } from "@/core/decimal";
import { tryParseDecimalInput } from "@/core/decimal-input-parsing";
import type { ActionResult } from "@/platform/action-result";
import { NOT_FOUND_MESSAGE, NO_FORM_ERRORS, toFormErrors, type FormErrors } from "@/platform/errors";

import { quantityLine } from "../rules/inventory-text";
import {
  NO_SPECS_MESSAGE,
  RecordStocktakesInput,
  STOCKTAKE_CONFIRM_FACT,
  STOCKTAKE_CONFIRM_PROMPT,
  STOCKTAKE_DELETE_CONFIRM,
  STOCKTAKE_DIALOG_TITLE,
  STOCKTAKE_EDIT_TITLE,
  STOCKTAKE_PARTNER_MESSAGE,
  STOCKTAKE_RECORD_LABEL,
  STOCKTAKE_SPEC_MESSAGE,
  STOCKTAKE_STALE_MESSAGE,
  STOCKTAKE_UPDATE_LABEL,
  stocktakeConfirm,
  UpdateStocktakeInput,
  type StocktakeKey,
} from "../rules/stocktake";
import type { Option } from "../server/inventory-cards";

/** 十進数は文字列で受け取る（Server Action からクラスのまま渡せないため） */
export type StocktakeBeforeView = {
  quantity: string;
  aux: { typeId: string; name: string; unitName: string; quantity: string }[];
};
export type StocktakeDetailView = {
  id: string;
  version: number;
  itemName: string;
  unitName: string;
  partnerName: string | null;
  specName: string | null;
  before: string;
  after: string;
  aux: { typeId: string; name: string; unitName: string; before: string; after: string }[];
};
export type ThresholdInput = {
  target: "item" | "spec";
  id: string;
  version: number;
  stockMax: string;
  stockLow: string;
};
export type StocktakeActions = {
  before: (key: { itemId: string } & StocktakeKey) => Promise<ActionResult<StocktakeBeforeView>>;
  record: (
    input: z.input<typeof RecordStocktakesInput>,
  ) => Promise<ActionResult<{ recorded: number; stale: string[] }>>;
  get: (id: string) => Promise<ActionResult<StocktakeDetailView | null>>;
  update: (input: z.input<typeof UpdateStocktakeInput>) => Promise<ActionResult<void>>;
  remove: (input: { id: string; version: number }) => Promise<ActionResult<void>>;
  setThreshold: (input: ThresholdInput) => Promise<ActionResult<void>>;
};

type AuxLine = { typeId: string; name: string; unitName: string; before: string };

const amounts = (aux: AuxLine[], value: (a: AuxLine) => Decimal) =>
  aux.map((a) => ({ name: a.name, unitName: a.unitName, quantity: value(a) }));

/** zod の誤りを欄に振り分ける。after は本体、aux の after は `aux-{種類}` */
function issuesToErrors(issues: z.core.$ZodIssue[], auxAt: (j: number) => string | undefined): FormErrors {
  const fields: Record<string, string[]> = {};
  let message: string | undefined;
  for (const issue of issues) {
    const auxIndex = issue.path.indexOf("aux");
    const key =
      auxIndex >= 0 && typeof issue.path[auxIndex + 1] === "number"
        ? `aux-${auxAt(issue.path[auxIndex + 1] as number)}`
        : issue.path.includes("after")
          ? "after"
          : issue.path.includes("memo")
            ? "memo"
            : null;
    if (key) (fields[key] ??= []).push(issue.message);
    else message ??= issue.message;
  }
  return { message, fields };
}

/** WinUI FieldUnitHeader.Format（単位はラベルの括弧へ） */
export const withUnit = (label: string, unit: string) => (unit.trim() ? `${label}(${unit})` : label);

/** 本体の棚卸後 → children（記録のメモ）→ 付帯の棚卸前と棚卸後（WinUI StocktakeDialog の並び。記録と修正で同じ） */
function AfterFields({
  prefix,
  unitName,
  after,
  aux,
  auxAfter,
  errors,
  onAfter,
  onAux,
  children,
}: {
  prefix: string;
  unitName: string;
  after: string;
  aux: AuxLine[];
  auxAfter: Record<string, string>;
  errors: FormErrors;
  onAfter: (v: string) => void;
  onAux: (typeId: string, v: string) => void;
  children?: ReactNode;
}) {
  return (
    <>
      <Field id={`${prefix}-after`} label={withUnit("棚卸後数量", unitName)} errors={errors.fields.after}>
        <Input
          id={`${prefix}-after`}
          inputMode="decimal"
          value={after}
          aria-invalid={!!errors.fields.after}
          onChange={(e) => onAfter(e.target.value)}
        />
      </Field>
      {children}
      {aux.map((a) => {
        const id = `${prefix}-aux-${a.typeId}`;
        const err = errors.fields[`aux-${a.typeId}`];
        return (
          <div key={a.typeId} className="flex flex-col gap-1">
            <p className="text-sm text-muted-foreground tabular-nums">
              現在{a.name}（棚卸前）: {formatN1(Decimal.parse(a.before))}
              {a.unitName}
            </p>
            <Field id={id} label={withUnit(`棚卸後${a.name}`, a.unitName)} errors={err}>
              <Input
                id={id}
                inputMode="decimal"
                value={auxAfter[a.typeId] ?? ""}
                aria-invalid={!!err}
                onChange={(e) => onAux(a.typeId, e.target.value)}
              />
            </Field>
          </div>
        );
      })}
    </>
  );
}

const emptyOrZero = (text: string | undefined) => {
  if (!text?.trim()) return true;
  return tryParseDecimalInput(text)?.isZero() ?? false;
};

/** 修正のダイアログの「仕入先: …　規格: …」（WinUI StocktakeDialog.ShowEditAsync。無い方は出さない） */
const editKeyLine = (d: StocktakeDetailView) =>
  [d.partnerName && `仕入先: ${d.partnerName}`, d.specName && `規格: ${d.specName}`].filter(Boolean).join("　");

/** 確認の前後の数量行（WinUI UiCopy.StocktakeRecord の FactDetail。改行を保つ） */
function ConfirmDetail({ text }: { text: string }) {
  return <p className="text-sm whitespace-pre-line tabular-nums">{text}</p>;
}

export function RecordStocktakeButton({
  itemId,
  itemName,
  unitName,
  split,
  suppliers,
  specs,
  baseSpecId,
  actions,
}: {
  itemId: string;
  itemName: string;
  unitName: string;
  /** 仕入先で分ける区分 */
  split: boolean;
  suppliers: Option[];
  /** 規格を使う区分の選べる規格 */
  specs: Option[];
  /** 規格を使わない区分の裏の規格（使う区分は null） */
  baseSpecId: string | null;
  actions: StocktakeActions;
}) {
  const usesSpecs = baseSpecId === null;
  const [open, setOpen] = useState(false);
  const [partnerId, setPartnerId] = useState("");
  const [specId, setSpecId] = useState("");
  const [before, setBefore] = useState<StocktakeBeforeView | null>(null);
  const [after, setAfter] = useState("");
  const [auxAfter, setAuxAfter] = useState<Record<string, string>>({});
  const [memo, setMemo] = useState("");
  const [errors, setErrors] = useState<FormErrors>(NO_FORM_ERRORS);
  const [confirm, setConfirm] = useState<{
    row: z.input<typeof RecordStocktakesInput>["rows"][number];
    detail: string;
  } | null>(null);
  const [pending, startTransition] = useTransition();

  /** 棚卸前を読み直す。棚卸後は空か 0 の欄だけ棚卸前で埋める（WinUI RefreshBefore・RefreshAuxBefore）。keep なら埋めない（食い違いのとき） */
  async function fetchBefore(p: string, s: string, keep: boolean) {
    if ((split && !p) || !s) return setBefore(null);
    const r = await actions.before({ itemId, specId: s, partnerId: split ? p : null });
    if (!r.ok) return setErrors(toFormErrors(r.error));
    setBefore(r.data);
    if (keep) return;
    setAfter((cur) => (emptyOrZero(cur) ? r.data.quantity : cur));
    setAuxAfter((cur) =>
      Object.fromEntries(r.data.aux.map((a) => [a.typeId, emptyOrZero(cur[a.typeId]) ? a.quantity : cur[a.typeId]])),
    );
  }
  const reload = (p: string, s: string) => {
    setErrors(NO_FORM_ERRORS);
    startTransition(() => fetchBefore(p, s, false));
  };

  function openDialog() {
    if (usesSpecs && specs.length === 0) {
      toast.error(NO_SPECS_MESSAGE);
      return;
    }
    const p = split ? (suppliers[0]?.id ?? "") : "";
    // 規格は先頭（WinUI SelectedIndex = 0）
    const s = usesSpecs ? specs[0].id : baseSpecId;
    setPartnerId(p);
    setSpecId(s);
    setBefore(null);
    setAfter("");
    setAuxAfter({});
    setMemo("");
    setOpen(true);
    reload(p, s);
  }

  const auxLines: AuxLine[] = (before?.aux ?? []).map((a) => ({ ...a, before: a.quantity }));

  function startRecord() {
    const fields: Record<string, string[]> = {};
    if (split && !partnerId) fields.partnerId = [STOCKTAKE_PARTNER_MESSAGE];
    if (!specId) fields.specId = [STOCKTAKE_SPEC_MESSAGE];
    if (Object.keys(fields).length > 0 || !before) return setErrors({ fields });
    const row = {
      itemId,
      specId,
      partnerId: split ? partnerId : null,
      before: before.quantity,
      after,
      memo,
      aux: auxLines.map((a) => ({ typeId: a.typeId, before: a.before, after: auxAfter[a.typeId] ?? "" })),
    };
    const parsed = RecordStocktakesInput.safeParse({ rows: [row] });
    if (!parsed.success) return setErrors(issuesToErrors(parsed.error.issues, (j) => auxLines[j]?.typeId));
    const p = parsed.data.rows[0];
    const c = stocktakeConfirm(
      quantityLine(
        Decimal.parse(before.quantity),
        unitName,
        amounts(auxLines, (a) => Decimal.parse(a.before)),
      ),
      quantityLine(
        p.after,
        unitName,
        amounts(auxLines, (a) => p.aux.find((x) => x.typeId === a.typeId)!.after),
      ),
    );
    setErrors(NO_FORM_ERRORS);
    setConfirm({ row, detail: c.detail });
  }

  function runRecord() {
    const row = confirm!.row;
    setConfirm(null);
    startTransition(async () => {
      const r = await actions.record({ rows: [row] });
      if (!r.ok) return setErrors(toFormErrors(r.error));
      if (r.data.stale.length > 0) {
        setErrors({ message: STOCKTAKE_STALE_MESSAGE, fields: {} });
        return fetchBefore(partnerId, specId, true);
      }
      setOpen(false);
    });
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button type="button" size="sm" variant="outline" onClick={openDialog}>
        {STOCKTAKE_DIALOG_TITLE}
      </Button>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{STOCKTAKE_DIALOG_TITLE}</DialogTitle>
        </DialogHeader>
        <p className="font-semibold break-all">{itemName}</p>
        <FormMessage message={errors.message} />
        {split && (
          <Field id="stocktake-partner" label="仕入先" errors={errors.fields.partnerId}>
            <NativeSelect
              id="stocktake-partner"
              value={partnerId}
              onChange={(e) => {
                setPartnerId(e.target.value);
                reload(e.target.value, specId);
              }}
            >
              {suppliers.length === 0 && <option value="">（なし）</option>}
              {suppliers.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </NativeSelect>
          </Field>
        )}
        {usesSpecs && (
          <Field id="stocktake-spec" label="規格" errors={errors.fields.specId}>
            <NativeSelect
              id="stocktake-spec"
              value={specId}
              onChange={(e) => {
                setSpecId(e.target.value);
                reload(partnerId, e.target.value);
              }}
            >
              {specs.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </NativeSelect>
          </Field>
        )}
        {before && (
          <>
            <p className="text-sm text-muted-foreground tabular-nums">
              現在数量（棚卸前）: {formatN1(Decimal.parse(before.quantity))}
              {unitName}
            </p>
            <AfterFields
              prefix="stocktake"
              unitName={unitName}
              after={after}
              aux={auxLines}
              auxAfter={auxAfter}
              errors={errors}
              onAfter={setAfter}
              onAux={(t, v) => setAuxAfter((m) => ({ ...m, [t]: v }))}
            >
              <Field id="stocktake-memo" label="メモ" errors={errors.fields.memo}>
                <Textarea
                  id="stocktake-memo"
                  value={memo}
                  maxLength={500}
                  placeholder="理由や補足を入力"
                  onChange={(e) => setMemo(e.target.value)}
                />
              </Field>
            </AfterFields>
          </>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => setOpen(false)}>
            キャンセル
          </Button>
          <Button type="button" disabled={pending} onClick={startRecord}>
            記録
          </Button>
        </DialogFooter>
        <BusyOverlay show={pending} />
        <ConfirmDialog
          open={confirm !== null}
          title="棚卸の記録"
          fact={STOCKTAKE_CONFIRM_FACT}
          prompt={STOCKTAKE_CONFIRM_PROMPT}
          confirmLabel={STOCKTAKE_RECORD_LABEL}
          cancelLabel="キャンセル"
          onConfirm={runRecord}
          onCancel={() => setConfirm(null)}
        >
          <ConfirmDetail text={confirm?.detail ?? ""} />
        </ConfirmDialog>
      </DialogContent>
    </Dialog>
  );
}

/** 変化ログの棚卸の摘要。押すと記録を読み、修正のダイアログを開く */
export function StocktakeEditButton({ id, label, actions }: { id: string; label: string; actions: StocktakeActions }) {
  const [detail, setDetail] = useState<StocktakeDetailView | null>(null);
  const [after, setAfter] = useState("");
  const [auxAfter, setAuxAfter] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<FormErrors>(NO_FORM_ERRORS);
  const [dialog, setDialog] = useState<
    { kind: "update"; input: z.input<typeof UpdateStocktakeInput>; detail: string } | { kind: "delete" } | null
  >(null);
  const [pending, startTransition] = useTransition();

  function openDialog() {
    startTransition(async () => {
      const r = await actions.get(id);
      if (!r.ok) return void toast.error(r.error.message);
      if (!r.data) return void toast.error(NOT_FOUND_MESSAGE);
      setErrors(NO_FORM_ERRORS);
      setAfter(r.data.after);
      setAuxAfter(Object.fromEntries(r.data.aux.map((a) => [a.typeId, a.after])));
      setDetail(r.data);
    });
  }

  const auxLines: AuxLine[] = detail?.aux ?? [];

  function startUpdate() {
    if (!detail) return;
    // 記録に無い付帯の種類も送る（WinUI と同じく全部の欄を読む。差異 0 の子行になる）
    const input = {
      id: detail.id,
      version: detail.version,
      after,
      aux: auxLines.map((a) => ({ typeId: a.typeId, before: a.before, after: auxAfter[a.typeId] ?? "" })),
    };
    const parsed = UpdateStocktakeInput.safeParse(input);
    if (!parsed.success) return setErrors(issuesToErrors(parsed.error.issues, (j) => auxLines[j]?.typeId));
    const p = parsed.data;
    const c = stocktakeConfirm(
      quantityLine(
        Decimal.parse(detail.before),
        detail.unitName,
        amounts(auxLines, (a) => Decimal.parse(a.before)),
      ),
      quantityLine(
        p.after,
        detail.unitName,
        amounts(auxLines, (a) => p.aux.find((x) => x.typeId === a.typeId)!.after),
      ),
    );
    setErrors(NO_FORM_ERRORS);
    setDialog({ kind: "update", input, detail: c.detail });
  }

  function run(call: () => Promise<ActionResult<void>>) {
    setDialog(null);
    startTransition(async () => {
      const r = await call();
      if (r.ok) setDetail(null);
      else setErrors(toFormErrors(r.error));
    });
  }

  return (
    <>
      <button
        type="button"
        className="cursor-pointer text-left underline-offset-4 hover:underline"
        disabled={pending}
        onClick={openDialog}
      >
        {label}
      </button>
      <BusyOverlay show={pending && !detail} />
      <Dialog open={detail !== null} onOpenChange={(next) => !next && setDetail(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{STOCKTAKE_EDIT_TITLE}</DialogTitle>
          </DialogHeader>
          {detail && (
            <>
              <p className="font-semibold break-all">{detail.itemName}</p>
              {editKeyLine(detail) && <p className="text-sm text-muted-foreground">{editKeyLine(detail)}</p>}
              <FormMessage message={errors.message} />
              <p className="text-sm text-muted-foreground tabular-nums">
                棚卸前数量: {formatN1(Decimal.parse(detail.before))}
                {detail.unitName}
              </p>
              <AfterFields
                prefix="stocktake-edit"
                unitName={detail.unitName}
                after={after}
                aux={auxLines}
                auxAfter={auxAfter}
                errors={errors}
                onAfter={setAfter}
                onAux={(t, v) => setAuxAfter((m) => ({ ...m, [t]: v }))}
              />
              <DialogFooter>
                <Button
                  type="button"
                  className={`${DANGER_BUTTON} sm:mr-auto`}
                  disabled={pending}
                  onClick={() => setDialog({ kind: "delete" })}
                >
                  削除
                </Button>
                <Button type="button" variant="outline" onClick={() => setDetail(null)}>
                  キャンセル
                </Button>
                <Button type="button" disabled={pending} onClick={startUpdate}>
                  更新
                </Button>
              </DialogFooter>
              <BusyOverlay show={pending} />
              <ConfirmDialog
                open={dialog?.kind === "update"}
                title="棚卸の更新"
                fact={STOCKTAKE_CONFIRM_FACT}
                prompt={STOCKTAKE_CONFIRM_PROMPT}
                confirmLabel={STOCKTAKE_UPDATE_LABEL}
                cancelLabel="キャンセル"
                onConfirm={() => dialog?.kind === "update" && run(() => actions.update(dialog.input))}
                onCancel={() => setDialog(null)}
              >
                <ConfirmDetail text={dialog?.kind === "update" ? dialog.detail : ""} />
              </ConfirmDialog>
              <ConfirmDialog
                open={dialog?.kind === "delete"}
                title="棚卸の削除"
                fact={STOCKTAKE_DELETE_CONFIRM.fact}
                caption={STOCKTAKE_DELETE_CONFIRM.caption}
                prompt={STOCKTAKE_DELETE_CONFIRM.prompt}
                confirmLabel="削除する"
                cancelLabel="キャンセル"
                irreversible
                onConfirm={() => run(() => actions.remove({ id: detail.id, version: detail.version }))}
                onCancel={() => setDialog(null)}
              />
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
