"use client";

// 責務: 単価表の画面。改定日の列 × 規格の行（仕入・販売の 2 段）。セルは [保存] でまとめて送り、改定の追加・変更・削除はダイアログで決めたときにすぐ送る
import { MoreHorizontalIcon } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { numberFromField } from "@/core/number-field";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import type { ActionResult } from "@/platform/action-result";

import { carriedPrices, SavePriceCellsInput } from "../rules/price-revision";
import { BusyOverlay } from "@/components/form/busy-overlay";
import { ConfirmDialog } from "@/components/form/confirm-dialog";
import { FormMessage } from "@/components/form/field";
import { PriceRevisionDialog } from "./price-revision-dialog";

const SIDES = [
  { key: "purchase", label: "仕入", field: "purchaseUnitPrice" },
  { key: "sales", label: "販売", field: "salesUnitPrice" },
] as const;
type Side = (typeof SIDES)[number]["key"];

const cellKey = (specId: string, revisionId: string, side: Side) => `${specId}/${revisionId}/${side}`;
const text = (n: number | null) => (n === null ? "" : String(n));
/** 空欄は「値なし」。数でないものは NaN にして検証の文言で止める */
const toPrice = (s: string) => (s.trim() === "" ? null : numberFromField(s));
const SELECT_CLASS = "h-9 rounded-lg border border-input bg-background px-2 text-sm";
const STICKY = "sticky z-10 bg-background";

type PriceRevisionColumn = { id: string; effectiveFrom: string; memo: string | null; version: number };
type PriceTableData = {
  revisions: PriceRevisionColumn[];
  rows: {
    specId: string;
    itemName: string;
    specName: string | null;
    isSuspended: boolean;
    purchase: (number | null)[];
    sales: (number | null)[];
  }[];
  categoryOptions: { id: string; name: string; isSuspended: boolean }[];
};

type Dialog = { kind: "add" } | { kind: "edit" | "remove"; revision: PriceRevisionColumn } | null;

