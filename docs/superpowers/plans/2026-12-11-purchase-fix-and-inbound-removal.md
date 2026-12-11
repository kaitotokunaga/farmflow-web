# 仕入の確定と入庫重量の廃止（販売 3） Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 重量清算の仕入・収穫の明細を人が［確定］すると在庫と紐づけの候補から消えるようにし、入庫重量をなくす。

**Architecture:** `purchase_lines.fixed_at` を足し、`inbound_quantity`・`requires_strict_inbound_quantity` を消す（1 本のマイグレーション）。在庫ビューを設計 §4.2 の数え方に組み直す。確定・取り消しは purchases の server のユースケース、確定した明細の守りは purchases（仕入側）と sales（販売側）の server に入れ、ロックの順を「販売の伝票 → 仕入の明細（ID 昇順）」に揃える。

**Tech Stack:** Next.js 16 App Router・Drizzle（postgres.js）・zod・Vitest（unit／integration）・Playwright・shadcn/ui

**Spec:** `docs/superpowers/specs/2026-12-11-purchase-fix-and-inbound-removal-design.md`（以下「設計」）

## Global Constraints

- 層・import の決まりは AGENTS.md と `docs/conventions/`。別の機能は `index.ts` からだけ。purchases の server は sales の表を `@/platform/db/schema` から直接読む（販売 1 と同じ。F1）
- スキーマの変更は `src/platform/db/schema/` を直して `pnpm db:generate`。生成された SQL を読む。適用済みのマイグレーション（`drizzle/0000`〜`0008`）は直さない。手元の開発 DB への `pnpm db:migrate` は依頼者が流す（テスト DB は結合テストの globalSetup が当てる）
- `src/legacy-port/` は読むだけ（直さない）。入庫重量の期待値は台帳 `docs/superpowers/plans/2026-12-04-domain-port-test-ledger.md` に「廃止（F-035・販売 3）」と書いて閉じる
- 書き込みは `runInTransaction` の 1 ユースケース。版は `appendVersion`
- 確定の対象: 区分の `pricing_mode = 'weight_settlement'` の明細（仕入・収穫）。確定の条件: 清算重量（`quantity`）が入っている・伝票が取り消されていない・伝票が支払に入っていない（`settlement_unit_id` が null）
- ロックの順: 販売の伝票 → 仕入の明細（ID の昇順）。販売側は仕入の明細を `for share`、仕入側は `for update`
- 文言（そのまま使う）:
  - `fixedLineMessage(lineNo, action)` = 「明細 No.{lineNo} は確定しているため、{action}。確定を取り消してから直してください。」（action: 「総重量を変えられません」「清算重量を変えられません」「規格を変えられません」「仕入先を変えられません」「消せません」「仕入を削除できません」「振り分けられません」）
  - `FIX_REQUIRES_QUANTITY_MESSAGE` = 「清算重量を入れてから確定してください。」
  - `FIX_NOT_WEIGHT_MESSAGE` = 「重量清算の明細だけ確定できます。」
  - `FIX_PAID_MESSAGE` = 「支払に入っているため、確定・確定の取り消しはできません。」
  - `ALLOCATION_FIXED_MESSAGE` = 「選んだ仕入の明細は確定しています。選び直すか、確定を取り消してください。」
  - `fixedAllocationMessage(documentNumber)` = 「仕入 {documentNumber} の明細は確定しているため、この紐づけは変えられません。」
  - 画面の印: 「確定済み」、ボタン: ［確定］［確定を取り消す］

## Review Focus

