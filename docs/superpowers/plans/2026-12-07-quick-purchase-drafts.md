# スマホの［＋仕入］と仕入の下書き（伝票 4） Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** ヘッダの［＋仕入］から開くスマホ向けのクイック仕入（1 明細）と、仕入の下書き（保存・一覧・仕上げ・削除）を作る。

**Architecture:** 新しい表 `purchase_drafts`（`src/platform/db/schema/purchases.ts` に足し、`pnpm db:generate`）。規則は `src/features/purchases/rules/purchase-draft.ts`、サーバーは `server/purchase-drafts.ts`（下書きの読み書き）と `server/quick-purchase.ts`（クイックの値・最近使った順）、`savePurchase` に `draftId` を足して同じトランザクションで仕上げ済みにする。画面は `components/quick-purchase-form.tsx`・`purchase-draft-list.tsx`、ルートは `src/app/(app)/purchases/quick/`・`purchases/drafts/`。

**Tech Stack:** Next.js 16 App Router、Drizzle（マイグレーションは `pnpm db:generate`、生成した SQL を読む）、zod、shadcn・`NativeSelect`、Vitest、Playwright（スマホの幅 390px）。

**Spec:** `docs/superpowers/specs/2026-12-07-quick-purchase-drafts-design.md`

## Global Constraints

- 層は AGENTS.md の表のとおり。書き込みは機能の server のユースケース（`runInTransaction`）を通す。client の部品は `../rules/...` を直接 import
- 書く前に `docs/conventions/` と、お手本として伝票 1・2 のコード（`save-purchase.ts`・`purchase-forms.ts`・`purchase-form.tsx`・`purchase-list.tsx`）を読む
- スキーマは `src/platform/db/schema/` が正。`pnpm db:generate` で作り、生成された SQL を読む。適用済みのマイグレーションは直さない。手元の DB（docker `farmflow-pg-test`、5433）の `farm_flow_web_test` にだけ当てる（テストの仕組みに従う）。本番には当てない
- 見える文言（そのまま使う）: `＋仕入`、`クイック仕入`、`下書き`、`仕入として保存`、`下書きとして保存`、`仕上げる`、`クイックで続ける`、`削除`、`規格未定`、`この下書きはもう仕上げられています。`、`下書きはありません`、`区分を選んでください。`
- 下書きで必須は区分だけ。「仕入として保存」は伝票 1 の `SavePurchaseInput` が通る値がそろったときだけ（仕入日・仕入先・規格・数量（重量清算は総重量）。単価は空なら 0）
- 重量清算の区分は、クイックでは総重量だけ入れ、入庫重量は総重量と同じ、清算重量は空（未確定）
- 最初の単価は単価表から仕入日で（`resolveUnitPrice`。伝票 1 と同じ）
- 下書きは在庫・買掛・仕入一覧・合計に入らない
- 日付の表示は `formatDateSlash`（ADR 014）
- 完了は `node scripts/verify.mjs`。画面は E2E（スマホの幅）と目視（スクリーンショット）

## Review Focus

1. 同じ下書きを 2 つの画面で同時に仕上げても、仕入は 1 つしかできない（2 つ目は `この下書きはもう仕上げられています。`）（Task 2）
2. 下書きの区分・取引先・品目・規格が後で停止・取消されても、一覧と仕上げの画面が落ちない（停止したものは選べるまま残す。伝票 1 の考え方）（Task 2）
3. 規格を使う区分で品目だけ選んだ下書きは「仕入として保存」できず、下書きにはできる（Task 1）
4. 下書きの数量・単価が数値として壊れていても（桁あふれ）、保存で分かる誤りになる（Task 1）
5. スマホ 390px で、クイック仕入の入力欄とボタンが横にはみ出さず、キーボードを出しても保存のボタンに届く（Task 3）

---

### Task 1: 下書きの表と規則

**Files:**
- Modify: `src/platform/db/schema/purchases.ts`（`purchaseDrafts`）、`src/platform/db/schema/index.ts`（出していれば）
- Create: `drizzle/0006_*.sql`（`pnpm db:generate` が作る）
- Create: `src/features/purchases/rules/purchase-draft.ts`・`purchase-draft.test.ts`

