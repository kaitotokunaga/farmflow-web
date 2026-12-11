"use client";

// 責務: 販売明細の「仕入の紐づけ」の区画（重量清算の区分だけ。設計 §5.3）。紐づける／紐づけないの切替、仕入の選択（絞り込める一覧）、仕入ごとの重量。確定した仕入の明細への紐づけは読むだけ（設計 2026-12-11 §4.3）
import Link from "next/link";
import { useState } from "react";
import { CheckIcon, PlusIcon, XIcon } from "lucide-react";

import { Field } from "@/components/form/field";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Decimal } from "@/core/decimal";
import { tryParseDecimalInput } from "@/core/decimal-input-parsing";
import { formatDateSlash } from "@/core/date-only";
import { cn } from "@/lib/utils";
import type { ActionResult } from "@/platform/action-result";

import { allocationTotal, initialAllocationQuantity, purchaseRemaining } from "../rules/allocation";
import type { AllocationCandidate } from "../server/allocation-candidates";

/** 画面で持つ紐づけ 1 行。重量は入力のままの文字列。fixed は紐づけ先の仕入の明細が確定済み（kg も外すのもできない） */
export type AllocationRow = AllocationCandidate & { quantity: string; fixed: boolean };

const dec = (s: string | null) => (s === null ? null : Decimal.parse(s));
const qty = (s: string) => tryParseDecimalInput(s) ?? Decimal.ZERO;
/** 仕入の明細の残り（ほかの販売の分を引いた値。この販売の分は呼び出し側が引く） */
export const remainingOf = (c: AllocationCandidate) =>
  purchaseRemaining(dec(c.grossQuantity), Decimal.parse(c.allocatedElsewhere));

