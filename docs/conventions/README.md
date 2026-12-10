# コーディング規約

書く前に、触る場所のファイルと、そこにあるお手本を読む。規約は「ルール」より「お手本を見よ」を優先する。レビューや指摘では番号（`C1`・`F1`・`P1`・`A1`）を使う。

## 全体の規約

- G1 ファイルの冒頭に 1 行の責務コメント（`// 責務: …`）。何をするファイルかを書く。shadcn の生成物は除く（範囲は [ADR 011](../decisions/011-shadcn-generated-files.md)。lint と整形は当てる）。テストのファイル（`*.test.ts`・`*.int.test.ts`・`e2e/`）は対象と同じ名前で分かるので要らない（[ADR 018](../decisions/018-ci-integration-and-small-conventions.md)）
- G2 命名: ファイルは kebab-case、型・コンポーネントは PascalCase、関数・変数は camelCase。業務用語は WinUI 版 `../FarmFlow/docs/glossary.md` の英語名に揃える
- G3 コメントはコードで分からない「なぜ」だけ。WinUI 版の仕様に由来するものは `SPEC-00N` や `Q-NNN` を書く
- G4 TODO は `// TODO(F-NNN): …` か `// TODO(Q-NNN): …`。番号の無い TODO は書かない
- G5 エラー: 業務上の失敗（入力不正・在庫不足など）は戻り値で返し、画面に出す文言にする。想定外の失敗だけ throw する

## お手本

| 場所 | 規約 | お手本 |
|---|---|---|
| core・rules | [core.md](core.md) | `src/core/decimal.ts`（テストは `decimal.test.ts`）。機能の rules は `src/features/masters/rules/master-input.ts`（入力の zod。テストは `master-input.test.ts`） |
| features | [features.md](features.md) | 読み書き: `src/features/masters/server/units.ts`（テストは `units.int.test.ts`、ロールバックは `src/testing/with-rollback.ts`）。画面部品: `src/features/masters/components/`（マスタの一覧・詳細・停止・作業中の確認）。機能をまたぐ入力の部品は `src/components/form/`（`Field`・`FormMessage`・`ConfirmDialog`・`BusyOverlay`） |
| platform | [platform.md](platform.md) | `src/platform/tx/run-in-transaction.ts` |
| app | [app.md](app.md) | `src/app/(app)/settings/units/actions.ts`（Server Action: requireUser → handleAction → ユースケース → refresh）・`src/app/(app)/settings/units/`（一覧と詳細のルート）・`src/app/(app)/layout.tsx`（ログイン後の枠） |

`rules/` と書き込みのユースケースの最初のファイルを書いたら、この表にパスを書く。

## 移行中

決めたがまだ直していない既存の違反。

- `src/legacy-port/`: 旧 domain の写し。機能の規則を作るときに期待値を移して消す（`feature-rules` スキル）。規約の対象外
