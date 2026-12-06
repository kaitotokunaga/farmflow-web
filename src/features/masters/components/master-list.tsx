"use client";

// 責務: マスタの一覧の列。名前の即時の絞り込み、行の選択（URL）、ドラッグの並べ替え（離したら保存）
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
import { GripVerticalIcon } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, useTransition, type ReactNode } from "react";
import { toast } from "sonner";

import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import type { ActionResult } from "@/platform/action-result";

import { matchesName } from "../rules/master-input";
import { BusyOverlay } from "@/components/form/busy-overlay";

export type MasterListRow = { id: string; name: string; isSuspended: boolean; subtitle?: string };

export function MasterList({
  items,
  basePath,
  createButton,
  searchable = true,
  onReorder,
}: {
  items: MasterListRow[];
  basePath: string;
  /** 新規が無い一覧（端数処理）は省く */
  createButton?: ReactNode;
  /** 名前の検索欄を出すか（WinUI 版: 消費税・端数処理は出さない） */
  searchable?: boolean;
  onReorder?: (ids: string[]) => Promise<ActionResult<void>>;
}) {
  const [query, setQuery] = useState("");
  // 並べ替えた直後はサーバーの読み直しを待たずにこの順で見せる。items が変われば作り直す
  const [order, setOrder] = useState({ items, ids: items.map((i) => i.id) });
  if (order.items !== items) setOrder({ items, ids: items.map((i) => i.id) });
  const byId = new Map(items.map((i) => [i.id, i]));
  const rows = order.ids.flatMap((id) => byId.get(id) ?? []).filter((i) => matchesName(i.name, query));
  const [pending, startTransition] = useTransition();
  const sortable = !!onReorder && query.trim() === "";
  const sensors = useSensors(
    useSensor(PointerSensor),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  function handleDragEnd({ active, over }: DragEndEvent) {
    if (!onReorder || !over || active.id === over.id) return;
    const before = order.ids;
    const ids = arrayMove(before, before.indexOf(String(active.id)), before.indexOf(String(over.id)));
    setOrder({ items, ids });
    startTransition(async () => {
      const r = await onReorder(ids);
      if (!r.ok) {
        toast.error(r.error.message);
        setOrder({ items, ids: before });
      }
    });
  }

  return (
    <>
      <BusyOverlay show={pending} />
      <div className="flex items-center gap-2">
        <h2 className="flex-1 text-base font-semibold">一覧</h2>
        {createButton}
      </div>
      {searchable && (
        <Input
          type="search"
          placeholder="名前で絞り込み"
          aria-label="名前で絞り込み"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      )}
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        modifiers={[restrictToVerticalAxis]}
        onDragEnd={handleDragEnd}
      >
        <SortableContext items={rows.map((r) => r.id)} strategy={verticalListSortingStrategy}>
          <ul className="flex flex-col overflow-hidden rounded-lg border">
            {rows.map((row) => (
              <Row key={row.id} row={row} href={`${basePath}/${row.id}`} sortable={sortable} />
            ))}
          </ul>
        </SortableContext>
      </DndContext>
    </>
  );
}

function Row({ row, href, sortable }: { row: MasterListRow; href: string; sortable: boolean }) {
  const pathname = usePathname();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: row.id,
    disabled: !sortable,
  });
  const selected = pathname === href;
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn(
        "flex items-center border-b bg-background last:border-b-0",
        selected && "bg-muted",
        isDragging && "relative z-10 opacity-80",
      )}
    >
      {sortable && (
        <button
          type="button"
          {...attributes}
          {...listeners}
          className="flex size-8 shrink-0 cursor-grab items-center justify-center text-muted-foreground"
          aria-label={`${row.name}を並べ替える`}
        >
          <GripVerticalIcon className="size-3" />
        </button>
      )}
      <Link
        href={href}
        aria-current={selected ? "page" : undefined}
        className={cn("min-w-0 flex-1 truncate py-2 pr-3 text-sm", !sortable && "pl-3")}
      >
        {row.name}
        {row.isSuspended && "（停止）"}
        {row.subtitle && <span className="block truncate text-xs text-muted-foreground">{row.subtitle}</span>}
      </Link>
    </li>
  );
}
