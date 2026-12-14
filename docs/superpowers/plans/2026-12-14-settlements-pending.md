# 清算 2（締め待ち・請求／支払の自動作成） Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 「お金 › 締め待ち」（`/closing`）で、期間中に未算入の取引がある「取引先 × 区分」の行を請求側／支払側ごとに見て、選んだ行から請求／支払を WinUI の［自動作成］と同じ結果（入る伝票・名称・発行日・振込期日・番号の形・締めた金額）で一度に作る。

**Architecture:** 伝票の条件（spec §4.1）は `server/pending-close.ts` の 1 つの SQL の述語にまとめ、締め待ちの集計と作成のロックの両方が使う。名称・束ね方・作る順・入力の検証・文言は `rules/auto-create.ts` の純関数。作成は 1 トランザクションで、伝票を ID 昇順で `FOR UPDATE` → ロックの後に明細の区分を読む → 取引先ごとに清算 1 と共有する `insertSettlementUnit`（採番・行・所属）→ `closeSettlementUnit(tx, id, "created", { version: 1 })`。新しい金額の計算は作らない。画面は `features/settlements/components/pending-close.tsx` を `/closing` のページが包み、一覧の［自動作成］はそこへのリンク。

**Tech Stack:** Next.js 16 App Router、Drizzle（postgres.js）、zod、Vitest（unit / integration）、Playwright、shadcn/ui、sonner。

**Spec:** `docs/superpowers/specs/2026-12-14-settlements-pending-design.md`（§10 の「自走の仮決定」を含む）。前提は清算 1 の設計 `2026-12-14-settlements-close-design.md` と ADR 022。業務仕様は `../FarmFlow/docs/requirements/functional/settlements.md`:152・`../FarmFlow/docs/specs/009-settlements.md`:67-69・:484-491。WinUI の作りは `../FarmFlow/FarmFlow.Domain/Services/SettlementAutoCreateService.cs`・`../FarmFlow/Views/SettlementUnitListPage.xaml.cs`:497-683・`../FarmFlow/Helpers/UiCopy.cs`:208-217。期待値の元は `src/legacy-port/services/settlement-auto-create-service.test.ts`。

## Global Constraints

- 書く前に `docs/conventions/`（features.md・core.md・app.md）と、画面を書くタスクは `node_modules/next/dist/docs/` の該当ガイドを読む。スキーマは変えない（F9）。サーバー側のデータキャッシュを使わない（F8）
- 書き込みは `features/settlements/server` のユースケースだけ（`runInTransaction`）。Server Action は `requireUser` → `handleAction`（zod）→ 呼び出し → `refreshOnOk`。読むだけの Action は `requireUser` → `handleAction`
- 今日（発行日・番号の年月）は Action が `todayJst(new Date())` で決めてユースケースの引数 `today` に渡す。画面からは受けない。結合テストは他のテストが使わない年の `today` を渡す（ロールバックの結合 2094 年、同時の結合 2096 年）
- 作った請求／支払: `version = 1`・版 1 行（`change "created"`）、発行日 = 今日、振込期日 = `normalizeTransferDueDate(side, today, null)`（請求は今日・支払は null）、印鑑 `DEFAULT_SEAL_CHOICE`、交付は列の既定（未交付）、メモ・内部メモ・調整行・印刷調整は空、番号 `formatUnitNumber(side, today, allocateSequence(tx, "invoice"|"payment", periodOf(today)))`
- 伝票は `settlement_unit_id` だけ書く。伝票の version は上げず、伝票の版も足さない
- ロックの順: 伝票（その side の表、ID 昇順）→ 番号の行 → 新しい請求／支払。仕入の明細は読むだけ
- 繰越の取り込み・入出金は作らない（清算 3・4）。WinUI の「繰越を取り込む」チェックは出さない
- 文言（そのまま使う。`{請求|支払}`・`{販売|仕入}`・`{得意先|仕入先}` は side で選ぶ。定数は Task 1 の `rules/auto-create.ts` に置き、画面と server はそこから使う）:
  - 説明「対象期間中に未算入の{販売|仕入}がある{得意先|仕入先}から、作成する相手を選べます。未算入の{販売|仕入}だけを束ねます。」、空「対象期間中に未算入の{販売|仕入}がある{得意先|仕入先}はありません。」
  - 帯「期間より前に未算入の{販売|仕入}が {n} 件あります（最古 {yyyy/MM/dd}）。」、ボタン［期間に含める］
  - ［すべて選択］［すべて解除］、側の切り替え「請求側」「支払側」、期間の欄「開始日」「終了日」（空の表示「年/月/日」）、Chip「当月」「先月」「先々月」、選択の数「{得意先|仕入先} {n} 件を選んでいます」、ボタン［自動作成］
  - 表の列: （チェック）・{得意先|仕入先}・区分・未算入・最古の取引
  - 未算入の列 `{販売|仕入} {件数} 件 / {外税 N 円|内税 N 円|外税 N 円／内税 N 円}（うち未確定 {n} 件）`（`summaryText` に語を前に付けたもの）
  - 確認: 題「{請求|支払}の自動作成」、fact「{得意先|仕入先} {n} 件に{請求|支払}を作成します。」、支払で単価 0 の明細があれば caption「単価未入力が {n} 件あります」、［実行］［キャンセル］（警告でない・待たない）
  - 処理中「自動作成しています…」。結果のトースト「{n} 件の{請求|支払}を作成しました。」／「作成対象はありませんでした。」、トーストのボタン［{請求|支払}一覧を開く］（`/invoices`／`/payments`）
  - 失敗: 題「自動作成に失敗しました」、本文 = 誤りの文言 + 「内容を確認して、もう一度操作してください。」
  - 入力の誤り（サーバーの検証。この順に最初の 1 つ。zod の issue は path `[]`）: 題「入力不足」の「開始日・終了日を選んでください。」→「開始日は終了日以前にしてください。」→「区分を1件以上選んでください。」（本文に続けて「入力を直してから、もう一度操作してください。」）→ 題「自動作成」の「{得意先|仕入先}を1件以上選んでください。」
  - 名称: 期間が同じ月の 1 日〜末日なら `{取引先名} {M}月分{請求|支払}`（M はゼロ埋めしない）、それ以外は `{取引先名} {yyyy/MM/dd}〜{yyyy/MM/dd}分{請求|支払}`
