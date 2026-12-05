# マスタ 4: 品目と規格 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 設定に「品目」を作る。区分で絞り込む一覧、単位・メモ・在庫閾値、規格を使わない区分は規定単価、使う区分は規格のカード（名称・単価・メモ・閾値・停止・並べ替え）。ベース規格と「規格1」の自動作成は WinUI 版と同じ。

**Architecture:** 規格の規則は `src/features/masters/rules/spec-rules.ts`、入力は `rules/item-input.ts`（純粋）。読み書きは `server/items.ts`（品目と規格を 1 トランザクションで保存し、品目の `version` を上げて止める。設計 §4.3.1）。区分の保存（`server/item-categories.ts`）にも「規格1」の自動作成を足す（マスタ 3 で後回しにしたもの）。画面は `src/app/(app)/settings/items/`。

**Tech Stack:** マスタ 1〜3 と同じ。

**Spec:** `docs/superpowers/specs/2026-12-05-masters-settings-design.md`（§4.2・§4.3.2・§6 の 4）。業務仕様は `../FarmFlow/docs/requirements/functional/masters.md` の「品目」「規格」。画面の振る舞いは WinUI 版 `../FarmFlow/Views/SettingsPage.xaml.cs` の `#region Item / Spec`（2004〜2296 行）、`Views/SettingsPage.xaml` の 1165〜1310 行、`Helpers/MasterCreateDialog.cs` の `ItemAsync`。規格の規則は `src/legacy-port/services/spec-rules.ts`

## Global Constraints

- マスタ 1〜3 の Global Constraints（責務コメント、書き込みは `runInTransaction`、`refreshOnOk`、停止・削除の赤地白文字、警告ダイアログの約 3 秒、処理中の覆い、ID は `MasterId`、文言は WinUI 版と同じ）。コミットはタスクごと、プッシュはしない
- **取引先ごとの単価（例外単価）のダイアログは作らない**（2026-12-06 依頼者。F-022）。「取引先ごとに規定単価を設定する」「取引先ごとに単価を設定する」のボタンも出さない
- ベース規格（`is_base`、名前 `__BASE__`）は品目ごとに 1 つ。画面に出さない・消さない。品目を作るときに単価 0 で作る
- 「規格1」の自動作成（WinUI 版 `EnsureVisibleSpecIfUsesSpecs`）: 区分が規格を使い、見える規格（停止中を含む）が 0 件なら、名前「規格1」・単価はベース規格から写す・並び順は max(1, 今の最大 + 1)。起きるのは 品目の作成・品目の保存（区分を変えたときなど）・区分の保存（規格 ON）のとき
- 規格の単価は税抜の整数円（0 以上）。在庫閾値は 0 以上・小数 4 桁まで（`numeric(18,4)`）。上限と下限は両方入れるか両方空（**提案者の判断**: 片方だけなら「上限と下限を両方入力してください。」、下限 > 上限なら「下限は上限以下にしてください。」。DB の CHECK と同じ）
- 在庫閾値は区分が在庫を扱うときだけ出し、保存する。扱わない区分のときは保存済みの値に触らない（WinUI 版と同じ）
- 規格を使わない区分のときは、規格の行に触らず、ベース規格の単価だけを保存する
- 一覧: 全件を 1 回で読み、区分のコンボ（「すべて」なし。既定は停止していない区分の並び順の先頭）と名前の検索で画面上で絞り込む。区分は URL の `?category=<id>` で持ち、品目の詳細を開いたときはその品目の区分にする。区分が 0 件なら「先に区分を登録してください」と出して [新規] を押せなくする（設計 §4.3.2）。並べ替えは選んだ区分の中で、離したら即保存（検索中は出さない）
- 規格のカードの並べ替えは、保存済みのカードだけ。離したら即保存（品目の `version` は上げない）
- 作業中の確認は `targetType: "item"`

| 場所 | 文言 |
|---|---|
| サイドバー | 「品目」（`/settings/items`）。並びは 区分・品目・単位・消費税・端数処理 |
| 一覧の行の下 | その品目の区分の名前（WinUI 版と同じ）。停止中は題に「（停止）」 |
| 新規 | 題「品目を追加」、欄「名称」「区分」（既定は今選んでいる区分）「単位」（既定は先頭）。停止していない区分か単位が 0 件なら「区分と単位を先に登録してください。」 |
| 詳細（この順） | 「区分」→「名称」→「単位」→「メモ」→（在庫を扱う区分）見出し「在庫閾値」と「上限」「下限」→（規格を使わない区分）見出し「単価」と「規定仕入単価」「規定販売単価」／（規格を使う区分）見出し「規格」[規格を追加] と規格のカード。[保存]、[利用を停止する]／「利用停止中」[利用を再開する]。区分を選び直したら、その区分の旗で欄を出し分ける |
| 規格のカード | 「規格名」「規定仕入単価」「規定販売単価」「メモ」、（在庫を扱う区分）「在庫閾値」「上限」「下限」、「停止」（チェック）。足したカードの初期値は「新しい規格」・単価 0 |
| 誤り | 「名称を入力してください」「品目区分を選択してください。」「単位を選択してください。」「同じ名前の規格があります」（品目の中で）、上の閾値の 2 つ、単価は「0 以上の整数で入力してください。」 |
| 保存の通知 | 「品目・規格を保存しました。」 |

