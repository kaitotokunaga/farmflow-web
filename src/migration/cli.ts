// 責務: 切替の道具（pnpm cutover <prepare|migrate|check|run> --url <接続文字列> [--allow-remote]）。Postgres に直接つなぐ（設計 §7）
// 手元（127.0.0.1／localhost）以外は --allow-remote が無ければ止める
import { pathToFileURL } from "node:url";

import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

import * as schema from "@/platform/db/schema";

import { prepareLegacy } from "./prepare-legacy";
import { precheck } from "./precheck";
import { runCutover } from "./run-cutover";

const COMMANDS = ["prepare", "migrate", "check", "run"] as const;
type Command = (typeof COMMANDS)[number];
const USAGE =
  "使い方: pnpm cutover <prepare|migrate|check|run> --url <接続文字列> [--allow-remote --project-ref <ref>]";

/** 手元の DB でなければ、--allow-remote が無い限り投げる */
export function assertTarget(url: string, allowRemote: boolean, projectRef?: string): void {
  const { hostname: host, port } = new URL(url);
  // Supavisor のトランザクションプール（6543）は 1 トランザクションの移行に向かないので、--allow-remote があっても止める
  if (port === "6543") throw new Error("直接接続（5432）の URL を使う");
  if (["127.0.0.1", "localhost"].includes(host)) return;
  if (!allowRemote) throw new Error(`手元の DB でない（${host}）：流すなら --allow-remote を付ける`);
  // 旧のプロジェクトへ流す事故を止める: 新のプロジェクトの ref がホストに含まれることを求める
  if (!projectRef) throw new Error("--allow-remote には --project-ref <新のプロジェクトの ref> も要る");
  if (!host.includes(projectRef))
    throw new Error(`ホスト（${host}）に ref（${projectRef}）が含まれない：別のプロジェクトでは？`);
}

export function parseArgs(argv: string[]): { command: Command; url: string; allowRemote: boolean } {
  const command = argv[0] as Command;
  const i = argv.indexOf("--url");
  const url = i >= 0 ? argv[i + 1] : undefined;
  if (!COMMANDS.includes(command) || url === undefined) throw new Error(USAGE);
  const allowRemote = argv.includes("--allow-remote");
  const r = argv.indexOf("--project-ref");
  assertTarget(url, allowRemote, r >= 0 ? argv[r + 1] : undefined);
  return { command, url, allowRemote };
}

/** 日本時間の今日（YYYY-MM-DD） */
const todayJst = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo" }).format(new Date());

async function main(argv: string[]): Promise<void> {
  const { command, url } = parseArgs(argv);
  // Supavisor のトランザクションプールを通さない直接の接続で、1 本だけ使う
  const client = postgres(url, { prepare: false, max: 1 });
  try {
    if (command === "prepare") {
      await client.begin((sql) => prepareLegacy(sql));
      console.log("public を legacy に名前を変え、空の public を作った");
    } else if (command === "migrate") {
      await migrate(drizzle(client), { migrationsFolder: "drizzle" });
      console.log("drizzle/ のマイグレーションを流した");
    } else if (command === "check") {
      const report = await drizzle(client, { schema }).transaction((tx) => precheck(tx), { accessMode: "read only" });
      console.log("止めるもの（blocking）");
      console.table(report.blocking);
      console.log("報告だけ（info）");
      console.table(report.info);
    } else {
      const report = await drizzle(client, { schema }).transaction((tx) => runCutover(tx, todayJst()));
      console.log("移行を COMMIT した");
      console.table(report.info);
      console.table(report.counts);
      if (report.inventoryDiffs.length > 0) {
        console.log("在庫の旧との差（数え方が変わるので報告だけ。先頭 20 件）");
        console.table(report.inventoryDiffs);
      }
    }
  } finally {
    await client.end();
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main(process.argv.slice(2)).catch((e: unknown) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  });
}