- 日付の表示は `formatDateSlash`（`yyyy/MM/dd`。ADR 014）
- 清算の画面部品は同じ機能の `rules/` を直接 import し、`server/` は `import type` だけ（F12）。`index.ts` には app が使うものだけを足す（F11・F-056 (2)）
- 各タスクのコミットの前に `node scripts/verify.mjs` を通す（完了の定義）。コミットはパスを明示し、`(app)` を含むパスは引用符で囲む
- 画面を変えるタスク（4・5）は Playwright で動かして確かめる
- 金額・清算の結果に触れるタスク（1〜4）のレビューは `harness:harness-reviewer` に加えて `winui-parity-reviewer` も通す

## Review Focus

1. 締め待ちを見た後に、選んだ伝票が全部ほかの請求／支払に入った・取り消された → ［実行］は「作成対象はありませんでした。」で、空の請求／支払も番号の消費も無い → Task 3 の結合テスト（「全部無くなれば 0 件で番号が進まない」）
2. 細工した入力（同じ取引先が 2 回・区分の集合が空・選択が空・開始日 > 終了日・反対の side の伝票の取引先）→ 文言で止まるか、条件に合う伝票だけを束ねる。何も壊さない → Task 1 の単体テスト（zod）と Task 3 の結合テスト（反対の side）
3. 取引先の選んでいない区分の行が最古でも、作る順（番号の順）は選んだ区分の伝票の最古で決まる → Task 1 の単体テスト（`bundleForAutoCreate`）
4. 締め待ちを見た後に取引先の名前を変えた → 名称は作った時点の名前 → Task 3 の結合テスト
5. 旗の無い取引先（得意先の旗を後から外した）で自動作成した請求を詳細で開いて直す → 取引先の欄にその取引先が出て、保存できる。取引先を旗の無い別の取引先に変えると止まる → Task 3 の結合テスト

---

### Task 1: 名称・束ね方・入力・締め待ちの条件と文言（rules）

**Files:**
- Create: `src/features/settlements/rules/auto-create.ts`、`auto-create.test.ts`

**Interfaces:**
- Consumes: `Side`・`formatUnitNumber`（`rules/settlement-close`）、`sideLabel`・`documentKindLabel`・`partnerLabel`（`rules/settlement-input`）、`INPUT_ERROR_CAPTION`（`rules/settlement-text`）、`parsePeriod`・`periodPreset`・`first`・`summaryText`・`Query`（`core/list-query`）、`addDays`・`addMonths`・`formatDateSlash`（`core/date-only`）、`Id`（`core/id`）、`DateOnly`（rules は `platform/` を import しない（C2）ので、誤りの種類は `"invalid_input" | "conflict" | "rule_violation"` と書く）
- Produces:
  - `type ClosingQuery = { side: Side; from: DateOnly; to: DateOnly }`、`parseClosingQuery(query: Query, today: DateOnly): ClosingQuery`（side は `receivable`／`payable` 以外なら `receivable`、期間は `parsePeriod`）、`closingHref(q: Partial<ClosingQuery>): string`（`/closing?side=…&from=…&to=…`、渡したキーだけ）
  - zod `AutoCreateInput`: 入力 `{ side: "receivable"|"payable"; from: string; to: string; selections: { partnerId: Id; categoryIds: Id[] }[] }`。出力は同じ形で `from`・`to` は `DateOnly`、同じ `partnerId` の選択は区分を和集合にして 1 つにまとめる、区分の重複も除く。検証は Global Constraints の順（issue は path `[]`）。`type AutoCreateInput = z.infer<…>`
  - `AUTO_CREATE_MESSAGES = { periodRequired, periodOrder, categoryRequired }` と `partnerRequiredMessage(side)`
  - `autoCreateName(side: Side, partnerName: string, from: DateOnly, to: DateOnly): string`
  - `type PendingDocument = { id: string; partnerId: string; partnerName: string; date: DateOnly; categoryIds: readonly string[] }`
  - `bundleForAutoCreate(documents: readonly PendingDocument[], selections: AutoCreateInput["selections"]): { partnerId: string; partnerName: string; documentIds: string[] }[]` — 取引先 P の束 = P の伝票で、P について選んだ区分を 1 つでも持つもの（伝票全体）。伝票の無い取引先は出さない。並びは束ねる伝票の最古の日付の昇順 → 取引先名 → 取引先 ID、`documentIds` は ID の昇順
  - `type PendingRowKey = string`、`pendingRowKey(r: { partnerId: string; categoryId: string }): PendingRowKey`、`toSelections(rows: readonly { partnerId: string; categoryId: string }[], excluded: ReadonlySet<PendingRowKey>): AutoCreateInput["selections"]`（行の並びのまま取引先ごとに、外していない区分を集める。区分が 0 の取引先は出さない）
  - `pendingRowText(side: Side, r: { documentCount: number; taxExcluded: number; taxIncluded: number; unconfirmedCount: number }): string`
  - 文言: `pendingDescription(side)`・`pendingEmptyText(side)`・`beforePeriodText(side, count: number, oldest: DateOnly)`・`INCLUDE_BEFORE_LABEL = "期間に含める"`・`SELECT_ALL_LABEL`・`CLEAR_ALL_LABEL`・`SIDE_TAB_LABEL = { receivable: "請求側", payable: "支払側" }`・`selectedCountText(side, n)`・`autoCreateConfirmCopy(side, partnerCount: number, unpricedCount: number): { title; fact; caption?: string; confirmLabel: "実行"; cancelLabel: "キャンセル" }`・`AUTO_CREATE_BUSY = "自動作成しています…"`・`autoCreateResultText(side, createdCount: number)`・`openListLabel(side)`（`{請求|支払}一覧を開く`）・`autoCreateErrorCopy(side, error: { code: "invalid_input" | "conflict" | "rule_violation"; message: string }): { title: string; description: string }`（`invalid_input` で入力不足の 3 つ → 題「入力不足」・本文 + 改行 + `INPUT_ERROR_CAPTION`、取引先の文言 → 題「自動作成」・本文そのまま、それ以外 → 題「自動作成に失敗しました」・本文 + 改行 + 「内容を確認して、もう一度操作してください。」）

