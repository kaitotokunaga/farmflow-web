# 仕入明細の振り分け Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 仕入先ごとの流れで、未確定の重量清算の明細から総重量の一部を切り出し、確定した明細として同じ伝票に足す。

**Architecture:** 割り算の規則は `rules/line-split.ts` の純粋関数に置く。`server/split-purchase-line.ts` は伝票を読み、元の明細を減らして後ろに新しい明細を足した入力で `savePurchase` を通す。伝票の組み立ては `settlePurchaseLine` と共有する。画面は既存の行の入力（［入力］）の隣に［振り分け］を足す。

**Tech Stack:** Next.js 16 Server Actions, zod, Drizzle, Vitest（unit と integration は `withRollback`）, Playwright

**Spec:** `docs/superpowers/specs/2026-12-10-purchase-line-split-design.md`

## Global Constraints
- 入庫重量の合計と総重量の合計は、振り分けの前後で同じ
- 保存は必ず `savePurchase` を通す（検査・版・金額・支払の検査を迂回しない）
- 振り分けの誤りの文言: 「元の総重量より小さい値を入れてください。全部なら［入力］で確定してください。」
- 振り分けられる明細: 清算重量が未確定・支払に入っていない・総重量が正
- 付帯数量は元の明細に残す。新しい明細のメモ・内部メモは空。規格・単価税区分・税率区分は元と同じ
- 新しい明細は元の明細のすぐ後ろ
- 規約: `docs/conventions/`（F7: 値を決める計算は rules だけ、C5: 整形は rules/core）

## Review Focus
- 振り分ける総重量が元の総重量と等しい／超える／0／負 → 欄の誤り（Task 1 のテスト）
- 厳密な区分で入庫重量が元の入庫重量以上 → 欄の誤り（Task 1）
- 画面が古く、元の明細が既に確定済み・支払に入った → 保存しない（Task 2）
- 版の食い違い → conflict（Task 2）
- 振り分けの後で、元の明細の id と付帯数量が残る（Task 2）

---

### Task 1: 振り分けの規則

**Files:**
- Create: `src/features/purchases/rules/line-split.ts`
- Test: `src/features/purchases/rules/line-split.test.ts`

**Interfaces:**
- Produces:
  - `SplitLineInput`（zod）: `{ documentId: Id, version: Version, lineId: Id, grossQuantity: DecimalText（必須）, inboundQuantity: DecimalText（null 可。厳密でない区分は null）, quantity: DecimalText（必須・0 以外）, unitPrice: DecimalText（必須） }`
  - `SPLIT_GROSS_MESSAGE = "元の総重量より小さい値を入れてください。全部なら［入力］で確定してください。"`
  - `splitLine(original: { grossQuantity: Decimal; inboundQuantity: Decimal; strict: boolean }, input: { grossQuantity: Decimal; inboundQuantity: Decimal | null }): { ok: true; rest: { grossQuantity: Decimal; inboundQuantity: Decimal }; part: { grossQuantity: Decimal; inboundQuantity: Decimal } } | { ok: false; fieldErrors: Record<string, string[]> }`

- [ ] **Step 1: テストを書く**（`it` の名前と期待値）
  - 「厳密でない区分は入庫重量が総重量の写しになる」: 元 1000/1000、入力 400 → rest 600/600、part 400/400
  - 「厳密な区分は入庫重量を入力から引く」: 元 1000/950、入力 400/380 → rest 600/570、part 400/380
  - 「厳密な区分で入庫重量が空なら振り分ける総重量を使う」: 元 1000/1000、入力 400/null → part 400/400
  - 「振り分ける総重量が元と等しい・超える・0・負なら grossQuantity に SPLIT_GROSS_MESSAGE」: 1000, 1200, 0, -1
  - 「厳密な区分で入庫重量が元以上・0 以下なら inboundQuantity に誤り」: 元 1000/950、入力 400/950 と 400/0
  - `SplitLineInput` が quantity の空と 0 を誤りにする

- [ ] **Step 2: `pnpm test:unit src/features/purchases/rules/line-split.test.ts` で落ちるのを見る**
- [ ] **Step 3: 実装する**（厳密でない区分は `input.inboundQuantity` を無視して総重量を使う）
- [ ] **Step 4: 同じコマンドで通るのを見る**
- [ ] **Step 5: コミット**

