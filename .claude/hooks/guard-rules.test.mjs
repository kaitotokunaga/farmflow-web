// 責務: guard-rules の代表例。止めるもの・通すものを、設定ありと設定なし（既定値）で確かめる
// harness: guard-rules.test@0.7.0 sha=37c761c77944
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
  // コマンド名をパスや .exe で書いても、ラッパーを前に付けても判定する
  ["git.exe push --force origin develop"],
  ["/usr/bin/git push -f"],
  ['"C:\\Program Files\\Git\\cmd\\GIT.EXE" reset --hard'],
  ["env git push -f"],
  ["env -i FOO=1 git reset --hard"],
  ["command git push -f"],
  ["sudo -u root git reset --hard"],
  ["nohup git push --force"],
  ["time git reset --hard"],
  ["exec git clean -fd"],
  // シェルに渡した文字列の中も判定する。読めなければ止める
  ["bash -c 'git push -f'"],
  ['sh -lc "git reset --hard"'],
  ['zsh -c "cd x && git clean -fd"'],
  ['pwsh -Command "git push -f"'],
  ["powershell -c 'git reset --hard'"],
  ["cmd /c git push -f"],
  ['cmd.exe /C "git reset --hard"'],
  ["bash -c"],
  ["pwsh -EncodedCommand ZwBpAHQA"],
  ["git push --mirror"],
  ["git push --mirror origin"],
  // 読む道具を問わず .env を引数に取るものは止める
  ["grep . .env"],
  ["sed -n 1p .env.local"],
  ["cp .env x"],
  ["Select-String -Path .env -Pattern x"],
  ["findstr x .env"],
  ["bash -c 'cat .env'"],
  ["cat < .env"],
  ["cat <.env"],
  ["grep --file=.env x"],
  ["Get-Content -Path:.env"],
  ["cp .env.local .env"],
  ["Copy-Item -Path .env -Destination x"],
  ["mv .env .env.bak"],
  // コンテナに渡すと env で表示できる。つないだ形・引数の順番を入れ替えた形も止める
  ["docker run --env-file .env alpine env"],
  ["docker compose --env-file=.env up"],
  ["Copy-Item -Destination x -Path .env"],
  ["cat 2<.env"],
  ["grep -f.env x"],
  ["cp .env.example .env x"],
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
  ["git.exe status"],
  ["env"],
  ["command -v git"],
  ["time npm test"],
  ["bash -c 'git status'"],
  ["cmd /c npm test"],
  [`pwsh -Command "git commit -m 'web:feat:x y'"`],
  ["grep x .env.example"],
  // 見本から .env を作る・書き込むだけなら中身は出ないので通す
  ["cp .env.example .env"],
  ["copy .env.example .env"],
  ["Copy-Item .env.example .env"],
  ["Copy-Item .env.example -Destination .env"],
  ["mv .env.sample .env"],
  ["echo X >> .env"],
  ["echo X > .env"],
  ["echo X >.env"],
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

// 別のリポジトリへ cd・git -C したら、そのリポジトリの設定で判定する（ctx.at が dir → { branch, guard } を返す）
const OUTSIDE = { commitPattern: null, commitBranches: null, protectedBranches: [], removable: ["node_modules"] };
const elsewhere = (seen = []) => ({
  branch: "develop",
  guard: STRICT,
  cwd: "C:\\work\\app",
  at: (dir) => {
    seen.push(dir);
    return { branch: "main", guard: OUTSIDE };
  },
});

test("cd した先のリポジトリの設定でコミットと push を判定する", () => {
  assert.deepEqual(checkCommand('cd C:/work/other && git commit -m "feat: x"', elsewhere()), { ok: true });
  assert.deepEqual(checkCommand("cd C:/work/other && git push -u origin main", elsewhere()), { ok: true });
});

test("cd しなければ自分のプロジェクトの設定で判定する", () => {
  assert.equal(checkCommand('git commit -m "feat: x"', elsewhere()).ok, false);
});

test("git -C の先のリポジトリの設定で判定する", () => {
  assert.deepEqual(checkCommand("git -C ../other push origin main", elsewhere()), { ok: true });
});

test("別のリポジトリでも危険なコマンドは止める", () => {
  assert.equal(checkCommand("cd C:/work/other && git reset --hard", elsewhere()).ok, false);
  assert.equal(checkCommand("cd C:/work/other && git push --force", elsewhere()).ok, false);
});

test("cd の先は今のフォルダから解決し、bash の /c/ 形式も読む", () => {
  const seen = [];
  checkCommand("cd ../other && git status", elsewhere(seen));
  checkCommand("cd /c/work/x && git status", elsewhere(seen));
  checkCommand('Set-Location -Path "C:\\work\\y"; git status', elsewhere(seen));
  assert.deepEqual(seen, ["C:\\work\\other", "C:\\work\\x", "C:\\work\\y"]);
});

test("別のリポジトリの設定で、消してよいフォルダは広がらない", () => {
  const loose = { ...elsewhere(), at: () => ({ branch: "x", guard: { ...OUTSIDE, removable: ["src"] } }) };
  assert.equal(checkCommand("cd C:/work/other && rm -rf ../app/src", loose).ok, false);
});

test("popd・サブシェルの後は自分のプロジェクトの設定に戻す", () => {
  assert.equal(checkCommand("pushd C:/work/other && popd && git push origin main", elsewhere()).ok, false);
  assert.equal(checkCommand("Push-Location C:/work/other; Pop-Location; git push origin main", elsewhere()).ok, false);
  assert.equal(checkCommand("(cd C:/work/other) && git push origin main", elsewhere()).ok, false);
});

test("--git-dir・--work-tree・GIT_DIR があれば自分のプロジェクトの設定で判定する", () => {
  assert.equal(checkCommand("cd C:/work/other && git --git-dir=C:/work/app/.git push origin main", elsewhere()).ok, false);
  assert.equal(checkCommand("cd C:/work/other && GIT_DIR=C:/work/app/.git git push origin main", elsewhere()).ok, false);
  assert.equal(checkCommand("cd C:/work/other && git --work-tree C:/work/app push origin main", elsewhere()).ok, false);
});

test("GIT_DIR・GIT_WORK_TREE・core.worktree がコマンドのどこかにあれば自分のプロジェクトの設定で判定する", () => {
  assert.equal(checkCommand("cd C:/work/other && export GIT_DIR=C:/work/app/.git && git push origin main", elsewhere()).ok, false);
  assert.equal(checkCommand('cd C:/work/other; $env:GIT_WORK_TREE="C:/work/app"; git push origin main', elsewhere()).ok, false);
  assert.equal(checkCommand("cd C:/work/other && git -c core.worktree=C:/work/app push origin main", elsewhere()).ok, false);
});

test("git -C が複数あれば順に解決する", () => {
  const seen = [];
  checkCommand("git -C C:/work -C other status", elsewhere(seen));
  assert.deepEqual(seen, ["C:\\work\\other"]);
});

test("解決できない cd（変数など）は自分のプロジェクトの設定のまま", () => {
  assert.equal(checkCommand('cd $REPO && git commit -m "feat: x"', elsewhere()).ok, false);
});
