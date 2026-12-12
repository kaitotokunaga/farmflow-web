# 在庫 2（棚卸・閾値・まとめて棚卸・最終棚卸日） Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在庫画面から 1 件ずつ・まとめて棚卸を記録し、変化ログから修正・削除し、カードから閾値を変え、カードに最終棚卸日を出す。

**Architecture:** 入力の検証と記録する値の組み立ては `features/inventory/rules/stocktake.ts`（純粋）。書き込みは `features/inventory/server/stocktake.ts`（`runInTransaction`。記録の前に今の残と照合）と masters の `setStockThreshold`。画面はカードのダイアログ 2 つ、ログからの修正のダイアログ、`/inventory/stocktake` のページ。

**Tech Stack:** Next.js 16 App Router、Drizzle、Vitest（unit / integration）、Playwright、shadcn/ui。

**Spec:** `docs/superpowers/specs/2026-12-12-inventory-stocktake-design.md`（§5.7 の細部も含む）。在庫 1 の `docs/superpowers/specs/2026-12-12-inventory-view-design.md`。業務仕様は `../FarmFlow/docs/specs/004-inventory.md`、WinUI の作りは `../FarmFlow/Helpers/StocktakeDialog.cs`・`StockThresholdDialog.cs`・`UiCopy.cs` 170〜182 行。

## Global Constraints

- 数量の書式は在庫 1 の rules（`quantityLine`＝本体 `{qty:N1}`、付帯 `0.###`）を使う。新しい書式を作らない
- 文言（そのまま使う）:
  - 確認（記録・更新）: 事実「棚卸の結果を記録します。」、詳細「棚卸前：{前の数量行}\n棚卸後：{後の数量行}」、問い「この内容で記録しますか？」。ボタンは記録が「記録する」、修正が「更新する」
  - 削除の確認: 「この棚卸の記録を削除します。」／補足「在庫数量は、棚卸前の状態に戻ります。」／問い「この内容で削除しますか？」
  - 入力不足: 「仕入先を選択してください。」「規格を選択してください。」「棚卸後数量を入力してください。」
  - 規格が無い品目: 「この品目に規格がありません。」
  - 棚卸前の食い違い: 「在庫が変わりました。棚卸前の数量を確かめて、もう一度記録してください。」
  - 閾値: 題「閾値を変更」、欄「上限（過多の目安）」「下限（在庫小の目安）」（単位つき）、「上限・下限を入力してください。」「下限は上限以下にしてください。」
  - ダイアログの題: 「棚卸をする」「棚卸を修正」。まとめての記録のトースト「{N} 件の棚卸を記録しました。」
  - 最終棚卸日: `最終棚卸 {YYYY/MM/DD}`（JST）、無ければ `棚卸なし`
- 調整は理由＝`stocktake`、`occurred_at` = 記録した時刻（`now()`）、メモは trim して空なら null・500 文字まで
- 付帯は区分が付帯 ON のとき、その区分の停止中でない付帯の種類を並び順 → 名前で全部。棚卸後が空の種類は棚卸前と同じ値で子行を作る
- 書き込みは server のユースケースだけ。Server Action は `requireUser` → `handleAction`（zod）→ 呼び出し → `refreshOnOk`
- 1 件ずつのダイアログの仕入先の候補: 停止中でない仕入先（`isSupplier`）、登録の新しい順 → 名前（WinUI `StocktakeDialog.cs` 46 行）
- 規格の候補: その品目の選べる規格（在庫 1 の `visibleSpec` と停止中でない）。規格を使わない区分は裏の規格を自動で使い、欄を出さない

## Review Focus

1. まとめて棚卸で 1 行だけ棚卸前が食い違う → 何も記録されず、その行だけ印が付き、入れた値は残る（Task 2 の結合テスト・Task 4 の E2E）
2. 修正のあいだに別の人が同じ棚卸を消した／直した → 版の誤りで止まり、黙って上書きしない（Task 2 の結合テスト）
3. 仕入先で分けない区分に partnerId つきで記録しようとする（細工した入力） → rule_violation で止まる（Task 2）
4. 付帯の種類が後から停止された棚卸を修正する → 記録済みの子行は残り、表示も前後が出る（Task 2 の `getStocktake` のテスト）
5. 閾値のダイアログで片方だけ空・下限 > 上限 → 保存されず文言が出る。DB の CHECK に頼らない（Task 1・Task 2）

