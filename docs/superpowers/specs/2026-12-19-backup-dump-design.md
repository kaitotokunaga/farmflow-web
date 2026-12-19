# バックアップ（ローカルダンプ）設計

| 項目 | 内容 |
|---|---|
| 日付 | 2026-12-19 |
| 状態 | 仮決定（自走。F-067） |
| 仕様の正 | `../FarmFlow/docs/requirements/functional/backup.md`（SPEC-008）、ADR-0006、glossary「ローカルダンプ」 |
| 前提 | データモデル設計 §4.6・§9 Q2（業務データの JSON をブラウザにダウンロードさせ、`backup_history` に記録する）。アーキテクチャ §5.7 の「WinUI 版と同じ形式」は、スキーマを作り直した（ADR 009）ので成り立たない |

## 1. 何を作るか・なぜ

設定の画面から、業務データ一式を 1 つのファイル（`.dump`、中身は JSON）としてブラウザにダウンロードする。実行の結果を履歴に残し、同じ画面に新しい順で出す。目的は SPEC-008 と同じ：アップデートなどの前に、利用者が自分の手元に退避を取れること。

- する: 手動の実行、ダウンロード、履歴の記録と表示
- しない: 自動・定期の実行、ダンプからの復元、部分バックアップ（SPEC-008・ADR-0006 のとおり）
- 失敗の形にしないこと: 欠けたファイルを「成功」として手元に残す。数値を丸めた値で書き出す

## 2. 作り方の案

| 案 | 中身 | 判断 |
|---|---|---|
| A（採用） | POST の Route Handler が、読み取り専用のトランザクションの中で表を順に読み、JSON を流しながら返す。画面は fetch で受け切ってからファイルとして保存する | Workers のメモリに全件を載せない。途中で失敗したらファイルが手元に残らない（SPEC-008「不完全不残し」）。終わったことが画面で分かるので、処理中の覆い・結果の知らせ・履歴の読み直しができる |
| B | Server Action が全件の JSON を返す | 全件が Workers のメモリに載る。Action の戻り値の大きさにも縛られる |
| C | フォームの POST でブラウザの標準のダウンロードに任せる | 終わり・失敗を画面が知れない。途中で切れたファイルが残りうる |

## 3. ファイルの形

```json
{"formatVersion":2,"schemaVersion":"0011_youthful_whizzer","dumpedAt":"2026-12-19T03:04:05.678Z","tables":{"partners":[{…},…],"units":[…],…}}
```

- `formatVersion`: 2（WinUI 版の 1 と区別する。形が違うため）
- `schemaVersion`: コードが知っている最新のマイグレーションの名前（`drizzle/meta/_journal.json` の最後の `tag`。WinUI の `schemaMigrationId` と同じく「コードの最新」）
- `dumpedAt`: 実行を始めた時刻（UTC の ISO 8601）
- `tables`: キーは表の名前（DB の名前のまま、snake_case）。値は行の配列。行のキーは列の名前（DB の名前のまま）
- 対象は `public` の表すべて（数は決め打ちしない）。`src/platform/db/schema` の export のうち表であるもの（enum・ビューを除く）から導き、手で列挙しない。ビューは入れない
- 時刻（`timestamptz`）は UTC で書き出す（読み取りのトランザクションの先頭で `set local time zone 'UTC'`）
- `numeric` は JSON の数値として桁どおりに入る。読む側が `JSON.parse` すると JS の数値に丸まるので、復元の道具は文字として読む
- 入らないもの: ログインのユーザー（Supabase Auth）、ロゴ・印鑑の画像（Storage）
- 行は Postgres に JSON の文字にさせる（`row_to_json(t)::text`）。サーバーは行を解釈せず、文字のままつなぐ。`numeric` は JS の数値を通らないので、桁と末尾の 0 が保たれる
- 字下げはしない（WinUI は字下げあり。読むのは道具なので大きさを優先）
- ファイル名: `farmflow-YYYYMMDD-HHmmss.dump`（日本時間。WinUI は端末の時刻）

## 4. サーバー

置き場所は新しい機能 `src/features/backup/`。

