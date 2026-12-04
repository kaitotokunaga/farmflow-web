# domain（`src/domain/`）

- D1 I/O（DB・ネットワーク・ファイル）をしない。日時の取得（`new Date()`）・乱数を使わない（ID も引数の生成器 `NewId` で作る）。必要な値は引数で受ける。**引数で渡されたメモリ上のデータ（store とその行）を書き換えるのはよい**（WinUI 版が書き換えている箇所に限る）
  - 理由: WinUI 版と同じ入力で同じ結果になることをテストで固定するため。store の書き換えは WinUI 版が書き換えている箇所に限る（ADR 003）
- D2 依存してよいのは domain の中だけ（`src/server`・`src/db`・`src/app`・Next.js・Drizzle を import しない）
- D3 ファイルは WinUI 版 `../FarmFlow/FarmFlow.Domain` と 1 対 1 で対応が追える名前・分け方にし、冒頭の責務コメントに対応する C# の型名を書く
- D4 **テストを先に書く**。WinUI 版 `FarmFlow.Domain.Tests` の該当テストを移植し、同じ入力・同じ期待値にする。テストはソースの隣に `*.test.ts`
- D5 金額・数量の端数処理は WinUI 版の規則どおり。小数を持つ値（数量・税率・明細の単価）は `Decimal`、円は `number` の整数。`number` で小数を計算しない。割り算は `roundQuotient` で丸めるときだけ行う（ADR 003）
  - `Decimal` を Map のキー・重複除去に使うときは `toKey()`（10 と 10.00 が同じキー）。大小・等しさは `compare()`/`eq()`。`<`・`>` は実行時エラーになる
  - ÷100 などの割り算は分母に畳み込み、`roundQuotient` で一度だけ丸める（`money-rounding.ts` のコメント）
- D6 変更しない配列の引数は `readonly T[]`。モジュールは `import * as ItemSpecDisplay from "…"` のように名前空間で読み込む（`format`・`resolve` などの同名を避ける）。定数: C# の static クラスは PascalCase のオブジェクト、クラス内の `const` は UPPER_SNAKE

お手本: `src/domain/services/money-rounding.ts`（十進値は `src/domain/decimal.ts`）・`src/domain/services/money-rounding.test.ts`