## Review Focus

1. 規格を使わない区分の品目を、規格を使う区分へ移す → 保存で「規格1」ができ、単価はベースから写る（Task 2 のテスト）
2. 区分の「規格を利用する」を ON にして保存 → その区分の、見える規格が 0 件の品目すべてに「規格1」（Task 2 のテスト）
3. 規格の名前を「__BASE__」や同じ品目の別の規格と同じにする → 拒む（Task 1・2 のテスト）
4. 閾値の片方だけ・下限 > 上限 → 日本語の誤りで止まり、DB の CHECK に当たらない（Task 1 のテスト）
5. 別の品目の規格の id を送る → 拒む（Task 2 のテスト）

---

### Task 1: 規則 — 規格・品目の入力

**Files:**
- Create: `src/features/masters/rules/spec-rules.ts`（+ `.test.ts`）、`rules/item-input.ts`（+ `.test.ts`）
- Modify: 台帳 `docs/superpowers/plans/2026-12-04-domain-port-test-ledger.md`（SpecRules の行。`ensureBaseSpec`・`ensureVisibleSpecIfUsesSpecs` の期待値を移した印。`lineComboSpecs`・`hidesDisplayName` などは伝票で移すので legacy に残す）

**Interfaces:**
- Produces（`spec-rules.ts`）: `BASE_SPEC_NAME = "__BASE__"`、`DEFAULT_VISIBLE_SPEC_NAME = "規格1"`、`NEW_SPEC_NAME = "新しい規格"`、`planVisibleSpec(specs: { isBase: boolean; sortOrder: number }[], base: { purchaseUnitPrice: number; salesUnitPrice: number }, usesSpecs: boolean): { name; purchaseUnitPrice; salesUnitPrice; sortOrder } | null`
- Produces（`item-input.ts`）: `UnitPrice`（0 以上の整数・int32 まで。誤り「0 以上の整数で入力してください。」）、`StockThreshold`（`{ stockLow: string; stockMax: string }` を受けて `{ stockLow: string | null; stockMax: string | null }` にする。`tryParseDecimalInput`（`src/core`）を使う）、`CreateItemInput { name, categoryId, unitId }`、`SpecRowInput { id?, name（`__BASE__` は拒む）, purchaseUnitPrice, salesUnitPrice, memo, isSuspended, stockLow, stockMax }`、`UpdateItemInput { id, version, name, categoryId, unitId, memo, stockLow, stockMax, basePurchaseUnitPrice, baseSalesUnitPrice, specs: SpecRowInput[] }`、`ReorderSpecsInput { itemId, ids }`

- [ ] **Step 1: 失敗するテストを書く**（legacy `spec-rules.test.ts` の 28・42・60 行の期待値を移す）
  - `planVisibleSpec`: 規格 ON・見える 0 件 → 「規格1」、単価はベースのもの、並び順 1（ベースだけなら）。見える規格がある（停止中でも）→ null。規格 OFF → null
  - 閾値: 両方空 → 両方 null。`"10"`・`"2.5"` → そのまま。片方だけ・`"-1"`・`"1.23456"`・下限 > 上限 → 上の誤り
  - 規格名 `"__BASE__"`・空白だけを拒む。単価 `-1`・`1.5`・`NaN` を拒む
- [ ] **Step 2: 失敗を見る** — `pnpm vitest run src/features/masters/rules`
- [ ] **Step 3: 実装する**
- [ ] **Step 4: 通るのを見る**。台帳を更新する
- [ ] **Step 5: コミット**

### Task 2: サーバー — 品目と規格の読み書き・区分の保存での「規格1」

**Files:**
- Create: `src/features/masters/server/items.ts`（+ `.int.test.ts`）
- Modify: `server/item-categories.ts`（`updateItemCategory` の最後で、正規化後に規格 ON なら区分の品目それぞれに `planVisibleSpec` を当てる）と `.int.test.ts`、`src/features/masters/index.ts`
- お手本: `server/units.ts`、`server/item-categories.ts`

