# ハーネスの目標形

最終見直し: 2026-12-15（8b1c8b6）

## プロジェクトの特性

- 目的: WinUI 版 FarmFlow（`../FarmFlow`）の Web への作り直し。業務仕様の正は WinUI 版 `docs/`
- フェーズ: マスタ（設定の 7 画面）、伝票 1〜5（仕入の入力・一覧、収穫、スマホの［＋仕入］と下書き、仕入先ごとの流れと明細の振り分け）、販売 1〜3（販売の入力と仕入の紐づけ、販売一覧、仕入の確定・入庫重量の廃止）、在庫 1〜2（在庫の一覧と変化ログ、棚卸・閾値・まとめて棚卸）、清算 1（請求／支払の手動の作成・詳細・一覧・伝票の改訂での締め直し）、清算 2（締め待ちと請求／支払の自動作成）、清算 3a（入金／出金の登録・充当・過入金の知らせ）、清算 3b（取引先一覧・取引先詳細・入金／出金の修正／取消／返金）が完了。次は清算 4（相殺・繰越・精算）。移植した domain は `src/legacy-port/` に残り、機能ごとに作り直して消す。画面 40（ページ数）。機能は masters・partners・settlements・purchases・sales・inventory
- アプリ 1 つ。開発者 1 人（依頼者が唯一の決定権者）。画面はマスタ・伝票・帳票などで 10 超の見込み
- スタック: Next.js 16 + OpenNext on Cloudflare Workers、Supabase（Postgres・Auth・Storage）、Drizzle + Hyperdrive、Tailwind + shadcn/ui
- 層: core / features（rules・server・components）/ platform / app。移行中は legacy-port も（ADR 008）
- UI あり（Web）。リモートは GitHub。開発機は Windows（Node 26）
- 同じスタックの先行プロジェクト `../alba-works-site`（pnpm、Windows の手元から OpenNext でデプロイ済み）

## 目標形

- **P1 文脈は地図**: `AGENTS.md`（約 100 行）＋ `CLAUDE.md` は `@AGENTS.md`。業務仕様は WinUI 版 `docs/` への道案内だけ
- **P2 完了の定義**: `node scripts/verify.mjs`（format:check → lint → typecheck → Vitest）＋ Stop の門（verify-gate）。今は手順がひな形のテストだけ。足場を作るときに埋める。CI は GitHub Actions で同じ検査（足場と同時）
- **P3 危険な操作**: guard hook と `.env*`・`.dev.vars*` の deny。開発者 1 人で main で作業するため push 先は保護しない（`protectedBranches: []`）
- **P4 規約**: 層ごとの短い規約（`docs/conventions/`）とお手本 1 つずつ（`docs/conventions/README.md` の表）。層の境界は ESLint `no-restricted-imports`（メッセージに直し方）で足場と同時に。構造の検査は作らない
- **P5 決めていないこと**: `docs/findings.md` と `docs/decisions/`。決定権者は依頼者 1 人
- **P6 昇格**: 指摘台帳の「出現の記録」。層の実装が始まったら `harness:harness-reviewer` を実装の後に回す
- **P7 自分で確かめる**: domain は TDD（WinUI 版 `FarmFlow.Domain.Tests` 187 件の移植）。server は実 Postgres の結合テストで WinUI 版の保存結果（ゴールデン）と突き合わせ。画面は Playwright（MCP で自分で動かす＋E2E は本番ビルドに対して）
- **P8 掃除**: `/harness:gc` を手で週 1 回目安

## 今との差

