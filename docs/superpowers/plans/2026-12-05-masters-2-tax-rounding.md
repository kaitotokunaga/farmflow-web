# マスタ 2: 消費税と端数処理 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 設定に「消費税」（税率区分と消費税率の世代）と「端数処理」（支払／請求の世代）を、切り出し 1 の型の上に作る。

**Architecture:** 世代の採用・表示の規則は `src/features/masters/rules/generations.ts`（純粋）、入力は `rules/tax-input.ts`・`rules/rounding-input.ts`。読み書きは `server/tax-categories.ts`・`server/rounding-rules.ts`。世代の操作は税率区分の `version` を上げて止める（設計 §4.3.1）。端数処理の世代は後勝ち。画面は `src/app/(app)/settings/tax-categories/`・`settings/rounding/`。

**Tech Stack:** 切り出し 1 と同じ。日付の欄は `<input type="date">`。

**Spec:** `docs/superpowers/specs/2026-12-05-masters-settings-design.md`。業務仕様は `../FarmFlow/docs/requirements/functional/masters.md` の「税率区分」「消費税率」「端数処理」。画面の振る舞いは WinUI 版 `../FarmFlow/Views/SettingsPage.xaml.cs` の `#region Tax / Rounding` と `Helpers/MasterCreateDialog.cs`・`Helpers/DisplayLabels.cs`・`Helpers/GenerationStatus.cs`

## Global Constraints

- 切り出し 1 の Global Constraints（責務コメント、書き込みは `runInTransaction`、`refresh()`、停止・削除の赤地白文字、警告ダイアログの約 3 秒、処理中の覆い、ID は `MasterId`（`z.guid()`）、コミットしない）
- 「今日」は JST の日付（`todayJst(new Date())`）。世代の採用は「適用開始日 ≦ 今日」の最大
- 文言（WinUI 版と同じ。下の表のとおり）

| 場所 | 文言 |
|---|---|
| サイドバー | 「消費税」（`/settings/tax-categories`）、「端数処理」（`/settings/rounding`）。並びは 区分・単位・消費税・端数処理 |
| 税率区分の新規 | 題「税率区分を追加」、欄「名称」、チェック「税率0%（消費税率の歴代なし）」 |
| 税率区分の詳細 | 「詳細」「利用停止中」[保存]、カード「適用中」、欄「名称」、チェック「税率0%（消費税率の歴代なし）」（種まきの 3 件は押せない）、見出し「適用履歴」[追加]（税率 0% の区分では出さない）、各行 [編集] [取り消し]（初代の行には [取り消し] を出さない）、[利用を停止する] |
| 適用中の表示 | 税率区分: 税率0% なら「税率0%」、無ければ「適用中の税率なし」、あれば「8%（2019-10-01〜）」。端数処理: 無ければ「適用中なし」、あれば「切捨（2020-01-01〜）」。一覧の行の下にも同じ文言 |
| 世代の行 | 題: 税率は「8%」、端数処理は方法名。下に「適用開始 2019-10-01」。状態「適用中」「予約」「過去」 |
| 税率の世代の追加／編集 | 題「消費税率の世代を追加」／「消費税率の世代を編集」、欄「税率（％）」（新規の初期値 10）、「適用開始日」（新規の初期値は今日）|
| 税率の世代の取り消し | 題「世代を取り消し」、本文「「{区分名}」の {8}%（{2019-10-01}〜）を取り消します。取り消すには、税率区分名とパーセンテージを入力してください。」、欄「税率区分名」「パーセンテージ」（プレースホルダ「例: 8」）、ボタン「取り消す」「キャンセル」。警告（赤・約 3 秒） |
| 端数処理の世代 | 題「端数処理の世代を追加」／「端数処理の世代を編集」、欄「方法」（切捨・切上・四捨五入。新規の初期値は支払＝切捨、請求＝切上）、「適用開始日」 |
| 誤り | 「名称を入力してください」「同じ名前があります」「消費税率の歴代がある区分は税率0%にできません。歴代を先にやめてください。」「税率0%の区分には消費税率の歴代を付けられません。」「同じ税率区分で同じ適用開始日の消費税率が既にあります。」「初代の消費税率は取り消しできません。」「税率区分名とパーセンテージが一致しません。」「同じ対象・適用開始日の端数処理が既にあります。」 |
| 保存の通知 | 「税率区分を保存しました。」 |