1. 清算重量が入っているが確定していない重量清算の明細 — 在庫に総重量で残り、候補にも出る（清算重量の有無で判定しない）→ Task 1・3 のテスト
2. 確定を取り消した明細 — 在庫と候補に戻り、紐づいた販売の kg も在庫から引かれ直す → Task 1・3 のテスト
3. 確定した明細に紐づいた販売を開いて、紐づけと関係ない単価だけ直して保存 — 保存できる（紐づけは同じ kg のまま）→ Task 3 のテスト
4. 紐づけないで保存した重量清算の販売 — 在庫を減らさず、在庫見込みのバッジも出ない。標準の区分の紐づけない販売は今のまま引く → Task 1・3 のテスト
5. 収穫（清算重量＝総重量で保存）— 保存しただけでは在庫から消えず、収穫の詳細で［確定］すると消える → Task 1・3 のテスト

---

### Task 1: 入庫重量の廃止・`fixed_at`・在庫の数え方

列を消すと型が通らないので、消すことと呼び出し元の直しを 1 つの Task でする。確定のユースケースはまだ作らない（`fixed_at` は表とビューだけ）。

**Files:**
- Modify: `src/platform/db/schema/purchases.ts`（`inboundQuantity` と check を消し、`fixedAt: timestamp("fixed_at", { withTimezone: true })` を足す）、`src/platform/db/schema/masters.ts`（`requiresStrictInboundQuantity` と `item_categories_strict_inbound_check` を消す）、`src/platform/db/schema/views.ts`（在庫と付帯の在庫を設計 §4.2 の数え方に）
- Create: `drizzle/0009_*.sql`（`pnpm db:generate`。ビューの作り直しが入っているか読む）
- Modify（入庫重量を消す）: 上の「Files」以外で `rg "inboundQuantity|inbound_quantity|requiresStrictInbound|requires_strict_inbound|入庫重量" src e2e` に出るファイル（`src/legacy-port/` を除く）。masters（区分の入力・規則・画面）、purchases（入力の検査・金額・下書き・振り分けの規則・版のスナップショット・フォーム・明細のカード・スマホの［＋仕入］・仕入先ごとの流れ・保存・収穫の保存）、sales（候補の残りは総重量から）、migration（copy・precheck・fixtures・snapshots の読み込み）、testing の fixtures、E2E
- Modify: `docs/superpowers/plans/2026-12-04-domain-port-test-ledger.md`（入庫重量の期待値を「廃止（F-035・販売 3）」で閉じる）
- Test: `src/platform/db/schema/views.int.test.ts`

**Interfaces:**
- Produces: `purchaseLines.fixedAt`（Date | null）。在庫ビュー `inventory_balances`・`inventory_balance_auxiliaries` の数え方（設計 §4.2）

- [ ] **Step 1:** `views.int.test.ts` に結合テストを足す（規格 × 仕入先で在庫ビューを読む）:
  - 重量清算の明細 総重量 500・清算重量なし → 在庫 500。清算重量 480 を入れても `fixed_at` が null なら 500（Review Focus 1）。`fixed_at` を入れると 0
  - 紐づけた販売 300（未確定の明細へ）→ 200。明細に `fixed_at` を入れると 0（紐づけた 300 も引かれない）
  - 紐づけない販売 100（重量清算の区分）→ 在庫を減らさない。標準の区分の紐づけない販売 100 → 今のまま引く（Review Focus 4）
  - 付帯: 仕入の明細の付帯 10 箱 → 10。`fixed_at` を入れると 0。販売の付帯は最初の紐づけの明細が未確定のときだけ引く
  - 収穫（重量清算の区分、清算重量＝総重量で保存）→ 総重量で在庫に入る（Review Focus 5）
- [ ] **Step 2:** `pnpm test:integration` で落ちるのを見る
- [ ] **Step 3:** スキーマとビューを直し、`pnpm db:generate`。生成 SQL を読む（`ALTER TABLE … DROP COLUMN`・`ADD COLUMN fixed_at`・ビューの `CREATE OR REPLACE`/作り直し）
- [ ] **Step 4:** 入庫重量を呼び出し元から消す（入力欄・検査の文言 `INBOUND_QUANTITY_MESSAGE`・`SPLIT_INBOUND_MESSAGE`・既定値・表示の列・区分の「入庫重量を厳密に管理」）。テストの期待値も直す
- [ ] **Step 5:** `node scripts/verify.mjs` が通る。`rg "inbound|入庫重量" src e2e -g '!src/legacy-port/**'` が何も出さない
- [ ] **Step 6:** コミットは統括が行う（`feat: 入庫重量をなくし、確定の印と在庫の数え方を足す`）

