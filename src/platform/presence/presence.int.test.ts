// 責務: 作業中の確認（edit_presences のハートビート・TTL・離脱）を実 Postgres で確かめる
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { editPresences } from "@/platform/db/schema";
import { withRollback } from "@/testing/with-rollback";

import {
  heartbeat,
  PresenceTarget,
  isEditedByOthers,
  leave,
  leavePresence,
  PRESENCE_TTL_MS,
  touchPresence,
} from "./presence";

const NOW = new Date("2026-12-05T03:00:00.000Z");
const MIN = 60 * 1000;
const ME = "22222222-2222-4222-8222-222222222222";
const OTHER = "33333333-3333-4333-8333-333333333333";
const target = { targetType: "purchase" as const, targetId: "11111111-1111-4111-8111-111111111111" };

describe("presence", () => {
  it("PresenceTarget は WinUI 版の固定 ID も受ける", () =>
    expect(
      PresenceTarget.safeParse({ targetType: "unit", targetId: "11111111-1111-1111-1111-111111111101" }).success,
    ).toBe(true));

  it("touchPresence は自分の印を残し、他の人がいれば editedByOthers", () =>
    withRollback(async (db) => {
      expect(await touchPresence(target, ME, NOW, db)).toEqual({ editedByOthers: false });
      expect(await touchPresence(target, OTHER, NOW, db)).toEqual({ editedByOthers: true });
      await leavePresence(target, ME, db);
      expect(await touchPresence(target, OTHER, NOW, db)).toEqual({ editedByOthers: false });
    }));

  it("others within ttl are reported", () =>
    withRollback(async (db) => {
      await heartbeat(db, { ...target, userId: OTHER }, new Date(NOW.getTime() - MIN));
      expect(await isEditedByOthers(db, target, ME, NOW)).toBe(true);
    }));

  it("own heartbeat is ignored", () =>
    withRollback(async (db) => {
      await heartbeat(db, { ...target, userId: ME }, NOW);
      expect(await isEditedByOthers(db, target, ME, NOW)).toBe(false);
    }));

  it("expired heartbeat is ignored", () =>
    withRollback(async (db) => {
      await heartbeat(db, { ...target, userId: OTHER }, new Date(NOW.getTime() - 4 * MIN));
      expect(await isEditedByOthers(db, target, ME, NOW)).toBe(false);
    }));

  it("heartbeat exactly at ttl is ignored (strictly greater)", () =>
    withRollback(async (db) => {
      await heartbeat(db, { ...target, userId: OTHER }, new Date(NOW.getTime() - PRESENCE_TTL_MS));
      expect(await isEditedByOthers(db, target, ME, NOW)).toBe(false);
    }));

  it("heartbeat upserts", () =>
    withRollback(async (db) => {
      const key = { ...target, userId: ME };
      await heartbeat(db, key, new Date(NOW.getTime() - MIN));
      await heartbeat(db, key, NOW);
      const rows = await db.select().from(editPresences).where(eq(editPresences.targetId, target.targetId));
      expect(rows).toHaveLength(1);
      expect(new Date(rows[0].lastHeartbeatAt).getTime()).toBe(NOW.getTime());
    }));

  it("leave removes", () =>
    withRollback(async (db) => {
      const key = { ...target, userId: OTHER };
      await heartbeat(db, key, NOW);
      await leave(db, key);
      const rows = await db.select().from(editPresences).where(eq(editPresences.targetId, target.targetId));
      expect(rows).toHaveLength(0);
    }));
});
