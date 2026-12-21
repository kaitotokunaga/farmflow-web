# platform（`src/platform/`）

DB 接続とスキーマ（`db/`）、トランザクションの枠・版（楽観ロックと版の追記）・採番（`tx/`）、認証（`auth/`）、作業中警告（`presence/`）、エラーの形（`errors.ts`）、Server Action の結果（`action-result.ts`）。使ってよいのは `core/` だけ。

- P1 スキーマの正は `src/platform/db/schema/`（手で書く）。変えたら `drizzle-kit generate` でマイグレーションを作り、生成された SQL を読んで確かめる（トリガー・関数など Drizzle が書けないものは SQL に足す）。適用済みのマイグレーションは直さず、新しく足す（設計 §8）
- P2 本番（新しい Supabase プロジェクト）へのマイグレーションの適用は依頼者が行う。エージェントは手元の DB だけに流す
- P3 接続は postgres.js（3.4.5 以上）を Hyperdrive 経由で。`max: 5`、`prepare: true`。Hyperdrive のクエリキャッシュは無効。接続は 1 リクエストに 1 つ（`getDb()`。`pnpm dev` だけはプロセスで 1 つを使い回す。F-060）
- P4 接続文字列は Workers のシークレット / Hyperdrive の設定にだけ置く。コードと `wrangler.jsonc` に書かない
- P5 トランザクション・版・採番はここの共通処理だけで行う。機能で同じことを書き直さない。使い方は [features.md](features.md) の F5・F6
- P6 業務上ありうる失敗は `BusinessError`（`errors.ts`）を投げ、`handleAction` が `{ ok: false, error }` に変える。想定外の失敗は投げて `error.tsx` に任せる（G5）
- P7 共通処理は実 Postgres の結合テスト（`*.int.test.ts`）で確かめる。採番とロックは同時に 2 つ流して重ならないこと

お手本: `src/platform/tx/run-in-transaction.ts`（枠。操作した人を監査列へ渡す）、`version.ts`（`bumpVersion`・`appendVersion`）、`src/platform/db/client.ts`（`createDb`・`getDb`・`Db` 型）
