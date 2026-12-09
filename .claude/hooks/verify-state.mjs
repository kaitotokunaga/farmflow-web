// 責務: 検証の門の状態。作業ツリーの指紋（tree ハッシュ）と、Stop で差し戻すかの判定
// harness: verify-state@0.7.0 sha=a04264975abd
// scripts/verify.mjs が通ったときの指紋を記録し、Stop hook（verify-gate.mjs）が今の指紋と比べる
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const STAMP = ".claude/.verified";

// Windows は実行ファイルを cwd から先に探すので、プロジェクトを cwd にせず -C で渡す
const git = (cwd, args, env) =>
  execFileSync("git", ["-C", resolve(cwd), ...args], {
    cwd: import.meta.dirname,
    encoding: "utf8",
    env: { ...process.env, ...env },
    stdio: ["ignore", "pipe", "ignore"],
  }).trim();

/**
 * docOnly（正規表現の文字列）に合うファイルだけの変更では検証を求めない
 * @param {{ stopHookActive: boolean, changed: string[], docOnly: string, steps: string[] }} input
 */
export function decideStop({ stopHookActive, changed, docOnly, steps }) {
  const doc = new RegExp(docOnly, "i");
  if (stopHookActive || steps.length === 0 || !changed.some((f) => !doc.test(f))) return { block: false };
  return {
    block: true,
    reason:
      `コードの変更がまだ検証されていません。\`node scripts/verify.mjs\`（${steps.join("・")}）を実行し、通してから終えてください。` +
      "ユーザーへの質問などで作業途中のまま止める場合は、その旨を書いて終えてかまいません。",
  };
}

/** 作業ツリー全体（未追跡を含み、.gitignore 対象と記録ファイルを除く）の tree ハッシュ。実の index は変えない */
export function currentTree(cwd) {
  const tmp = mkdtempSync(join(tmpdir(), "verify-index-"));
  try {
    const index = join(tmp, "index");
    const real = resolve(cwd, git(cwd, ["rev-parse", "--git-path", "index"]));
    // 実の index を写すと、変わっていないファイルの再ハッシュを省ける
    if (existsSync(real)) copyFileSync(real, index);
    const env = { GIT_INDEX_FILE: index };
    git(cwd, ["add", "-A"], env);
    git(cwd, ["rm", "--cached", "-q", "--ignore-unmatch", STAMP], env);
    return git(cwd, ["write-tree"], env);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

// git の空の tree。コミットがまだ無いリポジトリの基準にする
const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

// コミットが無いときは "-"（記録と比べるだけなので、実在のハッシュと重ならない値なら何でもよい）
const head = (cwd) => {
  try {
    return git(cwd, ["rev-parse", "--verify", "HEAD"]);
  } catch {
    return "-";
  }
};

/**
 * 最後に検証が通ったときの指紋。記録が無い、または記録後に HEAD が変わった（pull・commit・checkout）なら HEAD の tree。
 * HEAD を基準にすると、検証せずにコミットした変更は門を抜ける。そこは git commit の承認（ask）と CI に任せる
 */
export function baseTree(cwd) {
  const stamp = join(cwd, STAMP);
  if (existsSync(stamp)) {
    const [tree, stampedHead] = readFileSync(stamp, "utf8").trim().split(/\s+/);
    if (stampedHead === head(cwd)) return tree;
  }
  return head(cwd) === "-" ? EMPTY_TREE : git(cwd, ["rev-parse", "HEAD^{tree}"]);
}

export function changedFiles(cwd, base, tree) {
  // 日本語のパスが "\344..." と引用符付きで出ないよう quotePath を切り、区切りは NUL にする
  const out = git(cwd, ["-c", "core.quotePath=false", "diff", "--name-only", "-z", base, tree]);
  return out.split("\0").filter((f) => f !== "");
}

const headTree = (cwd) => (head(cwd) === "-" ? EMPTY_TREE : git(cwd, ["rev-parse", "HEAD^{tree}"]));

/**
 * 検証が通った後に変わったファイル（verify-gate が使う）。
 * 記録の後に HEAD が変わったら、「記録の時点から変わった」かつ「HEAD から変わった（コミットされていない）」ものだけ。
 * HEAD だけを基準にすると、検証の時点から置いてある未追跡のファイルが、コミットのたびに未検証に数えられるため
 */
export function unverifiedFiles(cwd, tree) {
  const stamp = join(cwd, STAMP);
  if (!existsSync(stamp)) return changedFiles(cwd, headTree(cwd), tree);
  const [stampedTree, stampedHead] = readFileSync(stamp, "utf8").trim().split(/\s+/);
  let sinceStamp;
  try {
    sinceStamp = changedFiles(cwd, stampedTree, tree);
  } catch {
    // 記録の tree が gc で消えたなど。HEAD を基準にする
    return changedFiles(cwd, headTree(cwd), tree);
  }
  if (stampedHead === head(cwd)) return sinceStamp;
  const sinceHead = new Set(changedFiles(cwd, headTree(cwd), tree));
  return sinceStamp.filter((f) => sinceHead.has(f));
}

export function writeStamp(cwd, tree) {
  const stamp = join(cwd, STAMP);
  mkdirSync(dirname(stamp), { recursive: true });
  writeFileSync(stamp, `${tree} ${head(cwd)}\n`);
}