**Interfaces:**
- Produces:
  ```ts
  // schema
  export const purchaseDrafts: PgTable; // 列は設計 §4.4。auxiliaries は jsonb の [{ typeId: string; quantity: string }]
  // rules
  export const SavePurchaseDraftInput: z.ZodType; // { id: guid|null, categoryId: guid（必須、誤りは「区分を選んでください。」）, purchaseDate: DateOnly|null, partnerId: guid|null, itemId: guid|null, specId: guid|null, grossQuantity: DecimalText|null, quantity: DecimalText|null, unitPrice: DecimalText|null, memo: string|null, auxiliaries: [{ typeId: guid, quantity: DecimalText }] }
  export type SavePurchaseDraftInput = z.infer<typeof SavePurchaseDraftInput>;
  export const DRAFT_COMPLETED_MESSAGE = "この下書きはもう仕上げられています。";
  export type QuickValues = { categoryId: string|null; purchaseDate: DateOnly|null; partnerId: string|null; specId: string|null; grossQuantity: string; quantity: string; unitPrice: string; memo: string; auxiliaries: Record<string, string> };
  export function canSaveAsPurchase(v: QuickValues, category: { pricingMode: PricingMode } | null): boolean;
  export function quickToPurchaseLine(v: QuickValues, category: { pricingMode: PricingMode }): { grossQuantity: string|null; inboundQuantity: string; quantity: string|null; unitPrice: string }; // 標準: inbound = quantity = 数量。重量清算: gross = inbound = 総重量、quantity は null（未確定）。単価の空は "0"
  export function orderByRecent<T extends { id: string }>(items: readonly T[], recentIds: readonly string[]): T[]; // recentIds の順を先に、残りは元の順
  ```

- [ ] **Step 1: 失敗するテストを書く**（`purchase-draft.test.ts`）
  - `SavePurchaseDraftInput` は区分だけで通る、区分なしは `区分を選んでください。`、数量 `"1".repeat(15)` は伝票 1 の桁の誤り、空文字の数量・単価は null
  - `canSaveAsPurchase`: 仕入日・仕入先・規格・数量がそろえば true（標準）、規格なしは false、重量清算は総重量があれば true（数量は要らない）、数量 0 は false
  - `quickToPurchaseLine`: 標準 `{ grossQuantity: null, inboundQuantity: "10", quantity: "10", unitPrice: "0" }`（単価空）、重量清算 `{ grossQuantity: "50", inboundQuantity: "50", quantity: null, … }`
  - `orderByRecent([{id:"a"},{id:"b"},{id:"c"}], ["c","x","a"])` → `c, a, b`
- [ ] **Step 2: 失敗を確かめる** — `pnpm test:unit src/features/purchases/rules/purchase-draft.test.ts` → FAIL
- [ ] **Step 3: 表を足して `pnpm db:generate`、生成した SQL を読む**（外部キー・numeric(18,4)・NULL 可の列が設計どおりか）。テストの DB にマイグレーションが当たる仕組み（`src/testing/test-database.ts` など）を確かめる
- [ ] **Step 4: 規則を実装して通す** — 上のテスト PASS、`node scripts/verify.mjs` PASS
- [ ] **Step 5: コミット** — `feat: 仕入の下書きの表と規則`

### Task 2: 下書きとクイック仕入のサーバー

**Files:**
- Create: `src/features/purchases/server/purchase-drafts.ts`・`purchase-drafts.int.test.ts`、`server/quick-purchase.ts`・`quick-purchase.int.test.ts`
- Modify: `src/features/purchases/server/save-purchase.ts`（`draftId` を受けて仕上げ済みに）・`save-purchase.int.test.ts`、`src/features/purchases/rules/purchase-input.ts`（`SavePurchaseInput` に `draftId: guid|null` を任意で）、`src/features/purchases/index.ts`

**Interfaces:**
- Consumes: Task 1 の全部、伝票 1 の `savePurchase`・`getPurchaseForm`・`resolveUnitPrice`
- Produces:
  ```ts
  export function savePurchaseDraft(userId: string, input: SavePurchaseDraftInput, db?: Db): Promise<{ id: string }>; // 区分は仕入の入口に出る区分、参照先は存在するもの（無ければ notFound）。仕上げ済みは DRAFT_COMPLETED_MESSAGE の BusinessError
  export function deletePurchaseDraft(userId: string, id: string, db?: Db): Promise<void>;
  export type PurchaseDraftRow = { id: string; createdAt: Date; createdBy: string|null; categoryId: string; categoryName: string; partnerName: string|null; itemLabel: string; quantityText: string; unitPriceText: string };
  export function listPurchaseDrafts(db?: Db): Promise<PurchaseDraftRow[]>; // 未完了だけ、新しい順。itemLabel は規格が無ければ「{品目} 規格未定」
  export function getPurchaseDraft(id: string, db?: Db): Promise<QuickValues & { id: string; completed: boolean } | null>;
  export function getQuickPurchaseData(categoryId: string | null, db?: Db): Promise<QuickPurchaseData>; // 区分の一覧、選んだ区分の仕入先・品目・規格・付帯・単価の改定（getPurchaseForm の値を使い回す）と、最近使った仕入先 ID・規格 ID の順
  export function countOpenPurchaseDrafts(db?: Db): Promise<number>;
  ```
