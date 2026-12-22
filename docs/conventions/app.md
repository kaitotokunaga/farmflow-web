# app（`src/app/`）

- A1 Server Action は「1 行目で `requireUser()` → 入力の検証（`handleAction` の zod）→ 機能の server のユースケース呼び出し → `ActionResult` を返す」だけ。業務ロジックを書かない。読むだけの Action（候補の一覧・件数を返すもの）は画面を更新し直さない（`refresh` しない）。複数のルートで共有する Action は `src/app/(app)/<名前>-actions.ts` に置く（例: `presence-actions.ts`・`settlement-actions.ts`）
- A2 Drizzle と `platform/db` を直接 import しない。読み取りも機能の `index.ts` を通す。import してよいのは `features/*/index.ts`・`platform/auth/`・`platform/action-result`・`platform/errors`・`platform/presence`（作業中の確認）・`components/`（ui・枠・入力の部品。入力の部品は `components/form/`）・`lib/`・`core/`（表示の整形だけ）
- A3 未ログインはログイン画面へ。画面のガードに加えて、Server Action / Route Handler でも必ずセッションを検証する。ページ（Server Component）も layout に頼らず 1 行目で `requireUser()` を呼ぶ。例外はログイン前に動く `signIn` だけ
- A4 入力はサーバー境界で必ず検証する。画面側の検証だけに頼らない。業務上の失敗は `ok: false` で返し、画面がその場に出す
- A5 UI 部品は shadcn/ui を使う。WinUI 版の UI 共通規則（数値入力、検索付きコンボ、処理中オーバーレイ、削除・取消の確認ダイアログの約 3 秒無効化）は振る舞いとして引き継ぐ。約 3 秒の待ちは取り返しのつかない操作（削除・取消）だけ（ADR 015）（`../FarmFlow/docs/requirements/` の non-functional）
  - 選択の欄は `components/ui/native-select` の `NativeSelect`（素の select を Input と同じ見た目で。キーボードで速く、スマホでは OS の選択が開く）。素の `<select>` に class を書かない
  - 色は `globals.css` のトークンだけを使う（`bg-blue-50` などの直書きをしない）。基本は白黒。色を使ってよいのは、金額の強調（`bg-amount`）・お知らせの帯（`bg-notice`）・図の系列の色（専用のトークン。`--flow-purchase`・`--flow-sales`。文字には使わない）・状態を見分ける色（Badge の `done`・`warn`・`destructive`・`outline` の 4 段。どの状態にどれかは ADR 033。`className` で色を当てない）。色だけに頼らず、文字かアイコンを添える（ADR 032）
- A6 画面を変えたら Playwright で画面を動かして確かめ、主要フローの E2E を足す
  - 保存は「トースト・URL・画面の値」で待つ。`waitForResponse` で保存を待たない（同じ URL への在席の通知でも解ける。F-040）。同じ文言のトーストが前の保存から残っているときは、消えるのを待ってから押す（お手本: `e2e/item-categories.spec.ts` の `save`）
- A7 `app/` は薄く保つ。その機能だけの画面部品は `features/<機能>/components/` に置く

お手本: `src/app/login/actions.ts`（検証 → 呼び出し → 結果を返す。失敗は文言で返す）、`src/app/(app)/layout.tsx`（`requireUser()` を 1 行目に）。UI 部品は shadcn の既定どおり `src/components/ui/`、`cn` は `src/lib/utils.ts`（ADR 002）
