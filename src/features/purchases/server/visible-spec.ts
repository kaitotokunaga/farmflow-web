// 責務: 「規格を使う区分は裏の規格を出さず、使わない区分は裏の規格だけ」の SQL の条件（単価表・仕入・収穫で共通）
import "server-only";

import { sql } from "drizzle-orm";

import { itemCategories, specs } from "@/platform/db/schema";

/** 画面に出す規格か。specs と itemCategories を join したクエリで使う */
export const visibleSpec = sql`${specs.isBase} <> ${itemCategories.usesSpecs}`;
