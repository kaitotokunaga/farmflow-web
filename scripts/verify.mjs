// 責務: 完了の定義（.claude/harness.json の verify.steps）を順に流し、全部通ったら作業ツリーの指紋を記録する
// harness: verify@0.3.1 sha=8a14a06f85b7
// 指紋は Stop hook（.claude/hooks/verify-gate.mjs）が「検証済みか」を判断するのに使う
import { spawnSync } from "node:child_process";
import { loadConfig } from "../.claude/hooks/config.mjs";
import { currentTree, writeStamp } from "../.claude/hooks/verify-state.mjs";

const cwd = process.cwd();
const { verify, errors } = loadConfig(cwd);
const { steps } = verify;
// 設定が壊れていると手順が既定値（空）になり、原因と違う「手順が無い」に見えるので先に伝える
for (const e of errors) console.error(`✖ ${e}`);
if (errors.length > 0 && steps.length === 0) process.exit(1);
if (steps.length === 0) {
  console.error("✖ 検証の手順の設定が無い：.claude/harness.json の verify.steps に書いてください");
  process.exit(1);
}
// 検証した状態そのものを記録するため、実行前に指紋を取る（実行中に変わったら次の Stop で再検証になる）
// git が無ければ指紋は取れない（門も効かない）ので、手順だけ流す
let tree;
try {
  tree = currentTree(cwd);
} catch {
  console.warn("⚠ git のリポジトリではないため、検証済みの記録は残しません");
}

for (const step of steps) {
  console.log(`\n▶ ${step}`);
  // Windows では npm・pnpm が .cmd なので shell 経由で呼ぶ（手順はプロジェクトの設定ファイルの固定値）
  const r = spawnSync(step, { cwd, stdio: "inherit", shell: true });
  if (r.status !== 0) {
    console.error(`\n✖ ${step} が失敗しました（検証済みにはしません）`);
    process.exit(1);
  }
}
if (tree) writeStamp(cwd, tree);
console.log("\n✔ 検証が通りました");