- 税率の表示は C# の `0.#`（小数 1 桁まで、末尾の 0 は出さない）。入力は 0 以上 100 未満、小数 2 桁まで（DB の `numeric(5,2)` と CHECK）
- 端数処理の一覧は支払・請求の 2 行だけ。検索・並べ替え・新規・停止は無い。URL は `/settings/rounding/payable`・`/settings/rounding/receivable`。作業中の確認の対象 ID は WinUI 版の固定値（支払 `00000000-0000-0000-0000-000000000021`、請求 `…0022`。`targetType: "rounding"`）
- 税率区分の一覧は検索なし・並べ替えあり（WinUI 版と同じ）。作業中の確認は `targetType: "tax_category"`
- 端数処理の世代は消せない（WinUI 版に取り消しが無い）。「適用履歴」の見出しは WinUI 版の画面の「摘要履歴」の誤字を直したもの（依頼者に報告する）

## Review Focus

1. 未来日の世代（予約）だけがある区分 → 適用中は「適用中の税率なし」、行の状態は「予約」（Task 1 のテスト）
2. 世代のある区分を税率 0% にする → 拒む（Task 2 のテスト）
3. 取り消しの確認で名前やパーセンテージを打ち違える・画面を通さず Action を呼ぶ → サーバーでも照合して拒む（Task 2 のテスト）
4. 初代（最も古い）世代の取り消し → 拒む（Task 2 のテスト）
5. 世代の編集で、別の世代と同じ適用開始日にする → 「同じ税率区分で同じ適用開始日の…」（Task 2 のテスト）

---

### Task 1: 規則 — 今日・世代の採用と表示・入力

**Files:**
- Modify: `src/core/date-only.ts`、`date-only.test.ts`
- Create: `src/features/masters/rules/generations.ts`（+ `.test.ts`）、`tax-input.ts`（+ test）、`rounding-input.ts`（+ test）

**Interfaces:**
- Produces（core）: `todayJst(now: Date): DateOnly`（JST の暦日）
- Produces（`generations.ts`）:
  - `type GenerationStatus = "current" | "scheduled" | "past"`、`GENERATION_STATUS_LABEL: Record<GenerationStatus, string>`（適用中・予約・過去）
  - `currentFrom(dates: DateOnly[], today: DateOnly): DateOnly | null`、`classifyGeneration(from: DateOnly, today: DateOnly, current: DateOnly | null): GenerationStatus`（WinUI 版 `GenerationStatus` と同じ）
  - `formatPercent(ratePercent: string): string`（`"8.00"`→`"8"`、`"8.50"`→`"8.5"`、`"8.25"`→`"8.3"`。四捨五入は 0 から遠い方へ）
  - `appliedTaxRateLabel(isZeroRate: boolean, rates: { ratePercent: string; effectiveFrom: DateOnly }[], today: DateOnly): string`
  - `ROUNDING_METHOD_LABEL`（floor 切捨・ceiling 切上・round_half_up 四捨五入）、`ROUNDING_TARGET_LABEL`（payable 支払・receivable 請求）、`ROUNDING_PRESENCE_ID: Record<RoundingTarget, string>`、`DEFAULT_ROUNDING_METHOD`（payable floor・receivable ceiling）
  - `appliedRoundingLabel(rules: { method: RoundingMethod; effectiveFrom: DateOnly }[], today: DateOnly): string`
  - `isInitialGeneration(from: DateOnly, all: DateOnly[]): boolean`
  - `SEEDED_TAX_CATEGORY_IDS: readonly string[]`（WinUI 版 `WellKnownTaxCategories` の 3 件）
  - 型 `RoundingTarget = "payable" | "receivable"`、`RoundingMethod = "floor" | "ceiling" | "round_half_up"`（DB の enum と同じ値）
- Produces（`tax-input.ts`）: `CreateTaxCategoryInput {name, isZeroRate}`、`UpdateTaxCategoryInput {id, version, name, isZeroRate}`、`RatePercent`（文字列で受け、0 以上 100 未満・小数 2 桁まで。誤りは「0 以上 100 未満、小数 2 桁までで入力してください」）、`TaxRateInput {taxCategoryId, categoryVersion, ratePercent, effectiveFrom}`、`UpdateTaxRateInput`（+ `id`）、`RemoveTaxRateInput {id, taxCategoryId, categoryVersion, typedName, typedPercent}`
- Produces（`rounding-input.ts`）: `RoundingRuleInput {target, method, effectiveFrom}`、`UpdateRoundingRuleInput`（+ `id`）。`effectiveFrom` は `YYYY-MM-DD`（`z.iso.date()`）

