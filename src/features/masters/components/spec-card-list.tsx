"use client";

// 責務: 品目の詳細の規格のカード（名称・単価・メモ・閾値・停止）。保存済みのカードだけドラッグで並べ替え、保存前のカードは後ろに並べて消せる
import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { restrictToVerticalAxis } from "@dnd-kit/modifiers";
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVerticalIcon, XIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/** 数値の欄は入力のまま文字で持つ。key は画面の中だけの識別子（保存済みは id と同じ）。id が無いカードが保存前 */
export type SpecCardRow = {
  key: string;
  id?: string;
  name: string;
  purchaseUnitPrice: string;
  salesUnitPrice: string;
  memo: string;
  isSuspended: boolean;
  stockLow: string;
  stockMax: string;
};

export function SpecCardList({
  rows,
  tracksInventory,
  errors,
  onChange,
  onAdd,
  onReorder,
}: {
  /** 保存済みのカードが先、保存前のカードが後ろ */
  rows: SpecCardRow[];
  tracksInventory: boolean;
  /** `specs.<番号>.<欄>` ごとの誤り */
  errors: Record<string, string[] | undefined>;
  onChange: (rows: SpecCardRow[]) => void;
  onAdd: () => void;
  /** 離したときの保存済みのカードの id の並び */
  onReorder: (ids: string[]) => void;
}) {
  const sensors = useSensors(
    useSensor(PointerSensor),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const saved = rows.filter((r) => r.id);
  const unsaved = rows.filter((r) => !r.id);
  const patchRow = (key: string) => (p: Partial<SpecCardRow>) =>
    onChange(rows.map((r) => (r.key === key ? { ...r, ...p } : r)));

  function handleDragEnd({ active, over }: DragEndEvent) {
    if (!over || active.id === over.id) return;
    const keys = saved.map((r) => r.key);
    const next = arrayMove(saved, keys.indexOf(String(active.id)), keys.indexOf(String(over.id)));
    onChange([...next, ...unsaved]);
    onReorder(next.map((r) => r.id!));
  }

  const card = (row: SpecCardRow, sortable: boolean) => (
    <Card
      key={row.key}
      row={row}
      index={rows.indexOf(row)}
      sortable={sortable}
      tracksInventory={tracksInventory}
      errors={errors}
      patch={patchRow(row.key)}
      remove={() => onChange(rows.filter((r) => r.key !== row.key))}
    />
  );

  return (
    <section aria-label="規格" className="flex flex-col gap-2 rounded-lg border p-3">
      <div className="flex items-center gap-2">
        <h3 className="flex-1 text-sm font-semibold">規格</h3>
        <Button type="button" size="sm" onClick={onAdd}>
          規格を追加
        </Button>
      </div>
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        modifiers={[restrictToVerticalAxis]}
        onDragEnd={handleDragEnd}
      >
        <SortableContext items={saved.map((r) => r.key)} strategy={verticalListSortingStrategy}>
          <ul className="flex flex-col gap-3">
            {saved.map((r) => card(r, true))}
            {unsaved.map((r) => card(r, false))}
          </ul>
        </SortableContext>
      </DndContext>
    </section>
  );
}

function Card({
  row,
  index,
  sortable,
  tracksInventory,
  errors,
  patch,
  remove,
}: {
  row: SpecCardRow;
  index: number;
  sortable: boolean;
  tracksInventory: boolean;
  errors: Record<string, string[] | undefined>;
  patch: (p: Partial<SpecCardRow>) => void;
  remove: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: row.key,
    disabled: !sortable,
  });
  const err = (field: string) =>
    errors[`specs.${index}.${field}`]?.map((m) => (
      <p key={m} className="text-sm text-destructive">
        {m}
      </p>
    ));
  const text = (label: string, field: keyof SpecCardRow & string, numeric = false) => (
    <label className="flex min-w-0 flex-1 flex-col gap-1 text-xs">
      {label}
      <Input
        inputMode={numeric ? "numeric" : undefined}
        value={String(row[field])}
        onChange={(e) => patch({ [field]: e.target.value })}
      />
      {err(field)}
    </label>
  );
  return (
    <li
      ref={setNodeRef}
      role="group"
      aria-label={`規格カード ${index + 1}`}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn(
        "flex flex-col gap-2 rounded-lg border bg-background p-3",
        isDragging && "relative z-10 opacity-80",
      )}
    >
      <div className="flex items-center gap-2">
        {sortable ? (
          <button
            type="button"
            {...attributes}
            {...listeners}
            className="flex size-8 shrink-0 cursor-grab items-center justify-center text-muted-foreground"
            aria-label={`${row.name}を並べ替える`}
          >
            <GripVerticalIcon className="size-3" />
          </button>
        ) : (
          <span className="size-8 shrink-0" />
        )}
        {text("規格名", "name")}
        {!row.id && (
          <Button
            type="button"
            size="icon-sm"
            variant="outline"
            aria-label={`${row.name}のカードを消す`}
            onClick={remove}
          >
            <XIcon />
          </Button>
        )}
      </div>
      <div className="flex gap-2">
        {text("規定仕入単価", "purchaseUnitPrice", true)}
        {text("規定販売単価", "salesUnitPrice", true)}
      </div>
      {text("メモ", "memo")}
      {tracksInventory && (
        <div className="flex flex-col gap-1">
          <span className="text-xs">在庫閾値</span>
          <div className="flex gap-2">
            {text("上限", "stockMax", true)}
            {text("下限", "stockLow", true)}
          </div>
        </div>
      )}
      <label className="flex items-center gap-2 text-sm">
        <Checkbox checked={row.isSuspended} onCheckedChange={(v) => patch({ isSuspended: v === true })} />
        停止
      </label>
    </li>
  );
}