- [ ] **Step 1: 落ちるテストを書く**（`auto-create.test.ts`。`describe` に元の C# 名を書く）
  - `autoCreateName`（WinUI にテストが無いので Web で足す。spec §4.3 の例と §8.2）: `("receivable", "山田商店", "2026-12-01", "2026-12-31")` = `"山田商店 12月分請求"`、`"2026-11-01"〜"2026-11-30"` = `"山田商店 11月分請求"`、`"2026-11-01"〜"2026-12-31"` = `"山田商店 2026/11/01〜2026/12/31分請求"`、`"2026-12-01"〜"2026-12-14"` = `"山田商店 2026/12/01〜2026/12/14分請求"`、`"2026-12-02"〜"2026-12-31"` は範囲の形、`("payable", "佐藤農園", "2028-02-01", "2028-02-29")` = `"佐藤農園 2月分支払"`、`"2027-02-01"〜"2027-02-28"` = `"… 2月分支払"`、`"2028-02-01"〜"2028-02-28"`（うるう年の 28 日）は範囲の形、`"2026-12-01"〜"2027-01-31"` は範囲の形、`"2027-01-01"〜"2027-01-31"` = `"… 1月分…"`
  - `AutoCreateInput`（`safeParse` の最初の issue の `message` と `path []`）: from 空 → 「開始日・終了日を選んでください。」、from `"2026-13-01"` → 同じ、from > to → 「開始日は終了日以前にしてください。」、選択の 1 つの区分が空 → 「区分を1件以上選んでください。」、選択が空の請求 → 「得意先を1件以上選んでください。」・支払 → 「仕入先を1件以上選んでください。」、from > to かつ選択が空 → 期間の文言（順）。同じ取引先を 2 回（区分 A と B）→ 通り、出力は 1 つで `categoryIds` が `[A, B]`
  - `bundleForAutoCreate`（AutoTests `Auto_create_payable_filters_selected_item_categories`・`Auto_create_payable_selected_categories_bundle_into_one_unit` の束ね方の部分。`Auto_create_receivable_ignores_item_category_filter` は意味を変えて移す）:
    - 仕入先 S の伝票 potato（区分 芋）と weight（区分 重量）、S に `[芋]` → 1 件で `documentIds = [potato]`。`[芋, 重量]` → 1 件で 2 つとも
    - 区分が混ざる伝票（芋と重量の明細）に `[芋]` → 伝票全体が入る
    - 請求で得意先のすべての区分を選ぶ → 得意先の伝票が全部 1 件に入る（WinUI の請求と同じ）。選んだ区分の明細が無い販売は入らない
    - 選んでいない取引先の伝票は入らない。伝票が 0 の取引先（選んだが合う伝票が無い）は出ない
    - 順（Review Focus 3）: P1 の選んだ区分の伝票が 12/05・選んでいない区分の伝票が 12/01、P2 の伝票が 12/03 → `[P2, P1]`。最古が同じなら取引先名 → ID の順
  - `toSelections`: 行 (P1,A)(P1,B)(P2,C) で (P1,B) を外す → `[{P1,[A]},{P2,[C]}]`。(P2,C) も外す → `[{P1,[A]}]`
  - `pendingRowText`: `("payable", { 9, 320000, 0, 1 })` = `"仕入 9 件 / 外税 320,000 円（うち未確定 1 件）"`、`("receivable", { 2, 8000, 1100, 0 })` = `"販売 2 件 / 外税 8,000 円／内税 1,100 円"`、全部未確定の仕入 `{ 1, 0, 0, 1 }` = `"仕入 1 件 / 外税 0 円（うち未確定 1 件）"`
  - `parseClosingQuery`（今日 2026-12-14）: `{}` → `{ receivable, 2026-12-01, 2026-12-31 }`、`side=payable` → payable、`side=x` → receivable、`from=2026-12-20&to=2026-12-05` → 入れ替えて `2026-12-05〜2026-12-20`（両端は一覧と同じ。F-054）
  - 文言: `autoCreateConfirmCopy("payable", 2, 1)` = `{ title: "支払の自動作成", fact: "仕入先 2 件に支払を作成します。", caption: "単価未入力が 1 件あります", … }`、`unpricedCount 0` → `caption` なし。`autoCreateResultText("receivable", 0)` = `"作成対象はありませんでした。"`、`(…, 3)` = `"3 件の請求を作成しました。"`。`beforePeriodText("receivable", 3, "2026-10-02")` = `"期間より前に未算入の販売が 3 件あります（最古 2026/10/02）。"`。`autoCreateErrorCopy` の 3 つの題
- [ ] **Step 2: 走らせて落ちるのを見る** — `pnpm test:unit src/features/settlements/rules/auto-create.test.ts`（FAIL: モジュールが無い）
- [ ] **Step 3: `rules/auto-create.ts` を書く**（純関数だけ。今日は引数。月末は `addDays(addMonths(月初, 1), -1)`）
- [ ] **Step 4: 通るのを見る** — 同じコマンドで PASS
- [ ] **Step 5: `node scripts/verify.mjs` を通す**
- [ ] **Step 6: コミット** — `git add src/features/settlements/rules/auto-create.ts src/features/settlements/rules/auto-create.test.ts && git commit -m "feat: 自動作成の名称・束ね方・入力と締め待ちの文言"`

