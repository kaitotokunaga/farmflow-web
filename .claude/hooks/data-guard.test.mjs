// 責務: data-guard（スキーマを壊す・手元以外の DB を変えるコマンドを止める）の判定と hook の終了コードを確かめる
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { checkDataCommand } from "./data-guard.mjs";

const blocked = (c) => !checkDataCommand(c).ok;

test("drizzle-kit の push・drop と --allow-remote は止める", () => {
  for (const c of [
    "pnpm drizzle-kit push",
    "npx drizzle-kit drop",
    "pnpm exec drizzle-kit push --force",
    "pnpm cutover run --url postgres://x@db.example.com/postgres --allow-remote",
    "tsx src/migration/cli.ts run --allow-remote",
  ])
    assert.ok(blocked(c), c);
});

test("generate・migrate・cutover（手元の DB）は通す", () => {
  for (const c of [
    "pnpm drizzle-kit generate",
    "pnpm db:generate",
    "pnpm db:migrate",
    "pnpm cutover run --url postgres://postgres:pw@127.0.0.1:5433/farm_flow_web_dev",
  ])
    assert.ok(!blocked(c), c);
});

test("止めるときのメッセージ", () => {
  assert.match(checkDataCommand("drizzle-kit push").reason, /`pnpm db:generate` でマイグレーションを作る/);
  assert.match(checkDataCommand("pnpm cutover run --allow-remote").reason, /依頼者が流す（AGENTS.md）/);
});

test("wrangler dev --remote は止め、ローカルの dev は通す", () => {
  assert.ok(blocked("pnpm wrangler dev --remote"));
  assert.ok(blocked("npx wrangler dev -r"));
  assert.ok(blocked("wrangler dev --remote=true --port 8787"));
  assert.ok(!blocked("pnpm wrangler dev"));
  assert.ok(!blocked("pnpm wrangler dev --remote=false"));
  assert.ok(!blocked("pnpm preview"));
});

test("別のコマンドの区切りをまたいで誤検知しない", () => {
  assert.ok(!blocked("wrangler types && pnpm dev --remote"));
  assert.ok(!blocked("pnpm drizzle-kit generate; git push"));
});

test("hook は止めるとき exit 2、入力が壊れていれば通す", () => {
  const run = (input) =>
    spawnSync(process.execPath, [join(import.meta.dirname, "data-guard.mjs")], { input, encoding: "utf8" }).status;
  assert.equal(run(JSON.stringify({ tool_input: { command: "pnpm drizzle-kit push" } })), 2);
  assert.equal(run(JSON.stringify({ tool_input: { command: "pnpm test" } })), 0);
  assert.equal(run("not json"), 0);
});
