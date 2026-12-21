# core（`src/core/`）と機能の `rules/`（`src/features/*/rules/`）

機能をまたぐ純粋な計算は `core/`、その機能だけの規則は `rules/`。決まりは同じ。

- C1 I/O（DB・ネットワーク・ファイル）をしない。日時の取得（`new Date()`・`Date.now()`）・乱数を使わない。今日・今・ID は引数（`today`・`now`・`newId`）で受ける。lint が止める
- C2 import してよいのは `core/` の中だけ（`rules/` は同じ機能の `rules/` も）。`platform/`・`server/`・Next.js・Drizzle を import しない
- C3 **テストを先に書く**。画面で見える結果（金額・税・端数・在庫・清算）は WinUI 版と同じ入力で同じ結果にする。テストはソースの隣に `*.test.ts`、名前は振る舞いが分かるもの。WinUI 版のテストから期待値を移したテストは、名前に C# のテスト名を添えてよい（`Auto_create_…: 振る舞い`。台帳で移し先を追える）。実装の中身は仕様（`../FarmFlow/docs/requirements/`）から一般的な最善で作り、C# の形を写さない（ADR 006）
- C4 小数を持つ値（数量・税率・明細の単価）は `Decimal`（bigint＋scale）、円は整数の `number`。`number` で小数を計算しない。割り算は `roundQuotient` で丸めるときだけ行う（`src/core/money-rounding.ts`）。÷100 などは分母に畳み込み、一度だけ丸める（ADR 003 の B′）
  - `Decimal` を Map のキー・重複除去に使うときは `toKey()`。大小・等しさは `compare()`／`eq()`。`<`・`>` は実行時エラーになる
- C5 計算と表示の整形は別の関数に分ける。整形（画面に出す文字を作る関数）も純粋関数としてここに置き、テストする（画面に出る文字もユーザーが見る結果。ADR 015）
- C6 データの型は Drizzle のスキーマから取る（`typeof table.$inferSelect`。関数の入力は要る列だけ）。C# のエンティティを写した型は作らない（ADR 008）
- C7 使わない引数は持たない。位置の都合で受ける引数だけ `_` を付ける。変更しない配列の引数は `readonly T[]`

お手本: `src/core/decimal.ts`・`src/core/decimal.test.ts`（十進値）。機能の `rules/` は `src/features/masters/rules/master-input.ts`（入力の zod と純粋関数）

## legacy-port

`src/legacy-port/` は移植済みの domain の残り。読むだけ（新しいコードから import しない。lint が止める）。機能の規則を書くとき、対応するテストの期待値を新しいテストへ移し、移し終えたファイルとテストは消す。期待値を落とすなら台帳に理由を書く（`feature-rules` スキル）。