レビュー: `harness:harness-reviewer` と `winui-parity-reviewer`（名称の判定・束ね方・文言の写し）。

### Task 2: 締め待ちの読み取り（server）

**Files:**
- Create: `src/features/settlements/server/pending-close.ts`、`pending-close.int.test.ts`
- Modify: `src/testing/purchase-fixtures.ts`（`insertSale` の明細に任意の `unitPriceTaxMode`・`taxCategoryId` を足す。既定は今のまま 外税・軽減）

**Interfaces:**
- Consumes: Task 1 の `AutoCreateInput`・`ClosingQuery`、`withRollback`、`purchase-fixtures`（`seedCategory`・`seedPartner`・`purchaseForm`・`lineForm`）・`sales-fixtures`・`insertSale`・`settlement-fixtures`（`seedPurchase`・`STANDARD`）
- Produces:
  - `pendingDocumentsWhere(side: Side, dates: { from: DateOnly; to: DateOnly } | { before: DateOnly }, partnerIds?: readonly string[]): SQL` — spec §4.1 の伝票の条件を side の表（`sales_documents`／`purchase_documents`）の 1 表の述語で: `settlement_unit_id IS NULL`・`voided_at IS NULL`・日付（販売日／仕入日。両端を含む、`before` は未満）・取引先（得意先／**ヘッダの** `partner_id`）が `partnerIds` に入る（渡したときだけ）・支払は `kind = 'purchase'` と `partner_id IS NOT NULL`。区分は入れない（作成ではロックの後に別に見る）。作成（Task 3）のロックと締め待ちの集計の両方がこれを使う（spec §9）
  - `type PendingCloseRow = { partnerId: string; partnerName: string; categoryId: string; categoryName: string; documentCount: number; taxExcluded: number; taxIncluded: number; unconfirmedCount: number; oldestDate: DateOnly }`
  - `type PendingCloseData = { rows: PendingCloseRow[]; before: { count: number; oldestDate: DateOnly } | null }`
  - `listPendingClose(q: ClosingQuery, db: Db = getDb()): Promise<PendingCloseData>` — 集計は SQL（F7。全件を読み込まない）。行 = 期間の伝票の明細の区分（明細の規格 → 品目 → 区分）ごと。`documentCount` = その区分の明細を持つ伝票の数、`taxExcluded`／`taxIncluded` = その区分の明細の `line_amount` を単価税区分で分けた和（null は入れない）、`unconfirmedCount` = その区分の未確定の明細（`quantity IS NULL`）を持つ伝票の数、`oldestDate` = その行の伝票の最古の日付。区分の停止は見ない。行の並び: 取引先ごとの最古（その取引先の行ぜんぶの最古）の昇順 → 取引先名 → 取引先 ID、取引先の中は区分の `sort_order` → 名前。`before` = 開始日より前の条件に合う伝票の件数と最古（0 件なら null。区分は見ない）
  - `countUnpricedLines(input: AutoCreateInput, db: Db = getDb()): Promise<number>` — 束ねる伝票（期間・選んだ取引先・選んだ区分の明細を持つ伝票）の明細のうち `unit_price = 0` の数。伝票の明細ぜんぶを数える（選んでいない区分の明細も）。ロックは取らない
- 注: `pending-close.ts` は index に出さない（Task 3・4 で要るものだけ出す）

- [ ] **Step 1: 落ちる結合テストを書く**（`withRollback`。日付は 2094 年、期間は 2094-03-01〜2094-03-31）
  - 区分の行（`List_payable_candidates_respects_item_categories` の移し先）: 仕入先 S に区分 芋の仕入、仕入先 T に区分 重量の仕入 → 行は (S, 芋) と (T, 重量) の 2 つ。芋の行に T は出ない
  - 収穫は出ない（`List_payable_candidates_excludes_harvest`・S12）: 収穫だけの仕入先は行に無い
  - ヘッダの仕入先が空の仕入・明細の仕入先だけが合う仕入（ヘッダは別の仕入先）は、その明細の仕入先の行に出ない（ヘッダの仕入先の行には出る）
  - 取り消した伝票・支払に入った仕入は出ない。期間外（2094-02-28・2094-04-01）は出ず、両端（03-01・03-31）は出る
  - 未出荷の販売は出る
  - 金額: 得意先 C の区分 資材に外税 8,000 と内税 1,100 の販売 → `documentCount 2`・`taxExcluded 8000`・`taxIncluded 1100`。区分 芋と苗の明細が混ざる販売 1 件 → 両方の行で `documentCount 1`、金額はそれぞれの区分の明細の和
  - 未確定: 清算重量が未確定の明細 1 つだけの仕入 → `documentCount 1`・`taxExcluded 0`・`unconfirmedCount 1`、`pendingRowText` が `"仕入 1 件 / 外税 0 円（うち未確定 1 件）"`。確定済みの明細と未確定の明細が同じ区分にある仕入 → 未確定の明細の金額は入らない
  - 最古と並び: P1 の行 (芋 03-05)(苗 03-02)、P2 の行 (資材 03-03) → 並びは P1 の 2 行（区分の並び順）→ P2。区分を停止しても行は出る
  - 期間より前: 02-10 と 01-20 の未算入の販売 → `before = { count: 2, oldestDate: "2094-01-20" }`。無ければ `null`
  - `countUnpricedLines`: 仕入先 S の仕入（芋の明細 単価 0 と、苗の明細 単価 0）を `[芋]` で → 2（選んでいない区分の明細も数える）。苗だけの単価 0 の仕入は `[芋]` では数えない。選んでいない仕入先の単価 0 は数えない
