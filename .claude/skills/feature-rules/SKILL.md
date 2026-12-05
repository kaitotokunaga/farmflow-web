---
name: feature-rules
description: 機能の業務規則（金額・税・端数・在庫・清算など）を、WinUI 版の仕様から src/features/<機能>/rules（機能をまたぐ計算は src/core）に作り直すときに使う。legacy-port の対応するテストの期待値を新しいテストへ移し、移し終えたファイルを消し、台帳を更新するまでの手順。
---

# 機能の規則を作る（仕様 → `rules/`、`legacy-port` の期待値を移して消す）

正しさの基準は「画面で見える結果が WinUI 版と同じ入力で同じ」こと。中身の作りは今のスタックで 1 から作るなら何が最善かで選ぶ（ADR 006・008）。C# の形（クラス・store・ファイル構成）は写さない。書く前に `docs/conventions/core.md`（C1〜C7）と `docs/decisions/` の 003・006・007・008 を読む。お手本は `src/core/decimal.ts`・`decimal.test.ts`。

## 1. 仕様を読む

- `../FarmFlow/docs/requirements/`（SPEC-001〜010）で、その機能の画面に出る結果と業務ルールを確かめる。用語は `../FarmFlow/docs/glossary.md`、疑問は `open-questions.md`
- 金額・税・端数・在庫・清算の細かい規則は、必要なら C# を読んで確かめてよい（結果を確かめるため）。構造は写さない

## 2. 対応する `legacy-port` のテストを探す

- `src/legacy-port/**/*.test.ts` から、その機能の期待値を持つテストを探す。台帳 `docs/superpowers/plans/2026-12-04-domain-port-test-ledger.md` の行も確かめる
- 機能をまたぐ純粋な計算なら置き場は `src/core/`、その機能だけなら `src/features/<機能>/rules/`

## 3. テストを先に書く（C3）

- `<名前>.test.ts` をソースの隣に作る。テスト名は振る舞いが分かる名前でよい（C# のメソッド名にしない）
- 入力と期待値は `legacy-port` のテストから引き継ぐ。数量・税率・単価は `Decimal.parse("…")`、円は整数の `number`
- 引き継がない期待値は理由を控える（台帳に書く）
- `pnpm test:unit <ファイル>` で、失敗する（実装が無い）ことを確かめる

## 4. 実装する（1 から、素直な TypeScript で）

- 冒頭に責務コメント（G1）。純粋関数だけ。今日・ID は引数で受ける（C1）
- `Decimal` と、割り算の丸め（`roundQuotient`。まだ `src/core/` に無ければ、この手順のとおりテスト先行で `core/` に作り直す。それまで `src/legacy-port/services/money-rounding.ts` は参照だけ）（C4）。データの型は Drizzle から取る（C6）。store や C# のエンティティは作らない
- DB を読むのは機能の `server/`（`docs/conventions/features.md`）。規則は普通のデータを引数に取る

## 5. 確かめて、古いものを消す

- `pnpm test:unit <ファイル>` を通す。期待値を変えて通すことはしない。合わないときは仕様と C# の結果を読み直し、それでも合わなければ止めて依頼者に聞く（業務仕様は `open-questions.md`、技術は `docs/findings.md`）
- 期待値を移し終えた `legacy-port` のファイルとテストを消す。まだ他が import しているものは残す
- 金額・税・端数・在庫・清算を含むなら `winui-parity-reviewer` に画面で見える結果の突き合わせを頼む
- 台帳を更新する。各テストについて、期待値がどの新しいテストへ移ったか、または落とした理由を書く
- `node scripts/verify.mjs` を通す
