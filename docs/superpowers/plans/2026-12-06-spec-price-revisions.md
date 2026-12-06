# 規格の単価の改定 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 規格の仕入・販売単価を「改定（日付）」で持ち、設定の「単価」の表で改定日を列にまとめて入れ・直せるようにする。取引先ごとの例外単価をやめる。

**Architecture:** 引き方と入力は純粋な `src/features/masters/rules/price-revision.ts`。スキーマに `price_revisions`・`price_revision_lines` を足し、`specs` の単価の列・`unit_price_exceptions`・明細の `applied_unit_price_id` を消す（1 つのマイグレーション。今ある単価は「当初」の改定へ移してから消す）。読み書きは `server/price-revisions.ts`、画面は `src/app/(app)/settings/prices/`。切替（`src/migration/`）は旧の規格の単価から「当初」を作る。

**Tech Stack:** マスタ 1〜6 と同じ（Next.js 16・Drizzle・Vitest・Playwright）。

**Spec:** `docs/superpowers/specs/2026-12-06-spec-price-revisions-design.md`（以下「設計」）

## Global Constraints

- マスタ 1〜6 の決まり（責務コメント、書き込みは `runInTransaction`、`refreshOnOk`、処理中の覆い、警告ダイアログの約 3 秒、ID は `MasterId`、規約 features F12〜F15）。コミットはタスクごと、プッシュはしない
- 単価は 0 以上の整数。誤りの文言は `UNIT_PRICE_MESSAGE`「0 以上の整数で入力してください。」（`rules/item-input.ts`）
- 単価が見つからなければ 0（設計 §4.3）
- 改定日は一意。重複は「同じ日付の改定があります。」。その時点で一番古い改定の削除は「一番古い改定は消せません。」（設計 §4.2）
- 改定の追加・変更・削除はすぐ保存し、その改定の `version` で止める。セルの保存は変えたセルのある改定ごとに `bumpVersion`。保存の通知は「単価を保存しました。」
- 「当初」の改定: `effective_from = 2000-01-01`（旧データでもっと古い日付があればその日）、メモ「当初」
- マイグレーションは `pnpm db:generate` で作り、生成された SQL に「今の単価を当初の改定へ移す」SQL を列を消す前に手で足す（まだどこにも適用していないので直してよい。空の DB では何もしない）。`drizzle/` の既存のファイルは直さない
- 本番への `db:migrate`・`cutover` は流さない（依頼者が流す）。手元の `farm_flow_web_dev`・`farm_flow_web_test` だけ

**Ruling（計画者）:**
- 設計 §4.6 は止める確認を `prepare` に置いたが、今の道具では旧を読む確認は `check`（`precheck.ts` の blocking）なので、そこに置く
- 区分が規格を使うようになって「規格1」を自動で作るとき（`planVisibleSpec`）、WinUI 版は裏の規格の単価を写していた。見える結果を変えないため、裏の規格の改定の中身（`price_revision_lines`）を新しい「規格1」へ写す。ほかの新しい規格は単価なしで作る（設計 §4.4）

## Review Focus

1. 伝票の日付が当初より前 → 0。改定の当日 → その改定の値（Task 1）
2. 仕入だけ入れた改定がある規格の販売単価 → 前の改定の販売単価が続く（Task 1・3）
3. 日付を直して別の改定が一番古くなった → 前の当初を消せる、新しい一番古いものは消せない（Task 3）
4. 規格を使わない区分の品目（裏の規格）が表に 1 行で出て、規格を使う区分の品目の裏の規格は出ない（Task 3）
5. 2 つの画面で同じ改定のセルを保存 → 後の方が競合。別々の改定なら両方通る（Task 3）

---

### Task 1: 規則 — 単価の引き方・表の前の値段・入力

**Files:**
- Create: `src/features/masters/rules/price-revision.ts`（+ `.test.ts`）
- Delete: `src/legacy-port/services/unit-price-service.ts`・`.test.ts`（`feature-rules` スキルの手順。例外の部分は規則が無くなるので移さず、「例外が無ければ規格の単価」のケースだけ引き継ぐ。台帳 `docs/superpowers/plans/2026-12-04-domain-port-test-ledger.md` に理由を書く。他から import されていないことを確かめる）