- `savePurchase(userId, input & { draftId? })`: `draftId` があれば同じトランザクションで下書きを `FOR UPDATE` で読み、未完了でなければ `DRAFT_COMPLETED_MESSAGE`、仕入を作ったら `completed_purchase_id`・`completed_at` を入れる

- [ ] **Step 1: 失敗するテストを書く**（`withRollback`。日付は 2090 年代）
  - `下書きを保存・更新・削除でき、一覧は未完了だけ新しい順。規格なしは「規格未定」`
  - `draftId つきで savePurchase すると仕入ができ、下書きは仕上げ済みで一覧から消える。同じ下書きで 2 回目は DRAFT_COMPLETED_MESSAGE で、仕入は 1 つ`（Review Focus 1）
  - `下書きの区分が停止しても listPurchaseDrafts と getPurchaseDraft は落ちない`（Review Focus 2）
  - `下書きは在庫（inventory_balances）にも listPurchaseDocuments にも出ない`
  - `getQuickPurchaseData: 最近使った仕入先・規格の順は、その区分の取消していない仕入の明細の新しい順`
  - `存在しない区分・取引先・規格の下書きは notFound`
- [ ] **Step 2: 失敗を確かめる** — `pnpm test:integration src/features/purchases/server` → 新しいテストが FAIL
- [ ] **Step 3: 実装する**（伝票 1 の関数を使い回す）
- [ ] **Step 4: 通す** — 上と `node scripts/verify.mjs` → PASS
- [ ] **Step 5: コミット** — `feat: 仕入の下書きとクイック仕入のサーバー`

### Task 3: ［＋仕入］・クイック仕入・下書きの一覧の画面と E2E

**Files:**
- Create: `src/app/(app)/purchases/quick/page.tsx`、`src/app/(app)/purchases/drafts/page.tsx`・`[id]/quick/page.tsx`・`actions.ts`、`src/features/purchases/components/quick-purchase-form.tsx`・`purchase-draft-list.tsx`、`e2e/quick-purchase.spec.ts`
- Modify: `src/components/site-header.tsx`（［＋仕入］）、`src/app/(app)/nav-items.ts`（仕入の子に「下書き」。収穫の前）・`layout.tsx`（件数を渡すなら）、`src/app/(app)/purchases/[categoryId]/new/page.tsx`（`?draft=` を読んで中身を入れる）、`src/features/purchases/components/purchase-form.tsx`（初期値と `draftId` を受ける。仕入の動きは変えない）、`src/features/purchases/index.ts`

画面（設計 §4.1〜4.3）:
- クイック仕入: 1 列、入力は大きく（高さ 44px 以上）、数値は `inputMode="decimal"`。区分を変えたら選択肢を読み直す（URL の `?category=` かサーバーの読み出し）。下に［仕入として保存］（`canSaveAsPurchase` が false なら押せない）と［下書きとして保存］。保存は確認ダイアログなし（素早さ優先。**提案者の判断**）、処理中は覆い
- 下書きの一覧: 設計 §4.3 の列。0 件は `下書きはありません`。削除は確認ダイアログ
- 仕入の新規の `?draft=`: サーバーで下書きを読み、区分が URL の区分と違えば notFound、仕上げ済みなら一覧へ戻して `この下書きはもう仕上げられています。` を出す

- [ ] **Step 1: E2E を先に書く**（Playwright のスマホの幅 390×844。`e2e/purchases.spec.ts` の `seed` に倣う。名前は `E2E` で始める）
  - `［＋仕入］→ 区分・仕入先・品目（規格未定）・数量 → 仕入として保存は押せない → 下書きとして保存 → 下書きの一覧に出る`
  - `下書きの一覧で仕上げる → 仕入の新規に中身が入っている → 規格を選んで保存 → 仕入ができ、下書きの一覧から消える`
  - `［＋仕入］で全部そろえて仕入として保存 → 仕入の詳細が開き、番号が付いている`
  - スクリーンショット（クイック仕入・下書きの一覧、390px）を `QUICK_SHOT_DIR ?? "test-results"` に
  - 後片付け（`e2e/global-teardown.ts`）が E2E の下書きも消すこと
- [ ] **Step 2: 画面を作る**
- [ ] **Step 3: 確かめる** — `node scripts/verify.mjs` PASS、`pnpm test:e2e e2e/quick-purchase.spec.ts e2e/purchases.spec.ts e2e/harvests.spec.ts` PASS、スクリーンショットを読んで 390px で崩れ・はみ出しが無いこと
- [ ] **Step 4: コミット** — `feat: ［＋仕入］・クイック仕入・下書きの一覧と E2E`
