"use client";

// 責務: 品目の一覧の列。区分のコンボ（URL の ?category）で絞り、詳細を開いているときはその品目の区分にする。0 件なら新規を止める
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useMemo } from "react";

import { NativeSelect } from "@/components/ui/native-select";
import { Button } from "@/components/ui/button";
import type { ActionResult } from "@/platform/action-result";

import { ItemCreateDialog } from "./item-create-dialog";
import { MasterList } from "./master-list";

type Option = { id: string; name: string };
type Item = { id: string; name: string; categoryId: string; categoryName: string; isSuspended: boolean };
type Category = Option & { isSuspended: boolean };

const DETAIL_PATH = /^\/settings\/items\/([0-9a-f-]{36})$/;

export function ItemCategoryFilter({
  items,
  categories,
  units,
  create,
  onReorder,
}: {
  items: Item[];
  categories: Category[];
  units: Option[];
  create: (input: { name: string; categoryId: string; unitId: string }) => Promise<ActionResult<{ id: string }>>;
  onReorder: (ids: string[]) => Promise<ActionResult<void>>;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const requested = useSearchParams().get("category");
  const openId = DETAIL_PATH.exec(pathname)?.[1];
  const openCategory = items.find((i) => i.id === openId)?.categoryId;
  const fallback = (categories.find((c) => !c.isSuspended) ?? categories[0])?.id ?? "";
  const selected = [openCategory, requested].find((id) => categories.some((c) => c.id === id)) ?? fallback;
  // MasterList は items の同一性で並べ替えの表示を作り直すので、絞り込みは使い回す
  const rows = useMemo(
    () => items.filter((i) => i.categoryId === selected).map((i) => ({ ...i, subtitle: i.categoryName })),
    [items, selected],
  );

  if (categories.length === 0)
    return (
      <>
        <div className="flex items-center gap-2">
          <h2 className="flex-1 text-base font-semibold">一覧</h2>
          <Button size="sm" disabled>
            新規
          </Button>
        </div>
        <p className="text-sm text-muted-foreground">先に区分を登録してください</p>
      </>
    );

  return (
    <>
      <NativeSelect
        aria-label="区分で絞り込み"
        className="w-fit"
        value={selected}
        onChange={(e) => router.push(`/settings/items?category=${e.target.value}`)}
      >
        {categories.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
            {c.isSuspended && "（停止）"}
          </option>
        ))}
      </NativeSelect>
      <MasterList
        items={rows}
        basePath="/settings/items"
        createButton={
          <ItemCreateDialog
            create={create}
            categories={categories.filter((c) => !c.isSuspended)}
            units={units}
            defaultCategoryId={selected}
          />
        }
        onReorder={onReorder}
      />
    </>
  );
}
