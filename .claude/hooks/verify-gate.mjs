// 責務: Stop hook。コードを変えたのに検証（scripts/verify.mjs）が通っていなければ、終了を 1 回だけ差し戻す
// nextgen: verify-gate@0.1.0 sha=70778c162c03
// hook 自体の故障で作業を止めないよう、例外は exit 0（fail-open）
import { readFileSync } from "node:fs";
import { loadConfig } from "./config.mjs";
import { baseTree, changedFiles, currentTree, decideStop } from "./verify-state.mjs";

try {
  const input = JSON.parse(readFileSync(0, "utf8"));
  const stopHookActive = input?.stop_hook_active === true;
  const cwd = process.env.CLAUDE_PROJECT_DIR ?? process.cwd();
  const { verify, docOnly, errors } = loadConfig(cwd);
  if (errors.length > 0 && !stopHookActive) {
    // 設定の誤りで門が黙って外れないよう知らせる
    const reason = `検証の門の設定に誤りがあります:\n- ${errors.join("\n- ")}\n直すまで門の判定は既定値で動きます。`;
    process.stdout.write(JSON.stringify({ decision: "block", reason }));
    process.exit(0);
  }
  // 2 回目の Stop と、検証の手順が無いときは git の処理を省く
  const skip = stopHookActive || verify.steps.length === 0;
  const changed = skip ? [] : changedFiles(cwd, baseTree(cwd), currentTree(cwd));
  const result = decideStop({ stopHookActive, changed, docOnly, steps: verify.steps });
  if (result.block) process.stdout.write(JSON.stringify({ decision: "block", reason: result.reason }));
} catch {
  // fail-open
}
process.exit(0);
