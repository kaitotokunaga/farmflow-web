# db（`src/db/`）

- B1 スキーマは `drizzle-kit pull` で生成し、残すのは `schema.ts`・`relations.ts` だけ（ADR 001 / F-006）。手で整えた差分は pull し直したときに再適用できるよう最小にする
- B2 Drizzle のマイグレーションを作らない・流さない（併用期間中、スキーマの正は WinUI 版の EF）
- B3 接続は postgres.js（3.4.5 以上）を Hyperdrive 経由で。`max: 5`、`prepare: true`。Hyperdrive のクエリキャッシュは無効
- B4 接続文字列は Workers のシークレット / Hyperdrive の設定にだけ置く。コードと `wrangler.jsonc` に書かない

お手本: `src/db/client.ts`（`createDb`・`getDb`・`Db` 型）。`pnpm db:pull` の生成物は手直しなしで型検査が通る（2026-12-04 時点）。手直しが要るようになったら、その手順をここに書く