### Task 2: 切替の旧データ（設計 §4.7）

**Files:**
- Modify: `src/migration/copy-documents.ts`（重量清算の明細で清算重量があるもの、と旧の収穫の明細は `fixed_at` に切替の時刻を入れて移す）、`src/migration/postcheck.ts`（在庫・付帯の在庫の比較を一致の検査から外し、差を報告に出す）、`src/migration/precheck.ts`（Task 1 で消えていなければ入庫重量・厳密な区分の検査を消す）
- Test: `src/migration/copy.int.test.ts`、`src/migration/run-cutover.int.test.ts`

**Interfaces:**
- Consumes: Task 1 の `fixedAt`

- [ ] **Step 1:** テストを書く: 旧の重量清算の明細（清算重量あり）→ `fixed_at` が入る。清算重量なし → null。旧の収穫 → 入る。標準の明細 → null。postcheck は在庫が旧と違っても失敗にせず、報告に差の行が出る
- [ ] **Step 2:** `pnpm test:integration` で落ちるのを見る
- [ ] **Step 3:** 実装する（切替の時刻は 1 回の実行で 1 つの値）
- [ ] **Step 4:** `pnpm test:integration` が通る
- [ ] **Step 5:** コミットは統括が行う（`feat: 切替で清算済みの重量清算の明細と収穫を確定済みにする`）

### Task 3: 確定・取り消しのユースケースと、確定した明細の守り

**Files:**
- Create: `src/features/purchases/rules/line-fix.ts`（＋ `.test.ts`）— 文言と `fixRefusal(line): string | null`（確定できない理由。順に 重量清算でない → `FIX_NOT_WEIGHT_MESSAGE`、清算重量なし → `FIX_REQUIRES_QUANTITY_MESSAGE`、支払に入っている → `FIX_PAID_MESSAGE`）・`fixedLineMessage(lineNo, action)`・`FixLineInput`（zod: `documentId`・`version`・`lineId`）
- Create: `src/features/purchases/server/fix-purchase-line.ts`（＋ `.int.test.ts`）— `fixPurchaseLine(userId, input)`・`unfixPurchaseLine(userId, input)`。明細を `for update` でロック → 判定 → `fixed_at` を入れる／空にする → `appendVersion(tx, "purchase", …, "updated", snapshot)`。仕入・収穫のどちらの伝票でも使える
- Modify: `src/features/purchases/server/{save-purchase.ts,save-harvest.ts,settle-purchase-line.ts,split-purchase-line.ts,delete-purchase.ts,line-allocations.ts}` — 確定した明細の総重量・清算重量・規格・仕入先の変更、明細の削除、伝票の取消、振り分けを `fixedLineMessage` で拒む（単価・メモは通す）。取消・削除・確定は仕入の明細を ID 昇順で `for update` してから紐づけを読む（F-038）。FK で落ちた削除は `allocatedLineMessage` で返す
- Modify: `src/features/purchases/rules/version-snapshot.ts`（明細に `fixedAt` を入れる）
- Modify: `src/features/sales/server/{allocation-candidates.ts,save-sales.ts,delete-sales.ts,sales-forms.ts}` と `src/features/sales/rules/{allocation.ts,stock-forecast.ts}` — 候補は `fixed_at is null`。保存は販売の伝票のロックのあと、新旧の紐づけ先の仕入の明細を ID 昇順で `for share` し、新しく選んだ明細が確定済みなら `ALLOCATION_FIXED_MESSAGE`、確定済みの明細への既存の紐づけの kg が変わる・外れるなら `fixedAllocationMessage(仕入番号)`。取消も確定済みへの紐づけがあれば `fixedAllocationMessage`。紐づけない重量清算の明細は在庫見込みと不足の確認から外す
- Modify: `src/features/purchases/index.ts`・`src/features/sales/index.ts`（export）

