// 責務: 「他の人が編集中」警告。edit_presences の user_id に Supabase Auth の userId を入れて使う（TTL 3 分）
import "server-only";
import { and, eq, gt, ne } from "drizzle-orm";

import { z } from "zod";

import { getDb, type Db } from "@/platform/db/client";
import { editPresences, presenceTarget } from "@/platform/db/schema";

export const PRESENCE_TTL_MS = 3 * 60 * 1000;

export type PresenceKey = { targetType: (typeof presenceTarget.enumValues)[number]; targetId: string; userId: string };

export async function heartbeat(db: Db, key: PresenceKey, now: Date): Promise<void> {
  const at = now;
  await db
    .insert(editPresences)
    .values({
      targetType: key.targetType,
      targetId: key.targetId,
      userId: key.userId,
      lastHeartbeatAt: at,
    })
    .onConflictDoUpdate({
      target: [editPresences.targetType, editPresences.targetId, editPresences.userId],
      set: { lastHeartbeatAt: at },
    });
}

export async function leave(db: Db, key: PresenceKey): Promise<void> {
  await db
    .delete(editPresences)
    .where(
      and(
        eq(editPresences.targetType, key.targetType),
        eq(editPresences.targetId, key.targetId),
        eq(editPresences.userId, key.userId),
      ),
    );
}

/** 自分以外が TTL 内に開いているか */
export async function isEditedByOthers(
  db: Db,
  target: Omit<PresenceKey, "userId">,
  userId: string,
  now: Date,
): Promise<boolean> {
  const cutoff = new Date(now.getTime() - PRESENCE_TTL_MS);
  const rows = await db
    .select({ userId: editPresences.userId })
    .from(editPresences)
    .where(
      and(
        eq(editPresences.targetType, target.targetType),
        eq(editPresences.targetId, target.targetId),
        ne(editPresences.userId, userId),
        gt(editPresences.lastHeartbeatAt, cutoff),
      ),
    )
    .limit(1);
  return rows.length > 0;
}

/** 画面（Server Action）から受ける対象。検証してから使う */
export const PresenceTarget = z.object({ targetType: z.enum(presenceTarget.enumValues), targetId: z.guid() }); // 種まきの WinUI 版の固定 ID は z.uuid() が拒むため guid
export type PresenceTarget = z.infer<typeof PresenceTarget>;

/** 開いている印を残し（ハートビート）、自分以外がいるかを返す。開いた時と一定間隔で呼ぶ */
export async function touchPresence(
  target: PresenceTarget,
  userId: string,
  now: Date,
  db: Db = getDb(),
): Promise<{ editedByOthers: boolean }> {
  await heartbeat(db, { ...target, userId }, now);
  return { editedByOthers: await isEditedByOthers(db, target, userId, now) };
}

export async function leavePresence(target: PresenceTarget, userId: string, db: Db = getDb()): Promise<void> {
  await leave(db, { ...target, userId });
}
