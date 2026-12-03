// 責務: .claude/harness.json の読み込みと既定値を確かめる
// nextgen: config.test@0.1.0 sha=b406bbd2e4e7
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULTS, loadConfig } from "./config.mjs";

function project(json) {
  const dir = mkdtempSync(join(tmpdir(), "harness-config-"));
  if (json !== undefined) {
    mkdirSync(join(dir, ".claude"));
    writeFileSync(join(dir, ".claude", "harness.json"), json);
  }
  return dir;
}

test("harness.json が無ければ既定値", () => {
  assert.deepEqual(loadConfig(project()), DEFAULTS);
});

test("harness.json が壊れていれば既定値", () => {
  // 誤りの知らせ（errors）以外は既定値と同じ
  assert.deepEqual({ ...loadConfig(project("{oops")), errors: [] }, DEFAULTS);
});

test("既定値は検証の手順なし・整形なし・コミット形式の検査なし", () => {
  assert.deepEqual(DEFAULTS.verify.steps, []);
  assert.equal(DEFAULTS.format, null);
  assert.equal(DEFAULTS.guard.commitPattern, null);
  assert.deepEqual(DEFAULTS.guard.protectedBranches, ["main"]);
});

test("書かれた項目だけ上書きし、残りは既定値", () => {
  const c = loadConfig(project(JSON.stringify({ verify: { steps: ["npm test"] }, guard: { commitPattern: "^x:" } })));
  assert.deepEqual(c.verify.steps, ["npm test"]);
  assert.equal(c.guard.commitPattern, "^x:");
  assert.deepEqual(c.guard.protectedBranches, ["main"]);
  assert.equal(c.docOnly, DEFAULTS.docOnly);
});

test("型が違う項目は既定値に戻す", () => {
  const c = loadConfig(project(JSON.stringify({ verify: { steps: "npm test" }, docOnly: 1, format: { args: [] } })));
  assert.deepEqual(c.verify.steps, []);
  assert.equal(c.docOnly, DEFAULTS.docOnly);
  assert.equal(c.format, null);
});

test("壊れた harness.json は errors に知らせる", () => {
  const c = loadConfig(project("{oops"));
  assert.equal(c.errors.length, 1);
  assert.match(c.errors[0], /harness\.json/);
});

test("不正な docOnly の正規表現は既定値に戻し、errors に知らせる", () => {
  const c = loadConfig(project(JSON.stringify({ docOnly: "(\.md$" })));
  assert.equal(c.docOnly, DEFAULTS.docOnly);
  assert.match(c.errors.join(), /docOnly/);
});

test("harness.json が無いのは誤りではない", () => {
  assert.deepEqual(loadConfig(project()).errors, []);
});