- `rules/`: ファイル名（時刻 → 日本時間の `farmflow-YYYYMMDD-HHmmss.dump`）、履歴の 1 行の見せ方（§6）
- `server/dump.ts`: `createDump(db, { userId, now })` → `{ fileName, body: ReadableStream<Uint8Array> }`
  0. `db` はトランザクションの中身ではなく、接続そのもの（`getDb()`・`createDb()` の戻り値）を受ける。Drizzle は入れ子のトランザクションで分離レベルの指定を無視するため
  1. 1 つのトランザクション（`db.transaction(fn, { isolationLevel: "repeatable read", accessMode: "read only" })`）で全部の表を読む（途中の書き込みで表どうしがずれない）
  2. 表ごとに 500 行ずつ読む（`ctid` の続きから。スナップショットの中では `ctid` は動かない）。カーソルは使わない（Hyperdrive で使えるかを当てにしない）
  3. 書き込みは背圧に従う（受け手が遅いときにメモリへ溜めない）。応答を返したあとに切られる処理（どこからも待たれない Promise）に頼らない。workerd で最後まで流れることを、最初のタスクで preview の E2E で確かめる。実装の結果: 背圧が効くのは Node の中だけ。OpenNext の workerd 向けの出口は受け手の空きを見ずに積むので、本番の経路では受け手が遅いとダンプ全体が Worker のメモリ（上限 128MB）に溜まる。データが小さいうちは実害が無い（F-067）
  4. 全部の表を読み終えたら、読み取りのトランザクションの外で履歴に「成功」を 1 行入れ、それから JSON を閉じて流れを終える。履歴を入れられなければ流れを失敗で終える（完全なファイル ⇔ 履歴に成功がある）
  5. 途中で失敗したら、履歴に「失敗」を 1 行入れ（`error_message` に Postgres の文。Drizzle の文は SQL の全文を含むので使わない）、JSON を閉じずに流れを終える（実装の結果。OpenNext は応答を素の `.pipe()` で workerd につなぐので、流れの失敗は先へ伝わらないおそれがある。綺麗な終わりは伝わる。欠けは画面が §5 で拾う）。履歴の書き込みも失敗したら、黙って同じように終える
  6. 受け手が途中で切った（中断）ときは、読み取りを止める。履歴は残さない
- 履歴の列: `started_at` = 始めた時刻、`finished_at` = 終えた時刻、`status`、`file_name`、`error_message`、`schema_version`（§3 と同じ値）、`created_by` = 実行した人（`runInTransaction(db, userId, …)` を通す。トリガー `set_created_by` が `app.user_id` から入れる）
- `server/history.ts`: `listBackupHistory(db)` → 新しい順（`started_at` の降順）に全件
- `src/platform/db/schema-version.ts`: 最新のマイグレーションの名前を返す

### 入口（Route Handler）

`POST /settings/backup/download`（`src/app/(app)/settings/backup/download/route.ts`）。このリポジトリで最初の Route Handler。

- 1 行目でセッションを検証する。`requireUser()` は未ログインでログイン画面へ送る（HTML が `.dump` として保存されうる）ので使わず、送らずに `null` を返す `findUser()` を `platform/auth` に足し、未ログインは 401 を返す。実際には `src/proxy.ts` が先に 307 でログイン画面へ送るので、401 は二重の守り
- POST にする理由: 履歴を書くので、リンクの先読みや他サイトからの GET で動かさない
- ヘッダ: `Content-Type: application/json; charset=utf-8`、`Content-Disposition: attachment; filename="<ファイル名>"`、`Cache-Control: no-store`、`X-Content-Type-Options: nosniff`
- `getDb()` は 1 回だけ呼んで渡す（`client.ts` の決まり）。`src/app` は `platform/db` を import できないので、機能の server に `startDump(input)`（`getDb()` を 1 回呼んで `createDump` に渡す）を置き、入口はこれを呼ぶ

## 5. 画面

`/settings/backup`。サイドバーの「設定」の最後に「バックアップ」。

```
バックアップ
業務データ一式をダンプファイル（.dump、中身は JSON）としてダウンロードします。復元はアプリからは行いません。
[バックアップを保存]

バックアップ履歴
(成功) 出力日時 2026/12/19 12:04
       出力先 farmflow-20261219-120405.dump
(失敗) 出力日時 2026/12/18 09:30
       <エラーの文>
```

