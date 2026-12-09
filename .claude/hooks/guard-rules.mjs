// 責務: guard hook の判定ロジック（純粋関数）。プロジェクトごとの値は ctx.guard（.claude/harness.json の guard）で受け取る
// harness: guard-rules@0.7.0 sha=6ef60acd16f1
import { posix, win32 } from "node:path";

const CD = new Set(["cd", "chdir", "pushd", "set-location", "sl"]);
const DRIVE = /^[a-z]:/i;

/**
 * cd・git -C の先を base から解決する。変数・~ を含むものや、base が無いのに相対のものは null。
 * @param {string | undefined} base
 * @param {string | undefined} arg
 */
export function resolveDir(base, arg) {
  if (!arg || /[$%~`]/.test(arg)) return null;
  const windows = DRIVE.test(base ?? "") || DRIVE.test(arg);
  // Git Bash の /c/Users/... を C:\Users\... に読み替える（Windows のときだけ）
  const msys = windows && /^\/([a-z])(\/|$)/i.exec(arg);
  const target = msys ? `${msys[1].toUpperCase()}:\\${arg.slice(3)}` : arg;
  const p = windows ? win32 : posix;
  if (!p.isAbsolute(target) && !base) return null;
  return base ? p.resolve(base, target) : p.resolve(target);
}

// 単語の末尾で見る（-f.env・2<.env・--file=.env・-Path:.env のようにつないだ形も拾う）。見本の .env.example・.env.sample は除く
const ENV_FILE = /\.env(\.(?!example$|sample$)[\w.-]+)?$/i;
const EXAMPLE = /\.env\.(example|sample)$/i;
const COPIERS = new Set(["cp", "copy", "copy-item", "cpi", "mv", "move", "move-item", "mi"]);

/**
 * .env の中身を読む（表示しうる）引数があるか。止めたいのは読むことなので、
 * 書き込みのリダイレクト先と、見本を .env にコピーするだけの形は除く。
 * shortcut: シェルの書き方を文字列で読むので、パイプでシェルに渡す・知らない前置きのコマンドなどは抜けうる。
 * これはうっかりを防ぐもので、本当の守りは Claude Code の権限の確認
 * @param {string} name commandName でそろえた名前
 * @param {string[]} args
 */
export function readsEnvFile(name, args) {
  const reads = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (/^[\d&]?>>?\|?$/.test(a)) i++; // > .env・>> .env の書き込み先
    else if (/^[\d&]?>/.test(a)) continue; // >.env とつないだ書き込み先
    else reads.push(a);
  }
  if (!reads.some((f) => ENV_FILE.test(f))) return false;
  // cp .env.example .env だけは作るだけなので通す。形を絞り、それ以外は止める側に倒す
  const plain = reads.filter((a) => !/^-destination$/i.test(a));
  return !(COPIERS.has(name) && plain.length === 2 && EXAMPLE.test(plain[0]) && !plain[1].startsWith("-") && ENV_FILE.test(plain[1]));
}

/** コマンド名をパス・拡張子なしの小文字にそろえる（/usr/bin/git・git.exe も git として判定するため） */
const commandName = (t) =>
  t
    .split(/[\\/]/)
    .pop()
    .toLowerCase()
    .replace(/\.(exe|cmd|bat)$/, "");

// 後ろのコマンドをそのまま動かすラッパーと、値を次のトークンに取るそのオプション
const WRAPPERS = new Map([
  ["env", new Set(["-u", "-C"])],
  ["command", new Set()],
  ["sudo", new Set(["-u", "-g", "-C", "-D", "-h", "-p", "-U", "-r", "-t", "-T"])],
  ["nohup", new Set()],
  ["time", new Set(["-f", "-o"])],
  ["exec", new Set(["-a"])],
]);

/** 先頭のラッパー（とそのオプション・VAR=val）を外し、本当に動くコマンドからのトークンにする */
function stripWrappers(tokens) {
  let i = 0;
  let opts;
  while (i < tokens.length && (opts = WRAPPERS.get(commandName(tokens[i])))) {
    i++;
    while (i < tokens.length && (tokens[i].startsWith("-") || /^\w+=/.test(tokens[i]))) i += opts.has(tokens[i]) ? 2 : 1;
  }
  return tokens.slice(i);
}

const SHELLS = new Set(["bash", "sh", "zsh", "pwsh", "powershell", "cmd"]);
// 引数をシェルの 1 行に戻す。引用符で 1 つに渡したならその中身、分けて渡したなら空白を含むものにだけ引用符を付け直す
const joinArgs = (args) =>
  args.length === 1 ? args[0] : args.map((a) => (/\s/.test(a) ? (a.includes('"') ? `'${a}'` : `"${a}"`) : a)).join(" ");

/** シェルに渡したコマンド文字列。-c などが無ければ undefined、あるのに読めなければ null */
function shellInner(name, args) {
  let s;
  if (name === "cmd") {
    const i = args.findIndex((a) => /^[/][ck]$/i.test(a));
    if (i < 0) return undefined;
    s = joinArgs(args.slice(i + 1));
  } else if (name === "pwsh" || name === "powershell") {
    const lower = args.map((a) => a.toLowerCase());
    if (lower.some((a) => a.length > 1 && (a === "-ec" || "-encodedcommand".startsWith(a)))) return null;
    const i = lower.findIndex((a) => a.length > 1 && "-command".startsWith(a));
    if (i < 0) return undefined;
    s = joinArgs(args.slice(i + 1));
  } else {
    const i = args.findIndex((a) => /^-[a-z]*c[a-z]*$/i.test(a));
    if (i < 0) return undefined;
    s = args[i + 1];
  }
  return s || null;
}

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

// 値を次のトークンに取る git の前置オプション（-C x・--git-dir x など）
const GIT_VALUE_OPTS = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace"]);
const optWidth = (t) => (GIT_VALUE_OPTS.has(t) ? 2 : 1);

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
  while (i < tokens.length && tokens[i].startsWith("-")) i += optWidth(tokens[i]);
  const sub = tokens[i];
  const args = tokens.slice(i + 1);
  const has = (re) => args.some((a) => re.test(a));

  if (has(/^--no-verify$/)) return ng("--no-verify は使えません（hook を回避しない）");
  if (sub === "push") {
    const { protectedBranches } = ctx.guard;
    if (has(/^(--force.*|-[a-zA-Z]*f[a-zA-Z]*)$/)) return ng("force push は禁止です");
    if (has(/^--mirror$/)) return ng("git push --mirror はリモートを上書き・削除します。force push と同じく禁止です");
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
 * git の前置オプションから、動く先を決める。-C は順に解決する。
 * --git-dir・--work-tree や解決できない -C は先が読めないので "own"、-C が無ければ "here"。
 */
function gitTarget(tokens, dir) {
  let d = dir;
  let moved = false;
  for (let i = 1; i < tokens.length && tokens[i].startsWith("-"); i += optWidth(tokens[i])) {
    if (/^--(git-dir|work-tree)(=|$)/.test(tokens[i])) return "own";
    if (tokens[i] === "-C") {
      d = resolveDir(d, tokens[i + 1]);
      if (!d) return "own";
      moved = true;
    }
  }
  return moved ? d : "here";
}

/**
 * @typedef {ReturnType<typeof import("./config.mjs").loadConfig>["guard"]} Guard
 * @param {string} command
 * @param {{ branch: string, guard: Guard, cwd?: string, at?: (dir: string) => { branch: string, guard: Guard } }} ctx
 *   at があれば、cd・git -C の先のリポジトリの branch と guard を引く（別のリポジトリに自分の決まりを当てないため）
 * @returns {{ ok: true } | { ok: false, reason: string }}
 */
export function checkCommand(command, ctx) {
  const own = { branch: ctx.branch, guard: ctx.guard };
  // 環境変数や設定で git の動く先を変えられると追えないので、コマンド全体を自分のプロジェクトの決まりで判定する
  if (ctx.at && /GIT_(DIR|WORK_TREE)|core\.worktree/i.test(command)) return checkCommand(command, own);
  let dir = ctx.cwd;
  let here = own;
  for (const segment of splitSegments(command)) {
    let tokens = tokenize(segment);
    while (tokens.length && /^\w+=/.test(tokens[0])) tokens.shift(); // 環境変数の前置
    tokens = stripWrappers(tokens);
    if (!tokens.length) continue;
    const name = tokens[0];
    const args = tokens.slice(1);
    const lower = commandName(name);

    // 先が読めない移動（サブシェル・popd）の後は、自分のプロジェクトの決まりに戻す（緩める方に倒さない）
    if (name.startsWith("(") || lower === "popd" || lower === "pop-location") {
      dir = undefined;
      here = own;
      if (lower === "popd" || lower === "pop-location") continue;
    }
    if (ctx.at && (CD.has(lower) || lower === "push-location")) {
      dir = resolveDir(dir, args.find((a) => !a.startsWith("-"))) ?? undefined;
      here = dir ? ctx.at(dir) : own;
      continue;
    }

    // 読む道具は多い（grep・sed・cp・Select-String…）ので、道具を問わず .env を読む引数を止める
    if (readsEnvFile(lower, args)) return ng(".env ファイルはコマンドで扱えません（内容を表示しない）");
    if (SHELLS.has(lower)) {
      const inner = shellInner(lower, args);
      // 中身の読めないシェル（-EncodedCommand・文字列の無い -c）を通すと、どんなコマンドも素通りする。ここだけ fail-closed
      if (inner === null) return ng("シェルに渡したコマンドが読めないので止めます（コマンドを直接実行してください）");
      // 中は自分のプロジェクトの決まりで判定する（緩める方に倒さない）
      const inside = inner === undefined ? null : checkCommand(inner, { ...ctx, cwd: dir });
      if (inside && !inside.ok) return inside;
      continue;
    }

    let r = null;
    if (lower === "git") {
      const target = gitTarget(tokens, dir);
      let use = here;
      if (target === "own" || (target !== "here" && !ctx.at)) use = own;
      else if (target !== "here") use = ctx.at(target);
      r = checkGit(tokens, segment, use);
    }
    else if (lower === "npm" && args[0] === "audit" && args.includes("fix") && args.includes("--force"))
      r = ng("npm audit fix --force は禁止です");
    // 消してよいフォルダは、別のリポジトリの設定で広げない
    else r = checkRemove(lower, args, own.guard.removable);
    if (r) return r;
  }
  return { ok: true };
}