- [ ] **Step 1: 失敗するテストを書く**
  - `todayJst(new Date("2026-12-05T15:30:00Z"))` → `"2026-12-06"`、`todayJst(new Date("2026-12-05T14:59:59Z"))` → `"2026-12-05"`
  - `currentFrom(["2019-10-01","2027-01-01"], "2026-12-05")` → `"2019-10-01"`、未来日だけなら `null`
  - `classifyGeneration` の 3 状態
  - `formatPercent` の上の 3 例と `"0.00"`→`"0"`
  - `appliedTaxRateLabel(true, [], …)`→`"税率0%"`、予約だけ→`"適用中の税率なし"`、`[{ "10.00", "2019-10-01" }]`→`"10%（2019-10-01〜）"`
  - `appliedRoundingLabel([], …)`→`"適用中なし"`、`[{ floor, "2020-01-01" }]`→`"切捨（2020-01-01〜）"`
  - `isInitialGeneration("2019-10-01", ["2019-10-01","2027-01-01"])` → true、`"2027-01-01"` → false
  - `RatePercent` が `"100"`・`"-1"`・`"8.123"`・`"abc"` を拒み、`"8"`・`"8.25"` を受ける
- [ ] **Step 2: 失敗を見る** — `pnpm vitest run src/core/date-only.test.ts src/features/masters/rules`
- [ ] **Step 3: 実装する**
- [ ] **Step 4: 通るのを見る**

### Task 2: server — 税率区分と世代、端数処理の世代

**Files:**
- Create: `src/features/masters/server/guard-unique.ts`（`guardUnique(rules, run)`・`duplicateName(constraint)`。units.ts の名前の重複もここを使う）、`tax-categories.ts`（+ `.int.test.ts`）、`rounding-rules.ts`（+ `.int.test.ts`）
- Modify: `src/features/masters/server/units.ts`、`src/features/masters/index.ts`

**Interfaces:**
- Consumes: Task 1
- Produces（`tax-categories.ts`。ユースケースの引数は切り出し 1 と同じく `(userId, input, db = getDb())`）:
  - `listTaxCategories(today: DateOnly, db?): Promise<{ id; name; isSuspended; subtitle: string }[]>`（並び順・名前の順。subtitle は `appliedTaxRateLabel`）
  - `getTaxCategory(id, today, db?): Promise<TaxCategoryDetail | null>` — `{ id, name, isZeroRate, isSuspended, isSeeded, version, applied: string, rates: { id, ratePercent, effectiveFrom, label: string, status: GenerationStatus, canCancel: boolean }[] }`（適用開始日の新しい順）
  - `createTaxCategory`・`updateTaxCategory`（種まきの区分は isZeroRate を変えない。世代があるのに 0% にするのは `rule_violation`）・`setTaxCategorySuspended`・`reorderTaxCategories`
  - `addTaxRate`・`updateTaxRate`・`removeTaxRate` — どれも最初に `bumpVersion(tx, taxCategories, taxCategoryId, categoryVersion)`。税率 0% の区分への追加は `rule_violation`。同じ日の一意違反（`consumption_tax_rates_tax_category_id_effective_from_key`）は `fieldErrors.effectiveFrom`。取り消しは初代なら `rule_violation`、`typedName` が区分名と違うか `typedPercent`（末尾の % を除く）が数として率と違えば `invalid_input`「税率区分名とパーセンテージが一致しません。」
- Produces（`rounding-rules.ts`）:
  - `listRoundingTargets(today, db?): Promise<{ target: RoundingTarget; label: string; subtitle: string }[]>`（支払・請求の順）
  - `getRoundingTarget(target, today, db?): Promise<{ target; label; applied: string; rules: { id, method, effectiveFrom, label, status }[] }>`
  - `addRoundingRule`・`updateRoundingRule`（後勝ち。同じ日の一意違反 `rounding_rules_target_effective_from_key` は `fieldErrors.effectiveFrom`）

- [ ] **Step 1: 失敗するテストを書く**（`withRollback`。種まきの区分を使うテストは種まきの値を前提にする）
  - 税率区分: 作る（並び順 最大＋1）、名前の重複、世代のある区分を 0% にすると `rule_violation`、種まきの区分は isZeroRate を送っても変わらない、0% の区分に世代を足すと `rule_violation`、古い `categoryVersion` の世代操作は conflict、世代の追加・編集で同じ日は `fieldErrors.effectiveFrom`、初代の取り消しは拒む、名前／パーセンテージの打ち違いは拒む（`"8"`・`"8%"`・`"8.0"` は 8.00 と一致）、取り消すと消えて区分の version が上がる
  - `getTaxCategory` の rates の status と canCancel（初代だけ false）
  - 端数処理: 2 行の順と subtitle、世代の追加と編集、同じ日は `fieldErrors.effectiveFrom`
  - units の既存のテストがそのまま通る（guard-unique への移し替え）
