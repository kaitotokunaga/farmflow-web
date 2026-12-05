# マスタ 3: 区分 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 設定の「区分」（今は読むだけの一覧）を、切り出し 1 の型で作り直す。旗と依存、既定の税率区分、子の加算区分・付帯数量区分（区分の詳細の中で管理）、子の名前を変えたときの「過去の取引の名前も更新するか」の確認を入れる。

**Architecture:** 旗の依存は `src/features/masters/rules/item-category-rules.ts`（純粋。画面の入力の固定とサーバーの正規化の両方で使う）。入力は `rules/item-category-input.ts`。読み書きは `server/item-categories.ts`（区分と子を 1 トランザクションで保存し、区分の `version` を上げて止める。設計 §4.3.1）。画面は `src/app/(app)/settings/item-categories/`（単位と同じ形: layout・page・`[id]/page.tsx`・actions）。

**Tech Stack:** 切り出し 1・2 と同じ。子の並べ替えは一覧と同じ dnd-kit。

**Spec:** `docs/superpowers/specs/2026-12-05-masters-settings-design.md`（§4.3〜4.4、§6 の 3）。業務仕様は `../FarmFlow/docs/requirements/functional/masters.md` の「品目区分」「加算区分」「付帯数量区分」と `open-questions.md` の Q-061。画面の振る舞いは WinUI 版 `../FarmFlow/Views/SettingsPage.xaml.cs` の 1533〜1940 行（`BuildCategorySubtitle`・`LoadCategory`・`SaveCategory_Click`・`Apply*Ui`）、`Helpers/MasterCreateDialog.cs` の `ItemCategoryAsync`、`Helpers/UiCopy.cs` の `SettlementAdjustmentExclusive`・`SuspendMaster`

## Global Constraints

- 切り出し 1・2 の Global Constraints（責務コメント、書き込みは `runInTransaction`、`refreshOnOk`（`src/app/(app)/settings/refresh-on-ok.ts`）、停止・削除の赤地白文字、警告ダイアログの約 3 秒、処理中の覆い、ID は `MasterId`（`z.guid()`）、ユーザーが見る文言は WinUI 版と同じ）
- コミットは区切り（タスクの完了）ごとにしてよい。プッシュはしない
- 旗の依存（WinUI 版 `SaveCategory_Click` と `ItemCategoryRules` と同じ。DB の CHECK もこれ）:
  - 仕入先で分ける = 在庫 ON のときだけ。入庫厳密 = 在庫 ON かつ重量清算のときだけ。帳票の規格印字 = 規格 ON のときだけ
  - 調整項目 ON なら、金額計算方式 = 標準、自組織収穫・規格・規格印字・在庫・仕入先分割・加算・付帯・入庫厳密はすべて OFF
  - サーバーはこれを拒まずに正規化して保存する（WinUI 版と同じ）
- 新規の既定（WinUI 版 `MasterCreateDialog.ItemCategoryAsync`）: 在庫 ON、規格 ON、既定税率区分 = 軽減（`12121212-1212-1212-1212-121212121202`）、他は OFF・標準、並び順 = 最大 + 1
- 作業中の確認は `targetType: "item_category"`。一覧は名前の検索あり・並べ替えあり（単位と同じ）
- 子（加算区分・付帯数量区分）は区分の詳細の中だけ。削除は無い（保存前に足した行だけ消せる）。停止・再開は行ごと。並びは詳細の中で並べ替え、保存で 0 から振り直す
- 加算・付帯の旗を OFF にして保存しても、子の行はそのまま残す（WinUI 版と同じ。画面に出さないだけ）
- 「規格」を ON にしたときに品目へ「規格1」を作る処理（WinUI 版 `EnsureItemSpecsForCategory`）は、品目と規格の切り出し（4）で入れる。品目の画面がまだ無く、規格の規則（`legacy-port/services/spec-rules.ts`）をまとめて移すため

