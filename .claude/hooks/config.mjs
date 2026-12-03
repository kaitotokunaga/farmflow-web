// 責務: .claude/harness.json（門の hook のプロジェクトごとの値）を読み、無い・壊れている項目は既定値にする
// nextgen: config@0.1.0 sha=888f13a62da4
import { readFileSync } from "node:fs";
import { join } from "node:path";

export const DEFAULTS = Object.freeze({
  verify: { steps: [] },
  format: null,
  docOnly: "\\.md$",
  guard: { commitPattern: null, commitBranches: null, protectedBranches: ["main"], removable: ["node_modules"] },
  milestone: { commits: 20 },
  // 設定の誤り。門が黙って外れないよう、verify-gate が知らせる
  errors: [],
});

const isStrings = (v) => Array.isArray(v) && v.every((s) => typeof s === "string");
const pick = (value, ok, fallback) => (ok(value) ? value : fallback);
const isRegex = (v) => {
  try {
    new RegExp(v);
    return true;
  } catch {
    return false;
  }
};

/** @param {string} projectDir */
export function loadConfig(projectDir) {
  const errors = [];
  let raw = {};
  let text;
  try {
    text = readFileSync(join(projectDir, ".claude", "harness.json"), "utf8");
  } catch {
    // 無いときは既定値で動く（誤りではない）
  }
  if (text !== undefined) {
    try {
      raw = JSON.parse(text) ?? {};
    } catch {
      errors.push(".claude/harness.json を JSON として読めません（末尾のカンマなど）。既定値で動いています");
    }
  }
  if (typeof raw.docOnly === "string" && !isRegex(raw.docOnly))
    errors.push(`.claude/harness.json の docOnly（${raw.docOnly}）が正規表現として不正です`);

  const g = raw.guard ?? {};
  const d = DEFAULTS.guard;
  const f = raw.format;
  return {
    verify: { steps: pick(raw.verify?.steps, isStrings, DEFAULTS.verify.steps) },
    format: f && typeof f.command === "string" && isStrings(f.args ?? []) ? { command: f.command, args: f.args ?? [] } : null,
    docOnly: pick(raw.docOnly, (v) => typeof v === "string" && isRegex(v), DEFAULTS.docOnly),
    guard: {
      // 不正な正規表現もそのまま渡し、guard-rules がコミットを止める（形式を検査できないため）
      commitPattern: pick(g.commitPattern, (v) => typeof v === "string" || v === null, d.commitPattern),
      commitBranches: pick(g.commitBranches, (v) => v === null || isStrings(v), d.commitBranches),
      protectedBranches: pick(g.protectedBranches, isStrings, d.protectedBranches),
      removable: pick(g.removable, isStrings, d.removable),
    },
    milestone: { commits: pick(raw.milestone?.commits, (v) => Number.isInteger(v) && v > 0, DEFAULTS.milestone.commits) },
    errors,
  };
}