- [ ] **Step 2: 失敗を見る** — `pnpm vitest run src/features/masters/server`
- [ ] **Step 3: 実装する**
- [ ] **Step 4: 通るのを見る**、`node scripts/verify.mjs`

### Task 3: 消費税の画面

**Files:**
- Modify: `src/features/masters/components/master-list.tsx`（行の下の `subtitle?`、`searchable?: boolean`（既定 true）、`createButton?` を省略可に）、`src/app/(app)/nav-items.ts`
- Create: `src/features/masters/components/generation-history.tsx`（「適用中」カードと「適用履歴」。行の題・適用開始・状態の印・[編集]・[取り消し]（任意））、`tax-category-create-dialog.tsx`、`tax-category-detail.tsx`、`tax-rate-dialog.tsx`（追加／編集）、`tax-rate-cancel-button.tsx`（打って確かめる取り消し）
- Create: `src/app/(app)/settings/tax-categories/{layout,page,actions}.tsx|ts`、`[id]/page.tsx`
- Create: `e2e/tax-categories.spec.ts`

**Interfaces:**
- Consumes: Task 2。切り出し 1 の `MasterSplit`・`NoSelection`・`SuspendButton`・`ConfirmDialog`・`EditPresence`・`BusyOverlay`
- Produces（actions）: `createTaxCategoryAction`・`updateTaxCategoryAction`・`setTaxCategorySuspendedAction`・`reorderTaxCategoriesAction`・`addTaxRateAction`・`updateTaxRateAction`・`removeTaxRateAction`（すべて `requireUser` → `handleAction` → ユースケース → ok なら `refresh()`。今日は Action の中で `todayJst(new Date())`）

- [ ] **Step 1: 失敗する E2E を書く**（区分の名前は `E2E税-${Date.now()}`）
  - `test("税率区分を作り、世代を足し、直し、取り消せる")` — 作る → 詳細に「適用中の税率なし」→ [追加] で 10%・2020-01-01 → 「10%（2020-01-01〜）」、行は「適用中」→ [追加] で 12%・2099-01-01 → その行は「予約」→ 予約の行を [編集] で 13% に → 予約の行を [取り消し]、打ち違えると「税率区分名とパーセンテージが一致しません。」、正しく打つと消える → 初代の行に [取り消し] が無い
  - `test("税率0%の区分には適用履歴の追加が無い")`
  - `test("種まきの区分は税率0%のチェックを変えられない")` — 「軽減税率」を開くとチェックが押せない
- [ ] **Step 2: 失敗を見る** — `pnpm test:e2e e2e/tax-categories.spec.ts`
- [ ] **Step 3: 実装する**
- [ ] **Step 4: 通るのを見る**、`node scripts/verify.mjs`

### Task 4: 端数処理の画面

**Files:**
- Create: `src/features/masters/components/rounding-rule-dialog.tsx`、`rounding-detail.tsx`
- Create: `src/app/(app)/settings/rounding/{layout,page,actions}.tsx|ts`、`[target]/page.tsx`（`payable`・`receivable` 以外は `notFound()`）
- Modify: `src/app/(app)/nav-items.ts`
- Create: `e2e/rounding.spec.ts`

**Interfaces:**
- Consumes: Task 2・3（`GenerationHistory`、`MasterList` の `searchable: false`・`createButton` なし・`onReorder` なし）
- Produces（actions）: `addRoundingRuleAction`・`updateRoundingRuleAction`

- [ ] **Step 1: 失敗する E2E を書く**
  - `test("支払と請求の 2 行があり、世代を足して直せる")` — 一覧に「支払」「請求」と適用中の文言 → 「請求」を開く → [追加] の方法の初期値が「切上」→ 未来日の世代を足す →「予約」→ [編集] で方法を変える
  - `test("同じ日の世代は足せない")`
  - `test("おかしな対象は 404")` — `/settings/rounding/abc`
  - E2E で足す未来日の世代は消せないので、毎回ちがう日（2100〜2199 年のどこか）にする。開発用 DB に残るが、適用中には影響しない
- [ ] **Step 2: 失敗を見る**
- [ ] **Step 3: 実装する**
- [ ] **Step 4: 通るのを見る** — `pnpm test:e2e`（全部）、`node scripts/verify.mjs`、Playwright で画面を開いて確かめる
