"use client";

// 責務: 請求の印刷内容調整のダイアログ（印刷 B 設計 §3.2〜3.5、WinUI SettlementPrintMergeEditor）。開くたびに保存済みの調整から始め、
//       ［完了］で保存する（中身が同じなら保存せずに閉じる）。［キャンセル］・Esc は何も保存しない
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import type { z } from "zod";

import { BusyOverlay } from "@/components/form/busy-overlay";
import { FormMessage } from "@/components/form/field";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import type { ActionResult } from "@/platform/action-result";
import { NOT_FOUND_MESSAGE } from "@/platform/errors";

import {
  addMergeGroup,
  canCheck,
  normalizeLayout,
  removeMergeGroup,
  sameLayout,
  setLineShowSpec,
} from "../rules/print-layout";
import {
  anchorOf,
  choicesFor,
  editorLinesOf,
  editorRows,
  lineKey as key,
  type EditorLine,
} from "../rules/print-layout-editor";
import type { SavePrintLayoutInput } from "../rules/settlement-input";
import type { SourceDocument } from "../rules/version-content";
import type { PrintLayout } from "../rules/version-snapshot";
import type { PrintLayoutOptions } from "../server/settlement-forms";
import { FULL_SCREEN_ON_MOBILE } from "./cash-entry-dialog";

export type SavePrintLayout = (
  input: z.input<typeof SavePrintLayoutInput>,
) => Promise<ActionResult<{ version: number }>>;

type Group = PrintLayout["mergeGroups"][number];

