# features（`src/features/<機能>/`）

`rules/`（純粋関数。[core.md](core.md)）・`server/`・`components/`・`index.ts` で 1 機能。ADR 008、設計書 `2026-12-05-server-foundation-design.md` §5.1。

- F1 別の機能は入口 `index.ts` からだけ import する。機能の中のファイルを直接読まない。機能どうしを循環させない（仕入の server が清算の `index.ts` を呼ぶ。逆は呼ばない）。例外は切替の道具だけ: `src/migration` が `features/settlements/rules/version-snapshot` を直接 import する（`eslint.config.mjs` に許可。切替の後に `src/migration` ごと消す例外で、ほかに増やさない）
- F2 相対パスで機能（フォルダ）の外へ出ない。ほかの層・機能は `@/` から import する。lint が止める
- F3 `server/` の各ファイルは先頭で `import "server-only"`。使ってよいのは `core/`・`platform/`（`platform/auth` を除く）・同じ機能の `rules/`・別の機能の `index.ts`。`app/`・`platform/auth`・Next.js の API（`cookies()` など）を import しない。セッションは Server Action から引数で受ける
- F4 読み取りは `db: Db = getDb()` を引数で受ける（テストは `withRollback` の `tx` を渡す）。画面から Drizzle を直接呼ばない
- F5 書き込みのユースケースは `runInTransaction(db, userId, async (tx) => …)` の 1 関数 1 トランザクション。userId が監査列（created_by・updated_by）に入る。MV は使わない（在庫・集計は通常のビューで読む）
- F6 伝票・清算単位の保存は `bumpVersion(tx, table, id, expected)`（楽観ロック。合わなければ conflict）の後に `appendVersion(tx, kind, parentId, version, change, snapshot)` で版を足す。スナップショットの形は機能の `rules/` に zod で 1 つ書く。採番は同じトランザクションの中で `allocateSequence(tx, scope, period)`。取消はその表の取消の列をユースケースが入れる（ADR 010。伝票・請求／支払は `voided_at`（例: 仕入）、入出金などのイベントは `cancelled = true` と `cancelled_at`・`cancelled_by`。イベントのガードのトリガーは取消への切り替えを通すだけで、値は入れない）。計算で出る値だけ変わるときは版を作らない（F-013）
- F7 値を決める計算（単価×数量・丸め・税・在庫の増減）は `rules/` を呼ぶ。`server/` で書かない。保存済みの値の合計・件数は SQL の集計で出してよい（全件を読み込んで足さない。ADR 015）。server で表示の文言を組まない（整形は rules）。読み取りは要るデータだけを SQL で取り、普通のデータで `rules/` に渡す（store やリポジトリの抽象は挟まない。ADR 007）
- F8 併用期間中、サーバー側のデータキャッシュ（`use cache`・`unstable_cache`・fetch のキャッシュ）を使わない。WinUI 版の書き込みで古い値が出るため。Hyperdrive のクエリキャッシュも無効
- F9 スキーマを変える SQL（DDL）・Drizzle のマイグレーションを書かない
- F10 結合テストは実 Postgres に対して `*.int.test.ts` を機能のフォルダに置く（手元の DB は `TEST_DATABASE_URL`）。各テストは `src/testing/with-rollback.ts` の `withRollback` で包み、最後にロールバックする。`src/testing/` は本番のコードから import しない
- F11 `index.ts` は他の機能と画面に見せるものだけを出す。画面の bundle に server のコードが入るときは、入口を画面向け（`index.ts`）と server 向け（`server.ts`）に分ける。使われていない export は検査を足さず、ハーネスの掃除（`/harness:gc`）で見つけて消す
- F12 `components/` が import してよいのは `core/`・`lib/`・`components/ui/`・`components/form/`・`platform/action-result`・`platform/errors`・同じ機能の `rules/` と `components/`・別の機能の `index.ts`。`platform/action-result` は **`import type` だけ**（server-only。型はビルドで消える）。`platform/errors` は値も使ってよい（`toFormErrors` など。server-only でない）。`server/`・`platform/db`・`platform/tx` は import しない。ただし同じ機能の `server/` から **`import type` だけ**は許す（行の型を手で写さない。ADR 015）
- F13 詳細・新規のフォームの誤りは `FormErrors`（`{ message?, fields }`、`platform/errors`）で持つ。Action の誤りは `toFormErrors(r.error)` で変え、全体の文言は `FormMessage`、欄の誤りは `Field` の `errors={errors.fields.<欄>}` で出す（ADR 012）
- F14 数値の欄（文字列）を送る数にするときは `numberFromField`（`core/number-field`）。空欄は NaN にして zod の文言で止める。`Number("")` の 0 で黙って保存しない（ADR 012）
- F15 行が見つからない（開いた後に消えた・別の親の行）は `notFound()`（`platform/errors`）。行でないもの（世代など）だけ文言を渡す（ADR 012）

お手本: `src/features/masters/server/units.ts`（読み取りと書き込みのユースケース。楽観ロック・名前の重複・並べ替え。テストは `units.int.test.ts`）、`src/features/masters/rules/master-input.ts`（入力の zod）、`src/features/masters/index.ts`（入口）
