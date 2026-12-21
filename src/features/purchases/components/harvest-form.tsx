"use client";

// 責務: 収穫の詳細（新規・編集）。ヘッダ・明細のカード（区分を明細ごとに選ぶ。重量清算の明細は確定と取り消し）・合計・保存／キャンセル／取引を削除（設計 2026-12-07-harvest §4.3・2026-12-11-purchase-fix-and-inbound-removal §4.1）
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import type { z } from "zod";

import { BusyOverlay } from "@/components/form/busy-overlay";
import { ConfirmDialog } from "@/components/form/confirm-dialog";
import { DANGER_BUTTON } from "@/components/form/danger";
import { Field, FormMessage } from "@/components/form/field";
import { useLeaveGuard } from "@/components/form/leave-guard";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Decimal, formatN0 } from "@/core/decimal";
import { tryParseDecimalInput } from "@/core/decimal-input-parsing";
import { cn } from "@/lib/utils";
import type { ActionResult } from "@/platform/action-result";
import { NO_FORM_ERRORS, toFormErrors, type FormErrors } from "@/platform/errors";

import { SaveHarvestInput } from "../rules/harvest-input";
import { AMOUNT_TOO_LARGE_MESSAGE, documentTotals, lineAmount, totalLines } from "@/core/document-amounts";
import { itemSpecLabel } from "@/core/list-query";
import type { HarvestFormData } from "../server/harvest-forms";

type TaxMode = "exclusive" | "inclusive";

type RawSaveInput = z.input<typeof SaveHarvestInput>;
type Fix = (input: { documentId: string; version: number; lineId: string }) => Promise<ActionResult<unknown>>;

type LineState = {
  key: string;
  id: string | null;
  categoryId: string;
  specId: string;
  quantity: string;
  unitPrice: string;
  unitPriceTaxMode: TaxMode;
  memo: string;
  auxiliaries: Record<string, string>;
  deleted: boolean;
  /** 保存済みで確定した明細（区分・品目・数量は読むだけ、消せない） */
  fixed: boolean;
};

type Dialog = "save" | "delete" | "cancel" | null;

const newLine = (key: string): LineState => ({
  key,
  id: null,
  categoryId: "",
  specId: "",
  quantity: "",
  // WinUI の原価単価の既定は 0
  unitPrice: "0",
  unitPriceTaxMode: "exclusive",
  memo: "",
  auxiliaries: {},
  deleted: false,
  fixed: false,
});

