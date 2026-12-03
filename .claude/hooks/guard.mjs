// 責務: PreToolUse hook。Bash / PowerShell のコマンドを guard-rules で判定し、NG なら exit 2 で止める
// nextgen: guard@0.1.0 sha=08d54d5f0549
// hook 自体の故障で作業を止めないよう、入力が読めない場合は exit 0（fail-open）
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { loadConfig } from "./config.mjs";
import { checkCommand } from "./guard-rules.mjs";

try {
  const input = JSON.parse(readFileSync(0, "utf8"));
  const command = input?.tool_input?.command;
  if (typeof command === "string") {
    const root = process.env.CLAUDE_PROJECT_DIR ?? process.cwd();
    let branch = "";
    try {
      branch = execFileSync("git", ["branch", "--show-current"], {
        cwd: root,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim();
    } catch {
      // git が使えなければ空文字のまま（commitBranches があればコミットは NG になる）
    }
    const result = checkCommand(command, { branch, guard: loadConfig(root).guard });
    if (!result.ok) {
      process.stderr.write(`[guard] ${result.reason}\n`);
      process.exit(2);
    }
  }
} catch {
  // fail-open
}
process.exit(0);
