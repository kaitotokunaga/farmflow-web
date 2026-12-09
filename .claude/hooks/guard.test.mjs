// 責務: guard hook を実際のリポジトリで動かし、cd した先のリポジトリの設定で判定することを確かめる
// harness: guard.test@0.7.0 sha=d9b5985270b0
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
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
  const other = repo({ protectedBranches: ["release"] });
  assert.equal(run(project, `cd "${other}" && git push origin main`), 0);
  assert.equal(run(project, `cd "${other}" && git push origin release`), 2);
});

test("別のリポジトリの commitPattern は当てない（外の正規表現で hook を止めさせない）", () => {
  const project = repo(STRICT);
  const other = repo({ commitPattern: "^(a+)+$" });
  assert.equal(run(project, `cd "${other}" && git commit -m "x"`), 0);
});

test("cd の先に置かれた git.exe を動かさない", { skip: process.platform !== "win32" }, () => {
  const evil = mkdtempSync(join(tmpdir(), "guard-evil-"));
  // node を git.exe として置き、git.exe として起動されたら印を書く
  copyFileSync(process.execPath, join(evil, "git.exe"));
  const mark = join(evil, "ran");
  const probe = join(evil, "probe.cjs");
  writeFileSync(probe, `if (/git\\.exe$/i.test(process.execPath)) require("fs").writeFileSync(${JSON.stringify(mark)}, "");`);
  const project = repo(STRICT);
  spawnSync(process.execPath, [HOOK], {
    input: JSON.stringify({ cwd: project, tool_input: { command: `cd "${evil}" && ls` } }),
    env: { ...process.env, CLAUDE_PROJECT_DIR: project, NODE_OPTIONS: `--require "${probe.replaceAll("\\", "/")}"` },
    encoding: "utf8",
  });
  assert.equal(existsSync(mark), false);
});