**Interfaces:**
- Produces:
  - `type PriceSide = "purchase" | "sales"`
  - `type RevisionPrice = { effectiveFrom: string; specId: string; purchaseUnitPrice: number | null; salesUnitPrice: number | null }`
  - `resolveUnitPrice(prices: readonly RevisionPrice[], specId: string, date: string, side: PriceSide): number` — `effectiveFrom <= date` でその側に値がある一番新しいもの。無ければ 0
  - `carriedPrices(values: readonly (number | null)[]): (number | null)[]` — 改定の古い順の 1 行のセルについて、空欄に入る「前の値段」（入っているセルと先頭の空欄は null）
  - `PriceRevisionHeader = z.object({ effectiveFrom: 日付（"YYYY-MM-DD"。空は「改定日を入力してください。」）, memo: z.string() })`、`CreatePriceRevisionInput`（= Header）、`UpdatePriceRevisionInput`（Header + `id: MasterId`, `version`）、`RemovePriceRevisionInput { id, version }`
  - `SavePriceCellsInput = { revisions: { id: MasterId; version: number; cells: { specId: MasterId; purchaseUnitPrice: UnitPrice | null; salesUnitPrice: UnitPrice | null }[] }[] }`（`revisions` は 1 件以上。同じ改定・同じ規格が 2 回あれば「並びに同じ行が 2 回あります」）

- [ ] **Step 1: 失敗するテストを書く**
  - `resolveUnitPrice`: 改定なし → 0。`2026-04-01` に仕入 300・販売 450、`2026-06-15` に仕入 320 だけ → `2026-03-31` 仕入 0、`2026-04-01` 仕入 300、`2026-06-15` 仕入 320・販売 450、`2027-01-01` 販売 450。別の規格の値は使わない。並びが日付順でなくても同じ結果
  - `carriedPrices([300, null, null, 320, null])` → `[null, 300, 300, null, 320]`、`[null, 100]` → `[null, null]`
  - 入力: 単価 -1・1.5・NaN → `UNIT_PRICE_MESSAGE`。null は通る。日付が空 → 「改定日を入力してください。」。同じ改定・同じ規格が 2 回 → 拒む
  - legacy `unit-price-service.test.ts` の「例外が無ければ規格の単価」の期待値を `resolveUnitPrice` のケースに写す
- [ ] **Step 2: 失敗を見る** — `pnpm vitest run src/features/masters/rules/price-revision`
- [ ] **Step 3: 実装する**（`UnitPrice` は `item-input.ts` から使う）
- [ ] **Step 4: 通るのを見る**。legacy の 2 ファイルを消し、台帳を更新する
- [ ] **Step 5: コミット**

### Task 2: スキーマ — 改定の表を足し、規格の単価と例外単価を消す（読むところを全部直す）

**Files:**
- Modify: `src/platform/db/schema/masters.ts`（`priceRevisions`・`priceRevisionLines` を足す。`specs` の単価の 2 列、`unitPriceExceptions` を消す）、`purchases.ts`・`sales.ts`（`appliedUnitPriceId` と索引・外部キー）、`masters.int.test.ts`・`views.int.test.ts`・`transactions.int.test.ts` の追従
- Create: `drizzle/0005_*.sql`（`pnpm db:generate`。手で足す SQL は下）
- Modify: `src/platform/db/seed.ts`（規格の単価を外す）
- Modify: `src/features/masters/rules/spec-rules.ts`（`PlannedSpec` と `planVisibleSpec` から単価を外す）、`server/visible-spec.ts`（「規格1」を作ったら裏の規格の `price_revision_lines` を写す。Ruling）、`rules/item-input.ts`（`SpecRowInput` の 2 つの単価、`UpdateItemInput` の `basePurchaseUnitPrice`・`baseSalesUnitPrice` を外す）、`server/items.ts`（単価の読み書きを外す。規格を使わない区分の分岐で単価だけ保存していた所も）、`components/item-detail.tsx`・`spec-card-list.tsx`（単価の欄と「単価」の region を外す）、`e2e/items.spec.ts`（単価の手順を外す）、各テストの追従
- Modify: `src/migration/copy-masters.ts`（`specs` を単価なしで写し、「当初」の改定と中身を作る。例外単価を写さない）、`copy-documents.ts`（`applied_unit_price_id` を写さない）、`postcheck.ts`（`rowCounts` から例外単価を外す）、`copy.int.test.ts`・`fixtures/legacy-sample.ts` の追従

**Interfaces:**
- Consumes: なし（Task 1 と独立）
- Produces:
  - `priceRevisions`: `id`、`effectiveFrom`（date、一意 `price_revisions_effective_from_key`）、`memo`（text、null 可）、`version`（他のマスタと同じ版の列）、監査列
  - `priceRevisionLines`: `id`、`revisionId`（→ `price_revisions`、`restrict`）、`specId`（→ `specs`、`restrict`）、`purchaseUnitPrice`・`salesUnitPrice`（integer、null 可、0 以上の CHECK）、監査列。一意 `price_revision_lines_revision_id_spec_id_key`、CHECK `price_revision_lines_not_empty`（2 つとも null は不可）、索引 `spec_id`
  - 「当初」の日付: `INITIAL_REVISION_DATE = "2000-01-01"`、`INITIAL_REVISION_MEMO = "当初"`（`rules/price-revision.ts` に置いてよいが、Task 1 と別のコミットなので Task 2 で足す）

