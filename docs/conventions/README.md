# コーディング規約

書く前に、触る層のファイルと、そこにあるお手本を読む。規約は「ルール」より「お手本を見よ」を優先する。レビューや指摘では番号（`D1`・`S1`・`B1`・`A1`）を使う。

## 全体の規約

- G1 ファイルの冒頭に 1 行の責務コメント（`// 責務: …`）。何をするファイルかを書く
- G2 命名: ファイルは kebab-case、型・コンポーネントは PascalCase、関数・変数は camelCase。業務用語は WinUI 版 `../FarmFlow/docs/glossary.md` の英語名に揃える
- G3 コメントはコードで分からない「なぜ」だけ。WinUI 版の仕様に由来するものは `SPEC-00N` や `Q-NNN` を書く
- G4 TODO は `// TODO(F-NNN): …` か `// TODO(Q-NNN): …`。番号の無い TODO は書かない
- G5 エラー: 業務上の失敗（入力不正・在庫不足など）は戻り値で返し、画面に出す文言にする。想定外の失敗だけ throw する

## お手本

| 層 | 規約 | お手本 |
|---|---|---|
| domain | [domain.md](domain.md) | （最初の実装で指定） |
| server | [server.md](server.md) | `src/server/masters/item-categories.ts`（テストは `item-categories.int.test.ts`、ロールバックは `src/server/test-db.ts`） |
| db | [db.md](db.md) | `src/db/client.ts` |
| app | [app.md](app.md) | `src/app/login/actions.ts`（Server Action）・`src/app/(app)/layout.tsx`（ログイン後の枠） |

各層の最初のファイルを書いたら、この表にパスを書く。

## 移行中

決めたがまだ直していない既存の違反。

（なし）
