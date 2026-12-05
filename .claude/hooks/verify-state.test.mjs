// 責務: verify-state の判定と、作業ツリーの指紋（一時 git repo で確かめる）
// harness: verify-state.test@0.3.1 sha=399a1e7caf3d
import { test, beforeEach, afterEach, describe } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { baseTree, changedFiles, currentTree, decideStop, unverifiedFiles, writeStamp } from "./verify-state.mjs";

const STEPS = ["npm run lint", "npm test"];
const DOC = "\\.md$";

describe("decideStop", () => {
  test("stop_hook_active なら通す（差し戻しは 1 回だけ）", () => {
    assert.deepEqual(decideStop({ stopHookActive: true, changed: ["a.ts"], docOnly: DOC, steps: STEPS }), {
      block: false,
    });
  });
  test("変更がなければ通す", () => {
    assert.deepEqual(decideStop({ stopHookActive: false, changed: [], docOnly: DOC, steps: STEPS }), { block: false });
  });
  test(".md だけの変更なら通す", () => {
    assert.deepEqual(
      decideStop({ stopHookActive: false, changed: ["docs/a.md", "AGENTS.MD"], docOnly: DOC, steps: STEPS }),
      { block: false },
    );
  });
  test("コードの変更があれば差し戻し、検証の手順を理由に書く", () => {
    const r = decideStop({ stopHookActive: false, changed: ["docs/a.md", "src/x.ts"], docOnly: DOC, steps: STEPS });
    assert.equal(r.block, true);
    assert.match(r.reason, /node scripts\/verify\.mjs/);
    assert.match(r.reason, /npm test/);
  });
  test("検証の手順が無ければ差し戻さない", () => {
    assert.deepEqual(decideStop({ stopHookActive: false, changed: ["src/x.ts"], docOnly: DOC, steps: [] }), {
      block: false,
    });
  });
});

describe("作業ツリーの指紋", () => {
  let dir = "";
  // 利用者の global 設定（署名・hooksPath）に左右されないようにし、CRLF の警告は捨てる
  const git = (...args) =>
    execFileSync("git", ["-c", "commit.gpgsign=false", "-c", "core.hooksPath=", ...args], {
      cwd: dir,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "verify-state-"));
    git("init", "-q");
    git("config", "user.email", "t@example.com");
    git("config", "user.name", "t");
    // 本物の repo と同じく記録ファイルは git 管理外
    writeFileSync(join(dir, ".gitignore"), "ignored/\n.claude/.verified\n");
    writeFileSync(join(dir, "a.ts"), "1\n");
    git("add", "-A");
    git("commit", "-qm", "init");
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  test("同じ状態なら同じ値、HEAD と同じなら変更なし", () => {
    const t = currentTree(dir);
    assert.equal(currentTree(dir), t);
    assert.deepEqual(changedFiles(dir, baseTree(dir), t), []);
  });

  test("未追跡ファイルの追加・既存ファイルの変更を拾う", () => {
    writeFileSync(join(dir, "b.ts"), "new\n");
    writeFileSync(join(dir, "a.ts"), "2\n");
    assert.deepEqual(changedFiles(dir, baseTree(dir), currentTree(dir)).sort(), ["a.ts", "b.ts"]);
  });

  test(".gitignore の対象は拾わない", () => {
    const before = currentTree(dir);
    mkdirSync(join(dir, "ignored"));
    writeFileSync(join(dir, "ignored", "x.ts"), "x");
    assert.equal(currentTree(dir), before);
  });

  test("指紋を記録したら、その後の変更だけが差分になる", () => {
    writeFileSync(join(dir, "a.ts"), "2\n");
    writeStamp(dir, currentTree(dir));
    assert.deepEqual(changedFiles(dir, baseTree(dir), currentTree(dir)), []);
    writeFileSync(join(dir, "c.md"), "doc\n");
    assert.deepEqual(changedFiles(dir, baseTree(dir), currentTree(dir)), ["c.md"]);
  });

  test("日本語名のファイルも引用符なしの名前で返す（.md の判定が効く）", () => {
    writeFileSync(join(dir, "仕様.md"), "doc\n");
    const changed = changedFiles(dir, baseTree(dir), currentTree(dir));
    assert.deepEqual(changed, ["仕様.md"]);
    assert.deepEqual(decideStop({ stopHookActive: false, changed, docOnly: DOC, steps: STEPS }), { block: false });
  });

  test("検証の後に pull・commit で HEAD が変わったら、HEAD を基準にする", () => {
    writeFileSync(join(dir, "a.ts"), "2\n");
    writeStamp(dir, currentTree(dir));
    writeFileSync(join(dir, "z.ts"), "pulled\n");
    git("add", "-A");
    git("commit", "-qm", "pulled");
    assert.deepEqual(changedFiles(dir, baseTree(dir), currentTree(dir)), []);
  });

  test("検証の後にコミットしても、検証の時点からある未追跡のファイルは未検証にしない", () => {
    writeFileSync(join(dir, "a.ts"), "2\n");
    writeFileSync(join(dir, "x.sql"), "keep\n");
    writeStamp(dir, currentTree(dir));
    git("add", "a.ts");
    git("commit", "-qm", "a");
    assert.deepEqual(unverifiedFiles(dir, currentTree(dir)), []);
  });

  test("検証とコミットの後に変えたファイルは未検証になる", () => {
    writeFileSync(join(dir, "x.sql"), "keep\n");
    writeStamp(dir, currentTree(dir));
    git("commit", "--allow-empty", "-qm", "e");
    writeFileSync(join(dir, "x.sql"), "changed\n");
    writeFileSync(join(dir, "b.ts"), "new\n");
    assert.deepEqual(unverifiedFiles(dir, currentTree(dir)).sort(), ["b.ts", "x.sql"]);
  });

  test("検証の後に pull で入ったファイルは未検証にしない", () => {
    writeStamp(dir, currentTree(dir));
    writeFileSync(join(dir, "z.ts"), "pulled\n");
    git("add", "-A");
    git("commit", "-qm", "pulled");
    assert.deepEqual(unverifiedFiles(dir, currentTree(dir)), []);
  });

  test("記録が無ければ HEAD からの変更が未検証", () => {
    writeFileSync(join(dir, "b.ts"), "new\n");
    assert.deepEqual(unverifiedFiles(dir, currentTree(dir)), ["b.ts"]);
  });

  test("実の index を変えない", () => {
    writeFileSync(join(dir, "b.ts"), "new\n");
    currentTree(dir);
    assert.equal(git("status", "--porcelain"), "?? b.ts");
  });

  test("設定が無い: harness.json が無ければ verify-gate は差し戻さない", () => {
    writeFileSync(join(dir, "a.ts"), "2\n");
    const gate = fileURLToPath(new URL("./verify-gate.mjs", import.meta.url));
    const r = spawnSync(process.execPath, [gate], {
      input: JSON.stringify({ stop_hook_active: false }),
      env: { ...process.env, CLAUDE_PROJECT_DIR: dir },
      encoding: "utf8",
    });
    assert.equal(r.status, 0);
    assert.equal(r.stdout.trim(), "");
  });

  test("設定があれば verify-gate はコードの変更を差し戻す", () => {
    mkdirSync(join(dir, ".claude"), { recursive: true });
    writeFileSync(join(dir, ".claude", "harness.json"), JSON.stringify({ verify: { steps: STEPS } }));
    writeFileSync(join(dir, "a.ts"), "2\n");
    const gate = fileURLToPath(new URL("./verify-gate.mjs", import.meta.url));
    const r = spawnSync(process.execPath, [gate], {
      input: JSON.stringify({ stop_hook_active: false }),
      env: { ...process.env, CLAUDE_PROJECT_DIR: dir },
      encoding: "utf8",
    });
    assert.equal(JSON.parse(r.stdout).decision, "block");
  });

  test("検証の後にコミットしても、未追跡のファイルが残るだけなら verify-gate は差し戻さない", () => {
    mkdirSync(join(dir, ".claude"), { recursive: true });
    writeFileSync(join(dir, ".claude", "harness.json"), JSON.stringify({ verify: { steps: STEPS } }));
    git("add", "-A");
    git("commit", "-qm", "config");
    writeFileSync(join(dir, "x.sql"), "keep\n");
    writeFileSync(join(dir, "a.ts"), "2\n");
    writeStamp(dir, currentTree(dir));
    git("add", "a.ts");
    git("commit", "-qm", "a");
    const gate = fileURLToPath(new URL("./verify-gate.mjs", import.meta.url));
    const r = spawnSync(process.execPath, [gate], {
      input: JSON.stringify({ stop_hook_active: false }),
      env: { ...process.env, CLAUDE_PROJECT_DIR: dir },
      encoding: "utf8",
    });
    assert.equal(r.stdout.trim(), "");
  });
});