| 場所 | 文言 |
|---|---|
| サイドバー | 「区分」（`/settings/item-categories`）。並びは 区分・単位・消費税・端数処理（今のまま） |
| 一覧の行の下 | 旗を「 / 」でつなぐ。順に 在庫・収穫・調整・規格・加算・付帯、最後に必ず金額計算方式（標準・重量清算）。例「在庫 / 規格 / 標準」 |
| 新規 | 題「区分を追加」、欄「名称」 |
| 詳細（この順） | 「名称」→「既定税率区分」→「金額計算方式」→「自組織で収穫・生産を行う」→「規格を利用する」（ON のとき「帳票印刷時に規格を印字する」）→「在庫管理を利用する」（ON のとき「在庫を仕入先で分ける」「入庫重量を厳密に管理する」。後者は重量清算以外では押せない）→「加算を利用する」（ON のとき加算区分の表）→「付帯数量を利用する」（ON のとき付帯数量区分の表）→「調整項目として利用する」。[保存]、[利用を停止する]／「利用停止中」[利用を再開する] |
| 加算区分の表 | 見出し「加算区分」[追加]。行: 「名称」「加算単価（円）」、[停止]／[再開]。足した行の初期値は名称「新しい加算」・単価 0 |
| 付帯数量区分の表 | 見出し「付帯数量区分」[追加]。行: 「名称」「単位」、[停止]／[再開]。足した行の初期値は名称「新しい付帯」・単位は候補の先頭 |
| 調整項目の確認（ON にするとき） | 題「調整項目として利用する」、本文「この区分を、請求／支払の調整項目として使います。」＋「金額計算方式は標準に固定され、在庫・規格・収穫・加算・付帯などの他のオプションはオフになります。仕入・販売の数量計算と混ざると帳尻が合わなくなるためです。」、ボタン「オンにする」「キャンセル」。キャンセルなら OFF に戻す |
| 過去の名前の確認（**提案者の判断**。WinUI 版に無い。仕様 Q-061） | 保存のとき、保存済みの子の名前（付帯は単位も）が変わっていたら出す。題「過去の取引の名前」、本文「加算区分・付帯数量区分の名前が変わりました。過去の取引に記録された名前も更新しますか？」＋「金額・数量は変わりません。」、ボタン「過去も更新する」「今後だけ」「キャンセル」 |
| 誤り | 「名称を入力してください」「同じ名前があります」「加算区分の名称を入力してください。」「付帯数量区分の名称を入力してください。」「付帯数量区分の単位を選択してください。」 |
| 保存の通知 | 「区分を保存しました。」 |

## Review Focus

1. 調整項目 ON のまま、画面を通さず他の旗 ON で Action を呼ぶ → サーバーが正規化して DB の CHECK に当たらない（Task 2 のテスト）
2. 在庫 OFF・重量清算以外で入庫厳密 ON を送る → OFF にして保存（Task 1・2 のテスト）
3. 別の区分の子の id を送る → 拒む（Task 2 のテスト）
4. 子の名前を変えて「今後だけ」→ 過去の明細の名前は変わらない。「過去も更新する」→ 名前と単位名だけ変わり、加算単価・数量は変わらない（Task 2 のテスト）
5. 付帯の単位に停止中の単位が付いている → 候補に残して空にしない（WinUI 版 `BuildAuxiliaryUnitChoices`。Task 2 のテスト）

---

### Task 1: 規則 — 旗の依存・一覧の題・入力

**Files:**
- Create: `src/features/masters/rules/item-category-rules.ts`（+ `.test.ts`）、`rules/item-category-input.ts`（+ `.test.ts`）
- Delete: `src/legacy-port/services/item-category-rules.ts`・`.test.ts`（期待値を移したあと。`feature-rules` スキルの手順と台帳 `docs/superpowers/plans/2026-12-04-domain-port-test-ledger.md` の更新）

**Interfaces:**
- Produces（`item-category-rules.ts`）:
  - `PRICING_MODES = ["standard", "weight_settlement"] as const`、`type PricingMode`、`PRICING_MODE_LABEL`（標準・重量清算）
  - `type CategoryFlags = { pricingMode; tracksInventory; splitInventoryBySupplier; requiresStrictInboundQuantity; allowsSurcharge; allowsAuxiliaryQuantity; allowsOwnHarvest; allowsSettlementAdjustment; usesSpecs; printSpecOnDocuments }`（DB の列名と同じ）
  - `normalizeCategoryFlags(f: CategoryFlags): CategoryFlags`（Global Constraints の依存。新しいオブジェクトを返す）
  - `categorySubtitle(f: CategoryFlags): string`
  - `NEW_CATEGORY_DEFAULTS: CategoryFlags & { defaultTaxCategoryId: string }`
