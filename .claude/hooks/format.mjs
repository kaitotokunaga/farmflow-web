// 責務: PostToolUse hook。エージェントが編集したファイルを .claude/harness.json の format で整形する
// nextgen: format@0.1.0 sha=3c7540c53d04
// 整形の失敗で作業を止めないよう常に exit 0。shell を介さず直接呼ぶ（パスの空白・注入対策、Windows の .cmd 問題回避）
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { loadConfig } from "./config.mjs";

const root = process.env.CLAUDE_PROJECT_DIR ?? process.cwd();

try {
  const { format } = loadConfig(root);
  const file = JSON.parse(readFileSync(0, "utf8"))?.tool_input?.file_path;
  // repo の外のファイル（scratchpad など）には、この repo の設定をかけない
  const rel = typeof file === "string" ? relative(root, resolve(root, file)) : "..";
  // 別ドライブだと relative は絶対パスを返す
  const inside = !rel.startsWith("..") && !isAbsolute(rel);
  if (format && inside) {
    // JS のスクリプト（例: node_modules/prettier/bin/prettier.cjs）は node で、それ以外は実行ファイルとして呼ぶ
    const isScript = /\.[cm]?js$/.test(format.command);
    const [cmd, args] = isScript
      ? [process.execPath, [join(root, format.command), ...format.args, file]]
      : [format.command, [...format.args, file]];
    execFileSync(cmd, args, { cwd: root, stdio: "ignore" });
  }
} catch {
  // fail-open
}
process.exit(0);