**Interfaces:**
- Consumes: Task 1 の `fixedAt`
- Produces: `fixPurchaseLine`・`unfixPurchaseLine`（purchases の index から）、`FixLineInput`、`fixRefusal`、`fixedLineMessage`、文言の定数。sales の `AllocationCandidate` は確定済みを含まない。販売のフォームの読み出し（`getSalesForm`）の紐づけの行に `fixed: boolean` を足す（Task 4 の画面が使う）

- [ ] **Step 1:** 規則の単体テスト: `fixRefusal` の 3 つの理由と順、確定できるとき null。`fixedLineMessage(2, "消せません")` が「明細 No.2 は確定しているため、消せません。確定を取り消してから直してください。」
- [ ] **Step 2:** 結合テスト:
  - 確定 → `fixed_at` が入り版が 1 つ増える。取り消し → null。条件を満たさないと文言で拒む（清算重量なし・標準の区分・支払に入っている）
  - 確定した明細: 総重量を変える保存・明細の削除・伝票の取消・振り分け → `fixedLineMessage`。単価だけ変える保存 → 通る
  - 収穫の明細も確定・取り消しできる（Review Focus 5）
  - 候補に確定済みが出ない。清算重量ありで未確定は出る（Review Focus 1）。取り消すと出る（Review Focus 2）
  - 販売の保存: 確定済みの明細を新しく選ぶ → `ALLOCATION_FIXED_MESSAGE`。確定済みへの既存の紐づけの kg を変える・外す → `fixedAllocationMessage`。同じ販売の単価だけ変える → 通る（Review Focus 3）。その販売の取消 → `fixedAllocationMessage`
  - 紐づけない重量清算の明細だけの販売は、在庫が足りなくても不足の確認を求めない
- [ ] **Step 3:** `pnpm test:unit` と `pnpm test:integration` で落ちるのを見る
- [ ] **Step 4:** 実装する
- [ ] **Step 5:** `node scripts/verify.mjs` が通る
- [ ] **Step 6:** コミットは統括が行う（`feat: 仕入の明細の確定と取り消し、確定した明細と紐づけの守り`）

### Task 4: 画面（伝票 5・収穫・販売）と E2E

**Files:**
- Modify: `src/features/purchases/server/supplier-flow.ts`（行に `allocatedQuantity`（取り消していない販売の紐づけの合計）・`fixed`・`linkedSales` を足す）、`src/features/purchases/rules/supplier-flow.ts`（差 `総重量 − 紐づいた kg` の表示の関数。テストつき）、`src/features/purchases/components/supplier-flow.tsx`（列: 総重量・紐づいた kg（押すと販売への一覧。`linked-sales-links.tsx`）・清算重量・差・［確定］／「確定済み」［確定を取り消す］。確定済みの行は［入力］を出さない）
- Modify: `src/app/(app)/purchases/flow/actions.ts`・`src/app/(app)/harvests/actions.ts`（`fixLineAction`・`unfixLineAction`: `requireUser` → `FixLineInput` → 呼ぶ）
- Modify: 収穫の詳細（`src/features/purchases/components/harvest-form.tsx`）の明細ごとに［確定］／［確定を取り消す］と「確定済み」。確定済みの明細の総重量・規格は読むだけ
- Modify: 仕入の詳細（`purchase-line-card.tsx`）の確定済みの明細に「確定済み」、総重量・清算重量・規格・仕入先を読むだけに
- Modify: `src/features/sales/components/allocation-editor.tsx`（`fixed` の紐づけ行は読むだけ・「確定済み」・×なし）、`sales-form.tsx`（紐づけない重量清算の明細に在庫見込みのバッジを出さない）
- Modify: `e2e/supplier-flow.spec.ts`・`e2e/sales.spec.ts`・`e2e/harvests.spec.ts`

