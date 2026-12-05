// 責務: guard hook を実際のリポジトリで動かし、cd した先のリポジトリの設定で判定することを確かめる
// nextgen: guard.test@0.1.3 sha=429db3f70cc5
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const HOOK = join(import.meta.dirname, "guard.mjs");
const STRICT = { commitPattern: "^all:.+", protectedBranches: ["main"] };

function repo(guard) {
  const dir = mkdtempSync(join(tmpdir(), "guard-"));
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: dir });
  if (guard) {
    mkdirSync(join(dir, ".claude"));
    writeFileSync(join(dir, ".claude", "harness.json"), JSON.stringify({ guard }));
  }
  return dir;
}

/** hook を流して終了コードを返す（0 = 通す、2 = 止める） */
function run(project, command, cwd = project) {
  const r = spawnSync(process.execPath, [HOOK], {
    input: JSON.stringify({ cwd, tool_input: { command } }),
    env: { ...process.env, CLAUDE_PROJECT_DIR: project },
    encoding: "utf8",
  });
  return r.status;
}

test("自分のプロジェクトでは harness.json の形式で止める", () => {
  assert.equal(run(repo(STRICT), 'git commit -m "feat: x"'), 2);
});

test("harness.json の無い別のリポジトリでは、形式と保護ブランチを当てない", () => {
  const project = repo(STRICT);
  const other = repo();
  assert.equal(run(project, `cd "${other}" && git commit -m "feat: x"`), 0);
  assert.equal(run(project, `cd "${other}" && git push -u origin main`), 0);
  assert.equal(run(project, `cd "${other}" && git reset --hard`), 2);
});

test("セッションの cwd が別のリポジトリなら、そちらの設定で判定する", () => {
  assert.equal(run(repo(STRICT), 'git commit -m "feat: x"', repo()), 0);
});

test("別のリポジトリに harness.json があれば、その設定で判定する", () => {
  const project = repo(STRICT);
  const other = repo({ commitPattern: "^feat: .+" });
  assert.equal(run(project, `cd "${other}" && git commit -m "feat: x"`), 0);
  assert.equal(run(project, `cd "${other}" && git commit -m "x"`), 2);
});