- [ ] **Step 2: 走らせて落ちるのを見る** — `pnpm test:integration src/features/settlements/server/pending-close.int.test.ts`（FAIL）
- [ ] **Step 3: `server/pending-close.ts` を書く**（`import "server-only"`、責務コメント。集計は 1 つの SQL に明細の区分を結んで `GROUP BY` 取引先・区分、取引先ごとの最古は窓関数 `min(...) OVER (PARTITION BY partner)`。件数・和は文字列で届くので `Number`）
- [ ] **Step 4: 通るのを見る** — 同じコマンドで PASS
- [ ] **Step 5: `node scripts/verify.mjs` を通す**
- [ ] **Step 6: コミット** — `git add src/features/settlements/server/pending-close.ts src/features/settlements/server/pending-close.int.test.ts src/testing/purchase-fixtures.ts && git commit -m "feat: 締め待ちの読み取り（取引先 × 区分の未算入）"`

レビュー: `harness:harness-reviewer`（述語が 1 か所・集計が SQL）と `winui-parity-reviewer`（候補の条件 §4.1・件数・金額の分け方）。

### Task 3: 自動作成のユースケースと、清算 1 の保存の取引先の役割を緩める（server）

**Files:**
- Create: `src/features/settlements/server/auto-create-settlement-units.ts`、`auto-create-settlement-units.int.test.ts`、`auto-create-settlement-units.concurrency.int.test.ts`
- Modify: `src/features/settlements/server/save-settlement-unit.ts`（`insertSettlementUnit`・`nextUnitNumber` を切り出して新規の保存で使う。取引先を変えないときは役割を見ない）
- Modify: `src/features/settlements/server/settlement-forms.ts`（`getSettlementForm` の `partners` に今の取引先が無ければ先頭に足す）
- Modify: `src/features/settlements/server/save-settlement-unit.int.test.ts`（役割の緩めのテスト）
- Delete: `src/legacy-port/services/settlement-auto-create-service.ts`、`settlement-auto-create-service.test.ts`（本体を import するのはそのテストだけ）
- Modify: `docs/superpowers/plans/2026-12-04-domain-port-test-ledger.md`（`SettlementAutoCreate` の行）

**Interfaces:**
- Consumes: Task 1 の `AutoCreateInput`・`autoCreateName`・`bundleForAutoCreate`・`PendingDocument`、Task 2 の `pendingDocumentsWhere`・`listPendingClose`・`insertSale`、清算 1 の `closeSettlementUnit`・`normalizeTransferDueDate`・`DEFAULT_SEAL_CHOICE`・`formatUnitNumber`・`allocateSequence`・`periodOf`・`runInTransaction`
- Produces:
  - `save-settlement-unit.ts`: `nextUnitNumber(tx: Db, side: Side, issueDate: DateOnly): Promise<string>`（`allocateSequence` → `formatUnitNumber`。保存の付け直しもこれを使う）、`type UnitHeader = { partnerId: string; name: string; issueDate: DateOnly; transferDueDate: DateOnly | null; sealChoice: "round" | "square" | "none"; memo: string | null; internalMemo: string | null }`、`insertSettlementUnit(tx: Db, side: Side, header: UnitHeader, documentIds: readonly string[]): Promise<{ id: string; unitNumber: string }>`（採番 → 行を入れる → 伝票の `settlement_unit_id` を書く。締めない。`saveSettlementUnit` の新規はこれを呼んでから調整行を入れて締める）
  - `autoCreateSettlementUnits(userId: string, input: AutoCreateInput, today: DateOnly, db: Db = getDb()): Promise<{ createdCount: number }>`

