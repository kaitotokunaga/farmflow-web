# 012 マスタの区切りの見直しでそろえたこと（E2E の後片付け・見つからない誤り・数値の欄・フォームの誤り）

状態: 採用（2026-12-06）。F-021・F-023・F-024・F-025 を閉じる

## 背景

マスタ（パート 1〜6）を作り終えた区切りの見直し（`/harness:review`）で、指摘台帳の「出現の記録」の 3 件が 2 回目に達し、F-021 が未決のまま残っていた。伝票の画面を作る前にそろえる。

## 決定（依頼者が推奨どおりを選んだ）

- **F-021 E2E のデータ**: 案 B。Playwright の `globalTeardown`（`e2e/global-teardown.ts`）が、名前が `E2E` で始まる行と 2099 年以降の端数処理の世代を開発用 DB から消す。E2E の組織情報の行を消したときは自社取引先を行が無いときの形に戻す。向け先が手元（localhost）で `postgres`（旧データ）でないときだけ流す。実行中は開発用 DB に一時的に混ざる
  - 退けた案: A E2E 用の DB を分ける（接続先の切り替えの仕組みが要る）、C このまま
- **F-023 見つからない誤り**: 案 A。`platform/errors` の `notFound(message?)`。既定の文言は「その行は見つかりません。開き直してください」
  - 退けた案: B マスタの `server/` の中だけで共有
- **F-024 数値の欄**: 案 A。`core/number-field` の `numberFromField`（空欄・数でないものは NaN）。規約 features F14
  - 退けた案: B このまま（画面ごとに書く）
- **F-025 フォームの誤り**: 案 A。組織情報の形にそろえる。`FormErrors`（`{ message?, fields }`）と `toFormErrors`（`platform/errors`）、全体の文言は `FormMessage`、欄は `Field`。規約 features F13
  - `toFormErrors` は、欄の誤りがあるとき決まり文句「入力を確かめてください」と欄と同じ文言を全体に出さない。欄に付かない文言（競合・必須の 1 文）は欄の誤りと一緒でも出す
  - 退けた案: B このまま

## 結果

- `components/` は `platform/errors` から値も import してよい（features F12 を書き換え）