---

### Task 1: 棚卸の規則（rules）

**Files:**
- Create: `src/features/inventory/rules/stocktake.ts`
- Test: `src/features/inventory/rules/stocktake.test.ts`

**Interfaces:**
- Consumes: `quantityLine`, `AuxAmount`（`rules/inventory-text.ts`）、core の `Decimal` と数値の欄の変換（`core/number-field` など既存のもの）、masters の `THRESHOLD_ORDER_MESSAGE`（文言が同じなら再利用）
- Produces:
  - `type StocktakeKey = { specId: string; partnerId: string | null }`、`stocktakeKey(k: StocktakeKey): string`（`${specId}:${partnerId ?? "-"}`）
  - `type AuxBefore = { typeId: string; name: string; unitName: string; quantity: Decimal }`
  - zod `StocktakeRowInput`: `{ itemId: uuid, specId: uuid, partnerId: uuid|null, before: string, after: string, memo: string, aux: { typeId: uuid, before: string, after: string }[] }` → 変換後 `{ itemId, specId, partnerId, before: Decimal, after: Decimal, memo: string|null, aux: { typeId, before: Decimal, after: Decimal }[] }`。`after` が空・負なら path `["after"]` に「棚卸後数量を入力してください。」。付帯の `after` が空なら `before` と同じ。付帯の `after` が負なら「棚卸後数量を入力してください。」
  - zod `RecordStocktakesInput = z.object({ rows: z.array(StocktakeRowInput).min(1) })`
  - zod `UpdateStocktakeInput`: `{ id: uuid, version: int, after: string, memo: string, aux: { typeId, before, after }[] }`（変換は同じ）、`DeleteStocktakeInput = { id, version }`
  - zod `StockThresholdInput`: `{ target: "item"|"spec", id: uuid, version: int, stockMax: string, stockLow: string }` → 両方必須（「上限・下限を入力してください。」）、0 以上、下限 ≤ 上限（「下限は上限以下にしてください。」）
  - `type BulkDraft = { key: StocktakeKey; itemId: string; before: Decimal; after: string; aux: { typeId: string; before: Decimal; after: string }[] }`、`pickBulkRows(drafts: BulkDraft[]): { rows: StocktakeRowInput 形の値[]; errors: Record<string, string> }`（本体も付帯も空の行は除く。本体が空で付帯だけ入れた行は `errors[stocktakeKey]` に「棚卸後数量を入力してください。」。メモは空）
  - `stocktakeConfirm(before: string, after: string): { fact: string; detail: string; prompt: string }`、`STOCKTAKE_DELETE_CONFIRM = { fact, caption, prompt }`、`STOCKTAKE_STALE_MESSAGE`、`NO_SPECS_MESSAGE`、`lastStocktakeText(d: DateOnly | null): string`
  - Global Constraints の文言は全部ここに定数で置き、画面と server はここから使う

- [ ] **Step 1: 落ちるテストを書く**（`stocktake.test.ts`）
  - `StocktakeRowInput` が `after: "12.5"`・`before: "10"` を Decimal にし、付帯 `{ after: "" , before: "3" }` を after 3 にする
  - `after: ""`・`after: "-1"` が `["after"]` に「棚卸後数量を入力してください。」
  - メモ `"  "` → null、`" 傷み "` → `"傷み"`、501 文字は誤り
  - `StockThresholdInput`: `max "" low "1"` → 「上限・下限を入力してください。」、`max "5" low "6"` → 「下限は上限以下にしてください。」、`max "5" low "5"` は通る
  - `pickBulkRows`: 3 行（本体 "4" の行、全部空の行、付帯だけ "2" の行）→ rows 1 件・errors にキー 1 件（`"spec-b:-"` → 「棚卸後数量を入力してください。」）。本体が棚卸前と同じ値の行も rows に入る
  - `stocktakeConfirm("10.0kg", "12.5kg")` が `{ fact: "棚卸の結果を記録します。", detail: "棚卸前：10.0kg\n棚卸後：12.5kg", prompt: "この内容で記録しますか？" }`
  - `lastStocktakeText(null)` = `"棚卸なし"`、2026-12-01 → `"最終棚卸 2026/12/01"`