- [ ] **Step 1: 落ちる結合テストを書く**（`withRollback`、`today = "2094-04-15"`、期間 2094-03-01〜2094-03-31。作った請求／支払は `settlement_units` を取引先で読む）
  - `auto-create-settlement-units.int.test.ts`（AutoTests の移し先。`describe` に元の C# 名）:
    - `Auto_create_groups_unassigned_sales_by_customer_in_period`: 03-10 と期間外 02-28 の販売 → 1 件、所属は 03-10 だけ、販売の `settlement_unit_id` がその id、`issue_date = transfer_due_date = "2094-04-15"`
    - `Auto_create_receivable_filters_selected_partners`・`Auto_create_payable_filters_selected_partners`: 2 つの取引先のうち選んだ 1 つだけ作る
    - `List_receivable_candidates_excludes_already_billed_customers`・`List_payable_candidates_excludes_already_assigned_suppliers`: 作った後の `listPendingClose` にその取引先の行が無い
    - `List_payable_candidates_excludes_harvest`（作成の側）: 仕入先に収穫と仕入 → 支払に入るのは仕入だけ。収穫だけなら 0 件
    - `Auto_create_payable_is_per_supplier`: 仕入先 2 つ → 2 件、発行日はどちらも今日
    - `Auto_create_payable_filters_selected_item_categories`・`…_bundle_into_one_unit`: 区分 1 つ → 1 件で芋だけ、2 つ → 1 件で両方
    - `Auto_create_receivable_ignores_item_category_filter` は意味を変えて 2 本: 得意先のすべての区分を選ぶ → 1 件に全部、選んだ区分の明細が無い販売は入らない（台帳に理由）
    - 値: 名称 `"{取引先名} 3月分請求"`（期間 2094-03-01〜31）、2094-03-01〜03-15 なら範囲の形。番号 `INV-209404-001`・`-002`（作る順。最古の日付の昇順）、支払は `PAY-209404-001` で振込期日 null、印鑑 `round`、交付 `undelivered`、メモ・内部メモ null、調整行 0
    - 版: 1 件ごとに `settlement_unit_versions` が 1 行（`version 1`・`change "created"`・`snapshot.documents.length` が束ねた数）、`settlement_units.version 1`。伝票の version と伝票の版の数は変わらない
    - 締めた金額（`Auto_create_receivable_after_sales_save` の移し先）: 外税 1,000 と 2,000（標準 10%）の販売 → `documents_total 3000`・`tax_total 300`・`clearing_amount 3300`。同じ種で別の `withRollback` の中で `saveSettlementUnit` に同じ伝票を渡して作った請求と、締めた金額の 7 列が同じ
    - 入らないもの: ヘッダの仕入先が空の仕入・明細の仕入先だけが合う仕入（選んだのは明細の仕入先）・取り消した伝票・期間外。入るもの: 未出荷の販売、清算重量が未確定の仕入（その支払の最新の版の `snapshot.amounts.amountUnconfirmed` が true）
    - 反対の side（Review Focus 2）: 支払で得意先の ID を選ぶ（その取引先に仕入が無い）→ 0 件
    - 全部無くなる（Review Focus 1）: 取引先の伝票を先に `saveSettlementUnit` で手の請求に入れてから自動作成 → `createdCount 0`、`number_sequences` の `invoice`・`periodOf(today)` の値は手の 1 件の分（1）のまま
    - 途中で失敗（spec §8.3）: 取引先 A（03-01、外税 1,000）と B（03-02、外税 1,500,000,000 の販売 2 件。締めると円の桁あふれ）→ `AMOUNT_TOO_LARGE_MESSAGE`（税込の合計 3,300,000,000 が int32 を越え、`closeSettlementUnit` の `withinYen` が入力の誤りにする。`save-settlement-unit.int.test.ts` の調整行の桁あふれのテストと同じ道）で、請求は 0 件・A の販売の所属は null・`number_sequences` の行は無い
    - 名前を変えた（Review Focus 4）: `listPendingClose` の後に取引先の名前を変えて作る → 名称は新しい名前
    - 2 回目（`Auto_create_twice_does_not_duplicate_units`）: 同じ入力で 2 回 → 2 回目は `createdCount 0`
    - 作った後に増えた伝票: `listPendingClose` の後に 03-20 の販売を足して作る → それも入る
  - `save-settlement-unit.int.test.ts` に足す（spec §10 の 12。Review Focus 5）: 得意先 C の販売を入れた後に C の `is_customer` を false にする（C は仕入先の旗も持たせて作る。`partners_role_check` があるので旗 0 にはできない）→ 自動作成した請求を `getSettlementForm` で開くと `partners` に C がある → 名称を変えて保存できる。取引先を仕入先だけの取引先 D（得意先の旗なし）に変えて保存 → `NOT_FOUND_MESSAGE`
  - `auto-create-settlement-units.concurrency.int.test.ts`（`settlement-unit.concurrency.int.test.ts` と同じ作り: 種はコミット、別の接続、最後に版のトリガーを止めて消す。`today` と伝票の日付は 2096 年、後片付けで `number_sequences` の 2096 年の行も消す）:
    - 同じ入力の自動作成を 2 つの接続で同時に → 販売の所属は 1 つ、請求は 1 件だけ、もう片方は `createdCount 0`（空の請求は無い）
    - 手の `saveSettlementUnit`（同じ販売）と同時 → 片方だけ通る（手の側が後なら `SELECTION_CHANGED_MESSAGE`、自動作成が後なら 0 件）
    - 仕入の保存で仕入先を S → T に変えるのと同時に、S を選んで自動作成 → 保存が先にロックを取れば仕入は入らない（0 件）
- [ ] **Step 2: 走らせて落ちるのを見る** — `pnpm test:integration src/features/settlements`（FAIL）
- [ ] **Step 3: `save-settlement-unit.ts` を直す**
  - `nextUnitNumber`・`insertSettlementUnit` を切り出し、新規は `insertSettlementUnit` → 調整行 → `closeSettlementUnit(…, "created", { version: 1 })`、既存の付け直しは `nextUnitNumber`。既存のテストが今のまま通ること
  - 取引先の確かめ（手順 4）: `existing !== null && existing.partnerId === input.partnerId` なら役割（自組織でない・得意先／仕入先の旗）を見ない（WinUI は役割を見ない。spec §4.1・§10 の 12）。変えたときは今の条件のまま
  - `getSettlementForm`: `unit` があり、その取引先が `listSettlementPartners` の結果に無ければ、その取引先（`id`・`name`）を先頭に足す（無いと選択の欄が空に見え、保存で別の取引先に変わってしまう）
- [ ] **Step 4: `auto-create-settlement-units.ts` を書く**（`runInTransaction` の 1 つ。spec §7 の手順）
  1. その side の表から `pendingDocumentsWhere(side, { from, to }, 選んだ取引先)` の ID を **ID 昇順で `FOR UPDATE`**
  2. ロックの後の別の文で、その伝票の日付・取引先（ID と今の名前）・明細の区分（明細の規格 → 品目 → 区分の distinct）を読み、`PendingDocument[]` にする
  3. `bundleForAutoCreate` の順に: `insertSettlementUnit(tx, side, { partnerId, name: autoCreateName(side, partnerName, from, to), issueDate: today, transferDueDate: normalizeTransferDueDate(side, today, null), sealChoice: DEFAULT_SEAL_CHOICE, memo: null, internalMemo: null }, documentIds)` → `closeSettlementUnit(tx, id, "created", { version: 1 })`
  4. `{ createdCount: 束の数 }`
- [ ] **Step 5: 通るのを見る** — `pnpm test:integration src/features/settlements` が PASS
- [ ] **Step 6: legacy を消し、台帳を更新する** — 2 つのファイルを消す。台帳の `SettlementAutoCreate` の行の備考に、日付・11 件の移し先（rules は `auto-create.test.ts` の `bundleForAutoCreate`、結合は `auto-create-settlement-units.int.test.ts`・`pending-close.int.test.ts` のテスト名）・`Auto_create_receivable_ignores_item_category_filter` を意味を変えて 2 本にした理由（P2 §5.3・§7 で請求も区分で選ぶ）・Infrastructure のシナリオ（`Auto_create_twice_does_not_duplicate_units`・`Auto_create_receivable_after_sales_save`）を足したこと・`Pipeline_via_auto_create_then_cash` は作成までをこのファイルの「締めた金額」「版」のテストで代え、入出金の半分は清算 3 に残すことを書く。`pnpm test:unit src/legacy-port` も PASS
- [ ] **Step 7: `node scripts/verify.mjs` を通す**
- [ ] **Step 8: コミット** — `git add src/features/settlements src/legacy-port/services/settlement-auto-create-service.ts src/legacy-port/services/settlement-auto-create-service.test.ts docs/superpowers/plans/2026-12-04-domain-port-test-ledger.md && git commit -m "feat: 請求／支払の自動作成と、取引先を変えない保存は役割を見ない"`