- Produces（`item-category-input.ts`）:
  - `CreateItemCategoryInput { name }`
  - `SurchargeRowInput { id?: MasterId; name: MasterName（誤り「加算区分の名称を入力してください。」）; surchargeUnitPrice: 0 以上の整数（int32 まで）; isSuspended: boolean }`
  - `AuxiliaryRowInput { id?: MasterId; name（誤り「付帯数量区分の名称を入力してください。」）; unitId: MasterId（無いとき「付帯数量区分の単位を選択してください。」）; isSuspended }`
  - `UpdateItemCategoryInput { id, version, name, defaultTaxCategoryId: MasterId, ...CategoryFlags（pricingMode は `z.enum(PRICING_MODES)`）, surcharges: SurchargeRowInput[], auxiliaries: AuxiliaryRowInput[], updatePastNames: boolean }`

- [ ] **Step 1: 失敗するテストを書く**
  - legacy の 2 件の期待値: 調整 OFF なら何も変えない（重量清算・全部 ON のまま。ただし依存の正規化は効くので、入力は依存を満たす形にする）／調整 ON なら標準・他は全部 OFF、調整は ON のまま
  - 在庫 OFF で仕入先分割 ON・入庫厳密 ON → 両方 OFF。在庫 ON・標準で入庫厳密 ON → OFF。規格 OFF で規格印字 ON → OFF
  - `categorySubtitle`: 全部 OFF・標準 → `"標準"`、在庫・規格 ON・重量清算 → `"在庫 / 規格 / 重量清算"`、6 つ全部 ON → `"在庫 / 収穫 / 調整 / 規格 / 加算 / 付帯 / 標準"`
  - `UpdateItemCategoryInput`: 加算単価 `-1`・`1.5` を拒む、子の名前が空白だけなら上の誤り、`pricingMode: "x"` を拒む
- [ ] **Step 2: 失敗を見る** — `pnpm vitest run src/features/masters/rules/item-category`
- [ ] **Step 3: 実装する**
- [ ] **Step 4: 通るのを見る**。legacy の 2 ファイルを消し、台帳を更新する
- [ ] **Step 5: コミット**

### Task 2: サーバー — 区分と子の読み書き・過去の名前の更新

**Files:**
- Modify: `src/features/masters/server/item-categories.ts`（今の `listItemCategories` を置き換え）、`item-categories.int.test.ts`、`src/features/masters/index.ts`
- お手本: `server/units.ts`（一覧・作成・停止・並べ替え）、`server/tax-categories.ts`（子を親の `version` で止める）

**Interfaces:**
- Consumes: Task 1 の全部。`bumpVersion`・`runInTransaction`・`guardUnique`/`duplicateName`（`item_categories_name_key`）
- Produces:
  - `listItemCategories(db?) → ItemCategoryListItem[]`（`id, name, isSuspended, subtitle`。並びは `sortOrder, name`）
  - `getItemCategory(id, db?) → ItemCategoryDetailData | null`（区分の列すべて + `surcharges`（停止中も。`sortOrder, name` 順）+ `auxiliaries`（同じ。`unitName` 付き）+ `taxCategoryOptions`（停止していない税率区分 + 今の既定。並び順）+ `unitOptions`（停止していない単位 + 子が今使っている単位。並び順））
  - `createItemCategory(userId, CreateItemCategoryInput, db?) → { id }`（既定は `NEW_CATEGORY_DEFAULTS`）
  - `updateItemCategory(userId, UpdateItemCategoryInput, db?) → void`: 1 トランザクションで `bumpVersion` → 旗を `normalizeCategoryFlags` → 区分を更新 → 正規化後の加算 ON なら加算の行を、付帯 ON なら付帯の行を、配列の順に `sortOrder` 0.. で更新（`id` あり）／追加（`id` なし）。`id` がこの区分の子でなければ `BusinessError("rule_violation", "その行は見つかりません。開き直してください")`。送られなかった既存の子は触らない。`updatePastNames` が true なら、名前（付帯は単位名も）が変わった子について `sales_lines.surcharge_name`、`purchase_line_auxiliaries`・`sales_line_auxiliaries`・`inventory_adjustment_auxiliaries` の `name`・`unit_name` を書き換える（金額・数量の列は触らない）
  - `setItemCategorySuspended(userId, SetSuspendedInput, db?)`、`reorderItemCategories(userId, ids, db?)`（単位と同じ）