- [ ] **Step 2: 走らせて落ちるのを見る** — `pnpm test:unit src/features/inventory/rules/stocktake.test.ts`（FAIL: モジュールが無い）
- [ ] **Step 3: `stocktake.ts` を書く**（上の Produces のとおり。数値の欄の変換は core の既存の関数を使う）
- [ ] **Step 4: 通るのを見る** — 同じコマンドで PASS
- [ ] **Step 5: コミット** — `git add src/features/inventory/rules/stocktake.ts src/features/inventory/rules/stocktake.test.ts && git commit -m "feat: 棚卸の入力と確認の規則"`

### Task 2: 棚卸と閾値の書き込み・読み取り（server）

**Files:**
- Create: `src/features/inventory/server/stocktake.ts`、`src/features/inventory/server/stocktake.int.test.ts`
- Modify: `src/features/inventory/server/inventory-cards.ts`（カードに最終棚卸日と閾値の版）、`src/features/inventory/server/inventory-log.ts`（行に `adjustmentId`）、`src/features/inventory/index.ts`、`src/features/masters/server/`（`setStockThreshold` を items か新しいファイルに）と `src/features/masters/index.ts`、`src/testing/inventory-fixtures.ts`（要れば）
- Test: 上の int テストと、`inventory-cards.int.test.ts`・`inventory-log.int.test.ts` への追記、masters の int テスト

**Interfaces:**
- Consumes: Task 1 の zod と型、`runInTransaction`、`bumpVersion`、`notFound`、`BusinessError`、在庫 1 の `inventory_balances`／`inventory_balance_auxiliaries` ビュー
- Produces:
  - `getStocktakeBefore(key: { itemId: string } & StocktakeKey, db?): Promise<{ quantity: Decimal; aux: AuxBefore[] }>`（付帯は区分の付帯の種類を全部。残が無ければ 0）
  - `recordStocktakes(userId: string, input: RecordStocktakesInput の出力, db?): Promise<{ recorded: number; stale: string[] }>` — 1 トランザクション。各行の今の残（本体・付帯。付帯の記録に無い種類は 0）と `before` を比べ、1 行でも違えば何も書かず `stale` に `stocktakeKey` を並べて返す。違わなければ全行を記録し `recorded` を返す。規格が在庫 ON の区分でなければ・仕入先で分けない区分に partnerId があれば・付帯の種類が区分のものでなければ rule_violation
  - `getStocktake(id: string, db?): Promise<StocktakeDetail | null>` — `{ id, version, itemId, itemName, unitName, specId, partnerId, before: Decimal, after: Decimal, memo: string|null, aux: { typeId, name, unitName, before: Decimal, after: Decimal, recorded: boolean }[] }`。理由が棚卸でなければ null。付帯は記録した子行（停止中の種類も）＋記録に無い今の種類（before = 今の残、after = before、recorded false）
  - `updateStocktake(userId, input: UpdateStocktakeInput の出力, db?): Promise<void>` — `bumpVersion`。後・差異（= 後 − 記録した前）・メモを書き、付帯の子行を置き換える（記録した種類の前は記録の値を使い、入力の before は使わない。記録に無い種類は入力の before）
  - `deleteStocktake(userId, input: { id, version }, db?): Promise<void>` — 版を確かめて行を消す（子行は cascade）
  - masters: `setStockThreshold(userId, input: StockThresholdInput の出力, db?): Promise<void>`（items か specs の `stock_low`・`stock_max` を書き `bumpVersion`）
  - `InventoryCard` に `lastStocktakeDate: DateOnly | null` と `threshold: { low: string | null; max: string | null; version: number }`（品目単位は品目、品目×規格は規格の値と版）
  - `InventoryLogRow` に `adjustmentId: string | null`（理由が棚卸の調整だけ。それ以外は null）
  - `listStocktakeRows(filter: { categoryId: string | null; itemId: string | null; keyword: string }, db?): Promise<StocktakeRow[]>` — `StocktakeRow = { key: string; itemId: string; itemName: string; unitName: string; label: string; specId: string; partnerId: string | null; quantity: Decimal; aux: AuxBefore[]; lastStocktakeDate: DateOnly | null }`。在庫 ON の区分の残の行（残 0 も）。並びは品目名 → 在庫 1 の内訳と同じ（仕入先名 → 規格名、仕入先なしが先頭）、ラベルは `breakdownLabel`。キーワードは品目名・ラベル
  - `index.ts` から上を出す（型も）