レビュー: `harness:harness-reviewer`（ロックの順・ロックの後で明細を読む・1 トランザクション・`created`／version 1・伝票の version を上げない・採番と行と所属を二重に書いていない・index の出し過ぎ）と `winui-parity-reviewer`（入る伝票・名称・発行日・振込期日・番号の形・締めた金額）。

### Task 4: 締め待ちの画面・Action・ナビ・一覧の［自動作成］

**Files:**
- Create: `src/features/settlements/components/pending-close.tsx`
- Create: `src/app/(app)/closing/page.tsx`
- Modify: `src/app/(app)/settlement-actions.ts`（Action 2 つ）、`src/app/(app)/nav-items.ts`（「お金」の子の先頭に `{ href: "/closing", label: "締め待ち" }`）、`src/features/settlements/components/settlement-list.tsx`（題の右、［新規］の左に［自動作成］）、`src/features/settlements/index.ts`（`AutoCreateInput`・`parseClosingQuery`・`listPendingClose`・`countUnpricedLines`・`autoCreateSettlementUnits`・`PendingClose`。app が使うものだけ）
- Modify: `src/components/form/busy-overlay.tsx`（任意の `label?: string` を足し、あればスピナーの下に出して `aria-label` にも使う。無ければ今のまま「処理中」）

**Interfaces:**
- Consumes: Task 1 の文言・`parseClosingQuery`・`closingHref`・`toSelections`・`pendingRowKey`・`pendingRowText`・`autoCreateConfirmCopy`・`autoCreateResultText`・`autoCreateErrorCopy`、Task 2 の `PendingCloseData`・`PendingCloseRow`（`import type`）、Task 3 の `autoCreateSettlementUnits`・`countUnpricedLines`・`AutoCreateInput`、`periodPreset`、`ConfirmDialog`・`BusyOverlay`、sonner の `toast`
- Produces:
  - Server Action `autoCreateSettlementUnitsAction(input: unknown): Promise<ActionResult<{ createdCount: number }>>`（`requireUser` → `handleAction(AutoCreateInput, input, (i) => autoCreateSettlementUnits(userId, i, todayJst(new Date())))` → `refreshOnOk`）、`countUnpricedLinesAction(input: unknown): Promise<ActionResult<number>>`（読むだけ。`refreshOnOk` しない）
  - 部品 `PendingClose({ query: ClosingQuery; today: DateOnly; data: PendingCloseData; autoCreate: AutoCreate; countUnpriced: CountUnpriced })`。型は部品のファイルで `type AutoCreate = (input: unknown) => Promise<ActionResult<{ createdCount: number }>>`・`type CountUnpriced = (input: unknown) => Promise<ActionResult<number>>`（`ActionResult` は `import type`。app を import しない。`delivery-badge-menu.tsx` の `SetDelivery` と同じ作り）

- [ ] **Step 1: 画面を書く**（spec §6.2〜§6.4 の絵と Global Constraints の文言）
  - ページ: `requireUser()` → `today = todayJst(new Date())` → `parseClosingQuery(await searchParams, today)` → `listPendingClose(query)` → `<PendingClose … />`
  - 題「締め待ち」、側の切り替え（請求側／支払側。押すと `closingHref({ side, from, to })` へ）、期間の欄 開始日・終了日（変えたら URL を書き換える）と Chip 当月／先月／先々月（`periodPreset`）、説明、期間より前があれば帯（`bg-notice`）と［期間に含める］（`from = before.oldestDate`）
  - 選択の状態は「外した行のキーの集合」を画面の state で持つ（既定は全部入り。新しく出た行も入り）。部品は `key={`${side}:${from}:${to}`}` で包み、側・期間を変えたら全部入りに戻す。作った後の読み直しでは、残った行の外した印は保つ
  - ［すべて選択］［すべて解除］、取引先の欄のチェックはその取引先の行を全部入れる・外す（一部だけなら indeterminate）
  - 幅 768px 以上は表（列: チェック・取引先（1 つ目の行だけ）・区分・未算入 `pendingRowText`・最古の取引 `formatDateSlash`）、未満は取引先ごとのカードで、［自動作成］と選択の数は下に固定。空は空の文言
  - ［自動作成］: `toSelections` が空なら押せない。押すと、支払なら `countUnpricedLinesAction` で数え（失敗はトーストで止める）、確認（`autoCreateConfirmCopy`）→［実行］で `BusyOverlay label={AUTO_CREATE_BUSY}` を出して `autoCreateSettlementUnitsAction({ side, from, to, selections })`。成功はトースト `autoCreateResultText` と［{請求|支払}一覧を開く］、失敗は `autoCreateErrorCopy` の題と本文でトースト（`toast.error(title, { description })`）
  - 一覧の［自動作成］: `variant="outline"`、`href = closingHref({ side })`
