# 002 技術基盤の構成

- 状態: 採用（2026-12。P1 計画 `docs/superpowers/plans/2026-12-03-p1-tech-foundation.md` の承認による。デプロイの記録は Task 7 で追記）。認証の置き場所は ADR 008 で `src/platform/auth/` に移った

## 状況

アーキテクチャ設計と ADR 001 で決めた道具を、実際に組み上げたときに決めたこと・分かったことを残す。

## 決定

- 手元の DB・結合テスト・`drizzle-kit pull` の接続先は、WinUI 版の `../FarmFlow/docker/up.ps1` が立てる Postgres 17（EF マイグレーション適用済み、ポート 5433）。共有 Supabase には向けない
- `drizzle-kit pull` は `public` のみ、`__EFMigrationsHistory`・`app_environment`・`debug_fixture_*` を除く（`drizzle.config.ts`）
- E2E は `opennextjs-cloudflare preview`（workerd）に向ける。Workers 上の `proxy.ts` の挙動まで見るため
- CI は format:check・lint・typecheck・unit のみ。結合テストと E2E は F-007 が決まるまで手元だけ
- 認証まわりは `src/app/_auth/`（app 層）に置く。server 層は Next.js に依存しない（S3）
- shadcn/ui の既定どおり、UI 部品は `src/components/ui/`、`cn` は `src/lib/utils.ts`。どちらも app 層と同じ import の禁止をかける
- pnpm は `nodeLinker: hoisted`（`pnpm-workspace.yaml`）。pnpm 12 のシンボリックリンクのままだと、Windows で OpenNext の bundle が `.open-next` 内のリンクを読めず失敗したため
- `initOpenNextCloudflareForDev()` は `next dev` のときだけ呼ぶ。ビルド時にも Hyperdrive の手元の接続先を要求したため
- postgres.js は 3 系（Hyperdrive の公式手順と alba-works-site の実績がある版）。Next.js は 16.4.6（16.5.0 は公開直後で pnpm の待ち期間に当たった。次の更新で上げる）

## スパイクの結果（OpenNext で proxy.ts が Workers 上で動くか）

- 2026-12-03、Windows、Next.js 16.4.6 / `@opennextjs/cloudflare` 1.20.19 / wrangler 4.170.0
- `pnpm preview` に `curl -b spike=1` → 200、`x-proxy: ok`、`Set-Cookie: spike=2`。proxy.ts は workerd で動き、Cookie を書き戻せる

## 理由

- 共有 DB に触らずに結合テストとスキーマの取り込みができるのは WinUI 版の docker だけ（スキーマの正が EF のため）
- 実行環境の違い（Node と workerd）で壊れる所を E2E で拾うため、preview に向ける

## 結果

- Docker Desktop が要る（開発機に導入）
- F-007（CI のスキーマ）、F-008（eslint-config-prettier）を台帳に載せた