| 原則 | 今 | 目標 | 扱い |
|---|---|---|---|
| P1 | AGENTS.md・CLAUDE.md あり | 同じ | 済 |
| P2 | verify は format:check・lint・typecheck・Vitest。CI は unit と結合テスト（Postgres）。E2E は手元だけ（ADR 018） | lint・型・Vitest・E2E と CI | 済（E2E は Supabase Auth が要るので手元） |
| P2 | Prettier と `format.mjs` あり | 同じ | 済（eslint-config-prettier は F-008） |
| P3 | guard・deny あり | 同じ | 済 |
| P4 | 層の境界の lint・お手本あり。フォームの誤り・数値の欄・見つからない誤りを規約 F13〜F15 に（ADR 012） | お手本 1 つずつ＋層の境界の lint | 済 |
| P5 | 台帳・ADR あり | 同じ | 済 |
| P7 | Vitest の projects と Playwright（preview に向ける）あり。E2E の後片付けあり（ADR 012） | 同じ | 済 |
| P8 | 手動 | 手動 | 済 |

## フェーズごとの道筋

- **足場（技術基盤の計画の最初）**: `package.json` の scripts（format:check / lint / typecheck / test / test:e2e）→ `harness.json` の `verify.steps` と `format` を埋め、`install-templates` で `format.mjs` を入れる。`.prettierignore` と ESLint の ignores に `.claude/hooks/`・`scripts/verify.mjs`。GitHub Actions で verify と同じ検査。`.mcp.json` に `next-devtools-mcp`
- **最初のスパイク**: OpenNext 1.20.19 以上で `proxy.ts`（Supabase のトークン更新）が Workers 上で動くか（調査で公式の記述が食い違い）
- **見直す条件**: 同じ指摘が 2 回出たら規約・lint へ。開発者が 2 人以上になったら `main` の保護と commitPattern を再検討。併用終了（約 1 か月後）でマイグレーションの方針（設計書 §7）

## プラグイン

記録: 2026-12-04（公式マーケットプレイスの一覧 不明）

| 区分 | プラグイン | 版 | 理由 |
|---|---|---|---|
| ユーザー単位 | harness（nextgen-plugins）と依存の superpowers など | harness 0.7.0・superpowers 7.0.2 ほか | 依頼者がユーザー単位で入れる。プロジェクトの settings には書かない（2026-12-09） |
| 推奨 | cloudflare（`cloudflare@cloudflare`、settings に記載） | 1.0.4 | Workers・wrangler・Hyperdrive |
| 推奨（ユーザー単位） | typescript-lsp | 1.0.0 | TypeScript の型エラーを編集の直後に捕まえる |
| 推奨（ユーザー単位） | playwright | 7d7dbbd9bc87 | 画面を自分で動かす（P7）・E2E |
| 推奨（ユーザー単位） | frontend-design | 1.1.1 | 画面が 10 を超える見込み |
| 推奨（ユーザー単位） | supabase | 0.1.17 | Auth・Storage。MCP の書き込み（`apply_migration` など）は使わない（共有 DB） |
| 無効（このプロジェクト） | vercel・canva・figma・design・design-superpowers・data・engineering・github・code-review-anthropics・skill-creator・gsap-skills・lemo-opuscar | — | スタック外・PR を使わない |
| 無効（このプロジェクト） | anthropic-plugin-directory 版の superpowers・context7・security-guidance・claude-code-setup | — | claude-plugins-official 版と二重 |

## 判断の理由

- 層を分ける: 決定済みの分け方（ADR 008 の機能で縦に切る形）を尊重（decision-guide §1「既存の層がある」）。アプリ 1 つでも業務ロジックの一か所化が目的そのもの（設計書のアンチゴール）
- モノレポにしない: アプリ 1 つ（decision-guide §2）
- 構造の検査を作らない: 1 人・ファイル 0（decision-guide §3）。層の境界だけは lint で（同 §3「層の境界がある」）
- E2E 必須: Web UI（decision-guide §4）。domain は TDD（同 §4「業務ロジックがある」）
- CI は足場と同時: 今は流すコマンドが無い（decision-guide §5、outputs「動くものだけ」）
- `main` を保護しない・commitPattern なし: 開発者 1 人、依頼者の決定（ADR 001）
- 道具の選定（ESLint+Prettier、TS 6 系、Vitest、Playwright、OpenNext のまま）: `research/2026-12-03-nextjs-cloudflare-stack.md`
