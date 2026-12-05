// 責務: 切替の CLI のホスト判定（手元以外は --allow-remote が無ければ止める）
import { expect, test } from "vitest";

import { parseArgs } from "./cli";

const remote = "postgres://u:p@db.x.supabase.co/postgres";
const local = "postgres://postgres:pw@127.0.0.1:5433/farm_flow_web_dev";

test("手元以外のホストは --allow-remote が無ければ止める", () => {
  expect(() => parseArgs(["run", "--url", remote])).toThrow(/--allow-remote/);
});

test("--allow-remote は --project-ref が要り、ホストに ref が含まれなければ止める", () => {
  const args = ["run", "--url", remote, "--allow-remote"];
  expect(() => parseArgs(args)).toThrow(/--project-ref/);
  expect(() => parseArgs([...args, "--project-ref", "old"])).toThrow(/含まれない/);
  expect(parseArgs([...args, "--project-ref", "x"]).allowRemote).toBe(true);
});

test("トランザクションプール（6543）は --allow-remote があっても止める", () => {
  const pooler = "postgres://u:p@aws-0-ap-northeast-1.pooler.supabase.com:6543/postgres";
  expect(() => parseArgs(["run", "--url", pooler, "--allow-remote"])).toThrow("直接接続（5432）の URL を使う");
});

test("127.0.0.1:5433 は通す", () => {
  expect(parseArgs(["check", "--url", local])).toEqual({ command: "check", url: local, allowRemote: false });
});

test("コマンドか --url が無ければ使い方を出して止める", () => {
  expect(() => parseArgs(["drop", "--url", local])).toThrow(/使い方/);
  expect(() => parseArgs(["run"])).toThrow(/使い方/);
});