const verifyScript = fileURLToPath(new URL("../../scripts/verify.mjs", import.meta.url));

function projectWithSteps(dir) {
  mkdirSync(join(dir, ".claude"), { recursive: true });
  writeFileSync(join(dir, ".claude", "harness.json"), JSON.stringify({ verify: { steps: ['node -e "0"'] } }));
}

test("コミットの無いリポジトリでも verify が通り、変更を拾う", () => {
  const dir = mkdtempSync(join(tmpdir(), "verify-nocommit-"));
  execFileSync("git", ["init", "-q"], { cwd: dir });
  writeFileSync(join(dir, "a.ts"), "1\n");
  assert.deepEqual(changedFiles(dir, baseTree(dir), currentTree(dir)), ["a.ts"]);
  projectWithSteps(dir);
  const r = spawnSync(process.execPath, [verifyScript], { cwd: dir, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
});

test("git の無いフォルダでも verify の手順は流れる", () => {
  const dir = mkdtempSync(join(tmpdir(), "verify-nogit-"));
  projectWithSteps(dir);
  const r = spawnSync(process.execPath, [verifyScript], { cwd: dir, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
});

test("harness.json が壊れていれば verify-gate は差し戻して知らせる", () => {
  const dir = mkdtempSync(join(tmpdir(), "verify-broken-"));
  execFileSync("git", ["init", "-q"], { cwd: dir });
  mkdirSync(join(dir, ".claude"));
  writeFileSync(join(dir, ".claude", "harness.json"), '{"verify": {"steps": ["x"],}}');
  const gate = fileURLToPath(new URL("./verify-gate.mjs", import.meta.url));
  const r = spawnSync(process.execPath, [gate], {
    input: JSON.stringify({ stop_hook_active: false }),
    env: { ...process.env, CLAUDE_PROJECT_DIR: dir },
    encoding: "utf8",
  });
  const out = JSON.parse(r.stdout);
  assert.equal(out.decision, "block");
  assert.match(out.reason, /harness\.json/);
});

test("harness.json が壊れていれば verify は手順の不足ではなく設定の誤りを伝える", () => {
  const dir = mkdtempSync(join(tmpdir(), "verify-broken-script-"));
  mkdirSync(join(dir, ".claude"));
  // 手で書いたときに起きやすい壊れ方（\\ が \ に潰れた不正なエスケープ）
  writeFileSync(join(dir, ".claude", "harness.json"), String.raw`{"docOnly": "\.md$"}`);
  const r = spawnSync(process.execPath, [verifyScript], { cwd: dir, encoding: "utf8" });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /JSON として読めません/);
});