export function PriceTable({
  data,
  categoryId,
  includeSuspended,
  create,
  update,
  remove,
  save,
}: {
  data: PriceTableData;
  categoryId: string | null;
  includeSuspended: boolean;
  create: (input: { effectiveFrom: string; memo: string }) => Promise<ActionResult<{ id: string }>>;
  update: (input: { id: string; version: number; effectiveFrom: string; memo: string }) => Promise<ActionResult<void>>;
  remove: (input: { id: string; version: number }) => Promise<ActionResult<void>>;
  save: (input: SavePriceCellsInput) => Promise<ActionResult<void>>;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const { revisions, rows } = data;
  const original: Record<string, string> = {};
  for (const r of rows)
    revisions.forEach((v, i) => {
      original[cellKey(r.specId, v.id, "purchase")] = text(r.purchase[i]);
      original[cellKey(r.specId, v.id, "sales")] = text(r.sales[i]);
    });
  const [cells, setCells] = useState(original);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string>();
  const [dialog, setDialog] = useState<Dialog>(null);
  const openDialog = (d: Dialog) => {
    setMessage(undefined);
    setDialog(d);
  };
  /** 決めた改定の変更が通ったら、前の誤りの表示を消す */
  const clearOnOk = <T,>(r: ActionResult<T>) => {
    if (r.ok) setMessage(undefined);
    return r;
  };
  const [pending, startTransition] = useTransition();
  const dirty = Object.keys(original).some((k) => cells[k] !== original[k]);

  function go(next: { category?: string | null; suspended?: boolean }) {
    const q = new URLSearchParams();
    const c = next.category === undefined ? categoryId : next.category;
    if (c) q.set("category", c);
    if (next.suspended ?? includeSuspended) q.set("suspended", "1");
    router.push(q.size > 0 ? `${pathname}?${q}` : pathname);
  }

  function submit() {
    const payload: SavePriceCellsInput = { revisions: [] };
    // 検証の誤りをセルの下に出すための、payload の添字 → セルの対応
    const where: { revision: number; cell: number; specId: string; revisionId: string }[] = [];
    for (const v of revisions) {
      const changed = rows.filter((r) =>
        SIDES.some((s) => cells[cellKey(r.specId, v.id, s.key)] !== original[cellKey(r.specId, v.id, s.key)]),
      );
      if (changed.length === 0) continue;
      changed.forEach((r, cell) =>
        where.push({ revision: payload.revisions.length, cell, specId: r.specId, revisionId: v.id }),
      );
      payload.revisions.push({
        id: v.id,
        version: v.version,
        cells: changed.map((r) => ({
          specId: r.specId,
          purchaseUnitPrice: toPrice(cells[cellKey(r.specId, v.id, "purchase")]),
          salesUnitPrice: toPrice(cells[cellKey(r.specId, v.id, "sales")]),
        })),
      });
    }
    const parsed = SavePriceCellsInput.safeParse(payload);
    if (!parsed.success) {
      const found: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const [, ri, , ci, field] = issue.path;
        const w = where.find((x) => x.revision === ri && x.cell === ci);
        const side = SIDES.find((s) => s.field === field);
        if (w && side) found[cellKey(w.specId, w.revisionId, side.key)] = issue.message;
      }
      setErrors(found);
      setMessage(Object.keys(found).length === 0 ? parsed.error.issues[0]?.message : undefined);
      return;
    }
    startTransition(async () => {
      const r = await save(parsed.data);
      if (r.ok) {
        setErrors({});
        setMessage(undefined);
        toast.success("単価を保存しました。");
      } else setMessage(r.error.message);
    });
  }

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <BusyOverlay show={pending} />
      <div className="flex flex-wrap items-center gap-3">
        <div className="mr-auto" />
        <select
          aria-label="区分で絞り込み"
          className={SELECT_CLASS}
          value={categoryId ?? ""}
          disabled={dirty}
          onChange={(e) => go({ category: e.target.value || null })}
        >
          <option value="">すべて</option>
          {data.categoryOptions.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
              {c.isSuspended && "（停止）"}
            </option>
          ))}
        </select>
        <label className="flex items-center gap-2 text-sm">
          <Checkbox
            checked={includeSuspended}
            disabled={dirty}
            onCheckedChange={(v) => go({ suspended: v === true })}
          />
          停止中も表示
        </label>
        <Button type="button" variant="outline" disabled={dirty || pending} onClick={() => openDialog({ kind: "add" })}>
          改定日を追加
        </Button>
        <Button type="button" disabled={!dirty || pending} onClick={submit}>
          保存
        </Button>
      </div>
      {dirty && <p className="text-sm text-muted-foreground">先に単価を保存してください</p>}
      <FormMessage message={message} />

      <div className="overflow-x-auto rounded-lg border">
        <table className="w-max min-w-full border-collapse text-sm">
          <thead>
            <tr className="border-b">
              <th className={`${STICKY} left-0 w-48 min-w-48 p-2 text-left font-medium`}>品目・規格</th>
              <th className={`${STICKY} left-48 w-14 min-w-14 border-r p-2 text-left font-medium`}>
                <span className="sr-only">仕入／販売</span>
              </th>
              {revisions.map((v) => (
                <th key={v.id} scope="col" className="min-w-32 p-2 text-left font-medium">
                  <div className="flex items-start gap-1">
                    <div className="flex-1">
                      <div>{v.effectiveFrom}</div>
                      {v.memo && <div className="text-xs font-normal text-muted-foreground">{v.memo}</div>}
                    </div>
                    <DropdownMenu>
                      <DropdownMenuTrigger
                        render={<Button type="button" size="icon-sm" variant="ghost" disabled={dirty || pending} />}
                        aria-label={`${v.effectiveFrom} の改定のメニュー`}
                      >
                        <MoreHorizontalIcon />
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onClick={() => openDialog({ kind: "edit", revision: v })}>
                          直す
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          disabled={v.id === revisions[0].id}
                          onClick={() => openDialog({ kind: "remove", revision: v })}
                        >
                          消す
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const name = r.specName ? `${r.itemName} ${r.specName}` : r.itemName;
              return SIDES.map((s, si) => {
                const carried = carriedPrices(
                  revisions.map((v) => {
                    const n = toPrice(cells[cellKey(r.specId, v.id, s.key)]);
                    return n === null || Number.isNaN(n) ? null : n;
                  }),
                );
                return (
                  <tr key={`${r.specId}/${s.key}`} className={si === 1 ? "border-b" : undefined}>
                    {si === 0 && (
                      <th
                        scope="row"
                        rowSpan={2}
                        className={`${STICKY} left-0 w-48 min-w-48 p-2 text-left align-top font-normal`}
                      >
                        <div className="w-44 break-words">{name}</div>
                        {r.isSuspended && <div className="text-xs text-muted-foreground">停止中</div>}
                      </th>
                    )}
                    <th scope="row" className={`${STICKY} left-48 w-14 min-w-14 border-r p-2 text-left font-normal`}>
                      {s.label}
                    </th>
                    {revisions.map((v, i) => {
                      const k = cellKey(r.specId, v.id, s.key);
                      return (
                        <td key={v.id} className="p-1 align-top">
                          <Input
                            inputMode="numeric"
                            className="text-right placeholder:text-muted-foreground/60"
                            aria-label={`${name} ${s.label} ${v.effectiveFrom}`}
                            aria-invalid={errors[k] ? true : undefined}
                            placeholder={carried[i] === null ? "" : String(carried[i])}
                            value={cells[k]}
                            disabled={pending}
                            onChange={(e) => setCells({ ...cells, [k]: e.target.value })}
                          />
                          {errors[k] && <p className="text-xs text-destructive">{errors[k]}</p>}
                        </td>
                      );
                    })}
                  </tr>
                );
              });
            })}
          </tbody>
        </table>
        {rows.length === 0 && <p className="p-4 text-sm text-muted-foreground">表示する品目・規格がありません</p>}
      </div>

      {dialog?.kind === "add" && (
        <PriceRevisionDialog
          title="改定日を追加"
          initial={{ effectiveFrom: "", memo: "" }}
          onClose={() => setDialog(null)}
          submit={async (values) => clearOnOk(await create(values))}
        />
      )}
      {dialog?.kind === "edit" && (
        <PriceRevisionDialog
          title="改定日を直す"
          initial={{ effectiveFrom: dialog.revision.effectiveFrom, memo: dialog.revision.memo ?? "" }}
          onClose={() => setDialog(null)}
          submit={async (values) =>
            clearOnOk(await update({ id: dialog.revision.id, version: dialog.revision.version, ...values }))
          }
        />
      )}
      <ConfirmDialog
        open={dialog?.kind === "remove"}
        title="改定を消す"
        fact="この改定と、その日の単価をすべて消します。"
        confirmLabel="消す"
        cancelLabel="キャンセル"
        warning
        onConfirm={() => {
          if (dialog?.kind !== "remove") return;
          const { id, version } = dialog.revision;
          startTransition(async () => {
            const r = await remove({ id, version });
            setDialog(null);
            if (r.ok) setMessage(undefined);
            else setMessage(r.error.message);
          });
        }}
        onCancel={() => setDialog(null)}
      />
    </div>
  );
}