- [ ] **Step 1: 落ちる結合テストを書く**（`stocktake.int.test.ts`、`withRollback`）
  - 記録: 残 10 の規格に after 12.5 → 残 12.5、ログに棚卸の行（摘要 `棚卸（10.0→12.5）`）、調整の行は before 10・after 12.5・delta 2.5・reason stocktake
  - 付帯 ON の区分で付帯の after を空にした行 → 子行は before = after = 今の付帯の残、delta 0
  - 食い違い: 2 行のうち 1 行の before が今の残と違う → `{ recorded: 0, stale: [その行のキー] }` で、調整が 1 行も増えない
  - 仕入先で分けない区分に partnerId つき → rule_violation
  - 修正: after を 8 に → delta = 8 − 記録した前、before は変わらない、版が上がる。古い版で → conflict
  - 修正で記録に無い付帯の種類を足す → 子行が増え、delta = after − 送った before
  - `getStocktake`: 付帯の種類を停止しても、記録した子行が返る
  - 削除: 残が棚卸前に戻る。古い版で → conflict
  - 閾値（masters 側の int テスト）: 品目の閾値を 100/20 にすると版が上がる。古い版で conflict
  - `listInventoryCards`: 棚卸した規格のカード（品目×規格）と品目のカードに `lastStocktakeDate` が出る。棚卸の無い品目は null。カードの `threshold` が品目／規格の値と版
  - `getInventoryLog`: 棚卸の行に `adjustmentId`、仕入の行は null
  - `listStocktakeRows`: 残 0 の行も出る、キーワードで絞れる、並びが内訳と同じ
- [ ] **Step 2: 走らせて落ちるのを見る** — `pnpm test:integration src/features/inventory/server src/features/masters/server`（FAIL）
- [ ] **Step 3: 実装する**（上の Produces。最終棚卸日は残の読み取りと同じキーで、理由＝棚卸の `max(occurred_at)` を JST の日付にして集める）
- [ ] **Step 4: 通るのを見る** — 同じコマンドで PASS
- [ ] **Step 5: コミット** — `git add src/features/inventory src/features/masters src/testing && git commit -m "feat: 棚卸の記録・修正・削除と閾値の保存、最終棚卸日の読み取り"`

### Task 3: カードの棚卸・閾値のダイアログと、ログからの修正（画面）

**Files:**
- Create: `src/features/inventory/components/stocktake-dialog.tsx`（記録と修正の 2 つの形）、`src/features/inventory/components/threshold-dialog.tsx`、`src/app/(app)/inventory/actions.ts`
- Modify: `src/features/inventory/components/inventory-card.tsx`（カードの下に［閾値を変更］［棚卸をする］、最終棚卸日）、`inventory-log-dialog.tsx`（棚卸の摘要を押すと修正のダイアログ）、`inventory-page.tsx`（上に［まとめて棚卸］のリンク → `/inventory/stocktake`）、`src/features/inventory/index.ts`
- Test: `e2e/inventory-stocktake.spec.ts`

**Interfaces:**
- Consumes: Task 1・2 のもの全部、`components/form` の `ConfirmDialog`・`BusyOverlay`・`Field`・`FormMessage`、在庫 1 の `quantityLine`
- Produces: Server Action `getStocktakeBeforeAction(key)`、`recordStocktakesAction(input)`、`getStocktakeAction(id)`、`updateStocktakeAction(input)`、`deleteStocktakeAction(input)`、`setStockThresholdAction(input)`（全部 `requireUser` → `handleAction` → `refreshOnOk`。読み取りの Action は `requireUser` だけ）

