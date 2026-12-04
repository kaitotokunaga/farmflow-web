// 責務: 区分（品目区分）マスタの読み取り。WinUI 版 ItemCategory（../FarmFlow/FarmFlow.Infrastructure/Persistence/Entities/Masters.cs）
import { asc } from "drizzle-orm";

import { getDb, type Db } from "@/db/client";
import { itemCategories } from "@/db/schema";

export type ItemCategoryListItem = { id: string; name: string; sortOrder: number; isSuspended: boolean };

/** 停止中も返す（一覧で「停止中」と出すのは WinUI 版のマスタ画面と同じ） */
export async function listItemCategories(db: Db = getDb()): Promise<ItemCategoryListItem[]> {
  return db
    .select({
      id: itemCategories.id,
      name: itemCategories.name,
      sortOrder: itemCategories.sortOrder,
      isSuspended: itemCategories.isSuspended,
    })
    .from(itemCategories)
    .orderBy(asc(itemCategories.sortOrder), asc(itemCategories.name));
}