**Interfaces:**
- Consumes: Task 3 の `fixPurchaseLine`・`unfixPurchaseLine`・`FixLineInput`、`getSalesForm` の紐づけ行の `fixed`

- [ ] **Step 1:** E2E:
  - 伝票 5: 重量清算の仕入に販売を 300kg 紐づけ → 行に「紐づいた 300kg」と差が出る → 清算重量を入れて保存 → まだ候補に出る（販売の［仕入を選ぶ］で見える）→［確定］→ 「確定済み」、販売の候補に出ない →［確定を取り消す］→ 候補に戻る
  - 販売の詳細: 確定した明細への紐づけ行が読むだけで「確定済み」
  - 収穫: 保存 →［確定］→「確定済み」
  - スクリーンショット `supplier-flow-fix.png`
- [ ] **Step 2:** 画面を作る
- [ ] **Step 3:** `node scripts/verify.mjs` が通る。`pnpm exec opennextjs-cloudflare build` のあと `pnpm exec playwright test e2e/supplier-flow.spec.ts e2e/sales.spec.ts e2e/harvests.spec.ts e2e/purchases.spec.ts` が通る（裏で流す）
- [ ] **Step 4:** コミットは統括が行う（`feat: 仕入先ごとの流れと収穫で確定、販売で確定済みの紐づけを読むだけに`）

### Task 5: 振り分けの付帯数量と紐づけ（設計 §4.5）

**Files:**
- Modify: `src/features/purchases/rules/line-split.ts`（＋テスト）— `SplitLineInput` に `auxiliaries: { auxiliaryQuantityTypeId: Id; quantity: DecimalText }[]`（既定は空 = 0）と `moveAllocationIds: Id[]` を足す。付帯の数量は元の明細の同じ区分の数量を超えられない（`SPLIT_AUXILIARY_MESSAGE` = 「元の付帯数量より小さい値を入れてください。」。0 は可）
- Modify: `src/features/purchases/server/split-purchase-line.ts`（＋結合テスト）— 付帯を分け、`moveAllocationIds` の紐づけを新しい明細へ付け替える。移す紐づけの販売の伝票を先にロック（ID 昇順）→ 仕入の明細をロック → 状態を確かめ直す。移した販売ごとに `appendVersion(tx, "sales", …, "updated", …)`。請求に入っている販売も移せる。新しい明細は確定していない
- Modify: `src/features/purchases/components/supplier-flow.tsx` の振り分けのダイアログ — 付帯の欄（区分ごと、既定 0）と、紐づけごとの「元に残す／新しい明細へ移す」（既定は元に残す）
- Modify: `e2e/supplier-flow.spec.ts`

**Interfaces:**
- Consumes: Task 3 の守り（確定済みは振り分けを拒む）

- [ ] **Step 1:** テスト: 付帯 10 箱のうち 4 箱を分ける → 元 6・新 4、在庫の付帯の合計は変わらない。元より多い → 文言。紐づけ 2 つのうち 1 つを移す → 新しい明細に付き、その販売の版が 1 つ増え、在庫の合計は変わらない。請求に入っている販売の紐づけも移せる。E2E: ダイアログで付帯と紐づけを選んで振り分け
- [ ] **Step 2:** 落ちるのを見る
- [ ] **Step 3:** 実装する
- [ ] **Step 4:** `node scripts/verify.mjs` と `e2e/supplier-flow.spec.ts` が通る
- [ ] **Step 5:** コミットは統括が行う（`feat: 仕入明細の振り分けで付帯数量と紐づけを分ける`）
