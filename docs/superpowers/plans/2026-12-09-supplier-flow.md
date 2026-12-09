# 仕入先ごとの流れ（伝票 5）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 仕入先 × 品目 × 期間で仕入明細と販売明細を左右に並べ、その場で清算重量・単価を入れて仕入を確定できる画面 `/purchases/flow` を作る。

**Architecture:** purchases 機能に、絞り込みの規則（`rules/supplier-flow.ts`）、読み出し（`server/supplier-flow.ts`。販売明細の読み出しも当面ここ）、1 明細だけ直すユースケース（`server/settle-purchase-line.ts`。中で伝票 1 の `savePurchase` を通す）を足し、`app/(app)/purchases/flow/` に画面を置く。

**Tech Stack:** Next.js 16 App Router・Drizzle + postgres.js・zod・Vitest（unit / int）・Playwright

**Spec:** `docs/superpowers/specs/2026-12-09-supplier-flow-design.md`

## Global Constraints

- 文言（そのまま）: `仕入先ごとの流れ`・`仕入先と品目を選んでください`・`未確定`・`単価未入力`・`支払済み`・`入力`・`保存`・`やめる`・`仕入`・`販売`
- 対象の区分: `pricing_mode = 'weight_settlement'` かつ `split_inventory_by_supplier = true`、利用停止でない
- 仕入は `kind = 'purchase'`・`voided_at IS NULL`・明細の `partner_id` が仕入先。販売は `sales_documents.voided_at IS NULL`・`sales_lines.source_partner_id` が仕入先。品目は規格（`specs.item_id`）を通じて
- 期間は伝票 2 の `parsePeriod`・`periodPreset`（既定は当月、JST）。日付の表示は `formatDateSlash`（ADR 014）
- 1 画面の行の上限 `FLOW_ROW_LIMIT = 500`（仕入・販売それぞれ）。超えたら上限までを出し「件数が多いので期間を絞ってください」
- 合計は SQL の集計でよい（ADR 015 の F7）。金額は保存済みの `line_amount` を足すだけ
- 保存は `settlePurchaseLine` だけ（画面から Drizzle を呼ばない）。版が違えば伝票 1 と同じ conflict の誤り
- 層の決まり: `docs/conventions/`（ADR 015 で画面は同じ機能の server から `import type` 可）

## Review Focus

1. 画面を開いた後にほかの人が同じ仕入を保存した → 古い版で保存すると conflict で止まり、何も変わらない（Task 1 の int テスト）
2. 支払に入った仕入（`settlement_unit_id` あり）の明細 → 画面では「支払済み」で直せず、サーバーでも拒む（Task 1）
3. 複数明細の仕入で 1 明細だけ確定 → ほかの明細・ヘッダ・付帯が保存前と同じ（Task 1）
4. 販売明細の仕入先が空（生産者分割 OFF だった頃の販売など）・別の仕入先 → 右に出ない（Task 1）
5. 清算重量を空にして保存 → 未確定に戻り金額が空（WinUI Q-059。Task 1）

---

### Task 1: 絞り込みの規則・読み出し・1 明細の確定

**Files:**
- Create: `src/features/purchases/rules/supplier-flow.ts`・`supplier-flow.test.ts`、`src/features/purchases/server/supplier-flow.ts`・`supplier-flow.int.test.ts`、`src/features/purchases/server/settle-purchase-line.ts`・`settle-purchase-line.int.test.ts`
- Modify: `src/features/purchases/index.ts`、必要なら `src/testing/purchase-fixtures.ts`（販売明細を作る fixture）

**Interfaces:**
- Produces（rules）:
  - `type SupplierFlowFilter = { partnerId: string | null; itemId: string | null; from: DateOnly; to: DateOnly }`
  - `parseFlowFilter(query: Query, today: DateOnly): SupplierFlowFilter`（不正な ID は null。期間は `parsePeriod`）
  - `toFlowQuery(f: SupplierFlowFilter): string`
  - `SettleLineInput`（zod）: `{ documentId: guid, version: int, lineId: guid, quantity: string（空可）, unitPrice: string }`
- Produces（server）:
  - `listFlowChoices(db?): Promise<{ partners: {id,name}[]; items: {id,name,categoryName}[] }>`
  - `readSupplierFlow(f: SupplierFlowFilter & {partnerId: string; itemId: string}, db?): Promise<SupplierFlow>`。`SupplierFlow = { purchases: FlowPurchaseRow[]; purchaseTotals: { gross, inbound, settled, amount, unsettledCount }; sales: FlowSaleRow[]; salesTotal: string; truncated: boolean }`
  - `FlowPurchaseRow = { documentId, version, lineId, purchaseDate, number, specLabel, grossQuantity, inboundQuantity, quantity (null=未確定), unitPrice, lineAmount (null), paid: boolean }`
  - `FlowSaleRow = { lineId, salesDate, number, customerName, specLabel, quantity, unitPrice }`
  - `settlePurchaseLine(userId: string, input: SettleLineInput, db?): Promise<{ id: string; version: number }>`