export function AllocationEditor({
  lineKey,
  categoryId,
  quantity,
  unitName,
  allocate,
  allocations,
  sourcePartnerId,
  suppliers,
  usedInForm,
  specChosen,
  disabled,
  highlight,
  errors,
  loadCandidates,
  onChange,
}: {
  lineKey: string;
  /** 明細の区分。紐づけた仕入の明細も同じ規格なので、仕入の詳細をこの区分で開ける */
  categoryId: string;
  /** 明細の重量（入力のまま） */
  quantity: string;
  unitName: string;
  allocate: boolean;
  allocations: AllocationRow[];
  sourcePartnerId: string;
  suppliers: { id: string; name: string }[];
  /** この販売（画面の今の値）が仕入の明細ごとに紐づけた重量 */
  usedInForm: Map<string, Decimal>;
  specChosen: boolean;
  disabled: boolean;
  highlight: boolean;
  errors: (field: string) => string[] | undefined;
  loadCandidates: () => Promise<ActionResult<AllocationCandidate[]>>;
  onChange: (patch: { allocate?: boolean; allocations?: AllocationRow[]; sourcePartnerId?: string }) => void;
}) {
  const [open, setOpen] = useState(false);
  const [candidates, setCandidates] = useState<AllocationCandidate[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const id = (field: string) => `${lineKey}-${field}`;
  const kgId = (purchaseLineId: string) => `${lineKey}-alloc-${purchaseLineId}`;
  const purchaseHref = (a: AllocationRow) =>
    a.kind === "harvest" ? `/harvests/${a.purchaseDocumentId}` : `/purchases/${categoryId}/${a.purchaseDocumentId}`;

  const lineQuantity = tryParseDecimalInput(quantity);
  const total = allocationTotal(allocations.map((a) => ({ quantity: qty(a.quantity) })));
  const matched = lineQuantity !== null && lineQuantity.sign() > 0 && total.eq(lineQuantity);
  const chosen = new Set(usedInForm.keys());

  function openPicker(next: boolean) {
    setOpen(next);
    if (!next) return;
    setCandidates(null);
    setLoadError(null);
    void loadCandidates().then((r) => (r.ok ? setCandidates(r.data) : setLoadError(r.error.message)));
  }

  function pick(c: AllocationCandidate) {
    const q = initialAllocationQuantity(remainingOf(c), lineQuantity ?? Decimal.ZERO, total);
    onChange({ allocations: [...allocations, { ...c, quantity: q?.toKey() ?? "", fixed: false }] });
    setOpen(false);
    // 足した行が描かれてから、その行の重量の欄へ
    requestAnimationFrame(() => {
      const el = document.getElementById(kgId(c.purchaseLineId)) as HTMLInputElement | null;
      el?.focus();
      el?.select();
    });
  }

  const patchRow = (purchaseLineId: string, patch: Partial<AllocationRow> | null) =>
    onChange({
      allocations: allocations.flatMap((a) =>
        a.purchaseLineId !== purchaseLineId ? [a] : patch === null ? [] : [{ ...a, ...patch }],
      ),
    });

  return (
    <div
      id={id("allocation")}
      role="group"
      aria-label="仕入の紐づけ"
      className={cn(
        "flex scroll-mt-24 flex-col gap-3 rounded-lg border border-dashed p-3 transition-shadow duration-500",
        highlight && "ring-2 ring-primary ring-offset-2",
      )}
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h4 className="text-sm font-medium">仕入の紐づけ</h4>
        <ToggleGroup
          aria-label="紐づけ"
          variant="outline"
          size="sm"
          multiple={false}
          // 確定した紐づけは［紐づけない］で外せない
          disabled={disabled || allocations.some((a) => a.fixed)}
          value={[allocate ? "allocate" : "none"]}
          onValueChange={(v) => v[0] && onChange({ allocate: v[0] === "allocate" })}
        >
          <ToggleGroupItem value="allocate">紐づける</ToggleGroupItem>
          <ToggleGroupItem value="none">紐づけない</ToggleGroupItem>
        </ToggleGroup>
        {allocate && (
          <p
            role="status"
            aria-label="紐づけの合計"
            className={cn(
              "ml-auto inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-sm font-medium tabular-nums",
              matched ? "border text-foreground" : "bg-destructive/10 text-destructive",
            )}
          >
            {matched && <CheckIcon className="size-4" aria-hidden />}
            紐づけ {total.toKey()} / {lineQuantity?.toKey() ?? "-"}
            {unitName}
          </p>
        )}
      </div>

      {allocate ? (
        <>
          {allocations.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[36rem] text-sm">
                <thead className="text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="pb-1 font-normal">仕入先</th>
                    <th className="pb-1 font-normal">仕入日</th>
                    <th className="pb-1 font-normal">仕入番号</th>
                    <th className="pb-1 text-right font-normal">総重量</th>
                    <th className="pb-1 text-right font-normal">残り</th>
                    <th className="pb-1 pl-3 font-normal">紐づける重量({unitName})</th>
                    <th className="w-8" />
                  </tr>
                </thead>
                <tbody>
                  {allocations.map((a, j) => {
                    const remaining = remainingOf(a).sub(usedInForm.get(a.purchaseLineId) ?? Decimal.ZERO);
                    const rowErrors = [
                      ...(errors(`allocations.${j}.quantity`) ?? []),
                      ...(errors(`allocations.${j}.purchaseLineId`) ?? []),
                    ];
                    return (
                      <tr key={a.purchaseLineId} className="border-t align-top">
                        <td className="py-1.5 pr-2">{a.partnerName}</td>
                        <td className="py-1.5 pr-2 tabular-nums">{formatDateSlash(a.purchaseDate)}</td>
                        <td className="py-1.5 pr-2 tabular-nums">
                          <Link href={purchaseHref(a)} className="underline underline-offset-4" prefetch={false}>
                            {a.documentNumber}
                          </Link>
                        </td>
                        <td className="py-1.5 pr-2 text-right tabular-nums">{a.grossQuantity ?? "-"}</td>
                        <td
                          className={cn(
                            "py-1.5 pr-2 text-right tabular-nums",
                            remaining.sign() < 0 && "font-medium text-destructive",
                          )}
                        >
                          {remaining.toKey()}
                        </td>
                        <td className="py-1 pl-3">
                          {a.fixed ? (
                            <span className="inline-flex h-8 items-center gap-2 tabular-nums">
                              {a.quantity}
                              <Badge variant="outline">確定済み</Badge>
                            </span>
                          ) : (
                            <Input
                              id={kgId(a.purchaseLineId)}
                              aria-label={`${a.documentNumber} の紐づける重量`}
                              value={a.quantity}
                              inputMode="decimal"
                              className="w-28 text-right tabular-nums"
                              disabled={disabled}
                              aria-invalid={rowErrors.length > 0}
                              onChange={(e) => patchRow(a.purchaseLineId, { quantity: e.target.value })}
                            />
                          )}
                          {rowErrors.map((m) => (
                            <p key={m} className="mt-1 text-sm text-destructive">
                              {m}
                            </p>
                          ))}
                        </td>
                        <td className="py-1">
                          {!disabled && !a.fixed && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-sm"
                              aria-label={`${a.documentNumber} を外す`}
                              onClick={() => patchRow(a.purchaseLineId, null)}
                            >
                              <XIcon />
                            </Button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {!disabled && (
            <div>
              <Popover open={open} onOpenChange={openPicker}>
                <PopoverTrigger render={<Button type="button" variant="outline" size="sm" disabled={!specChosen} />}>
                  <PlusIcon />
                  仕入を選ぶ
                </PopoverTrigger>
                <PopoverContent align="start" className="w-[min(32rem,calc(100vw-2rem))] p-0">
                  <Command>
                    <CommandInput placeholder="仕入先・仕入番号で絞り込む" />
                    <CommandList>
                      {candidates === null ? (
                        <p className="py-6 text-center text-sm text-muted-foreground">{loadError ?? "読み込み中…"}</p>
                      ) : (
                        <>
                          <CommandEmpty>選べる仕入はありません</CommandEmpty>
                          <CommandGroup>
                            {candidates
                              .filter((c) => !chosen.has(c.purchaseLineId))
                              .map((c) => {
                                const remaining = remainingOf(c);
                                return (
                                  <CommandItem
                                    key={c.purchaseLineId}
                                    value={c.purchaseLineId}
                                    keywords={[c.partnerName, c.documentNumber]}
                                    onSelect={() => pick(c)}
                                  >
                                    <span className="min-w-0 flex-1 truncate">{c.partnerName}</span>
                                    <span className="text-muted-foreground tabular-nums">
                                      {formatDateSlash(c.purchaseDate)}
                                    </span>
                                    <span className="tabular-nums">{c.documentNumber}</span>
                                    <span
                                      className={cn(
                                        "w-24 text-right tabular-nums",
                                        remaining.sign() <= 0 ? "text-destructive" : "text-muted-foreground",
                                      )}
                                    >
                                      残 {remaining.toKey()}
                                      {unitName}
                                    </span>
                                  </CommandItem>
                                );
                              })}
                          </CommandGroup>
                        </>
                      )}
                    </CommandList>
                  </Command>
                </PopoverContent>
              </Popover>
              {!specChosen && <span className="ml-2 text-sm text-muted-foreground">品目を選ぶと選べます</span>}
            </div>
          )}
          {[...(errors("allocations") ?? []), ...(errors("allocate") ?? [])].map((m) => (
            <p key={m} className="text-sm text-destructive">
              {m}
            </p>
          ))}
        </>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Field id={id("sourcePartnerId")} label="仕入先" errors={errors("sourcePartnerId")}>
            <NativeSelect
              id={id("sourcePartnerId")}
              value={sourcePartnerId}
              disabled={disabled}
              aria-invalid={!!errors("sourcePartnerId")}
              onChange={(e) => onChange({ sourcePartnerId: e.target.value })}
            >
              <option value="">（選択）</option>
              {suppliers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </NativeSelect>
          </Field>
          {allocations.length > 0 && (
            <p className="self-end text-sm text-muted-foreground sm:col-span-2">
              選んだ仕入 {allocations.length} 件は［紐づける］に戻すと使えます（保存すると外れます）。
            </p>
          )}
        </div>
      )}
    </div>
  );
}
