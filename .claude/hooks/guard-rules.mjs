// 責務: guard hook の判定ロジック（純粋関数）。プロジェクトごとの値は ctx.guard（.claude/harness.json の guard）で受け取る
// nextgen: guard-rules@0.1.0 sha=be53a7a7082f

const ENV_FILE = /(^|[\\/])\.env(\.(?!example$|sample$)[\w.-]+)?$/i;
const READERS = new Set(["cat", "type", "get-content", "gc", "head", "tail", "less", "more", "bat"]);

/** 引用符の外の `&&` `||` `;` `|` 改行で分割する（メッセージ内の記号で誤分割しない）。 */
function splitSegments(command) {
  const out = [];
  let cur = "";
  let quote = "";
  for (const c of command) {
    if (quote) {
      if (c === quote) quote = "";
      cur += c;
    } else if (c === '"' || c === "'") {
      quote = c;
      cur += c;
    } else if (c === ";" || c === "|" || c === "&" || c === "\n") {
      out.push(cur);
      cur = "";
    } else cur += c;
  }
  out.push(cur);
  return out.map((s) => s.trim()).filter(Boolean);
}

/** 空白区切り。引用符は外して中身を 1 トークンにする。 */
function tokenize(segment) {
  const tokens = [];
  let cur = "";
  let quote = "";
  let has = false;
  for (const c of segment) {
    if (quote) {
      if (c === quote) quote = "";
      else cur += c;
    } else if (c === '"' || c === "'") {
      quote = c;
      has = true;
    } else if (/\s/.test(c)) {
      if (has || cur) tokens.push(cur);
      cur = "";
      has = false;
    } else cur += c;
  }
  if (has || cur) tokens.push(cur);
  return tokens;
}

const ng = (reason) => ({ ok: false, reason });

function commitMessage(args, segment) {
  const i = args.findIndex((t) => /^-[a-zA-Z]*m$/.test(t) || t === "--message");
  if (i < 0 || args[i + 1] === undefined) return null;
  const msg = args[i + 1].replace(/^@/, "").trimStart(); // PowerShell here-string の @ を除く
  if (msg.startsWith("$(")) {
    // heredoc 形式: 本文の最初の非空行を件名とみなす
    const m = /<<-?\s*['"]?\w+['"]?[^\n]*\n\s*([^\n]+)/.exec(segment);
    return m ? m[1].trim() : msg;
  }
  return msg;
}

function checkGit(tokens, segment, ctx) {
  let i = 1;
  while (i < tokens.length && tokens[i].startsWith("-")) i += tokens[i] === "-C" || tokens[i] === "-c" ? 2 : 1;
  const sub = tokens[i];
  const args = tokens.slice(i + 1);
  const has = (re) => args.some((a) => re.test(a));

  if (has(/^--no-verify$/)) return ng("--no-verify は使えません（hook を回避しない）");
  if (sub === "push") {
    const { protectedBranches } = ctx.guard;
    if (has(/^(--force.*|-[a-zA-Z]*f[a-zA-Z]*)$/)) return ng("force push は禁止です");
    const refs = args.filter((a) => !a.startsWith("-"));
    if (refs.some((a) => a.startsWith("+"))) return ng("+ refspec は force push です。禁止です");
    const target = (a) => a.split(":").pop().replace(/^refs[/]heads[/]/, "");
    const onProtected = protectedBranches.includes(ctx.branch) && refs.slice(1).every((a) => a === "HEAD");
    const hit = refs.slice(1).map(target).find((b) => protectedBranches.includes(b));
    if (hit || onProtected) return ng(`${hit ?? ctx.branch} への push は指示があるまで禁止です`);
  }
  if (sub === "reset" && has(/^--hard$/)) return ng("git reset --hard は禁止です");
  if (sub === "clean" && has(/^(-[a-zA-Z]*f[a-zA-Z]*|--force)$/)) return ng("git clean -f は禁止です");
  if (sub === "checkout" && args.includes("--") && args.includes(".")) return ng("git checkout -- . は禁止です");
  if (sub === "restore" && args.includes(".")) return ng("git restore . は禁止です");
  if (sub === "branch" && has(/^-D$/)) return ng("git branch -D は禁止です");
  if (sub === "commit") {
    if (args.some((a) => /^-[a-zA-Z]*n[a-zA-Z]*$/.test(a))) return ng("--no-verify（-n）は使えません");
    const { commitBranches, commitPattern } = ctx.guard;
    if (commitBranches && !commitBranches.includes(ctx.branch))
      return ng(`コミットは ${commitBranches.join(" / ")} で行ってください（現在: ${ctx.branch || "不明"}）`);
    if (commitPattern) {
      const msg = commitMessage(args, segment);
      if (msg === null) return ng("-m で形式どおりのメッセージを付けてください");
      let pattern;
      try {
        pattern = new RegExp(commitPattern);
      } catch {
        return ng(`.claude/harness.json の guard.commitPattern（${commitPattern}）が正規表現として不正です。直すまでコミットできません`);
      }
      if (!pattern.test(msg))
        return ng(`コミットメッセージが .claude/harness.json の guard.commitPattern（${commitPattern}）に合いません`);
    }
  }
  return null;
}

function checkRemove(name, args, removable) {
  const lower = name.toLowerCase();
  const isCmd = ["del", "rmdir", "rd"].includes(lower);
  if (!(lower === "rm" || lower === "remove-item" || lower === "ri" || isCmd)) return null;
  const flags = args.filter((a) => a.startsWith("-") || (isCmd && /^[/][a-z]$/i.test(a)));
  const short = (f, c) => /^-[a-z]{1,3}$/i.test(f) && f.toLowerCase().includes(c); // -rf / -fr 形式
  const recursive = flags.some((f) => /^-r/i.test(f) || f === "--recursive" || short(f, "r") || /^[/]s$/i.test(f)); // -r -rec -Recurse /s
  const force = flags.some((f) => /^-f/i.test(f) || f === "--force" || short(f, "f") || /^[/]q$/i.test(f)); // -f -Force /q
  if (!(recursive && force)) return null;
  const targets = args.filter((a) => !flags.includes(a));
  const bad = targets.filter(
    (t) =>
      !removable.includes(
        t
          .replace(/[\\/]+$/, "")
          .split(/[\\/]/)
          .pop(),
      ),
  );
  return bad.length || !targets.length
    ? ng(`再帰的な強制削除は ${removable.join(" / ")} 以外では禁止です（rm -r か Node の fs を使う）`)
    : null;
}

/**
 * @param {string} command
 * @param {{ branch: string, guard: ReturnType<typeof import("./config.mjs").loadConfig>["guard"] }} ctx
 * @returns {{ ok: true } | { ok: false, reason: string }}
 */
export function checkCommand(command, ctx) {
  for (const segment of splitSegments(command)) {
    const tokens = tokenize(segment);
    while (tokens.length && /^\w+=/.test(tokens[0])) tokens.shift(); // 環境変数の前置
    if (!tokens.length) continue;
    const name = tokens[0];
    const args = tokens.slice(1);

    let r = null;
    if (name === "git") r = checkGit(tokens, segment, ctx);
    else if (name === "npm" && args[0] === "audit" && args.includes("fix") && args.includes("--force"))
      r = ng("npm audit fix --force は禁止です");
    else if (READERS.has(name.toLowerCase()) && args.some((a) => ENV_FILE.test(a)))
      r = ng(".env ファイルの内容は表示できません");
    else r = checkRemove(name, args, ctx.guard.removable);
    if (r) return r;
  }
  return { ok: true };
}