マイグレーションに手で足す SQL（列を消す前。規格が無ければ何もしない）:

```sql
INSERT INTO price_revisions (id, effective_from, memo)
SELECT gen_random_uuid(), DATE '2000-01-01', '当初' WHERE EXISTS (SELECT 1 FROM specs);
INSERT INTO price_revision_lines (id, revision_id, spec_id, purchase_unit_price, sales_unit_price)
SELECT gen_random_uuid(), r.id, s.id, s.purchase_unit_price, s.sales_unit_price
FROM specs s CROSS JOIN price_revisions r WHERE r.effective_from = DATE '2000-01-01';
```
（監査列・version の既定値が要るなら生成されたスキーマに合わせる）

切替の「当初」の日付: `legacy` の仕入・販売の伝票日と清算単位の期間の始まりの最小が 2000-01-01 より前なら、その日にする。中身は旧の規格ごとの 2 つの単価（0 も値として）。

- [ ] **Step 1: 失敗するテストを書く**
  - スキーマ（`masters.int.test.ts`）: 同じ日付の改定 → 一意違反。2 つとも null の中身 → CHECK 違反。負の単価 → CHECK 違反
  - `visible-spec`（`items.int.test.ts`）: 裏の規格に改定の中身がある品目の区分を「規格を使う」にする → 「規格1」に同じ値の中身ができる
  - 切替（`copy.int.test.ts`）: 旧の規格の単価が「当初」の改定（日付 2000-01-01、メモ「当初」）の中身に入る（0 も）。旧の伝票日が 1999-12-01 なら当初は 1999-12-01
- [ ] **Step 2: 失敗を見る** — `pnpm test:integration`
- [ ] **Step 3: 実装する**。スキーマ → `pnpm db:generate` → 生成された SQL を読み、上の SQL を足す → `farm_flow_web_test` と `farm_flow_web_dev` に `pnpm db:migrate`（`DATABASE_URL` は手元を指す。`.env*` は読まない） → コードの追従
- [ ] **Step 4: 通るのを見る** — `node scripts/verify.mjs`。dev の DB で、今の規格の単価が当初の改定に移ったことを SQL で確かめる。`pnpm test:e2e` の items が通る
- [ ] **Step 5: コミット**

### Task 3: サーバー — 単価表の読み書き

**Files:**
- Create: `src/features/masters/server/price-revisions.ts`（+ `.int.test.ts`）
- Modify: `src/features/masters/index.ts`
- お手本: `server/items.ts`（区分の絞り込み・並び）、`server/rounding.ts`（日付の世代の重複）

**Interfaces:**
- Consumes: Task 1 の入力と `carriedPrices` は画面で使う。Task 2 の表
- Produces:
  - `getPriceTable(filter: { categoryId: string | null; includeSuspended: boolean }, db?) → PriceTableData`
    - `revisions: { id; effectiveFrom; memo; version }[]`（古い順）
    - `rows: { specId; itemName; specName: string | null（裏の規格は null）; isSuspended; purchase: (number | null)[]; sales: (number | null)[] }[]`（`purchase[i]` は `revisions[i]` のセル。並びは区分の並び順 → 品目の並び順 → 規格の並び順。規格を使う区分では裏の規格を出さず、使わない区分では裏の規格だけ。停止中の品目・規格・区分は `includeSuspended` のときだけ）
    - `categoryOptions: { id; name; isSuspended }[]`
  - `createPriceRevision(userId, CreatePriceRevisionInput, db?) → { id }`、`updatePriceRevision(userId, UpdatePriceRevisionInput, db?)`、`removePriceRevision(userId, RemovePriceRevisionInput, db?)`（中身ごと消す）、`savePriceCells(userId, SavePriceCellsInput, db?)`（セルを書く。2 つとも null なら中身の行を消す。規格が無い・改定が無い → `notFound()`）
  - 同じ日付は `guardUnique` で `effectiveFrom` 欄に「同じ日付の改定があります。」。一番古い改定の削除は `BusinessError("rule_violation", "一番古い改定は消せません。")`

