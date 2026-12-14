"use client";

// 責務: 請求／支払の詳細の調整項目のカード（WinUI Detail.xaml:287-314）。区分 → 品目・数量・単価・単価税区分・税率・入力中の金額・削除
import { PlusIcon, Trash2Icon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { TaxMode } from "@/core/document-amounts";

import { EMPTY_TEXT } from "../rules/settlement-text";

export type AdjustmentRow = {
  key: string;
  /** 保存済みの行の id（新しい行は null） */
  id: string | null;
  categoryName: string;
  /** 保存済みの行の名前（品目の無い行はこれを出す） */
  snapshotName: string | null;
  specId: string;
  quantity: string;
  unitPrice: string;
  unitPriceTaxMode: TaxMode;
  taxCategoryId: string;
};

export function AdjustmentLines({
  rows,
  items,
  taxOptions,
  amountText,
  onChange,
  onAdd,
  onRemove,
}: {
  rows: AdjustmentRow[];
  items: { specId: string; categoryName: string; label: string }[];
  taxOptions: { id: string; label: string }[];
  amountText: (row: AdjustmentRow) => string;
  onChange: (key: string, patch: Partial<AdjustmentRow>) => void;
  onAdd: () => void;
  onRemove: (key: string) => void;
}) {
  const categoryNames = [...new Set(items.map((i) => i.categoryName))];
  return (
    <section aria-label="調整項目" className="flex flex-col gap-2 rounded-xl border bg-card p-4">
      <div className="flex items-center">
        <h3 className="flex-1 font-semibold">調整項目</h3>
        <Button type="button" variant="outline" size="sm" onClick={onAdd}>
          <PlusIcon />
          追加
        </Button>
      </div>
      {rows.length === 0 ? (
        <p className="py-2 text-sm text-muted-foreground">{EMPTY_TEXT.adjustments}</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>区分</TableHead>
              <TableHead>品目</TableHead>
              <TableHead>数量</TableHead>
              <TableHead>単価</TableHead>
              <TableHead>単価税区分</TableHead>
              <TableHead>税率</TableHead>
              <TableHead className="text-right">金額</TableHead>
              <TableHead className="w-12 text-center">操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r, i) => (
              <TableRow key={r.key}>
                <TableCell className="min-w-32">
                  <NativeSelect
                    aria-label={`区分 ${i + 1}`}
                    value={r.categoryName}
                    onChange={(e) => onChange(r.key, { categoryName: e.target.value, specId: "" })}
                  >
                    <option value="">（選択）</option>
                    {categoryNames.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </NativeSelect>
                </TableCell>
                <TableCell className="min-w-40">
                  <NativeSelect
                    aria-label={`品目 ${i + 1}`}
                    value={r.specId}
                    onChange={(e) => onChange(r.key, { specId: e.target.value })}
                  >
                    <option value="">{(r.specId === "" && r.snapshotName) || "（選択）"}</option>
                    {items
                      .filter((it) => it.categoryName === r.categoryName)
                      .map((it) => (
                        <option key={it.specId} value={it.specId}>
                          {it.label}
                        </option>
                      ))}
                  </NativeSelect>
                </TableCell>
                <TableCell className="min-w-24">
                  <Input
                    aria-label={`数量 ${i + 1}`}
                    inputMode="decimal"
                    value={r.quantity}
                    onChange={(e) => onChange(r.key, { quantity: e.target.value })}
                  />
                </TableCell>
                <TableCell className="min-w-24">
                  <Input
                    aria-label={`単価 ${i + 1}`}
                    inputMode="decimal"
                    value={r.unitPrice}
                    onChange={(e) => onChange(r.key, { unitPrice: e.target.value })}
                  />
                </TableCell>
                <TableCell className="min-w-20">
                  <NativeSelect
                    aria-label={`単価税区分 ${i + 1}`}
                    value={r.unitPriceTaxMode}
                    onChange={(e) => onChange(r.key, { unitPriceTaxMode: e.target.value as TaxMode })}
                  >
                    <option value="exclusive">外税</option>
                    <option value="inclusive">内税</option>
                  </NativeSelect>
                </TableCell>
                <TableCell className="min-w-36">
                  <NativeSelect
                    aria-label={`税率 ${i + 1}`}
                    value={r.taxCategoryId}
                    onChange={(e) => onChange(r.key, { taxCategoryId: e.target.value })}
                  >
                    {taxOptions.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.label}
                      </option>
                    ))}
                  </NativeSelect>
                </TableCell>
                <TableCell className="text-right tabular-nums">{amountText(r)}</TableCell>
                <TableCell className="text-center">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`調整項目 ${i + 1} を削除`}
                    onClick={() => onRemove(r.key)}
                  >
                    <Trash2Icon />
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </section>
  );
}
