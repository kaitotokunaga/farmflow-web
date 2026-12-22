# 状態の色分け（F-071）と 12/22 の残り（F-072）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 状態のバッジを 4 段で色分けし、F-072 の小さな穴を塞ぐ
**Architecture:** 色は `globals.css` の `--status-*` トークン、Badge の cva に `done`・`warn` を足す（要対応は既存の `destructive`）。各画面はバリアント名を選ぶだけ
**Tech Stack:** Tailwind v4・shadcn Badge（cva）・zod・Playwright
**Spec:** `docs/superpowers/specs/2026-12-23-status-colors-and-f072-design.md`

## Global Constraints
- アイコンと文字は残す。色だけで見分けない
- 文字と背景のコントラスト 4.5:1 以上（ライト・ダーク）
- 図（`--flow-*`）・`amount`・`notice` の帯は変えない

## Review Focus
- ダークでの緑・琥珀の文字の読みやすさ → Task 1 の E2E のスクリーンショットで見る
- 押せるバッジ（出荷・交付のメニュー）でも色が付く → Task 2 で `badgeVariants` の呼び出しも直す
- 大文字の id の URL → Task 3 の結合／単体テスト

---

### Task 1: トークンと Badge の種類
**Files:** Modify `src/app/globals.css`（`:root`・`.dark`・`@theme inline`）、`src/components/ui/badge.tsx`
**Produces:** `badgeVariants({ variant: "done" | "warn" })`、Tailwind の `bg-status-done` などのクラス

- [ ] `--status-done`・`--status-done-foreground`・`--status-warn`・`--status-warn-foreground` をライトとダークで足す（背景は薄い塗り、文字は濃い同系色）
- [ ] cva に `done`・`warn` を足す（`destructive` と同じ形: 塗りと文字色、枠なし）
- [ ] ADR 033 を書く（ADR 019 の「合っている」を白黒にする決めを上書き、4 段の表）

### Task 2: 各画面のバッジを 4 段に当てる
**Files:** 設計書の表のとおり。`shipping-badge.tsx`・`delivery-badge-menu.tsx`・`purchase-list.tsx`（重量・算入）・`sales-list.tsx`・`settlement-list.tsx`・`settlement-summary.tsx`・`supplier-flow.tsx`・`purchase-form.tsx`・`purchase-line-card.tsx`・`harvest-form.tsx`・`allocation-editor.tsx`・`sales-line-card.tsx`（在庫見込み）・`inventory-card.tsx`・`backup-panel.tsx`・`generation-history.tsx`
- [ ] 置き換え: 済み → `done`、途中・注意 → `warn`、要対応 → `destructive`、未着手 → `outline`。`className` で当てていた色（在庫見込み・重量未確定の `notice`）は外してバリアントで
- [ ] 一部入金は `detailCashLabel` の戻りで分ける（未決済 → outline、一部 → warn、決済済み → done）
- [ ] `pnpm test:unit` と lint が通る。E2E で役割・文言を見ている所が落ちないこと

### Task 3: F-072 の直し
- [ ] 大文字の id: `partners/[id]/page.tsx` は `Id.safeParse(id).data` を使う。`purchases/[categoryId]/page.tsx`・`new/page.tsx` は `categoryId` を `Id` で検査して小文字の値で比べる（形が違えば 404）。`settings/prices/page.tsx` は `.data` を使う
- [ ] `settlement-input.ts` の `partnerId` を `z.string().toLowerCase()`。単体テスト: 大文字の `partnerId` が小文字で返る
- [ ] 流れの `section`: 見出しに id を振って `aria-labelledby`（`useId`）
- [ ] `/sales/new` の件数の上限: ページの検査は DB に大量の id を投げない守りなので残し、台帳にそう書く（設計からのずれ）
- [ ] `e2e/home.spec.ts`: 前後の読みで同じ日を使う（日は 1 度だけ求める）

### Task 4: 確かめる・台帳
- [ ] `node scripts/verify.mjs`
- [ ] 画面で見る: 一覧・清算・在庫・受注の一覧（390px のチェック）をライトとダークで
- [ ] F-071・F-072 をクローズ済みへ。残し（図の細部・他ブラウザ・読み上げ・テストの穴）は F-073 として載せる