**Interfaces:**
- Consumes: Task 1。`bumpVersion`・`runInTransaction`・`guardUnique`（`specs_item_id_name_key` → 「同じ名前の規格があります」。fieldErrors のキーは `specs`）
- Produces:
  - `listItems(db?) → ItemListItem[]`（`id, name, categoryId, categoryName, isSuspended`。並びは区分の並び順、品目の `sortOrder`、名前）
  - `listItemCategoryChoices(db?) → { id, name, isSuspended }[]`（一覧のコンボ用。停止中も返し、画面で停止していないものを既定にする）
  - `getItem(id, db?) → ItemDetailData | null`（品目の列、ベース規格の単価、見える規格（停止中も。並び順）、`categoryOptions`（停止していない区分 + 今の区分。`usesSpecs`・`tracksInventory` 付き）、`unitOptions`（停止していない単位 + 今の単位））
  - `createItem(userId, CreateItemInput, db?) → { id }`（並び順はその区分の最大 + 1。ベース規格を作り、区分が規格を使えば「規格1」も）
  - `updateItem(userId, UpdateItemInput, db?) → void`（1 トランザクション: `bumpVersion` → 品目 → 区分の旗で 規格の行（配列の順に並び 1..）かベースの単価 → 閾値 → 「規格1」の自動作成。規格の `id` がこの品目の見える規格でなければ `BusinessError("rule_violation", "その行は見つかりません。開き直してください")`）
  - `setItemSuspended`、`reorderItems(userId, ids)`（単位と同じ）、`reorderSpecs(userId, ReorderSpecsInput)`（ids がすべてその品目の見える規格であること。並びを 1.. に振り直す。version は上げない）

- [ ] **Step 1: 失敗するテストを書く**（`withRollback`）
  - 規格 ON の区分で作る → ベース（`__BASE__`・単価 0）と「規格1」。規格 OFF → ベースだけ
  - 規格 OFF の区分の品目を規格 ON の区分へ移して保存 → 「規格1」ができ、単価はベースから
  - 規格 ON で 2 件の規格を保存 → 並び 1・2。同じ名前 → 「同じ名前の規格があります」。別の品目の規格の id → 拒む
  - 規格 OFF の区分ではベースの単価だけが変わる
  - 在庫を扱わない区分では、送った閾値で保存済みの値が変わらない
  - 古い `version` → 競合
  - 区分の「規格を利用する」を ON にして `updateItemCategory` → 見える規格 0 件の品目に「規格1」、既にある品目はそのまま
  - `reorderSpecs` で並びが入れ替わり、品目の `version` は変わらない
- [ ] **Step 2: 失敗を見る** — `pnpm test:integration`
- [ ] **Step 3: 実装する**。`index.ts` に公開する
- [ ] **Step 4: 通るのを見る**
- [ ] **Step 5: コミット**

### Task 3: 画面 — 一覧（区分で絞り込み）・新規・詳細（規格のカード）・E2E

**Files:**
- Create: `src/app/(app)/settings/items/{layout.tsx,page.tsx,actions.ts,[id]/page.tsx}`、`src/features/masters/components/{item-create-dialog.tsx,item-detail.tsx,spec-card-list.tsx,item-category-filter.tsx}`、`e2e/items.spec.ts`
- Modify: `src/app/(app)/nav-items.ts`、`src/features/masters/index.ts`
- お手本: `settings/item-categories/*`、`components/item-category-detail.tsx`（子の表と dnd-kit）・`master-list.tsx`

**Interfaces:**
- Consumes: Task 2
- Produces: Actions `createItemAction`・`updateItemAction`・`setItemSuspendedAction`・`reorderItemsAction`・`reorderSpecsAction`

- [ ] **Step 1: 失敗する E2E を書く**（名前は `E2E品目-…`。区分は E2E の中で `E2E区分-…` を作るか、種まきの「諸経費」を使う）
  - 区分が 1 件以上なら、一覧の区分のコンボの既定が並び順の先頭。品目を作る → 詳細が開き、一覧で選ばれている
  - 規格を使う区分（新規の区分の既定は規格 ON・在庫 ON）の品目: 「規格1」のカードがある。[規格を追加] で足して名前・単価を入れて保存 →「品目・規格を保存しました。」。在庫閾値の欄がある
  - 閾値の上限だけ入れて保存 → 「上限と下限を両方入力してください。」
  - 諸経費（規格 OFF・在庫 OFF）の品目: 「単価」の欄があり、規格と在庫閾値の欄が無い
  - 停止して再開できる。区分のコンボを切り替えると一覧が変わる
- [ ] **Step 2: 失敗を見る** — `pnpm test:e2e -- e2e/items.spec.ts`
- [ ] **Step 3: 実装する**
- [ ] **Step 4: 通るのを見る**。Playwright で画面を開いて見た目を確かめる
- [ ] **Step 5: `node scripts/verify.mjs` を通してコミット**