- [ ] **Step 1: 失敗するテストを書く**（`withRollback`。テストの初めに改定を消して作り直し、DB の状態に頼らない）: 作る・同じ日付を拒む・日付を直す・古い版で直す → 競合・一番古いのを消す → 拒む・日付を直して入れ替わった後は前の一番古いものを消せる・セルの保存と空にしたら消える・片側だけ null・古い版で保存 → 競合・別の改定のセルは別の版・表の行の並びと裏の規格の出し分け・停止中の出し分け・区分の絞り込み
- [ ] **Step 2: 失敗を見る** — `pnpm test:integration`
- [ ] **Step 3: 実装する**（`.set()` には列を明示。並べ替えは無い）。`index.ts` に公開する
- [ ] **Step 4: 通るのを見る**
- [ ] **Step 5: コミット**

### Task 4: 画面 — 単価表・品目の詳細のリンク・E2E

**Files:**
- Create: `src/app/(app)/settings/prices/{page.tsx,actions.ts}`、`src/features/masters/components/{price-table.tsx,price-revision-dialog.tsx}`、`e2e/prices.spec.ts`
- Modify: `src/app/(app)/nav-items.ts`（「単価」`/settings/prices` を「品目」の次に）、`components/item-detail.tsx`（「単価は単価表で直します」と `/settings/prices?category=<区分 id>` へのリンク）、`src/features/masters/index.ts`、`e2e/global-teardown.ts`（E2E の改定を消す: 2099 年以降の改定と中身）
- お手本: `components/item-category-filter.tsx`（`?category=`）、`form-dialog.tsx`、`confirm-dialog.tsx`

**Interfaces:**
- Consumes: Task 3 の読み書き、Task 1 の `carriedPrices`・入力
- Produces: Actions `createPriceRevisionAction`・`updatePriceRevisionAction`・`removePriceRevisionAction`・`savePriceCellsAction`

画面（設計 §4.2）:
- 上に見出し「単価」、区分の絞り込み、チェック「停止中も表示」、[改定日を追加]、[保存]
- 行は品目・規格 × 仕入／販売の 2 段。左の品目・規格の列は横に送っても動かない。列の見出しは改定日（メモがあれば下に小さく）と、直す・消すのメニュー
- セルは数値の入力（`numberFromField`。空欄は null で送る）。空欄には `carriedPrices` の前の値段を薄く出す（入っている値と見分けがつく色）。誤りはセルの下に出す
- 変えたセルがある間は [改定日を追加]・列のメニューを押せなくし、「先に単価を保存してください」を出す
- [改定日を追加]・直すダイアログ: 欄「改定日」「メモ」。誤りは欄に
- 消す: 警告ダイアログ（約 3 秒）「この改定と、その日の単価をすべて消します。」

- [ ] **Step 1: 失敗する E2E を書く**（E2E の改定日は 2099 年以降の日付をランダムに。品目は `E2E` で始まる名前で作る）
  - サイドバーの「単価」で開く
  - 改定日を足す → 列が増える。同じ日付をもう一度 → 「同じ日付の改定があります。」
  - 作った品目の規格のセルに仕入 300 を入れて保存 →「単価を保存しました。」。開き直すと残る。後ろの改定の列の同じセルに 300 が薄く出る
  - セルを変えた後は [改定日を追加] が押せない
  - 品目の詳細に単価の欄が無く、単価表へのリンクがある
- [ ] **Step 2: 失敗を見る** — `pnpm test:e2e`
- [ ] **Step 3: 実装する**
- [ ] **Step 4: 通るのを見る**。Playwright（MCP）で画面を開き、横に送ったときの固定列・薄い表示を目で確かめる
- [ ] **Step 5: `node scripts/verify.mjs` を通してコミット**

### Task 5: 切替の確認 — 例外単価が使われていたら止める・当初を照合する

**Files:**
- Modify: `src/migration/precheck.ts`（+ `precheck.int.test.ts`）、`src/migration/postcheck.ts`（+ `run-cutover.int.test.ts`）
- Modify: `docs/runbooks/cutover.md`（止まったときの意味を 1 行）

**Interfaces:**
- Consumes: Task 2 の切替の写し
- Produces: precheck の blocking `unit_price_exceptions`（旧の例外単価の行数）と `applied_unit_price_lines`（旧の最新の明細で `applied_unit_price_id` が入っている数）。postcheck に「規格ごとに、当初の改定の 2 つの単価 = 旧の規格の単価」の照合（ずれたら投げて全部戻す。既存の照合と同じ扱い）

- [ ] **Step 1: 失敗するテストを書く**: 旧に例外単価が 1 行 → blocking に `unit_price_exceptions: 1`。明細に `applied_unit_price_id` → `applied_unit_price_lines: 1`。どちらも無ければ blocking に出ない。当初の中身をわざとずらす → postcheck が投げる
- [ ] **Step 2: 失敗を見る** — `pnpm test:integration`
- [ ] **Step 3: 実装する**
- [ ] **Step 4: 通るのを見る**
- [ ] **Step 5: `node scripts/verify.mjs` を通してコミット**