- [ ] **Step 1: 落ちる E2E を書く**（`e2e/inventory-stocktake.spec.ts`。在庫 1 の `e2e/inventory.spec.ts` の seed とログインの形に揃える）
  - カードの［棚卸をする］→ 規格を選ぶ → `現在数量（棚卸前）: 10.0kg` → 棚卸後 12.5 → ［記録する］→ 確認に `棚卸前：10.0kg` と `棚卸後：12.5kg` → ［記録する］→ カードの数量 `12.5kg`、`最終棚卸 {今日}`
  - カードからログを開く → 棚卸の摘要を押す → 「棚卸を修正」→ 棚卸後 11 →［更新する］→ 確認 → ログに `棚卸（10.0→11.0）`
  - もう一度開いて［削除］→ 「この棚卸の記録を削除します。」→ 削除 → カードの数量が `10.0kg` に戻る
  - ［閾値を変更］→ 上限だけ入れて保存 → 「上限・下限を入力してください。」→ 上限 20・下限 15 で保存 → カードの状態が「在庫小」
- [ ] **Step 2: 走らせて落ちるのを見る** — `pnpm exec opennextjs-cloudflare build && pnpm exec playwright test e2e/inventory-stocktake.spec.ts`（FAIL）
- [ ] **Step 3: 実装する**。ダイアログは shadcn の Dialog、確認は `ConfirmDialog`、処理中は `BusyOverlay`。仕入先・規格を変えたら `getStocktakeBeforeAction` で棚卸前を読み直し、棚卸後（付帯も）を棚卸前で埋め直す。`stale` が返ったら `STOCKTAKE_STALE_MESSAGE` を出して棚卸前を読み直す。規格を使う区分で規格の候補が 0 なら、ダイアログを開かずに `NO_SPECS_MESSAGE` をトーストで出す。候補はページで読んでいる `getInventoryFilterOptions` を使い、足りなければ `InventoryFilterOptions` に足す
- [ ] **Step 4: 通るのを見る** — 同じコマンドで PASS。`pnpm exec playwright test e2e/inventory.spec.ts` も PASS
- [ ] **Step 5: コミット** — `git add src/features/inventory src/app/(app)/inventory e2e/inventory-stocktake.spec.ts && git commit -m "feat: カードから棚卸・閾値の変更、変化ログから棚卸の修正と削除"`

### Task 4: まとめて棚卸のページ

**Files:**
- Create: `src/app/(app)/inventory/stocktake/page.tsx`、`src/features/inventory/components/bulk-stocktake-page.tsx`
- Modify: `src/features/inventory/index.ts`、`e2e/inventory-stocktake.spec.ts`

**Interfaces:**
- Consumes: Task 2 の `listStocktakeRows`、Task 1 の `pickBulkRows`・`stocktakeKey`・`lastStocktakeText`、Task 3 の `recordStocktakesAction`、在庫 1 の絞り込みの部品（区分・品目・キーワード）と `parseInventoryQuery` の区分・品目・キーワードの読み方
- Produces: ページ `/inventory/stocktake`（`?category=&item=&q=` は在庫 1 と同じ名前）

- [ ] **Step 1: 落ちる E2E を書く**（同じファイルに 2 本）
  - 2 つの規格の行に 9 と 4 を入れ、1 つは空のまま →［確認する］→ 確認に 2 行（`→` で前後）→［記録する］→ 在庫画面に戻り「2 件の棚卸を記録しました。」、カードの数量が変わる
  - 幅 390px で同じページを開き、1 行入れて記録できる（［確認する］が画面の下に見えている）
- [ ] **Step 2: 走らせて落ちるのを見る**（Task 3 と同じコマンド）
- [ ] **Step 3: 実装する**。入力はキー（`stocktakeKey`）ごとに client の state で持ち、絞り込みを変えても消さない（絞り込みは URL を `router.replace` で変え、行は server から読み直す）。入力は `inputMode="decimal"`。各行にラベル、`現在 {quantityLine}`、最終棚卸日、棚卸後、付帯の棚卸後。`pickBulkRows` の `errors` は行の下に出す。`stale` が返ったらその行に `STOCKTAKE_STALE_MESSAGE` を出し、`router.refresh()` で棚卸前を読み直す（入力は残す）。記録できたら `/inventory` へ移ってトースト
- [ ] **Step 4: 通るのを見る** — 同じコマンドで PASS
- [ ] **Step 5: コミット** — `git add src/app/(app)/inventory/stocktake src/features/inventory e2e/inventory-stocktake.spec.ts && git commit -m "feat: まとめて棚卸のページ"`
