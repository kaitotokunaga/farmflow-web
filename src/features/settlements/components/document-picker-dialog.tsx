"use client";

// 責務: 対象取引の表と、対象取引の選択のダイアログ（WinUI Detail.xaml.cs:1176-1270）。幅 768px 未満は画面いっぱいにし、伝票の明細は畳み、［反映］は下に固定（設計 §6.3）
import { ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { FormMessage } from "@/components/form/field";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import type { ActionResult } from "@/platform/action-result";

import type { Side, TaxCategoryRates } from "../rules/settlement-close";
import { documentKindLabel } from "../rules/settlement-input";
import { documentLineRow, DOCUMENT_PICKER_COPY, pickerDocumentText, pickerTotalText } from "../rules/settlement-text";
import { sortDocuments, type SourceDocument } from "../rules/version-content";

export type ListCandidates = (input: {
  side: Side;
  partnerId: string;
  unitId: string | null;
}) => Promise<ActionResult<SourceDocument[]>>;

/** 伝票の明細の表。対象取引のカードは番号・日付つき、選択のダイアログは無し。仕入先の列は請求だけ */
export function DocumentLinesTable({
  side,
  documents,
  taxCategories,
  withDocument,
}: {
  side: Side;
  documents: readonly SourceDocument[];
  taxCategories: readonly TaxCategoryRates[];
  withDocument: boolean;
}) {
  const rows = sortDocuments(documents).flatMap((doc) =>
    [...doc.lines]
      .sort((a, b) => a.lineNo - b.lineNo)
      .map((line) => ({ key: line.lineId, ...documentLineRow(side, doc, line, taxCategories) })),
  );
  return (
    <Table>
      <TableHeader>
        <TableRow>
          {withDocument && <TableHead>{documentKindLabel(side)}番号</TableHead>}
          {withDocument && <TableHead>日付</TableHead>}
          {side === "receivable" && <TableHead>仕入先</TableHead>}
          <TableHead>品目</TableHead>
          <TableHead className="text-right">数量</TableHead>
          <TableHead className="text-right">単価</TableHead>
          <TableHead>税率</TableHead>
          <TableHead className="text-right">金額</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r) => (
          <TableRow key={r.key}>
            {withDocument && <TableCell className="tabular-nums">{r.documentNumber}</TableCell>}
            {withDocument && <TableCell className="tabular-nums">{r.dateText}</TableCell>}
            {side === "receivable" && <TableCell>{r.supplierName}</TableCell>}
            <TableCell>{r.itemText}</TableCell>
            <TableCell className="text-right tabular-nums">{r.quantityText}</TableCell>
            <TableCell className="text-right tabular-nums">{r.unitPriceText}</TableCell>
            <TableCell>{r.taxRateText}</TableCell>
            <TableCell className="text-right tabular-nums">{r.amountText}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

/** 開くときに置く（閉じたら外す）。今の選択はチェック済みで開く */
export function DocumentPickerDialog({
  side,
  partnerId,
  unitId,
  selectedIds,
  taxCategories,
  listCandidates,
  onApply,
  onClose,
}: {
  side: Side;
  partnerId: string;
  unitId: string | null;
  selectedIds: readonly string[];
  taxCategories: readonly TaxCategoryRates[];
  listCandidates: ListCandidates;
  onApply: (documents: SourceDocument[]) => void;
  onClose: () => void;
}) {
  const [candidates, setCandidates] = useState<SourceDocument[] | null>(null);
  const [checked, setChecked] = useState(() => new Set(selectedIds));
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());

  useEffect(() => {
    let active = true;
    void listCandidates({ side, partnerId, unitId }).then((r) => {
      if (!active) return;
      if (r.ok) setCandidates(r.data);
      else setError(r.error.message);
    });
    return () => {
      active = false;
    };
  }, [side, partnerId, unitId, listCandidates]);

  const toggle = (set: ReadonlySet<string>, id: string) => {
    const next = new Set(set);
    if (!next.delete(id)) next.add(id);
    return next;
  };
  const picked = (candidates ?? []).filter((d) => checked.has(d.id));

  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent
        className={cn(
          "flex flex-col sm:max-w-3xl md:max-h-[85svh]",
          // 768px 未満は画面いっぱい
          "max-md:top-0 max-md:left-0 max-md:h-svh max-md:max-w-none max-md:translate-x-0 max-md:translate-y-0 max-md:rounded-none",
        )}
      >
        <DialogHeader>
          <DialogTitle>{DOCUMENT_PICKER_COPY.title}</DialogTitle>
        </DialogHeader>
        <div className="-mx-4 flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4">
          <FormMessage message={error ?? undefined} />
          {candidates === null && !error && <p className="text-muted-foreground">読み込み中…</p>}
          {candidates?.length === 0 && <p className="text-muted-foreground">{DOCUMENT_PICKER_COPY.empty}</p>}
          {candidates?.map((doc) => {
            const open = expanded.has(doc.id);
            return (
              <div key={doc.id} className="flex flex-col gap-2 rounded-lg border p-3">
                <div className="flex items-center gap-3">
                  <Checkbox
                    aria-label={`${doc.documentNumber} を選ぶ`}
                    checked={checked.has(doc.id)}
                    onCheckedChange={() => setChecked((s) => toggle(s, doc.id))}
                  />
                  <div className="flex flex-1 flex-col">
                    <span className="font-medium tabular-nums">{doc.documentNumber}</span>
                    <span className="text-muted-foreground tabular-nums">{pickerDocumentText(doc)}</span>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    className="md:hidden"
                    aria-expanded={open}
                    aria-label={`${doc.documentNumber} の明細を${open ? "閉じる" : "開く"}`}
                    onClick={() => setExpanded((s) => toggle(s, doc.id))}
                  >
                    {open ? <ChevronDownIcon /> : <ChevronRightIcon />}
                  </Button>
                </div>
                <div className={cn(!open && "max-md:hidden")}>
                  <DocumentLinesTable
                    side={side}
                    documents={[doc]}
                    taxCategories={taxCategories}
                    withDocument={false}
                  />
                </div>
              </div>
            );
          })}
        </div>
        <p className="font-semibold tabular-nums">{pickerTotalText(picked)}</p>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            {DOCUMENT_PICKER_COPY.cancelLabel}
          </Button>
          <Button type="button" disabled={!candidates?.length} onClick={() => onApply(picked)}>
            {DOCUMENT_PICKER_COPY.confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
