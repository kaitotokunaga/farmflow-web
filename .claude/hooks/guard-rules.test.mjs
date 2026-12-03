// 責務: guard-rules の代表例。止めるもの・通すものを、設定ありと設定なし（既定値）で確かめる
// nextgen: guard-rules.test@0.1.0 sha=2966b44deb6e
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkCommand } from "./guard-rules.mjs";
import { DEFAULTS } from "./config.mjs";

const STRICT = {
  commitPattern: "^(web|api|all):(feat|fix|refactor|docs|test|chore):.+",
  commitBranches: ["develop"],
  protectedBranches: ["main"],
  removable: ["node_modules", ".next", ".turbo"],
};

const NG = [
  ["git push --force origin develop"],
  ["git push -f"],
  ["git push --force-with-lease"],
  ["git push origin main"],
  ["git reset --hard HEAD~1"],
  ["git clean -fd"],
  ["git checkout -- ."],
  ["git restore ."],
  ["git branch -D x"],
  ['git commit -m "fix: 何か"'],
  ['git commit -m "ios:fix:x"'],
  ['git commit -m "web:update:x"'],
  ['git commit -m "all:docs:x"', "main"],
  ['git commit --no-verify -m "all:docs:x"'],
  ["git commit"],
  ["rm -rf src"],
  ["Remove-Item -Recurse -Force packages"],
  ["npm audit fix --force"],
  ["cat .env.local"],
  ["type .env"],
  ["Get-Content .env.local"],
  ["git add . && git push -f"],
  ["rm --recursive --force src"],
  ["rm -r --force src"],
  ["rm --force -r src"],
  ["rm -Recurse -Force src"],
  ["rm -Force -Recurse src"],
  ['git commit -n -m "all:docs:x"'],
  ['git commit -nm "all:docs:x"'],
  ["Remove-Item -rec -Force src"],
  ["del /s /q src"],
  ["rmdir /s /q src"],
  ["rd /s /q src"],
  ["git push origin +develop"],
  ["git push origin HEAD", "main"],
  ["git push", "main"],
];
const OK = [
  ['git commit -m "api:fix:二重登録を防ぐ"'],
  ["rm -rf node_modules"],
  ["rm -rf apps/web/.next"],
  ["Remove-Item -Recurse -Force .turbo"],
  ["pnpm test"],
  ["git status"],
  ["cat README.md"],
  ["cat .env.example"],
  ["rm -r src/old"],
  ["GIT_INDEX_FILE=/tmp/i git add -A"],
  ['git commit -m "all:chore:a && b; c"'],
  ["git commit -m @'\nweb:feat:x\n\nbody\n'@"],
  ["rm -Force a.txt"],
  ["rm --recursive --force node_modules"],
  ["rd /s /q node_modules"],
  ["git push origin HEAD"],
  ["git commit -m \"$(cat <<'EOF'\nweb:feat:x\n\nbody\nEOF\n)\""],
];

for (const [cmd, branch = "develop"] of NG) {
  test(`止める: ${cmd}（${branch}）`, () => {
    assert.equal(checkCommand(cmd, { branch, guard: STRICT }).ok, false);
  });
}
for (const [cmd] of OK) {
  test(`通す: ${cmd}`, () => {
    assert.deepEqual(checkCommand(cmd, { branch: "develop", guard: STRICT }), { ok: true });
  });
}

test("commitPattern が null ならコミット形式を見ない", () => {
  assert.deepEqual(checkCommand('git commit -m "なんでも"', { branch: "main", guard: DEFAULTS.guard }), { ok: true });
  assert.deepEqual(checkCommand("git commit", { branch: "main", guard: DEFAULTS.guard }), { ok: true });
});

test("commitPattern が null でも --no-verify は止める", () => {
  assert.equal(checkCommand('git commit -n -m "x"', { branch: "main", guard: DEFAULTS.guard }).ok, false);
});

test("protectedBranches に無いブランチへの push は通す", () => {
  assert.deepEqual(checkCommand("git push origin feature/x", { branch: "feature/x", guard: DEFAULTS.guard }), {
    ok: true,
  });
});

test("既定値では node_modules 以外の再帰的な強制削除を止める", () => {
  assert.equal(checkCommand("rm -rf .next", { branch: "x", guard: DEFAULTS.guard }).ok, false);
  assert.deepEqual(checkCommand("rm -rf node_modules", { branch: "x", guard: DEFAULTS.guard }), { ok: true });
});

test("コミット形式の違反は設定の形を理由に書く", () => {
  const r = checkCommand('git commit -m "x"', { branch: "develop", guard: STRICT });
  assert.match(r.reason, /harness\.json/);
});

test("commitPattern が不正な正規表現ならコミットを止め、続くコマンドも検査する", () => {
  const guard = { ...STRICT, commitBranches: null, commitPattern: "([a-z" };
  const r = checkCommand('git commit -m "x"', { branch: "develop", guard });
  assert.equal(r.ok, false);
  assert.match(r.reason, /commitPattern/);
  assert.equal(checkCommand("git status && git push --force origin main", { branch: "develop", guard }).ok, false);
});
