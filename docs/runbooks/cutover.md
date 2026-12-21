# 本番切替の手順書

**このコマンドはエージェントが流さない。依頼者だけが流す。** 本番の URL は依頼者の手元にだけ置く。

設計は `docs/superpowers/specs/2026-12-05-data-model-redesign-design.md` §7。旧の Supabase プロジェクトには何も書かない。

## 段の順

1 準備 → 2 止める → 3 ダンプと取り込み → 4 移行 → 5 確かめる → 6 引き返せない点 → 7 片付け

## 手元のリハーサル（本番の前に何度でも）

旧の WinUI の DB（docker の `postgres`）を元にする。`postgres` には書かない。

```
docker exec farmflow-pg-test psql -U postgres -c "drop database if exists farm_flow_web_rehearsal with (force)" -c "create database farm_flow_web_rehearsal"
docker exec farmflow-pg-test sh -c "pg_dump -U postgres -n public --no-owner --no-privileges postgres | psql -U postgres -d farm_flow_web_rehearsal -q"
pnpm cutover prepare --url <farm_flow_web_rehearsal の URL（ポート 5433）>
pnpm cutover migrate --url <同じ URL>
pnpm cutover check   --url <同じ URL>
pnpm cutover run     --url <同じ URL>
```

- 取り込みで `schema "public" already exists` と出る。無視してよい（空の `public` に表が入る）
- 手元の URL は `127.0.0.1` か `localhost`。リモート許可のフラグは要らない

### 手元で測った時間（2026-12-05。データはごく少ない: 区分 1・品目 2・単位 23。伝票は 0）

| 段 | 時間 |
|---|---|
| DB 作り直し | 約 1 秒 |
| ダンプと取り込み | 約 2 秒 |
| prepare | 約 4 秒（tsx の起動を含む） |
| migrate | 約 2 秒 |
| check | 約 1 秒 |
| run | 約 2 秒 |

本番のデータ量では長くなる。本番のダンプでリハーサルをして、もう一度測る。

## 本番

### 1 準備

1. Supabase で新しいプロジェクトを作る（旧とは別。リージョンは旧と同じ）
2. Authentication でユーザーを作る（WinUI は Auth を使っていないので、移すものは無い。使う人の分を作る）
3. 新しいプロジェクトの「直接接続」（ポート 5432）の URL を控える。6543（プール）は使えない

### 2 止める

お客さまが全 PC で WinUI を閉じ、アンインストールする。依頼者が確認する。

### 3 ダンプと取り込み

旧から読むだけでダンプを取る。依頼者の手元にも残す。

```
pg_dump "<旧の直接接続>" -n public --no-owner --no-privileges -Fc -f farmflow-<日付>.dump
pg_restore --no-owner --no-privileges -d "<新の直接接続>" farmflow-<日付>.dump
```

取り込みで出てよいエラーは `schema "public" already exists` の 1 つだけ。終わりに `pg_restore: warning: errors ignored on restore: 1` と出る。**これ以外のエラーが 1 つでもあれば止める**。新しいプロジェクトを捨て、作り直して 1 からやり直す（取りこぼした行は、あとの確認では見つからない）。

取り込みのあと、`prepare` の前に、主な表の件数を旧（読むだけ）と新の取り込んだ `public` で比べる。全部同じでなければ止める。

```
for t in partners purchase_documents sales_documents settlement_units settlement_entries; do
  echo "$t 旧: $(psql "<旧の直接接続>" -Atc "select count(*) from public.$t")"
  echo "$t 新: $(psql "<新の直接接続>" -Atc "select count(*) from public.$t")"
done
```

### 4 移行

順に流す。1 つでも失敗したら止める。リモートの DB なので、4 つとも末尾に `--allow-remote --project-ref <新の ref>` を付ける。ref は**新のプロジェクト**のもの（URL のホスト `db.<ref>.supabase.co` に含まれる）。旧の URL を貼ったときは、ホストに ref が無いので CLI が止まる。

```
pnpm cutover prepare --url "<新の直接接続>" --allow-remote --project-ref <新の ref>
pnpm cutover migrate --url "<新の直接接続>" --allow-remote --project-ref <新の ref>
pnpm cutover check   --url "<新の直接接続>" --allow-remote --project-ref <新の ref>
pnpm cutover run     --url "<新の直接接続>" --allow-remote --project-ref <新の ref>
```

- `check` の「止めるもの」が 1 つでも 0 でなければ、`run` を流さない。項目名と件数を控えて、開発側に渡す
- 止めるものに `unit_price_exceptions`・`applied_unit_price_lines` が出たら、旧で例外単価が実際に使われていた（新は引き継がない）ということ。依頼者に聞いてから進める
- `run` は 1 トランザクション。失敗したら全部戻る。直してから流し直す
- 報告だけ（info）の項目は、件数を見て問題がなければ進める
- info の `sales_unsettled_no_lines`（明細 0 行の未算入の販売）が 0 でなければ、開発側に知らせる。取り込みは通るが、Web の請求の自動作成はその販売を束ねない（WinUI は束ねる。F-058）

Storage の会社の画像は、ダッシュボードで旧のバケットからダウンロードし、新のバケットに同じパスでアップロードする（件数が少ない）。

### 5 確かめる

1. Hyperdrive の向け先を新しいプロジェクトの DB に替える
2. `NEXT_PUBLIC_SUPABASE_URL` と `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` を新しいプロジェクトのものに替える
3. `pnpm deploy`
4. 読むだけの確認: 区分・品目の一覧、在庫、ホーム、帳票のプレビューを数件。金額を旧の画面や紙と見比べる。この間は書き込みをしない

戻し方: 新しいプロジェクトを捨て、WinUI を入れ直す。旧のプロジェクトは手つかずなので、そのまま使える。

### 6 引き返せない点

利用者が Web 版で業務の書き込みを最初にした時点。これより後に戻すなら、Web で書いた分を旧へ手で入れ直すしかない。

### 7 片付け

- 旧のプロジェクトは 3 か月残す（書き込みはしない）
- 新しいプロジェクトの `legacy` スキーマは、確かめ終えてから、依頼者が確認したうえで消す（旧のプロジェクトが控えになる）
