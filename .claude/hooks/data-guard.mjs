// 責務: PreToolUse hook（プロジェクト独自。harness のひな形ではない）。スキーマを壊す・手元以外の DB を変えるコマンドを exit 2 で止める（ADR 004・009）
// 止めるもの: drizzle-kit の push / drop、--allow-remote を含むコマンド、wrangler dev --remote。generate / migrate は通す
// shortcut: コマンドの文字列で判定するので、引用符の中の文字（コミットメッセージなど）にも反応する。困ったら引用符の中を除く
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const RULES = [
  {
    test: (s) => /\bdrizzle-kit\s+(?:\S+\s+)*?(push|drop)\b/.test(s),
    reason: "`drizzle-kit push`・`drop` は使わない。スキーマの変更は `pnpm db:generate` でマイグレーションを作る（ADR 009）",
  },
  {
    test: (s) => /(?:^|\s)--allow-remote(?=\s|=|$)/.test(s),
    reason: "手元以外の DB への切替・移行は依頼者が流す（AGENTS.md）",
  },
  {
    test: (s) => /\bwrangler\b/.test(s) && /\bdev\b/.test(s) && /(?:^|\s)(?:--remote(?:=true)?|-r)(?=\s|$)/.test(s),
    reason: "wrangler dev --remote は本番データを書き換えるので禁止です（AGENTS.md）。手元の確認は pnpm dev か pnpm preview",
  },
];

/** @param {string} command */
export function checkDataCommand(command) {
  for (const segment of command.split(/&&|\|\||[;|\n]/)) {
    const rule = RULES.find((r) => r.test(segment));
    if (rule) return { ok: false, reason: rule.reason };
  }
  return { ok: true };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  let result = { ok: true };
  try {
    const command = JSON.parse(readFileSync(0, "utf8"))?.tool_input?.command;
    if (typeof command === "string") result = checkDataCommand(command);
  } catch {
    // fail-open: hook の故障で作業を止めない
  }
  if (!result.ok) {
    process.stderr.write(`[data-guard] ${result.reason}\n`);
    process.exit(2);
  }
}
