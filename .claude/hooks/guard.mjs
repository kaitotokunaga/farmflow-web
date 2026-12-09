// 責務: PreToolUse hook。Bash / PowerShell のコマンドを guard-rules で判定し、NG なら exit 2 で止める
// harness: guard@0.7.0 sha=26c60aa9175d
// hook 自体の故障で作業を止めないよう、入力が読めない場合は exit 0（fail-open）
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULTS, loadConfig } from "./config.mjs";
import { checkCommand } from "./guard-rules.mjs";

// harness.json の無い別のリポジトリには、このプロジェクトの決まり（形式・保護ブランチ）を当てない
const OUTSIDE = { ...DEFAULTS.guard, protectedBranches: [] };

/**
 * git の出力。git が使えない・リポジトリの外なら null。
 * Windows は実行ファイルを cwd から先に探すので、cd の先（他人のリポジトリ）を cwd にせず -C で渡す
 */
function git(args, dir) {
  try {
    return execFileSync("git", ["-C", dir, ...args], {
      cwd: import.meta.dirname,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return null;
  }
}

try {
  const input = JSON.parse(readFileSync(0, "utf8"));
  const command = input?.tool_input?.command;
  if (typeof command === "string") {
    const root = process.env.CLAUDE_PROJECT_DIR ?? process.cwd();
    const rootTop = git(["rev-parse", "--show-toplevel"], root);
    /** dir があるリポジトリの branch と guard */
    const at = (dir) => {
      const top = existsSync(dir) ? git(["rev-parse", "--show-toplevel"], dir) : null;
      // 自分のプロジェクトの中（またはリポジトリが分からない）なら自分の設定。branch が空なら commitBranches でコミットは NG
      if (top === null || top === rootTop)
        return { branch: git(["branch", "--show-current"], root) ?? "", guard: loadConfig(root).guard };
      // commitPattern は外のリポジトリが書いた正規表現。壊滅的なバックトラックで hook を止められるので当てない
      const guard = existsSync(join(top, ".claude", "harness.json")) ? { ...loadConfig(top).guard, commitPattern: null } : OUTSIDE;
      return { branch: git(["branch", "--show-current"], top) ?? "", guard };
    };
    const cwd = typeof input.cwd === "string" ? input.cwd : root;
    const result = checkCommand(command, { ...at(cwd), cwd, at });
    if (!result.ok) {
      process.stderr.write(`[guard] ${result.reason}\n`);
      process.exit(2);
    }
  }
} catch {
  // fail-open
}
process.exit(0);
