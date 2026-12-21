// 責務: 業務データ一式の JSON を流しながら作り、結果を backup_history に残す（設計 §3・§4。成功は画面の知らせで付ける: 2026-12-22 の設計）。途中の失敗は JSON を閉じずに流れを終える
import "server-only";

import { getTableName, is, sql } from "drizzle-orm";
import { PgTable } from "drizzle-orm/pg-core";

import { getDb, type Db } from "@/platform/db/client";
import * as schema from "@/platform/db/schema";
import { backupHistory } from "@/platform/db/schema";
import { latestSchemaVersion } from "@/platform/db/schema-version";
import { runInTransaction } from "@/platform/tx/run-in-transaction";

import { dumpFileName } from "../rules/dump-file-name";
import { UNCONFIRMED_MESSAGE } from "../rules/unconfirmed";

const PAGE = 500;

/** public の表の名前。スキーマの export のうち表であるもの（enum・ビューを除く） */
export function dumpTableNames(): string[] {
  return Object.values(schema)
    .filter((x) => is(x, PgTable))
    .map((t) => getTableName(t));
}

/** 受け手が流れを切った印。履歴を残さずに止める */
class Cancelled extends Error {}

/** Drizzle の DrizzleQueryError は SQL の全文を持つので、Postgres の文（cause）を残す */
function errorMessage(e: unknown): string {
  if (!(e instanceof Error)) return String(e);
  return e.cause instanceof Error ? e.cause.message : e.message;
}

/** db は接続そのもの（トランザクションの中身を渡さない。入れ子では分離レベルが効かない） */
export function createDump(
  db: Db,
  input: { userId: string; now: Date },
  tableNames: string[] = dumpTableNames(),
): { fileName: string; historyId: string; body: ReadableStream<Uint8Array> } {
  const fileName = dumpFileName(input.now);
  // 応答ヘッダを返す時点で要るので、履歴の行の id を先に決める
  const historyId = crypto.randomUUID();
  const schemaVersion = latestSchemaVersion();
  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
  const writer = writable.getWriter();
  const encoder = new TextEncoder();

  // 1 つ書くごとに受け手が読むのを待つ（Node では受け手を待つ。OpenNext の経路では desiredSize を見ずに enqueue されるので待たれない）。書けないのは受け手が切ったときだけ
  const write = async (s: string) => {
    try {
      await writer.write(encoder.encode(s));
    } catch {
      throw new Cancelled();
    }
  };

  const record = (errorMessage: string) =>
    runInTransaction(db, input.userId, (tx) =>
      tx.insert(backupHistory).values({
        id: historyId,
        status: "failed",
        errorMessage,
        startedAt: input.now,
        finishedAt: new Date(),
        fileName,
        schemaVersion,
      }),
    );

  const run = async () => {
    try {
      await write(
        `{"formatVersion":2,"schemaVersion":${JSON.stringify(schemaVersion)},"dumpedAt":${JSON.stringify(input.now.toISOString())},"tables":{`,
      );
      await db.transaction(
        async (tx) => {
          await tx.execute(sql`set local time zone 'UTC'`);
          for (const [i, name] of tableNames.entries()) {
            await write(`${i === 0 ? "" : ","}${JSON.stringify(name)}:[`);
            // スナップショットの中では ctid は動かないので、続きから読める
            let after = "(0,0)";
            for (let first = true; ; first = false) {
              // 先に 500 行の ctid に絞ってから JSON にする（絞る前の行まで row_to_json させない）
              const table = sql.identifier(name);
              const rows = await tx.execute<{ ctid: string; row: string }>(
                sql`select t.ctid::text as ctid, row_to_json(t)::text as row from ${table} t
                    where t.ctid in (select s.ctid from ${table} s where s.ctid > ${after}::tid order by s.ctid limit ${PAGE})
                    order by t.ctid`,
              );
              if (rows.length === 0) break;
              await write((first ? "" : ",") + rows.map((r) => r.row).join(","));
              after = rows[rows.length - 1].ctid;
              if (rows.length < PAGE) break;
            }
            await write("]");
          }
        },
        { isolationLevel: "repeatable read", accessMode: "read only" },
      );
      // 完全なファイル ⇔ 履歴に確認待ち（画面が保存を始めて知らせたら confirm で成功）。入れられなければ下の catch で失敗にする
      await record(UNCONFIRMED_MESSAGE);
      await write("}}");
      await writer.close().catch(() => {});
    } catch (e) {
      if (e instanceof Cancelled) return;
      await record(errorMessage(e)).catch(() => {});
      // abort は OpenNext の .pipe() で先へ伝わらないおそれがある（本文が開いたまま残る）。
      // 閉じの }} を書かずに綺麗に終え、受け手は「JSON として読めない」で失敗と分かる
      await writer.close().catch(() => {});
    }
  };
  // 受け手が読むたびに進む。失敗は閉じていない JSON として受け手に届く
  void run();

  return { fileName, historyId, body: readable };
}

/** Route Handler 向け。app は platform/db を import できない（A2）ので、ここで getDb() を 1 回だけ呼んで渡す */
export function startDump(input: { userId: string; now: Date }) {
  return createDump(getDb(), input);
}
