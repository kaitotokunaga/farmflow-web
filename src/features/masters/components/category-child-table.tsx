"use client";

// 責務: 区分の詳細の中の子の表（加算区分・付帯数量区分）。行の追加・ドラッグの並べ替え・停止／再開・保存前の行だけ削除。保存は区分といっしょ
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
import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

import { DANGER_BUTTON } from "@/components/form/danger";

/** key は画面の中だけの識別子（保存済みの行は id と同じ、足した行は新しく振る）。id が無い行が保存前 */
export type ChildRow = { key: string; id?: string; name: string; isSuspended: boolean };

export function CategoryChildTable<T extends ChildRow>({
  title,
  rows,
  errors,
  onChange,
  onAdd,
  renderFields,
}: {
  title: string;
  rows: T[];
  /** 行の key ごとの誤り */
  errors: Record<string, string | undefined>;
  onChange: (rows: T[]) => void;
  onAdd: () => void;
  /** 名称の右に並べる欄（加算単価・単位） */
  renderFields: (row: T, patch: (p: Partial<T>) => void) => ReactNode;
}) {
  const sensors = useSensors(
    useSensor(PointerSensor),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const patchRow = (key: string) => (p: Partial<T>) => onChange(rows.map((r) => (r.key === key ? { ...r, ...p } : r)));

  function handleDragEnd({ active, over }: DragEndEvent) {
    if (!over || active.id === over.id) return;
    const keys = rows.map((r) => r.key);
    onChange(arrayMove(rows, keys.indexOf(String(active.id)), keys.indexOf(String(over.id))));
  }

  return (
    <section aria-label={title} className="flex flex-col gap-2 rounded-lg border p-3">
      <div className="flex items-center gap-2">
        <h3 className="flex-1 text-sm font-semibold">{title}</h3>
        <Button type="button" size="sm" onClick={onAdd}>
          追加
        </Button>
      </div>
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        modifiers={[restrictToVerticalAxis]}
        onDragEnd={handleDragEnd}
      >
        <SortableContext items={rows.map((r) => r.key)} strategy={verticalListSortingStrategy}>
          <ul className="flex flex-col gap-2">
            {rows.map((row) => (
              <Row
                key={row.key}
                row={row}
                error={errors[row.key]}
                patch={patchRow(row.key)}
                remove={() => onChange(rows.filter((r) => r.key !== row.key))}
              >
                {renderFields(row, patchRow(row.key))}
              </Row>
            ))}
          </ul>
        </SortableContext>
      </DndContext>
    </section>
  );
}

function Row<T extends ChildRow>({
  row,
  error,
  patch,
  remove,
  children,
}: {
  row: T;
  error?: string;
  patch: (p: Partial<T>) => void;
  remove: () => void;
  children: ReactNode;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: row.key });
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn("flex flex-col gap-1 bg-background", isDragging && "relative z-10 opacity-80")}
    >
      <div className="flex items-end gap-2">
        <button
          type="button"
          {...attributes}
          {...listeners}
          className="flex size-9 shrink-0 cursor-grab items-center justify-center text-muted-foreground"
          aria-label={`${row.name}を並べ替える`}
        >
          <GripVerticalIcon className="size-3" />
        </button>
        <label className="flex min-w-0 flex-1 flex-col gap-1 text-xs">
          名称{row.isSuspended && "（停止）"}
          <Input value={row.name} onChange={(e) => patch({ name: e.target.value } as Partial<T>)} />
        </label>
        {children}
        <Button
          type="button"
          size="sm"
          variant={row.isSuspended ? "outline" : "default"}
          className={row.isSuspended ? undefined : DANGER_BUTTON}
          onClick={() => patch({ isSuspended: !row.isSuspended } as Partial<T>)}
        >
          {row.isSuspended ? "再開" : "停止"}
        </Button>
        {!row.id && (
          <Button type="button" size="icon-sm" variant="outline" aria-label={`${row.name}の行を消す`} onClick={remove}>
            <XIcon />
          </Button>
        )}
      </div>
      {error && <p className="pl-11 text-sm text-destructive">{error}</p>}
    </li>
  );
}