- [ ] **Step 2: Playwright で確かめる** — `pnpm dev` を Playwright で動かして: 支払を仕入先 2 つ（片方は区分 2 つ）で入れ、`/payments` の［自動作成］→ `/closing?side=payable` に 3 行 → 1 行を外して作る → トーストと残りの行（外した印が残る）→ 支払一覧に名称・番号 → 期間の Chip で選択が全部入りに戻る → 単価 0 の仕入で確認に「単価未入力が 1 件あります」→ 幅 390px でカードと下の［自動作成］が押せる → 請求の詳細で作った請求を開いて保存できる。ナビ「お金」の先頭が「締め待ち」。`node scripts/verify.mjs` が PASS
- [ ] **Step 3: コミット** — `git add src/features/settlements src/components/form/busy-overlay.tsx "src/app/(app)/closing" "src/app/(app)/settlement-actions.ts" "src/app/(app)/nav-items.ts" && git commit -m "feat: 締め待ちの画面と一覧の自動作成"`

レビュー: `harness:harness-reviewer`（app が薄い A1・A7、部品の import F12、文言の写しと Web で足したものの取り違え、側・期間を変えたときの選択の戻り）と `winui-parity-reviewer`（画面に出る件数・金額・名称・番号・結果の文言）。

### Task 5: 主要フローの E2E と F-057 の追記

**Files:**
- Modify: `e2e/settlements.spec.ts`（種まきの部品がこのファイルの中だけにあるので、同じファイルに足す。`seed` から区分と品目を作る部分を `createCategoryAndItem(page)` に出し、`createPurchase` に任意の `{ category?; spec?; supplier? }`、`createSales` に任意の `{ date? }`（販売日）を足す。既存のテストの動きは変えない）
- 確かめるだけ: `e2e/global-teardown.ts`（自動作成した請求／支払は取引先が `E2E…` なので今の後片付けで消える。直さない）
- Modify: `docs/findings.md`（F-057）

**Interfaces:**
- Consumes: Task 4 の画面。同じファイルの `seed`・`createPartner`・`createPurchase`・`createSales` と `log-in.ts`

- [ ] **Step 1: E2E を書く**（`e2e/settlements.spec.ts` の末尾に足す。取引先・区分の名前は `E2E` で始めて一意に。開発用 DB にはほかの spec の E2E や手で入れた未算入もあり、ファイルは並行に走るので、**必ず［すべて解除］してから自分の取引先の行だけにチェックし、行の数の確かめも自分の取引先に絞る**。番号は正規表現）
  - 支払: 仕入先 A に区分 X と Y の仕入、仕入先 B に区分 X の仕入（今日の日付）→ 支払一覧の［自動作成］→ 支払側で A・B の行が 3 つ →［すべて解除］→ A のまとめにチェック →「仕入先 1 件を選んでいます」→［自動作成］→ 確認「仕入先 1 件に支払を作成します。」→［実行］→ トースト「1 件の支払を作成しました。」→ A の行が消え B の行は残る → トーストの［支払一覧を開く］→ `{A} {M}月分支払` と `/^PAY-\d{6}-\d{3}$/` → 詳細の対象取引に X と Y の仕入が両方ある
  - 請求: ナビ「締め待ち」→ 請求側（既定）→［先月］→ 先月の日付の販売の得意先だけにチェックして作る → 請求一覧（今月の発行日）で名称の月が先月、番号 `/^INV-{今月の yyyyMM}-\d{3}$/`
  - 単価 0: 単価 0 の仕入を持つ仕入先だけを選ぶ → 確認に「単価未入力が 1 件あります」→［実行］で作れる
  - スマホの幅（390px）: カードで出て、下に固定の［自動作成］が見えて押せる（確認が開いたら［キャンセル］）
- [ ] **Step 2: 走らせる** — `pnpm exec opennextjs-cloudflare build && pnpm exec playwright test e2e/settlements.spec.ts`。落ちたら文言・セレクタを spec に合わせて直す（画面を直したら Task 4 のファイルもこのコミットに入れる）
- [ ] **Step 3: 主要フローも通す** — `pnpm exec playwright test e2e/purchases.spec.ts e2e/sales.spec.ts e2e/supplier-flow.spec.ts`。後片付けの後に開発用 DB に `E2E` の取引先の請求／支払が残っていない
- [ ] **Step 4: F-057 に足す** — `docs/findings.md` の F-057 の「今」に、下の「自走で決めた細部」を 1 行ずつ足す（依頼者に聞くもの。状態は仮決定のまま）
- [ ] **Step 5: `node scripts/verify.mjs` を通す**
- [ ] **Step 6: コミット** — `git add e2e/settlements.spec.ts docs/findings.md && git commit -m "test: 締め待ちと自動作成の E2E"`

レビュー: `harness:harness-reviewer`（spec §8.4 の E2E を全部通しているか、E2E が自分の取引先だけを作るか）。

---

## 自走で決めた細部（spec に書いていないもの。Task 5 で `docs/findings.md` の F-057 に添える）

- 詳細で取引先を変えないときに役割を見ないので、`getSettlementForm` の取引先の候補に今の取引先を（役割が合わなくても）先頭に足す。足さないと選択の欄にその取引先が無く、保存で別の取引先に変わる
- 「自動作成しています…」を出すため、共通の `BusyOverlay` に任意の `label` を足す（今の画面は変わらない）
- 同じ取引先を 2 回送る細工した入力は、誤りにせず区分を和集合にして 1 つにまとめる（画面からは起きない）
- 未算入の列の「未確定」は、その区分の明細が未確定の伝票の数（同じ伝票のほかの区分の未確定は数えない）
- 選択の数の文言はスマホでも「{得意先} {n} 件を選んでいます」（spec のスマホの絵は「得意先 2 件」の略記）
- 最古の取引に「（n か月前）」は添えない（spec §9.1 の builder の任意。画面の今日と比べる規則が増えるため）
- 自動作成の失敗・入力の誤りはトーストで出す（WinUI はモーダル。結果のトーストと同じ考え）
- 作った後の読み直しでは、残った行で外した印を保ち、新しく出た行は入りで出す（側・期間を変えたら全部入りに戻す）
- 自動作成の Action は `todayJst(new Date())` を app で呼ぶ（出現の記録の「app のページが todayJst を呼ぶ」の 2 例目。昇格するかは区切りの見直しで）
