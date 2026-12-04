# app（`src/app/`）

- A1 Server Action / Route Handler は「セッションの検証 → 入力の検証 → server のユースケースの呼び出し → 結果を返す」だけ。業務ロジックを書かない
- A2 Drizzle と `src/db` を直接 import しない。読み取りも server の関数を通す
- A3 domain から import してよいのは表示用の整形だけ
- A4 未ログインはログイン画面へ。画面のガードに加えて、Server Action / Route Handler でも必ずセッションを検証する。ページ（Server Component）も layout に頼らず 1 行目で `requireUser()` を呼ぶ。例外はログイン前に動く `signIn` だけ
- A5 UI 部品は shadcn/ui を使う。WinUI 版の UI 共通規則（数値入力、検索付きコンボ、処理中オーバーレイ、警告ダイアログの約 3 秒無効化）は振る舞いとして引き継ぐ（`../FarmFlow/docs/requirements/` の non-functional）
- A6 画面を変えたら Playwright で画面を動かして確かめ、主要フローの E2E を足す

お手本: `src/app/login/actions.ts`（検証 → 呼び出し → 結果を返す。失敗は文言で返す）、`src/app/(app)/layout.tsx`（`requireUser()` を 1 行目に）。UI 部品は shadcn の既定どおり `src/components/ui/`、`cn` は `src/lib/utils.ts`（どちらも app と同じ import の禁止。ADR 002）