/** 開くときに置く（閉じたら外す） */
export function PrintLayoutDialog({
  unitId,
  version,
  documents,
  printLayout,
  options,
  save,
  onClose,
}: {
  unitId: string;
  version: number;
  /** 保存済みの対象取引 */
  documents: readonly SourceDocument[];
  printLayout: PrintLayout;
  options: PrintLayoutOptions;
  save: SavePrintLayout;
  onClose: () => void;
}) {
  const router = useRouter();
  const lines = editorLinesOf(documents);
  const documentIds = documents.map((d) => d.id);
  const [layout, setLayout] = useState(printLayout);
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set());
  // マージの警告は次の操作で消す
  const [warning, setWarning] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const rows = editorRows(lines, layout);
  const anchor = anchorOf(lines, checked);
  // 行の名前（同じ伝票に同じ品目が並ぶので、伝票の番号と何行目か）
  const lineLabel = new Map<string, string>();
  const perDocument = new Map<string, number>();
  for (const l of lines) {
    const n = (perDocument.get(l.documentId) ?? 0) + 1;
    perDocument.set(l.documentId, n);
    lineLabel.set(key(l), `${l.documentNumber} の ${n} 行目`);
  }

  const edit = (next: PrintLayout) => {
    setWarning(null);
    setError(null);
    setLayout(next);
  };
  const patchGroup = (id: string, patch: Partial<Group>) =>
    edit({ ...layout, mergeGroups: layout.mergeGroups.map((g) => (g.id === id ? { ...g, ...patch } : g)) });

  function toggle(line: EditorLine) {
    setWarning(null);
    setChecked((s) => {
      const next = new Set(s);
      if (!next.delete(key(line))) next.add(key(line));
      return next;
    });
  }

  function merge() {
    const r = addMergeGroup(
      layout,
      lines.filter((l) => checked.has(key(l))),
      crypto.randomUUID(),
    );
    if (!r.ok) return setWarning(r.message);
    edit(r.layout);
    setChecked(new Set());
  }

  function done() {
    const next = normalizeLayout(layout, lines, documentIds);
    if (sameLayout(normalizeLayout(printLayout, lines, documentIds), next)) return onClose();
    setError(null);
    startTransition(async () => {
      const r = await save({ id: unitId, version, layout: next });
      // 成功は Action が画面を読み直す（版が上がってフォームが作り直される）
      if (r.ok) return onClose();
      // 版ずれ・請求が無いは古い中身のまま開いておかない（閉じて読み直す。相殺の選択と同じ）
      if (r.error.code === "conflict" || r.error.message === NOT_FOUND_MESSAGE) {
        toast.error(r.error.message);
        onClose();
        router.refresh();
      } else setError(r.error.message);
    });
  }

  let mergeNo = 0;
  return (
    // 外側のクリックでは閉じない（WinUI の ContentDialog と同じ。Esc・［キャンセル］・× は閉じる）
    <Dialog open disablePointerDismissal onOpenChange={(next) => !next && !pending && onClose()}>
      <DialogContent className={cn(FULL_SCREEN_ON_MOBILE, "sm:max-w-[min(80rem,calc(100%-2rem))] md:max-h-[90svh]")}>
        <BusyOverlay show={pending} />
        <DialogHeader>
          <DialogTitle>印刷内容調整</DialogTitle>
          <DialogDescription>
            この表が請求書／支払明細書の明細です。同じ品目の行を選んでマージできます。マージした行の内訳は帳票には出ません。取引の正本は変わりません。
          </DialogDescription>
        </DialogHeader>
        <div className="-mx-4 flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4">
          <FormMessage message={error ?? warning ?? undefined} />
          <div className="flex justify-end">
            <Button type="button" variant="outline" size="sm" onClick={merge}>
              選択した行をマージ
            </Button>
          </div>
          <Table className="min-w-[72rem]">
            <TableHeader>
              <TableRow>
                <TableHead className="w-8">
                  <span className="sr-only">選択</span>
                </TableHead>
                <TableHead>販売番号</TableHead>
                <TableHead className="w-40">日付</TableHead>
                <TableHead className="w-44">仕入先</TableHead>
                <TableHead>品目</TableHead>
                <TableHead>規格表示</TableHead>
                <TableHead className="text-right">数量</TableHead>
                <TableHead className="text-right">単価</TableHead>
                <TableHead className="text-right">金額</TableHead>
                <TableHead className="w-48">メモ</TableHead>
                <TableHead>
                  <span className="sr-only">解除</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => {
                if (row.kind === "line") {
                  const { line, cells } = row;
                  const label = lineLabel.get(key(line))!;
                  return (
                    <TableRow key={key(line)}>
                      <TableCell>
                        {canCheck(line, anchor) && (
                          <Checkbox
                            aria-label={`${label}を選ぶ`}
                            checked={checked.has(key(line))}
                            onCheckedChange={() => toggle(line)}
                          />
                        )}
                      </TableCell>
                      <TableCell className="tabular-nums">{cells.documentNumber}</TableCell>
                      <TableCell className="tabular-nums">{cells.date}</TableCell>
                      <TableCell>{cells.supplier}</TableCell>
                      <TableCell>{cells.name}</TableCell>
                      <TableCell>
                        {/* 規格を使わない区分は帳票に規格が出ないのでスイッチを出さない */}
                        {line.usesSpecs && (
                          <Switch
                            aria-label={`${label}の規格表示`}
                            checked={row.showSpec}
                            onCheckedChange={(on) => edit(setLineShowSpec(layout, line, on))}
                          />
                        )}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{cells.quantity}</TableCell>
                      <TableCell className="text-right tabular-nums">{cells.unitPrice}</TableCell>
                      <TableCell className="text-right tabular-nums">{cells.amount}</TableCell>
                      <TableCell />
                      <TableCell />
                    </TableRow>
                  );
                }

                const { group, members } = row;
                const name = `マージ ${++mergeNo}`;
                const itemId = group.displayItemId ?? members[0]?.line.itemId ?? null;
                const items = choicesFor(
                  options.items,
                  itemId,
                  members.find((m) => m.line.itemId === itemId)?.line.itemName ?? null,
                );
                const suppliers = choicesFor(
                  options.suppliers,
                  group.displayPartnerId,
                  members.find((m) => m.line.sourcePartnerId === group.displayPartnerId)?.line.supplierName ?? null,
                );
                return [
                  <TableRow key={group.id} className="bg-muted/40">
                    <TableCell />
                    <TableCell>—</TableCell>
                    <TableCell>
                      <Input
                        type="date"
                        // 5 桁の年は保存の検証で落ちるので入れさせない
                        max="9999-12-31"
                        aria-label={`${name} の日付`}
                        value={row.date ?? ""}
                        // 空にしても日付は消さない（WinUI は日付が選ばれたときだけ変える）
                        onChange={(e) => e.target.value && patchGroup(group.id, { displayDate: e.target.value })}
                      />
                    </TableCell>
                    <TableCell>
                      <NativeSelect
                        aria-label={`${name} の仕入先`}
                        value={group.displayPartnerId ?? ""}
                        onChange={(e) => patchGroup(group.id, { displayPartnerId: e.target.value })}
                      >
                        {group.displayPartnerId === null && <option value="" disabled hidden />}
                        {suppliers.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </NativeSelect>
                    </TableCell>
                    <TableCell>
                      <NativeSelect
                        aria-label={`${name} の品目`}
                        value={itemId ?? ""}
                        onChange={(e) => patchGroup(group.id, { displayItemId: e.target.value })}
                      >
                        {items.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </NativeSelect>
                    </TableCell>
                    <TableCell>
                      <Switch
                        aria-label={`${name} の規格表示`}
                        checked={group.showSpec}
                        onCheckedChange={(on) => patchGroup(group.id, { showSpec: on })}
                      />
                    </TableCell>
                    <TableCell className="text-right font-semibold tabular-nums">{row.quantityText}</TableCell>
                    <TableCell className="text-right font-semibold tabular-nums">{row.unitPriceText}</TableCell>
                    <TableCell className="text-right font-semibold tabular-nums">{row.amountText}</TableCell>
                    <TableCell>
                      <Input
                        aria-label={`${name} のメモ`}
                        placeholder="メモ"
                        className="min-w-40"
                        maxLength={2000}
                        value={group.memo ?? ""}
                        onChange={(e) => patchGroup(group.id, { memo: e.target.value })}
                      />
                    </TableCell>
                    <TableCell>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        aria-label={`${name} を解除`}
                        onClick={() => edit(removeMergeGroup(layout, group.id))}
                      >
                        解除
                      </Button>
                    </TableCell>
                  </TableRow>,
                  ...members.map(({ line, cells }) => (
                    <TableRow key={`${group.id}:${key(line)}`} className="text-muted-foreground">
                      <TableCell className="text-center" aria-hidden>
                        └
                      </TableCell>
                      <TableCell className="tabular-nums">{cells.documentNumber}</TableCell>
                      <TableCell className="tabular-nums">{cells.date}</TableCell>
                      <TableCell>{cells.supplier}</TableCell>
                      <TableCell>{cells.name}</TableCell>
                      <TableCell />
                      <TableCell className="text-right tabular-nums">{cells.quantity}</TableCell>
                      <TableCell className="text-right tabular-nums">{cells.unitPrice}</TableCell>
                      <TableCell className="text-right tabular-nums">{cells.amount}</TableCell>
                      <TableCell />
                      <TableCell />
                    </TableRow>
                  )),
                ];
              })}
            </TableBody>
          </Table>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={pending} onClick={onClose}>
            キャンセル
          </Button>
          <Button type="button" disabled={pending} onClick={done}>
            完了
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
