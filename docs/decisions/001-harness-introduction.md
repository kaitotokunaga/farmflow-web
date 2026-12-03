# 001 ハーネスの導入

- 状態: 採用（2026-12）

## 状況

アーキテクチャ設計（`docs/superpowers/specs/2026-12-03-farmflow-web-architecture-design.md`）の承認後、実装の前に `/nextgen:harness` で文脈・制約・検証の仕組みを入れた。開発者は依頼者 1 人で、決定権も依頼者 1 人が持つ。導入時の提案で出た F-001〜F-006 を、この ADR でまとめて決めた。

## 決定

- 目標形は `docs/harness/target.md` のとおり。最低ライン（AGENTS.md、verify と Stop の門、guard、規約、指摘台帳と ADR）を入れる
- 道具: ESLint flat config（`eslint-config-next`）+ Prettier、TypeScript 6 系、Vitest（unit / integration を projects で分ける）、Playwright。パッケージ管理は pnpm
- F-001: Next.js を Workers に載せるのは **OpenNext（`@opennextjs/cloudflare`）のまま**。1.20.18 は避け、1.20.19 以上を使う
- F-002: デプロイは `../alba-works-site` と同じく、手元から `opennextjs-cloudflare build && opennextjs-cloudflare deploy`（Windows で実績あり）
- F-003: **main ブランチで作業する**。guard の `protectedBranches` は空（push を止めない）
- F-004: コミットメッセージの形は決めない（`commitPattern: null`）
- F-005: 未決の置き場所は、業務仕様は `../FarmFlow/docs/requirements/open-questions.md`、技術・ハーネスは `docs/findings.md`
- F-006: `drizzle-kit pull` の出力は `schema.ts`・`relations.ts` だけ残し、SQL とスナップショットは捨てる。対象スキーマは業務テーブル（`auth` などを除く）に絞る

## 検討した案

- vinext（Cloudflare が新規に推奨）: ガイド上 beta、成熟度が未確認。同じスタックの alba-works-site で OpenNext の実績があるため見送り
- GitHub Actions + wrangler-action でのデプロイ / Workers Builds: OpenNext が Windows を保証しない点への対策だが、手元からのデプロイで実績があるため今は採らない
- Biome: Next.js 向けルールの代替範囲が未確認。公式の道筋の ESLint + Prettier にする
- 構造の検査（baseline 付き）: 1 人・ファイル 0 では維持の方が重い

## 理由

- 判断の手がかりは nextgen の decision-guide、道具の根拠は `docs/harness/research/2026-12-03-nextjs-cloudflare-stack.md`
- 開発者 1 人のため、ブランチの保護とコミット形式の強制は手間に見合わない

## 結果

- 足場を作るとき（技術基盤の計画の最初のタスク）に、`verify.steps`・`format`・CI（GitHub Actions で verify と同じ検査）・ESLint の層の境界・`.prettierignore` を入れる
- 最初のスパイク: OpenNext で `proxy.ts`（Supabase のトークン更新）が Workers 上で動くか
- Windows でのビルドが壊れたら F-002 を見直す（GitHub Actions か WSL へ）