### Task 2: 振り分けのユースケース

**Files:**
- Create: `src/features/purchases/server/split-purchase-line.ts`
- Modify: `src/features/purchases/server/settle-purchase-line.ts`（伝票を入力に組み直す部分を、同じファイルの export する関数 `toSaveInput(doc, categories, version)` に切り出して両方で使う）
- Modify: `src/features/purchases/index.ts`（`SplitLineInput`・`splitPurchaseLine` を export）
- Test: `src/features/purchases/server/split-purchase-line.int.test.ts`

**Interfaces:**
- Consumes: Task 1 の `SplitLineInput`・`splitLine`・`SPLIT_GROSS_MESSAGE`
- Produces: `splitPurchaseLine(userId: string, input: SplitLineInput, db?: Db): Promise<{ id: string; version: number }>`

- [ ] **Step 1: 結合テストを書く**（fixtures は `settle-purchase-line.int.test.ts` と同じ `@/testing/purchase-fixtures`）
  - 「総重量 1000 の未確定の明細から 400 を振り分けると、元が 600 で未確定、すぐ後ろに 400 の確定した明細が増える」: line_no の順、元の id が同じ、新しい明細の quantity・unit_price が入力どおり、入庫重量の合計 1000
  - 「付帯数量は元の明細に残る」
  - 「版が違えば CONFLICT_MESSAGE」
  - 「元の明細が確定済みなら BusinessError（invalid_input）で保存しない」（版の数が増えない）
  - 「総重量が等しいと grossQuantity の欄に SPLIT_GROSS_MESSAGE」
  - 「支払に入った伝票は伝票 1 と同じ誤り」（`settle-purchase-line.int.test.ts` の支払の確かめ方にそろえる）
- [ ] **Step 2: `pnpm test:integration src/features/purchases/server/split-purchase-line.int.test.ts` で落ちるのを見る**
- [ ] **Step 3: 実装する**（伝票を読む → 版の確認 → 対象が未確定・総重量が正でなければ `new BusinessError("invalid_input", INVALID_INPUT_MESSAGE)` → `splitLine` の誤りは `new BusinessError("invalid_input", INVALID_INPUT_MESSAGE, fieldErrors)` → `toSaveInput` の明細を差し替えて `savePurchase`）
- [ ] **Step 4: 振り分けと確定の両方の結合テストが通るのを見る**
- [ ] **Step 5: コミット**

### Task 3: 画面と E2E

**Files:**
- Modify: `src/features/purchases/server/supplier-flow.ts`（`FlowPurchaseRow` に `requiresStrictInboundQuantity: boolean` を足す）
- Modify: `src/app/(app)/purchases/flow/actions.ts`（`splitPurchaseLineAction`。`settlePurchaseLineAction` と同じ形）
- Modify: `src/app/(app)/purchases/flow/page.tsx`（Action を渡す）
- Modify: `src/features/purchases/components/supplier-flow.tsx`（［振り分け］と入力行）
- Modify: `e2e/supplier-flow.spec.ts`

**Interfaces:**
- Consumes: Task 2 の `splitPurchaseLine`・`SplitLineInput`

- [ ] **Step 1: E2E を書く**: 「総重量 1000 の未確定の明細から 400 を振り分けて確定する」。元の行が 600 で「未確定」、その下の行が 400 で金額が出る、合計の総重量が 1000 のまま
- [ ] **Step 2: 画面を作る**: ［振り分け］は `quantity === null && !paid && grossQuantity > 0` の行だけ。入力は「振り分ける総重量」「入庫重量」（`requiresStrictInboundQuantity` のときだけ）「清算重量」「単価」（既定は行の単価）。誤りは入力欄の下。保存後は表を読み直す
- [ ] **Step 3: `pnpm exec opennextjs-cloudflare build` の後、`pnpm test:e2e e2e/supplier-flow.spec.ts` が通るのを見る。画面を目で確かめる**
- [ ] **Step 4: `node scripts/verify.mjs` が通るのを見てコミット**
