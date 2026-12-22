# 試用版のデプロイの手順書

本番の利用を始める前に、使用感を確かめてもらうための環境を Cloudflare に立てる。**依頼者が流す。エージェントは流さない。** 接続文字列とキーは依頼者の手元にだけ置き、ここにもリポジトリにも書かない。

本番切替（旧のデータの移し替え）は `docs/runbooks/cutover.md`。この手順は旧のデータを入れない（種まきだけの空の環境）。

## 要るもの

| もの | 使いみち |
|---|---|
| 試用の Supabase プロジェクト | DB（Postgres）とログイン（Auth）。旧の WinUI のプロジェクトは使わない |
| Cloudflare のアカウント | Worker と Hyperdrive |
| 試す人のメールアドレス | Supabase の Auth にユーザーを作る |

試用の Supabase は、開発用（いま `.env.local` の `NEXT_PUBLIC_SUPABASE_URL` が指しているもの）をそのまま使ってもよい。その場合、手順 4 の `.env.local` の書き換えは要らない。DB には開発の E2E のユーザーが入っている。

## 手順

### 1. DB にスキーマと種を入れる

Supabase のダッシュボードで **Direct connection** の接続文字列を取る（pooler のものは使わない）。

```
pnpm cutover migrate --url "<試用の直接接続>" --allow-remote --project-ref <試用の ref>
DATABASE_URL="<試用の直接接続>" pnpm db:seed --allow-remote
```

- `prepare`・`check`・`run` は流さない（旧のデータを移す段）
- `--project-ref` は試用のプロジェクトの ref（ホスト `db.<ref>.supabase.co` の中）。旧のプロジェクトの ref を渡さない
- PowerShell では `$env:DATABASE_URL = "<試用の直接接続>"; pnpm db:seed --allow-remote`。終わったら `Remove-Item Env:DATABASE_URL`（残すと次の `pnpm db:migrate` が試用の DB に向く）

### 2. Hyperdrive を作る

クエリキャッシュは無効で作る（併用期間中に古い値を出さないため。設計書 §5.3）。

```
npx wrangler hyperdrive create farm-flow-web-trial --connection-string="<試用の直接接続>" --caching-disabled
```

出力の `id` を控える。

### 3. `wrangler.jsonc` の Hyperdrive の id を替える

`hyperdrive[0].id` の仮の値（`0000…`）を、手順 2 の id に替える。id は秘密ではないのでコミットしてよい。替えたら `pnpm cf-typegen`。

試用と本番で Worker を分けたいときは、`name` と `services[0].service` を同じ名前（例: `farm-flow-web-trial`）にそろえて替える。2 つは必ず同じ値にする（食い違うとデプロイが `code: 10143` で失敗する）。

### 4. ログインの向け先を確かめる

`NEXT_PUBLIC_SUPABASE_URL` と `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` は**ビルドのときに埋め込まれる**。`pnpm deploy` は手元でビルドするので、そのとき `.env.local` に入っている値が試用版に入る。試用の Supabase が開発用と別なら、デプロイの前に `.env.local` の 2 つを試用のものに替え、デプロイの後に戻す。

### 5. 試す人のユーザーを作る

Supabase のダッシュボード › Authentication › Users でユーザーを作る（メールとパスワード）。自分で登録する画面は無い。

### 6. デプロイ

```
pnpm deploy
```

出力の URL（`https://<name>.<subdomain>.workers.dev`）を開き、手順 5 のユーザーでログインする。

### 7. 確かめる

1. ログインできる。ホームが出る
2. マスタ（区分・品目・取引先）を 1 件ずつ作れる
3. 仕入 → 販売 → 請求の締め → 入金まで 1 本通る
4. 設定 › バックアップでダンプを保存でき、履歴が「成功」になる
5. 同じ操作を続けて 20 回ほど行い、遅くなったり止まったりしない（DB の接続が溜まらないか。F-060 の残り）

## まだ確かめていないこと

手元の docker でしか動かしていないので、次は試用版が初めてになる。おかしければ開発側に知らせる。

- Supabase の `public` に `pnpm cutover migrate` でスキーマが入るか（手元の Postgres でだけ流した。F-017）
- Workers + Hyperdrive で、リクエストごとの DB の接続が片付くか（F-060）
- バックアップの応答のヘッダ（`X-Backup-Id`）が、Cloudflare を通って画面まで届くか。届かないと、保存はできるが履歴が「失敗・受け取りを確認できませんでした。」のまま残る
- 画像（ロゴ・印鑑）は未実装。帳票に出ない

## 片付け

試用をやめるときは、Worker（`npx wrangler delete`）、Hyperdrive（`npx wrangler hyperdrive delete <id>`）、試用の Supabase プロジェクトを消す。本番に同じ Worker 名を使うなら、`wrangler.jsonc` の Hyperdrive の id を本番のものに替える。