- [ ] **Step 1: 失敗するテストを書く**（`withRollback`。明細の行は `src/platform/db/schema/transactions.int.test.ts` の作り方で最小限を入れる）
  - 作成すると在庫・規格 ON、既定税率区分は軽減、並び順は最後
  - 調整 ON と在庫・加算 ON を一緒に送る → 保存後は調整だけ ON・標準
  - 古い `version` → 競合。別の区分の子の id → NotFound
  - 子を 2 件追加 → 並び 0・1。順を入れ替えて保存 → 並びが入れ替わる。加算 OFF で保存 → 子は残る
  - 加算区分の名前を変えて `updatePastNames: false` → 販売明細の `surcharge_name` は元のまま。`true` → 新しい名前、`surcharge_unit_price` は元のまま
  - 付帯の名前と単位を変えて `true` → 仕入・販売・在庫調整の付帯の `name`・`unit_name` が変わり、`quantity` は元のまま
  - 単位を停止しても、その単位を使う付帯がある区分の `unitOptions` に残る
- [ ] **Step 2: 失敗を見る** — `pnpm test:integration -- item-categories`
- [ ] **Step 3: 実装する**。`index.ts` に公開する
- [ ] **Step 4: 通るのを見る**
- [ ] **Step 5: コミット**

### Task 3: 画面 — 一覧・新規・詳細（旗と子の表）・E2E

**Files:**
- Create: `src/app/(app)/settings/item-categories/{layout.tsx,actions.ts,[id]/page.tsx}`、`src/features/masters/components/{item-category-create-dialog.tsx,item-category-detail.tsx,category-child-table.tsx,past-names-dialog.tsx}`
- Modify: `src/app/(app)/settings/item-categories/page.tsx`（`NoSelection` に）、`src/features/masters/index.ts`、`e2e/item-categories.spec.ts`（今の読むだけのテストを置き換え）
- お手本: `settings/units/*`、`components/unit-detail-form.tsx`・`tax-category-detail.tsx`・`master-list.tsx`（dnd-kit）・`confirm-dialog.tsx`・`suspend-button.tsx`・`edit-presence.tsx`

**Interfaces:**
- Consumes: Task 2 の関数と型
- Produces: Actions `createItemCategoryAction`・`updateItemCategoryAction`・`setItemCategorySuspendedAction`・`reorderItemCategoriesAction`（単位の actions.ts と同じ形）

- [ ] **Step 1: 失敗する E2E を書く**（`e2e/units.spec.ts` の形。名前は `E2E区分-…`）
  - 区分を作る → 詳細で「在庫管理を利用する」「規格を利用する」が ON、既定税率区分が軽減。一覧の行の下に「在庫 / 規格 / 標準」
  - 「調整項目として利用する」を ON → 確認で「オンにする」→ 金額計算方式・在庫・規格などが押せない。保存 →「区分を保存しました。」、行の下が「調整 / 標準」
  - 調整を OFF に戻し、「加算を利用する」ON → [追加] で行を足し、名前と単価を入れて保存。名前を変えて保存 →「過去の取引の名前」の確認が出る →「今後だけ」で保存される
  - 「付帯数量を利用する」ON → 行を足し、単位を選んで保存
  - 在庫 OFF にすると「在庫を仕入先で分ける」が消え、金額計算方式が標準だと「入庫重量を厳密に管理する」が押せない
  - 停止して再開できる。種まきの「諸経費」も開ける
- [ ] **Step 2: 失敗を見る** — `pnpm test:e2e -- item-categories`
- [ ] **Step 3: 実装する**。詳細は client 部品で、旗を変えるたびに `normalizeCategoryFlags` を通した値で表示する（押せない欄は `disabled`、出さない欄は描かない）。調整 ON の確認は `ConfirmDialog`（警告ではない）。保存の前に、保存済みの子の名前・単位が変わったかを見て `past-names-dialog` を出す
- [ ] **Step 4: 通るのを見る**。Playwright で画面を開いて見た目を確かめる
- [ ] **Step 5: `node scripts/verify.mjs` を通してコミット**
