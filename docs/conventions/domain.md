# domain（`src/domain/`）

- D1 **純粋関数のみ**。DB・ネットワーク・日時の取得（`new Date()`）・乱数を使わない。必要な値は引数で受ける
  - 理由: WinUI 版と同じ入力で同じ結果になることをテストで固定するため
- D2 依存してよいのは domain の中だけ（`src/server`・`src/db`・`src/app`・Next.js・Drizzle を import しない）
- D3 ファイルは WinUI 版 `../FarmFlow/FarmFlow.Domain` と 1 対 1 で対応が追える名前・分け方にし、冒頭の責務コメントに対応する C# の型名を書く
- D4 **テストを先に書く**。WinUI 版 `FarmFlow.Domain.Tests` の該当テストを移植し、同じ入力・同じ期待値にする。テストはソースの隣に `*.test.ts`
- D5 金額・数量の端数処理は WinUI 版の規則（SPEC の丸め）どおり。浮動小数で計算しない（扱い方は最初の実装で決めてお手本にする）

お手本: （最初の実装で指定）