- ［バックアップを保存］: 処理中の覆い「バックアップしています…」を出し、POST して最後まで受け切る。受け切れたらファイルとして保存し（名前は `Content-Disposition` から）、「保存しました。」とファイル名を知らせ、履歴を読み直す
- 受け切った中身は、保存する前に完全な JSON かを確かめる（全文を `JSON.parse` にかける。ブラウザのメモリを一時的にファイルの 2〜3 倍使う）
- 失敗（200 以外・`Content-Type` が JSON でない・途中で切れた・完全な JSON でない）: ファイルは保存せず、「失敗しました。」を知らせ、履歴を読み直す。エラーの文は知らせには出さず、履歴の 2 行目に出る（WinUI は知らせにも出す。流れの途中の失敗は画面が文を受け取れない）
- ログインが切れていた: fetch は `redirect: "manual"` にし、送られた（`opaqueredirect`）か 401 ならログイン画面へ移る（`router.push("/login")`）
- 履歴が無いとき: 「まだ履歴はありません。」

## 6. WinUI と同じにする文言

| 場所 | 文言 |
|---|---|
| 見出し | バックアップ / バックアップ履歴 |
| ボタン | バックアップを保存 |
| 処理中 | バックアップしています… |
| 結果 | 保存しました。＋ファイル名 / 失敗しました。 |
| 履歴の状態 | 成功 / 失敗 |
| 履歴の 1 行目 | 出力日時 yyyy/MM/dd HH:mm（日本時間） |
| 履歴の 2 行目 | 成功: 「出力先 」＋ファイル名。失敗: エラーの文（無ければファイル名、それも無ければ「失敗」） |
| 履歴なし | まだ履歴はありません。 |

WinUI と変えるもの: 説明の文（保存先のフォルダの話を「ダウンロードします」に）、出力先はパスでなくファイル名、表ごとの進み具合の文字（「取引先を読み込み中」など）は出さない。

## 7. 確かめ方

- 単体: ファイル名（日本時間・日付またぎ）、履歴の 1 行の見せ方
- 結合（テスト用 DB）。`withRollback` は使えない（入れ子では分離レベルが効かず、別の接続から未コミットの行が見えない）。`createDb(テスト用の URL)` の接続でデータをコミットし、テストの終わりに自分で消す:
  - `tables` のキーが `pg_tables`（`public`）と一致する（表を足して入れ忘れたら落ちる）
  - `numeric` の末尾の 0 と大きい値が、ファイルの中で文字どおり残る
  - 500 行を超える表が全件・重複なしで出る
  - 成功で履歴が 1 行（`succeeded`・ファイル名・`created_by`・`schema_version`）
  - 途中の失敗で履歴に `failed` と文が残り、流れが失敗で終わる
  - ファイルが JSON として読める
- E2E（preview = workerd + Hyperdrive）: ボタン → ダウンロード → ファイルを読んでキーと既知の 1 行を確かめる → 履歴に「成功」とファイル名が出る。未ログインの POST は 307 で `/login` へ（リダイレクトを追わずに確かめる）。E2E は開発用 DB の履歴に行を残す（消さない。開発用 DB だけ）

## 8. 決めていないこと（F-067 に載せる）

- 形式（`formatVersion` 2・表と列の名前を DB のまま・字下げなし）
- メニューの名前（WinUI は「データベース」の中。Web は接続・テーブル定義の欄を持たないので「バックアップ」）
- 中断を履歴に残さない
- 作業中の印（`edit_presences`）・履歴そのものもファイルに入れる（WinUI も全部入れる）
- 画像（Storage）とログインのユーザーはファイルに入らない
- Route Handler の規約（`docs/conventions/app.md` に形が無い）
- 失敗の知らせは「失敗しました。」だけ。エラーの文は履歴に出す（DB の内部の文が画面に出うる。WinUI も出す）
- 結合テストの「コミットして自分で消す」型（`withRollback` が使えないため）
- 中断がサーバーに届かないとき、読み取りは最後まで走り、履歴に「成功」が残りうる（動かして確かめる）

## 9. 作る人に任せること

- 流れの組み立て方（`TransformStream` など）、行の区切りの入れ方
- 画面の部品の割り方、知らせの出し方（今ある toast・覆いを使う）