- [ ] **Step 1: テストを先に書く**
  - unit `parseFlowFilter`: 空 → partner・item が null・当月 / 不正な guid → null / `toFlowQuery` と往復で同じ
  - int `readSupplierFlow`（fixture: 重量清算・生産者分割 ON の区分、規格 2 つの品目、仕入先 A・B）:
    - A の仕入 2 件（1 件未確定）だけ出る。B の仕入・取消した仕入・収穫・期間外・別の品目は出ない
    - 販売は `source_partner_id = A` の明細だけ。仕入先 NULL・B・取消・期間外は出ない
    - 合計: `gross`・`inbound` は全行、`settled`・`amount` は確定分だけ、`unsettledCount = 1`
    - 支払に入った仕入の行は `paid = true`
  - int `settlePurchaseLine`:
    - 2 明細の仕入で 1 明細に清算重量 `98`・単価 `200` → その明細の `quantity = 98`・`line_amount` が伝票 1 の詳細で同じ値を保存したときと同じ。もう 1 明細・ヘッダ・付帯は前と同じ。版が 1 増え、版の記録が 1 つ増える
    - 古い版 → conflict、何も変わらない
    - `settlement_unit_id` あり → 伝票 1 と同じ誤り
    - 清算重量 `""` → 未確定（`quantity`・`line_amount` が NULL）
    - 別の伝票の明細 ID → notFound
- [ ] **Step 2: 落ちることを確かめる** — `pnpm test:unit src/features/purchases/rules/supplier-flow.test.ts`、`pnpm test:integration src/features/purchases/server/supplier-flow.int.test.ts src/features/purchases/server/settle-purchase-line.int.test.ts` が FAIL
- [ ] **Step 3: 作る**
  - `readSupplierFlow`: 仕入と販売を 1 本ずつの SQL で `limit FLOW_ROW_LIMIT + 1`（超えたら `truncated`）、合計は別の集計 SQL。規格の表示は既存の `specTitle`。裏の規格の条件は ADR 015 の共通の式
  - `settlePurchaseLine`: `readDocument`（`purchase-forms.ts`）で今の伝票を `SavePurchaseInput` に組み立て、その明細の `quantity`・`unitPrice` だけ替えて `savePurchase` を呼ぶ（版は入力の `version`）。組み立てで値を落とさないこと（付帯・メモ・税・入庫重量・総重量）
  - 販売の読み出しの置き場に `// shortcut: 販売の機能が無いので purchases に置く。販売の機能を作るときに移す`
- [ ] **Step 4: 通ることを確かめる** — Step 2 のコマンドが PASS、`node scripts/verify.mjs` PASS
- [ ] **Step 5: コミット** — `feat: 仕入先ごとの流れの読み出しと 1 明細の確定`

### Task 2: 画面と E2E

**Files:**
- Create: `src/app/(app)/purchases/flow/page.tsx`・`actions.ts`、`src/features/purchases/components/supplier-flow.tsx`（左右の表と行の入力）・`supplier-flow-filter.tsx`、`e2e/supplier-flow.spec.ts`
- Modify: `src/app/(app)/nav-items.ts`（仕入の子に「仕入先ごとの流れ」。下書きの前）、仕入一覧の明細ごとの行（未確定の行に `/purchases/flow?partner=…&item=…` へのリンク）、`e2e/global-teardown.ts`（E2E の販売を消すなら）

**Interfaces:**
- Consumes: Task 1 の `parseFlowFilter`・`toFlowQuery`・`listFlowChoices`・`readSupplierFlow`・`settlePurchaseLine`・`SettleLineInput`

- [ ] **Step 1: E2E を先に書く**（`e2e/purchases.spec.ts` の `seed` に倣う。名前は `E2E` で始める。販売は fixture か SQL で入れる）
  - `仕入先と品目を選ぶ → 左に仕入（未確定の行は「未確定」）、右に販売と合計が出る`
  - `未確定の行で［入力］→ 清算重量・単価 → ［保存］→ 行が確定し金額が出る。仕入の詳細を開くと同じ清算重量・金額`
  - `仕入一覧（明細ごと）の未確定の行のリンクから開くと、その仕入先・品目で絞り込まれている`
  - スクリーンショット（1280px と 390px）
- [ ] **Step 2: 作る** — 絞り込みは URL（伝票 2 と同じ）。Server Action は `requireUser` → `SettleLineInput` で検証 → `settlePurchaseLine` → refresh。誤りは `FormMessage`。支払済みの行は［入力］を出さない。`truncated` なら上限の文言
- [ ] **Step 3: 確かめる** — `node scripts/verify.mjs` PASS、`pnpm exec opennextjs-cloudflare build` の後 `pnpm test:e2e e2e/supplier-flow.spec.ts e2e/purchases.spec.ts` PASS、スクリーンショットを見て崩れ・はみ出しが無い
- [ ] **Step 4: コミット** — `feat: 仕入先ごとの流れの画面と E2E`
