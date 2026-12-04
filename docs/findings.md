# 指摘台帳（未決定の指摘）

ベストプラクティスや規約と今の作りがずれている、という指摘のうち、**まだ依頼者が決めていないもの**を置く。決定権者は依頼者 1 人。エージェントの判断で変えず、ここに載せて依頼者に聞く。

業務仕様の未決はここではなく `../FarmFlow/docs/requirements/open-questions.md` に置く（ADR 001）。

## 流れ

1. **載せる**：気づいた人（エージェントを含む）が下の書式で足す。番号は `F-` ＋最大番号＋1（欠番を再利用しない）。状態は「未検討」
2. **話す**：依頼者と話し始めたら「検討中」にし、論点と案を書き足す
3. **決めて閉じる**：決めたことを ADR に書く。採用でも見送りでも ADR を書く。項目を「クローズ済み」の表に移し、ADR へリンクする
4. **直す**：改修が要るなら ADR の「結果」に書く。すぐ直さないものは `docs/conventions/README.md` の「移行中」に載せる

- エージェントは、ここにある指摘の方針を自分で決めて実装しない。関係する作業では今の作りに合わせ、台帳の番号を伝える

## 書式

### F-NNN 題
- 状態: 未検討 / 検討中
- 起票: YYYY-MM-DD
- 今: 今の作り（ファイルや例）
- ずれ: ベストプラクティス・規約と、どうずれているか（出典があれば）
- 案: A …（良い点 / 手間）、B …
- 決めるのに要ること: 確かめること・聞くこと

## 未決定の指摘

### F-007 CI で結合テスト・E2E を回すためのスキーマの入れ方
- 状態: 未検討
- 起票: 2026-12-04
- 今: CI（`.github/workflows/ci.yml`）は format:check・lint・typecheck・unit だけ。結合テストと E2E は手元の `node scripts/verify.mjs`・`pnpm test:e2e` でだけ回る
- ずれ: 目標形（`docs/harness/target.md` P2）は「CI は verify と同じ検査」。CI の Postgres に WinUI 版の EF スキーマを入れる手段が無い（Web の CI に .NET を入れない。設計書 §6）
- 案: A WinUI 側で `dotnet ef migrations script --idempotent` の SQL を出し、Web リポジトリに置いて CI で流す（.NET 不要 / スキーマが変わるたびに出し直す）、B 開発用 Supabase から `pg_dump --schema-only`（取り込みが簡単 / 共有 DB に読み取りで触る）、C CI には載せず手元の verify だけで担保（手間なし / push 前に流し忘れると気づけない）
- 決めるのに要ること: WinUI 側のスキーマ変更がどれくらいの頻度で起きるか。E2E 用の Supabase Auth を CI から使ってよいか

### F-008 eslint-config-prettier が入れられない
- 状態: 未検討
- 起票: 2026-12-04
- 今: ESLint（`eslint-config-next`）と Prettier を併用しているが、`eslint-config-prettier/flat` を入れていない
- ずれ: ADR 001 と調査（`docs/harness/research/2026-12-03-nextjs-cloudflare-stack.md`）は ESLint + Prettier に `eslint-config-prettier/flat` を足す形。インストール時に nvm が「マルウェア（OpenSSF、NVM4602）」として止めた（2025 年に同パッケージの一部の版が乗っ取られた件の記録と思われる。未確認）
- 案: A 入れないまま（`eslint-config-next` に整形と衝突するルールはほぼ無い / 衝突が出たら気づくまで遅れる）、B 安全と確認できた版を固定して入れる（標準の形 / nvm の判定を外す手続きと版の確認が要る）
- 決めるのに要ること: nvm の判定が版に対してか名前に対してか。今の lint で整形と衝突が出るか

## 出現の記録

レビュー・hook の差し戻し・人の手直しで「規約に無いが揃っていない」指摘が出たら 1 行足す。同じ指摘が既にあれば回数を増やす。**2 回目になったら昇格させる**（機械の検査・hook・規約。決めが要るなら「未決定の指摘」へ）。

| 指摘 | 回数 | 最後に出た日 | 出た場所 | 昇格 |
|---|---|---|---|---|

## クローズ済み

| 番号 | 題 | 決定 |
|---|---|---|
| F-001 | Next.js を Workers に載せる方式（OpenNext / vinext） | OpenNext のまま（[ADR 001](decisions/001-harness-introduction.md)） |
| F-002 | ビルドとデプロイの経路 | alba-works-site と同じく手元から OpenNext でデプロイ（ADR 001） |
| F-003 | 作業ブランチ | main で作業。push 先は保護しない（ADR 001） |
| F-004 | コミットメッセージの形 | 決まりなし（ADR 001） |
| F-005 | 未決事項の置き場所 | 業務仕様は WinUI 版 open-questions、技術・ハーネスはここ（ADR 001） |
| F-006 | `drizzle-kit pull` の出力 | `schema.ts`・`relations.ts` だけ残す。対象スキーマを業務テーブルに絞る（ADR 001） |