export function HarvestForm({
  data,
  today,
  save,
  remove,
  fix,
  unfix,
  listQuery = "",
}: {
  data: HarvestFormData;
  today: string;
  save: (input: RawSaveInput) => Promise<ActionResult<{ id: string; documentNumber: string }>>;
  remove: (input: { id: string; version: number }) => Promise<ActionResult<void>>;
  fix: Fix;
  unfix: Fix;
  /** 一覧の条件（検証済みの toHarvestQuery）。戻り先と、保存後の詳細の URL に引き継ぐ */
  listQuery?: string;
}) {
  const router = useRouter();
  const doc = data.document;
  const base = "/harvests";
  const listHref = listQuery ? `${base}?${listQuery}` : base;
  const readOnly = doc?.voided ?? false;
  const categories = new Map(data.categories.map((c) => [c.id, c]));

  const [header, setHeader] = useState({
    purchaseDate: doc?.purchaseDate ?? today,
    deliveryDate: doc?.deliveryDate ?? "",
    memo: doc?.memo ?? "",
  });
  const [lines, setLines] = useState<LineState[]>(() =>
    doc
      ? doc.lines.map((l) => ({
          key: l.id,
          id: l.id,
          categoryId: l.categoryId,
          specId: l.specId,
          quantity: l.quantity ?? "",
          unitPrice: l.unitPrice,
          unitPriceTaxMode: l.unitPriceTaxMode,
          memo: l.memo ?? "",
          auxiliaries: Object.fromEntries(l.auxiliaries.map((a) => [a.typeId, a.quantity])),
          deleted: false,
          fixed: l.fixed,
        }))
      : [newLine("new-0")],
  );
  // 開いたときの値。違えば確定・取り消しを止める（保存済みの値で確定し、読み直しで入力が消えるため）
  const [opened] = useState(() => JSON.stringify([header, lines]));
  const dirty = JSON.stringify([header, lines]) !== opened;
  const [errors, setErrors] = useState<FormErrors>(NO_FORM_ERRORS);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [pendingInput, setPendingInput] = useState<RawSaveInput | null>(null);
  const [pending, startTransition] = useTransition();
  // 保存が通ったら、作り直されるまで（版が上がる・詳細へ移る）離れる確認を出さない
  const [saved, setSaved] = useState(false);
  useLeaveGuard(dirty && !pending && !saved);

  // 区分の付帯を後からオフにしても、保存済みの付帯は出し続ける（出さないと保存で黙って消える）
  const auxTypesOf = (l: LineState) =>
    data.auxiliaryTypes.filter(
      (t) =>
        t.categoryId === l.categoryId &&
        ((categories.get(l.categoryId)?.allowsAuxiliaryQuantity ?? false) || t.id in l.auxiliaries),
    );
  /** 原価金額。null は数量なし、"too_large" は円の範囲を越える入力（保存はサーバーも止める） */
  const amountOf = (l: LineState): number | null | "too_large" => {
    try {
      return lineAmount(
        tryParseDecimalInput(l.quantity),
        tryParseDecimalInput(l.unitPrice) ?? Decimal.ZERO,
        data.roundingMethod,
      );
    } catch {
      return "too_large";
    }
  };
  const active = lines.filter((l) => !l.deleted);
  const amounts = active.map((l) => {
    const a = amountOf(l);
    return {
      lineAmount: a === "too_large" ? null : (a ?? 0),
      unitPriceTaxMode: l.unitPriceTaxMode,
      tooLarge: a === "too_large",
    };
  });
  const totals = documentTotals(amounts);
  // WinUI と同じく、両方 0 なら出さず、混在は 1 行に「／」でつなぐ（DocumentTotalsDisplay.Format）
  const totalText = amounts.some((a) => a.tooLarge)
    ? AMOUNT_TOO_LARGE_MESSAGE
    : totals.taxExcluded === 0 && totals.taxIncluded === 0
      ? null
      : totalLines(totals).join("／");

  const patchLine = (key: string, patch: Partial<LineState>) =>
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  /** 画面で先に確かめ、誤りは明細のその欄に出す。通れば送る値 */
  function validate(): RawSaveInput | null {
    const sent = active.map((l) => ({
      line: l,
      input: {
        id: l.id,
        specId: l.specId,
        quantity: l.quantity,
        unitPrice: l.unitPrice,
        unitPriceTaxMode: l.unitPriceTaxMode,
        memo: l.memo,
        auxiliaries: auxTypesOf(l).map((t) => ({ typeId: t.id, quantity: l.auxiliaries[t.id] ?? "" })),
      },
    }));
    const input: RawSaveInput = {
      id: doc?.id ?? null,
      version: doc?.version ?? null,
      purchaseDate: header.purchaseDate,
      deliveryDate: header.deliveryDate === "" ? null : header.deliveryDate,
      memo: header.memo,
      lines: sent.map((s) => s.input),
    };
    const r = SaveHarvestInput.safeParse(input);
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
    setDialog("save");
  }

  function runSave() {
    const input = pendingInput!;
    setDialog(null);
    startTransition(async () => {
      const r = await save(input);
      if (r.ok) {
        setSaved(true);
        toast.success("収穫を保存しました。");
        router.push(`${base}/${r.data.id}${listQuery ? `?list=${encodeURIComponent(listQuery)}` : ""}`);
      } else setErrors(toFormErrors(r.error));
    });
  }

  /** 確定・取り消しは保存済みの値で見る（読み直すと画面は保存済みの値で開き直す）。支払に入った収穫はどちらも出さない */
  function fixHandlers(l: LineState): { onFix?: () => void; onUnfix?: () => void } {
    const stored = doc?.lines.find((x) => x.id === l.id);
    if (!doc || !stored || readOnly || doc.settlementUnitNumber !== null) return {};
    const call = (action: Fix) => () =>
      startTransition(async () => {
        const r = await action({ documentId: doc.id, version: doc.version, lineId: stored.id });
        if (!r.ok) setErrors(toFormErrors(r.error));
      });
    if (stored.fixed) return { onUnfix: call(unfix) };
    const weight = categories.get(stored.categoryId)?.pricingMode === "weight_settlement";
    return weight && stored.quantity !== null ? { onFix: call(fix) } : {};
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
        <h2 className="flex-1 text-base font-semibold">収穫 › {doc ? doc.documentNumber : "新規"}</h2>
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
      {readOnly && (
        <p role="status" className="rounded-lg border bg-muted px-4 py-3 text-sm">
          この収穫は削除されています。
        </p>
      )}
      <FormMessage message={errors.message} />

      <section aria-label="取引" className="flex flex-col gap-4 rounded-xl border bg-card p-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
          <Field id="harvest-number" label="収穫番号">
            <Input id="harvest-number" value={doc?.documentNumber ?? ""} placeholder="保存後採番" disabled />
          </Field>
          <Field id="harvest-date" label="収穫日" errors={errors.fields.purchaseDate}>
            <Input
              id="harvest-date"
              type="date"
              value={header.purchaseDate}
              disabled={readOnly}
              aria-invalid={!!errors.fields.purchaseDate}
              onChange={(e) => setHeader((h) => ({ ...h, purchaseDate: e.target.value }))}
            />
          </Field>
          <Field id="harvest-partner" label="仕入先">
            <Input id="harvest-partner" value={data.companyName} disabled />
          </Field>
          <Field id="harvest-delivery" label="納品日" errors={errors.fields.deliveryDate}>
            <Input
              id="harvest-delivery"
              type="date"
              value={header.deliveryDate}
              disabled={readOnly}
              aria-invalid={!!errors.fields.deliveryDate}
              onChange={(e) => setHeader((h) => ({ ...h, deliveryDate: e.target.value }))}
            />
          </Field>
        </div>
        <Field id="harvest-memo" label="メモ">
          <Input
            id="harvest-memo"
            value={header.memo}
            disabled={readOnly}
            onChange={(e) => setHeader((h) => ({ ...h, memo: e.target.value }))}
          />
        </Field>
      </section>

      <FormMessage message={errors.fields.lines?.[0]} />
      {lines.map((l, i) => {
        const a = amountOf(l);
        return (
          <HarvestLineCard
            key={l.key}
            no={i + 1}
            line={l}
            categories={data.categories}
            specs={data.specs
              .filter((s) => s.categoryId === l.categoryId)
              .map((s) => ({ id: s.id, label: itemSpecLabel(s.itemName, s.specName), unitName: s.unitName }))}
            auxiliaryTypes={auxTypesOf(l)}
            amountText={a === "too_large" ? AMOUNT_TOO_LARGE_MESSAGE : formatN0(Decimal.fromInt(a ?? 0))}
            errors={(field) => errors.fields[`${l.key}.${field}`]}
            readOnly={readOnly}
            onChange={(patch) => patchLine(l.key, patch)}
            onToggleDeleted={() => patchLine(l.key, { deleted: !l.deleted })}
            {...fixHandlers(l)}
            fixBlocked={dirty}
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
          {doc && !readOnly && !lines.some((l) => l.fixed) && (
            <Button type="button" className={DANGER_BUTTON} disabled={pending} onClick={() => setDialog("delete")}>
              取引を削除
            </Button>
          )}
        </div>
        {totalText !== null && (
          <section aria-label="合計" className="ml-auto flex min-w-72 flex-col gap-2 rounded-xl border bg-card p-4">
            <div className="flex justify-between gap-8">
              <span>合計</span>
              <div className="text-right font-semibold tabular-nums">{totalText}</div>
            </div>
          </section>
        )}
      </div>

      <ConfirmDialog
        open={dialog === "save"}
        title="保存の確認"
        fact="この収穫を保存します。"
        prompt="この内容で保存しますか？"
        confirmLabel="保存する"
        cancelLabel="戻る"
        onConfirm={runSave}
        onCancel={() => setDialog(null)}
      />
      <ConfirmDialog
        open={dialog === "delete"}
        title="削除の確認"
        fact="この収穫を削除します。"
        caption="一覧に表示されなくなります。"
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

/** 明細 1 件のカード。区分 → 品目 → 数量 → 原価単価 → 単価税区分 → メモ → 原価金額。消した明細はグレーにして復元できる */
function HarvestLineCard({
  no,
  line,
  categories,
  specs,
  auxiliaryTypes,
  amountText,
  errors,
  readOnly,
  onChange,
  onToggleDeleted,
  onFix,
  onUnfix,
  fixBlocked,
}: {
  no: number;
  line: LineState;
  categories: { id: string; name: string }[];
  specs: { id: string; label: string; unitName: string }[];
  auxiliaryTypes: { id: string; name: string; unitName: string }[];
  amountText: string;
  errors: (field: string) => string[] | undefined;
  readOnly: boolean;
  onChange: (patch: Partial<LineState>) => void;
  onToggleDeleted: () => void;
  /** あれば［確定］を出す */
  onFix?: () => void;
  /** あれば［確定を取り消す］を出す */
  onUnfix?: () => void;
  /** 画面が保存済みと違う（確定・取り消しを止める） */
  fixBlocked: boolean;
}) {
  const disabled = readOnly || line.deleted;
  const locked = disabled || line.fixed;
  const unit = specs.find((s) => s.id === line.specId)?.unitName;
  const id = (field: string) => `${line.key}-${field}`;
  const label = `明細 No.${String(no).padStart(2, "0")}`;

  const text = (key: "quantity" | "unitPrice" | "memo", caption: string, numeric = true, off = disabled) => (
    <Field id={id(key)} label={caption} errors={errors(key)}>
      <Input
        id={id(key)}
        value={line[key]}
        inputMode={numeric ? "decimal" : undefined}
        className={numeric ? "text-right tabular-nums" : undefined}
        disabled={off}
        aria-invalid={!!errors(key)}
        onChange={(e) => onChange({ [key]: e.target.value })}
      />
    </Field>
  );

  return (
    <section
      role="group"
      aria-label={label}
      className={cn("flex flex-col gap-4 rounded-xl border bg-card p-4", line.deleted && "bg-muted opacity-60")}
    >
      <div className="flex items-center justify-between">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          {label}
          {line.fixed && <Badge variant="outline">確定済み</Badge>}
        </h3>
        <div className="flex items-center gap-1">
          {fixBlocked && (onFix || onUnfix) && (
            <span className="text-sm text-muted-foreground">保存してから確定してください。</span>
          )}
          {onFix && (
            <Button type="button" size="sm" disabled={fixBlocked} onClick={onFix}>
              確定
            </Button>
          )}
          {onUnfix && (
            <Button type="button" variant="outline" size="sm" disabled={fixBlocked} onClick={onUnfix}>
              確定を取り消す
            </Button>
          )}
          {!readOnly && !line.fixed && (
            <Button type="button" variant="outline" size="sm" onClick={onToggleDeleted}>
              {line.deleted ? "復元" : "削除"}
            </Button>
          )}
        </div>
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Field id={id("category")} label="区分">
          <NativeSelect
            id={id("category")}
            value={line.categoryId}
            disabled={locked}
            // 区分を替えたら品目・付帯は選び直す
            onChange={(e) => onChange({ categoryId: e.target.value, specId: "", auxiliaries: {} })}
          >
            <option value="">（選択）</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field id={id("specId")} label="品目" errors={errors("specId")}>
          <NativeSelect
            id={id("specId")}
            value={line.specId}
            disabled={locked || line.categoryId === ""}
            aria-invalid={!!errors("specId")}
            onChange={(e) => onChange({ specId: e.target.value })}
          >
            <option value="">（選択）</option>
            {specs.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </NativeSelect>
        </Field>
        {text("quantity", unit ? `数量(${unit})` : "数量", true, locked)}
        {text("unitPrice", "原価単価(円)")}
        <Field id={id("taxMode")} label="単価税区分">
          <ToggleGroup
            id={id("taxMode")}
            aria-label="単価税区分"
            variant="outline"
            multiple={false}
            disabled={disabled}
            value={[line.unitPriceTaxMode]}
            onValueChange={(v) => v[0] && onChange({ unitPriceTaxMode: v[0] as TaxMode })}
          >
            <ToggleGroupItem value="exclusive">外税</ToggleGroupItem>
            <ToggleGroupItem value="inclusive">内税</ToggleGroupItem>
          </ToggleGroup>
        </Field>
        {text("memo", "メモ", false)}
      </div>
      <div className="flex justify-end">
        <div className="flex h-8 min-w-64 items-center justify-between gap-4 rounded-lg bg-amount px-3 text-amount-foreground">
          <span className="text-sm">原価金額</span>
          <span className="font-semibold tabular-nums">{amountText}</span>
        </div>
      </div>
      {auxiliaryTypes.length > 0 && (
        <div className="grid grid-cols-1 gap-4 border-t border-dashed pt-4 sm:grid-cols-3">
          {auxiliaryTypes.map((t) => (
            <Field key={t.id} id={id(`aux-${t.id}`)} label={`${t.name}(${t.unitName})`} errors={errors(`aux-${t.id}`)}>
              <Input
                id={id(`aux-${t.id}`)}
                value={line.auxiliaries[t.id] ?? ""}
                inputMode="decimal"
                className="text-right tabular-nums"
                disabled={disabled}
                onChange={(e) => onChange({ auxiliaries: { ...line.auxiliaries, [t.id]: e.target.value } })}
              />
            </Field>
          ))}
        </div>
      )}
    </section>
  );
}
