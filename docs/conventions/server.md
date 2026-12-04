# server（`src/server/`）

- S1 ユースケースは 1 関数 1 トランザクション。伝票保存はリビジョン規則（論理行＋Rev、`is_latest` の切替、void は新 Rev、子は新 Rev に作り直し）・採番（`number_sequences`）・保存後の MATVIEW Refresh まで含めて 1 トランザクション
  - 理由: WinUI 版 `EfAppDataStore` と同じ結果にするため（設計書 §5.3）
- S2 計算は domain を呼ぶ。server の中で金額・在庫の計算を書かない
- S3 依存してよいのは domain と db。`src/app` と Next.js の API（`cookies()` など）を import しない（セッションは呼び出し側から引数で受ける）
- S4 結合テストは実 Postgres に対して書き、WinUI 版で保存した結果（ゴールデン）と突き合わせる。シナリオは WinUI 版 Infrastructure 結合テスト（S1〜S24 など）から移植
- S5 スキーマを変える SQL（DDL）・マイグレーションを書かない

書き込み（S1 の 1 トランザクション）のお手本は、最初の保存ユースケースで指定する。

お手本: `src/server/masters/item-categories.ts`（`db: Db = getDb()` を引数で受け、テストでは `withRollback` の `tx` を渡す）。結合テストは `*.int.test.ts`、手元の DB は `TEST_DATABASE_URL`
