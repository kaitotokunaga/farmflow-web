# 清算 1（請求／支払の締め・一覧・詳細・伝票の改訂での締め直し） Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 請求（販売）／支払（仕入）を手動で作り、詳細で対象取引・調整項目を選んで WinUI 版と同じ税・清算額で締め、一覧で絞り込み・交付を切り替え、請求／支払に入った伝票を直したら同じトランザクションで締め直す。

**Architecture:** 計算は `features/settlements/rules/` の純関数（`closeSettlement` が最終形の入力を受け、清算 1 は充当・相殺・繰越を空で渡す）。書き込みは `features/settlements/server/` のユースケースで、どれも最後に `closeSettlementUnit(tx, unitId, change)` を通して締めた金額・状態・版（凍結の中身つき）を書く。仕入・販売の server は保存・削除・出荷の切替の中で `@/features/settlements` の `closeSettlementUnit` を呼ぶ（F1 の向き。清算の server は伝票の表を `platform/db` から直接読み、仕入・販売の機能は import しない）。画面は `/invoices`・`/payments` の一覧と詳細を side を渡す 1 つの実装で作り、入力中の数字はブラウザで同じ `closeSettlement` を走らせて出す。

**Tech Stack:** Next.js 16 App Router、Drizzle（postgres.js）、zod、Vitest（unit / integration）、Playwright、shadcn/ui。

**Spec:** `docs/superpowers/specs/2026-12-14-settlements-close-design.md`（§6 の「自走の仮決定」を含む）。業務仕様は `../FarmFlow/docs/requirements/functional/settlements.md`・`../FarmFlow/docs/specs/009-settlements.md`。WinUI の作りは `../FarmFlow/Views/SettlementUnitListPage.xaml(.cs)`・`SettlementUnitDetailPage.xaml(.cs)`・`Helpers/UiCopy.cs`・`Helpers/DisplayLabels.cs`。計算の元は `src/legacy-port/services/settlement-*.ts`・`delivery-status-rules.ts`。

**タスクの分け方（提案からの変更）:** 提案の 7 つのうち、(a) 画面の表示の整形（税率・数量・金額・サマリの行）は凍結の中身と同じ「明細の見せ方」なので Task 2 に寄せた。(b) 仕入・販売の画面の「直せません」の解除と要精算の確認は、server の解除と同時でないと半端になる（server は通すのに画面が読むだけのまま）ので Task 4 に入れた。(c) 一覧は絞り込みの rules・SQL・画面がまとまって 1 人で検証できるので Task 5 に 1 つ。結果、Task 6 は請求／支払の詳細だけになる。

## Global Constraints

- 書く前に `docs/conventions/`（features.md・core.md・app.md）と、画面を書くタスクは `node_modules/next/dist/docs/` の該当ガイドを読む。スキーマは変えない（F9）。サーバー側のデータキャッシュを使わない（F8）
- 書き込みは `features/settlements/server` のユースケースだけ（`runInTransaction`）。Server Action は `requireUser` → `handleAction`（zod）→ 呼び出し → `refreshOnOk`。読むだけの Action は `requireUser` → `handleAction`
- 版の `change`: 作成 `created`、請求／支払の画面の保存・交付の切替 `updated`、削除 `voided`、伝票からの締め直し `reclosed`。締めた金額の列は版の行と必ず一緒に書く。状態の列（`allocated_total`・`difference`・`cash_progress`・`needs_settlement`・`has_been_fully_settled`）は締め直しの中で一緒に書き、それ以外では version を上げずに書く（F-013）
- 伝票の `settlement_unit_id` は請求／支払の保存・削除でその場で書く。伝票の version は上げず、伝票の版も足さない
- ロックの順: 販売の伝票（ID 昇順）→ 仕入の伝票 → 仕入の明細（ID 昇順）→ 請求／支払（ID 昇順）
- 確認のダイアログ（`components/form` の `ConfirmDialog`）への写し方: WinUI の Fact → `fact`、FactDetail と Caption は続けて `caption`（今の仕入の画面と同じ）、ConfirmPrompt → `prompt`。入力の誤りの知らせ（WinUI `UiCopy.InputMissing`）は 題＋文言＋補足「入力を直してから、もう一度操作してください。」
- 文言（そのまま使う。`{請求|支払}` は side で選ぶ。定数は Task 1・2 の rules に置き、画面と server はそこから使う）:
  - 保存の検証（この順に最初の 1 つ。題「入力不足」、最後の 1 つだけ題「入力エラー」）: 「得意先は必須です。」／「仕入先は必須です。」→「名称は必須です。」→「調整明細の数量は0以外を入力してください。」→「発行日は必須です。」→「振込期日は必須です。」→「振込期日は発行日以降を選んでください。」
  - 番号の付け直し: 題「番号の付け直し」、fact「発行日の年月が変わったため、番号を付け直します。」、caption「いまの番号「{今の番号}」は使われなくなり、欠番になります。新しい番号は保存したときに決まります。元の番号には戻せません。」、prompt「この{請求|支払}の番号を付け直して保存しますか？」、［付け直して保存］［キャンセル］（警告）
  - 保存の確認: 題「保存の確認」、fact「この{請求|支払}を保存します。」、prompt「この内容で保存しますか？」、［保存］［戻る］
  - 要精算の確認（請求／支払の保存・仕入／販売の保存）: 題「要精算の確認」、fact「交付済み、または{入金|出金}や相殺がある{請求|支払}の内容を変えます。」、caption「相殺額は必要に応じて自動で調整されます。{入金|出金}のあとで差額が残れば要精算になります。」、prompt「この内容で保存しますか？」、［続行して保存］［キャンセル］（警告）。仕入は支払・出金、販売は請求・入金の文言
  - キャンセルの確認: 題「キャンセルの確認」、fact「入力内容は保存されません。」、prompt「一覧へ戻りますか？」、［一覧へ戻る］［編集を続ける］
  - 削除の確認: 題「削除の確認」、fact「この{請求|支払}を削除します。」、caption「載っている{販売|仕入}取引は未算入に戻ります。相殺と繰越は取り消されます。{入金|出金}の記録は残り、未充当{入金|出金}になります。」（要精算の確認が要るときは後ろに要精算の caption を続ける）、prompt「この内容で削除しますか？」、［削除する］［キャンセル］（取り返しのつかない操作）。ボタンは「この{請求|支払}を削除」
  - 交付の切替: 題「{交付済にする|未交付に戻す}の確認」、fact「この{請求書|支払明細書}を{交付済にします|未交付に戻します}。」、caption は交付済「相手に渡したあとに押します。入金や出金の状態は変わりません。」／未交付「まだ渡していない訂正です。入金や出金の状態は変わりません。」、prompt「この内容で実行しますか？」、［{交付済にする|未交付に戻す}］［戻る］
  - 交付できない: 題「清算重量未確定」、fact「所属の仕入に清算重量未確定の明細があるため、交付できません。」、caption「仕入詳細で清算重量を入力し、重量を確定してから操作してください。」。題「変更できません」、fact「再交付が必要な帳票は未交付に戻せません。内容を渡したら交付済にしてください。」
  - 対象取引の選択: 題「対象取引の選択」、［反映］［キャンセル］。取引先が無い: 題「入力不足」「先に取引先を選んでください。」。候補が無い: 「この取引先の未登録取引がありません。」
  - Web で足す文言: 「選んだ取引の一部が、ほかの請求／支払に入ったか変わりました。選び直してください。」、「入出金・相殺・繰越のある{請求|支払}は、まだ直せません。」
  - 空: 対象取引「対象取引がありません。」、調整項目「調整項目は任意です（0件可）」、一覧「該当する項目はありません」
  - 表示の語: 交付「未交付」「交付済」「再交付必要」、決済「未決済」「決済済み」、未確定「未確定」、清算重量「清算重量未確定」、番号の欄「保存後採番」、印鑑「丸印」「角印」「なし」、サマリの税率の行 `↳{率:0.#}%対象`
- 金額の書式: 詳細のサマリは符号つきの `{N0} 円`（WinUI のコード。F-049）、小計 = 清算額 − 税額。一覧の請求額・支払額は `{N0}`（円なし）。対象取引の数量 `{0.###}{単位}`、単価 `{N1}`、金額 `外税 1,000 円`／`内税 1,000 円`（`core/document-amounts` の `formatLineAmount`）。調整行の金額は符号つき `{N0}`
- 各タスクのコミットの前に `node scripts/verify.mjs` を通す（完了の定義）。画面を変えるタスク（4・5・6・7）は Playwright で動かして確かめる
- 清算の画面部品（`features/settlements/components`）は同じ機能の `rules/` を直接 import し、`server/` は `import type` だけ（F12）
- 金額・税・端数・状態に触れるタスク（1・2・3・4・5・6）のレビューは `harness:harness-reviewer` に加えて `winui-parity-reviewer` も通す

## Review Focus

1. 伝票を直したとき、その請求／支払に有効な充当・相殺・繰越があると、伝票の保存ごと「入出金・相殺・繰越のある…まだ直せません。」で止まり、伝票も請求／支払も変わらない（清算 1 の手元の DB では起きないが、WinUI と併用中の共有 DB では起きうる）→ Task 4 の結合テスト
2. 請求／支払の詳細を開いたまま、別の画面でその請求／支払に入った仕入を直した → 詳細の保存は版の誤りで止まり、黙って上書きしない → Task 3 の結合テスト
3. 細工した入力（支払に販売の ID、請求に仕入の ID、収穫・取り消した伝票・別の取引先の伝票、重複した ID）→ どれも選び直しの文言で止まり、何も書かない → Task 3 の結合テスト
4. 支払の発行日を前月にずらしたら、番号の付け直しの確認を経ないと保存できない（サーバーも `renumberConfirmed` が無ければ拒む）。同じ月の中の変更では番号が変わらない → Task 3 の結合テスト
5. 0 円で作った請求に後から取引を足す → WinUI と同じく `has_been_fully_settled` が立ったまま `needs_settlement` が true になる（直さない。WinUI の結果に合わせる）→ Task 1 の単体テスト

---

### Task 1: 締めの計算・交付の遷移・入力の規則（rules）

**Files:**
- Modify: `src/core/tax-categories.ts`（`REDUCED_TAX_CATEGORY_ID = "12121212-1212-1212-1212-121212121202"` を足す）
- Create: `src/features/settlements/rules/settlement-close.ts`、`settlement-close.test.ts`
- Create: `src/features/settlements/rules/delivery-status.ts`、`delivery-status.test.ts`
- Create: `src/features/settlements/rules/settlement-input.ts`、`settlement-input.test.ts`
- Delete: `src/legacy-port/services/settlement-tax-service.test.ts`、`src/legacy-port/services/delivery-status-rules.test.ts`（本体の `.ts` は balance-service・assembler・`src/migration` が import しているので残す）
- Modify: `src/legacy-port/entities/settlement-transfer-due-date.test.ts`（移した 5 件の `it` を消す。`Assembler_*` と `it.todo` 2 件は残す）、`src/legacy-port/services/settlement-print-seal.test.ts`（`Settlement_unit_defaults_seal_choice_to_round` を消す）、`src/legacy-port/services/settlement-balance-service.test.ts`（`Target_amount_is_clearing_minus_offset_plus_carryover`・`Unconfirmed_payable_stays_unpaid_after_weight_confirmed_without_cash`・`DeriveCashProgress_respects_amount_unconfirmed` の 6 行・`Print_memo_change_marks_needs_redelivery` を消す）
- Modify: `docs/superpowers/plans/2026-12-04-domain-port-test-ledger.md`

**Interfaces:**
- Consumes: `Decimal`（`core/decimal`）、`roundQuotient`・`roundYen`・`resolveTaxRatePercent`・`resolveRoundingMethod`・`RoundingMethod`（`core/money-rounding`）、`TaxMode`（`core/document-amounts`）、`needsRenumber`・`periodOf`（`core/document-number`）、`DecimalText`・`Version`（`core/decimal-text`）、`Id`（`core/id`）、`PrintLayout`（`rules/version-snapshot`）
- Produces（`settlement-close.ts`）:
  - `type Side = "receivable" | "payable"`、`type CashProgress = "unpaid" | "partial" | "paid"`
  - `type TaxCategoryRates = { id: string; name: string; isZeroRate: boolean; rates: { effectiveFrom: DateOnly; ratePercent: string }[] }`
  - `type RoundingRuleRow = { target: "receivable" | "payable"; effectiveFrom: DateOnly; method: RoundingMethod }`
  - `type CloseInput = { side: Side; issueDate: DateOnly; roundingRules: readonly RoundingRuleRow[]; taxCategories: readonly TaxCategoryRates[]; documents: readonly { date: DateOnly; lines: readonly { taxCategoryId: string; unitPriceTaxMode: TaxMode; lineAmount: number | null }[] }[]; adjustments: readonly { taxCategoryId: string; unitPriceTaxMode: TaxMode; sign: "add" | "subtract"; amount: number }[]; allocations: readonly { amount: number }[]; offsets: readonly { latestAmount: number }[]; carryovers: readonly { amount: number; direction: "in" | "out" }[]; hasBeenFullySettled: boolean }`
  - `type TaxBucket = { taxCategoryId: string; name: string; ratePercent: Decimal; taxExcluded: number; taxAmount: number; taxIncluded: number }`
  - `type CloseResult = { amounts: { documentsTotal: number; adjustmentsTotal: number; taxTotal: number; clearingAmount: number; offsetAmount: number; carryoverAmount: number; targetAmount: number; amountUnconfirmed: boolean }; taxBuckets: TaxBucket[]; state: { allocatedTotal: number; difference: number; cashProgress: CashProgress; needsSettlement: boolean; hasBeenFullySettled: boolean; resetsDelivery: boolean } }`
  - `closeSettlement(input: CloseInput): CloseResult`、`computeBucketAmounts(exclusive: number, inclusive: number, ratePercent: Decimal, method: RoundingMethod): { taxExcluded; taxAmount; taxIncluded }`、`deriveCashProgress(target: number, cash: number, hasBeenFullySettled: boolean, amountUnconfirmed: boolean): CashProgress`
  - `formatUnitNumber(side: Side, date: DateOnly, sequence: number): string`（`INV-`／`PAY-` + `yyyyMM` + `-` + 3 桁）
  - `needsStatusResetWarning(u: { side: Side; deliveryStatus: DeliveryStatus; cashProgress: CashProgress; hasCashOrOffset: boolean }): boolean`
- Produces（`delivery-status.ts`）: `type DeliveryStatus = "undelivered" | "delivered" | "needs_redelivery"`、`canTransition(from, to): boolean`、`deliveryAfterClose(current: DeliveryStatus, e: { reclosedByDocument: boolean; printChanged: boolean; resetsDelivery: boolean }): DeliveryStatus`、`type PrintContent = { name; issueDate; transferDueDate: DateOnly | null; memo: string | null; sealChoice; partnerId; documentIds: string[]; amounts: Omit<CloseResult["amounts"], "amountUnconfirmed">; adjustments: AdjustmentLine[]; printLayout: PrintLayout }`、`printContentChanged(before: PrintContent | null, after: PrintContent): boolean`、`DELIVERY_LABEL: Record<DeliveryStatus, string>`
- Produces（`settlement-input.ts`）:
  - `type AdjustmentLine = { specId: string | null; name: string; quantity: string; unitName: string; unitPrice: string; unitPriceTaxMode: TaxMode; sign: "add" | "subtract"; amount: number; taxCategoryId: string; memo: string | null }`
  - `adjustmentAmount(quantity: Decimal, unitPrice: Decimal, method: RoundingMethod): { sign: "add" | "subtract"; amount: number }`
  - `normalizeTransferDueDate(side: Side, issueDate: DateOnly, due: DateOnly | null): DateOnly | null`、`newSettlementDefaults(today: DateOnly): { issueDate: DateOnly; transferDueDate: DateOnly; sealChoice: "round" }`、`DEFAULT_SEAL_CHOICE = "round"`
  - zod `SaveSettlementUnitInput`: `{ id: Id|null, version: Version|null, side, partnerId: string（空可）, name, issueDate: string（空可）, transferDueDate: string（空可）, sealChoice, memo, internalMemo, documentIds: Id[], adjustments: { specId: Id, quantity: DecimalText, unitPrice: DecimalText, unitPriceTaxMode, taxCategoryId: Id|null }[], renumberConfirmed: boolean }`。`superRefine` で Global Constraints の検証を同じ順に足す（取引先の文言は side で選ぶ、振込期日は請求だけ）。変換後は `name`・`memo`・`internalMemo` を trim（空の memo は null）、`taxCategoryId` null → `REDUCED_TAX_CATEGORY_ID`、`transferDueDate` は `normalizeTransferDueDate`、`documentIds` の重複は誤り
  - `firstSaveIssue(input: unknown): { title: "入力不足" | "入力エラー"; message: string } | null`（画面のダイアログ用。`SaveSettlementUnitInput.safeParse` の最初の issue）
  - zod `DeleteSettlementUnitInput = { id, version }`、`SetDeliveryStatusInput = { id, version, to: "undelivered" | "delivered" }`（再交付必要は人が選べない）
  - `statusResetWarningCopy(side: Side): { fact: string; caption: string; prompt: string }`（要精算の確認の保存の形。削除は `caption` だけを使う）
  - Global Constraints の文言の定数（`SAVE_MESSAGES`、`SELECTION_CHANGED_MESSAGE`、`RENUMBER_REQUIRED_MESSAGE = "番号の付け直しの確認が要ります"`（仕入・販売と同じ文字列）、`cashLockedMessage(side)`、`CANNOT_UNINVOICE`、`PAYABLE_WEIGHT_BLOCKED` など）と side ごとの語（`sideLabel(side)` = 請求／支払、`cashLabel(side)` = 入金／出金、`documentKindLabel(side)` = 販売／仕入、`printTitle(side)` = 請求書／支払明細書、`partnerLabel(side)` = 得意先／仕入先、`unitNumberLabel(side)` = 請求番号／支払番号）

- [ ] **Step 1: 落ちるテストを書く**。テストの共通の種は legacy の `TestCatalog` と同じ値にする: 税率区分 非課税（0%、`isZeroRate`）・軽減税率 8%・標準税率 10%（どちらも 2019-10-01 から）、端数処理は請求・支払とも 2000-01-01 から切捨。テスト名は振る舞いの日本語でよく、`describe` に元の C# 名を書く
  - `settlement-close.test.ts` — legacy `settlement-tax-service.test.ts` の 22 件の入力と期待値をそのまま移す（`computeClearing` の `documentsTaxExcluded`→`amounts.documentsTotal`、`adjustmentsTaxExcluded`→`adjustmentsTotal`、`taxAmountTotal`→`taxTotal`、`clearingAmount`、`buckets`→`taxBuckets`）。主な値: 取引日の税率で分ける（8%/10% 跨ぎ → 税 180・清算 2180・2 バケット）、内税 1100 → 税抜 1000・税 100、外税 6 と内税 5 の支払（切捨）→ 税 1・清算 11・取引 10、請求切上 1001 → 税 101・清算 1102、支払切捨 1001 → 税 100・清算 1101、外税 15+15 → 税 3、軽減 1000 → 税 80・税込 1080、8% と 10% の 1001 → 80 と 100（計 180）、発行日 8/15 は 9/1 からの切上を使わず税 100、四捨五入で軽減 100005 → 8000、内税の調整 1100（加算）＋外税 1000 → 1 バケットで税抜 2000・税 200・調整 1000、内税の調整だけ → 調整 1000・税 100、内税の調整 1100（減算）＋外税 2000 → 調整 -1000・税 100・清算 1100、支払の未確定行（`lineAmount: null`）は除いて取引 1000・税 100、非課税の外税 1000＋内税 200 → 税 0・清算 1200・1 バケット、`computeBucketAmounts(-1, 1, 8, round_half_up)` の 3 つが `Object.is(…, 0)`
    - `ApplyDerivedAmounts_writes_tax_buckets_snapshot_on_unit` は「バケットの税の合計 = taxTotal、税込の合計 = clearingAmount」の検査として移す。`Print_assembler_keeps_snapshot_tax_when_rounding_master_changes` の純関数の部分（同じ入力で 2026-08-01 からの切上を足すと税 100 → 101）をここへ、締めた金額が締め直すまで変わらない部分は Task 3 の結合テストへ。`computeAdjustmentsTaxExcluded(unit)` が投げる検査は C# の多重定義の名残なので落とす（台帳に理由）
    - 対象額: 請求・非課税の外税 10000、`offsets: [{ latestAmount: 2000 }]`、`carryovers: [{ amount: 500, direction: "in" }]` → `clearingAmount 10000`・`offsetAmount 2000`・`carryoverAmount 500`・`targetAmount 8500`・`difference 8500`・`cashProgress "unpaid"`（最終形の入力を確かめる 1 本）。`direction: "out"` の 500 なら `carryoverAmount -500`
    - 未確定の支払: 行が `lineAmount: null` だけ、`hasBeenFullySettled: true` で渡す → `amountUnconfirmed true`・`cashProgress "unpaid"`・`hasBeenFullySettled false`。同じ行を外税 3200（標準）にして `hasBeenFullySettled false` で渡す → `amountUnconfirmed false`・`targetAmount 3520`・`cashProgress "unpaid"`・`needsSettlement false`
    - `deriveCashProgress` の 6 行: `(0,0,false,false)→paid`、`(0,0,false,true)→unpaid`、`(1000,0,false,true)→unpaid`、`(1000,500,false,true)→partial`、`(1000,0,false,false)→unpaid`、`(1000,1000,false,false)→paid`
    - 立ったままの旗（Review Focus 5）: 取引なし・`hasBeenFullySettled false` → `paid`・`hasBeenFullySettled true`・`needsSettlement false`。外税 1000 の取引で `hasBeenFullySettled true` → `cashProgress "unpaid"`・`needsSettlement true`
    - 未確定で充当あり: `allocations: [{ amount: 100 }]` → `cashProgress "partial"`・`resetsDelivery true`
    - バケットの並び: 0%・8%・10% の 3 つ → `taxBuckets` は率の降順 → 名前（10, 8, 0）
    - `formatUnitNumber("receivable", "2026-08-15", 1)` = `"INV-202608-001"`、`("payable", "2026-09-01", 12)` = `"PAY-202609-012"`、`needsRenumber("INV-202608-001", "2026-09-15")` が true・`"2026-08-31"` が false（core の関数が INV/PAY でも効くことの確認）
    - `needsStatusResetWarning`: 請求で交付済 → true、請求で再交付必要 → true、支払で交付済・未決済 → false、支払で `paid` → true、どちらも `hasCashOrOffset` → true、請求で未交付・未決済・なし → false
  - `delivery-status.test.ts` — legacy `delivery-status-rules.test.ts` の 8 件: 未交付→交付済・再交付必要→交付済は可、再交付必要→未交付は不可、`deliveryAfterClose("undelivered", { reclosedByDocument: true, … })` は未交付のまま、`("delivered", { reclosedByDocument: true })` → 再交付必要、`("needs_redelivery", { resetsDelivery: true })` → 未交付、`printContentChanged` は内部メモ・充当の違いでは false で memo の違いで true、印鑑の違いで true、調整行の単価税区分の違いで true・戻すと false。足す: `printContentChanged(null, x)` は false、`documentIds` は並びが違うだけなら false（集合で比べる）、調整行は id でなく中身で比べる（保存で行を入れ直すため）
  - `settlement-input.test.ts`:
    - `adjustmentAmount(-1.5, 3, "floor")` → `{ sign: "subtract", amount: 5 }`、`"ceiling"` → `{ subtract, 4 }`、`(1, 0, …)` → `{ add, 0 }`、`(2, 1.5, "round_half_up")` → `{ add, 3 }`
    - `normalizeTransferDueDate`（legacy の 4 件）: 請求・期日なし → 発行日、請求・期日 8/10 < 発行日 8/20 → 8/20、請求・9/05 → 9/05、支払・9/05 → null。`newSettlementDefaults("2026-08-28")` → 発行日・振込期日とも 2026-08-28、印鑑 `round`（legacy の「未設定の発行日は today」と `Settlement_unit_defaults_seal_choice_to_round` の移し先）
    - `firstSaveIssue`: 全部空の請求 → `{ title: "入力不足", message: "得意先は必須です。" }`、支払 → 「仕入先は必須です。」、取引先だけ入れる → 「名称は必須です。」、名称まで＋調整の数量 "0" → 「調整明細の数量は0以外を入力してください。」、発行日なし → 「発行日は必須です。」、請求で期日なし → 「振込期日は必須です。」、期日 < 発行日 → `{ title: "入力エラー", message: "振込期日は発行日以降を選んでください。" }`、支払は期日が空でも通り変換後 null
    - 調整の `taxCategoryId: null` → `REDUCED_TAX_CATEGORY_ID`、単価 "0" は通る、`documentIds` の重複は誤り、memo `"  "` → null
- [ ] **Step 2: 走らせて落ちるのを見る** — `pnpm test:unit src/features/settlements/rules`（FAIL: モジュールが無い）
- [ ] **Step 3: 3 つのファイルを書く**。`closeSettlement` の手順（legacy `settlement-tax-service.ts` の `computeClearing` と `settlement-balance-service.ts` の `applyDerivedAmounts` と同じ結果）:
  ```
  method = resolveRoundingMethod(roundingRules, side, issueDate)
  明細（lineAmount null は飛ばし、支払なら amountUnconfirmed）と調整行（加算 +amount／減算 -amount、税率は発行日）を
  (税率区分, 率) のキーで exclusive／inclusive に足す（率は取引日。0 の寄与は足さない）。取引と調整は別にも足す
  各バケット = computeBucketAmounts、taxTotal = Σ税、clearing = Σ税込
  documentsTotal = 取引だけのバケットの taxExcluded の和、adjustmentsTotal = 調整だけの同じ和
  offset = Σ latestAmount、carry = Σ(in +, out -)、cash = Σ allocations、target = clearing - offset + carry、difference = target - cash
  cashProgress = deriveCashProgress(target, cash, hasBeenFullySettled, amountUnconfirmed)
  flag = (amountUnconfirmed && cash === 0) ? false : (cashProgress === "paid" ? true : hasBeenFullySettled)
  needsSettlement = (difference > 0 && flag) || (amountUnconfirmed && cash > 0 && flag)
  resetsDelivery = amountUnconfirmed && cash > 0
  ```
  `computeBucketAmounts` は legacy の式（`n = 内税×100 + 外税×(100+率)`、`roundQuotient`、-0 を +0 に）をそのまま。`needsStatusResetWarning` は legacy の `needsStatusResetWarning`（請求は交付済・再交付必要か決済済み、支払は決済済み、どちらも入出金・相殺）
- [ ] **Step 4: 通るのを見る** — 同じコマンドで PASS。`pnpm test:unit src/legacy-port` も PASS（消した `it` の import が残っていないこと）
- [ ] **Step 5: 台帳を更新する**。SettlementTaxService（21＋Web 版のみ 1）・DeliveryStatusRules（8）・SettlementTransferDueDate（5）・SettlementPrintSeal（1）・SettlementBalance（4 件＋DeriveCashProgress 6 行）の行の備考に、日付・移し先のファイルとテスト名・落とした検査と理由（`computeAdjustmentsTaxExcluded` の throw）・legacy の本体を残す理由（他の legacy と `src/migration` が import）を書く。`Heal_*`（Web に起動時の修復が無い）と `fk_linked_*` 3 件（所属が FK の 1 列になった。Task 3 の結合の所属テストで代える）は「落とす」と書き、legacy の本体を消すときに一緒に消えると添える
- [ ] **Step 6: コミット** — `git add src/core/tax-categories.ts src/features/settlements/rules src/legacy-port docs/superpowers/plans/2026-12-04-domain-port-test-ledger.md && git commit -m "feat: 請求／支払の締めの計算・交付の遷移・入力の規則"`

レビュー: `harness:harness-reviewer` と `winui-parity-reviewer`（税・端数・状態）。

### Task 2: 凍結の中身の組み立てと、明細・サマリの見せ方（rules）

**Files:**
- Create: `src/features/settlements/rules/version-content.ts`、`version-content.test.ts`
- Create: `src/features/settlements/rules/settlement-text.ts`、`settlement-text.test.ts`
- Create: `src/features/settlements/rules/print-layout.ts`、`print-layout.test.ts`（`prune`・`pruneLineSpecs` だけ）
- Modify: `src/legacy-port/services/settlement-print-assembler.test.ts`（移した 8 件の `it` を消す）、`src/legacy-port/entities/settlement-transfer-due-date.test.ts`（`Assembler_copies_transfer_due_date_for_receivable` を消す）、`src/legacy-port/services/settlement-print-merge-service.test.ts`（`Prune_drops_groups_under_two_members_after_document_removal`・`Prune_keeps_merge_display_fields`・`Line_spec_override_uses_default_when_missing_and_prune_drops_merged` を消す）、台帳

**Interfaces:**
- Consumes: Task 1 の `CloseResult`・`Side`・`AdjustmentLine`・`TaxCategoryRates`・`DeliveryStatus`、`settlementVersionSnapshot`・`SettlementVersionSnapshot`・`PrintLayout`、`itemSpecLabel`（`core/list-query`）、`formatN0`・`formatN1`・`Decimal#formatMaxFraction`、`formatLineAmount`・`AMOUNT_UNCONFIRMED`、`resolveTaxRatePercent`
- Produces（`version-content.ts`）:
  - `type SourceLine = { lineId: string; lineNo: number; itemName: string; specName: string | null; usesSpecs: boolean; printSpecOnDocuments: boolean; supplierName: string | null; quantity: string | null; grossQuantity: string | null; unitName: string; unitPrice: string; surchargeUnitPrice: number | null; lineAmount: number | null; unitPriceTaxMode: TaxMode; taxCategoryId: string; memo: string | null; auxiliaries: { name: string; quantity: string; unitName: string }[] }`（`unitPrice` は加算を含まない明細の単価、`surchargeUnitPrice` は販売の加算単価（仕入は null）、`lineAmount` は加算込みの保存値、`specName` は画面に出す規格だけ。十進数は DB の文字列のまま）
  - `type SourceDocument = { id: string; documentNumber: string; date: DateOnly; deliveryDate: DateOnly | null; memo: string | null; lines: SourceLine[] }`（Task 1 の `CloseInput["documents"]` に構造で合う）
  - `buildVersionContent(input: { header: SettlementVersionSnapshot["header"]; close: CloseResult; documents: readonly SourceDocument[]; adjustments: readonly AdjustmentLine[]; taxCategories: readonly TaxCategoryRates[]; printLayout: PrintLayout }): SettlementVersionSnapshot`（`format: 1`、`offsets: []`、`printLayout` は渡した値の写し、結果は `settlementVersionSnapshot.parse` を通す）
  - `sortDocuments(docs: readonly SourceDocument[]): SourceDocument[]`（日付 → 番号の昇順。対象取引の表と凍結の中身で共通）
- Produces（`print-layout.ts`）: `pruneLayout(layout: PrintLayout, documentIds: readonly string[]): PrintLayout`（legacy `prune`＋`pruneLineSpecs`。新しい id は作らない＝Web の group id は必ず uuid）
- Produces（`settlement-text.ts`）:
  - `taxRateText(category: { name: string; isZeroRate: boolean }, ratePercent: Decimal): string`（`標準税率 (10%)`、0% の区分は名前だけ。率は `0.#`）
  - `documentLineRow(side: Side, doc: SourceDocument, line: SourceLine, taxCategories: readonly TaxCategoryRates[]): { documentNumber; dateText: string; supplierName: string; itemText: string; quantityText: string; unitPriceText: string; taxRateText: string; amountText: string }`（日付 `yyyy/MM/dd`、品目 `itemSpecLabel`、数量 `{0.###}{単位}`、未確定なら数量「清算重量未確定」・金額「未確定」、単価は加算を含まない `unitPrice` の `N1`（WinUI `BuildSalesLineRow`・選択のカードも同じ）、税率は取引日の率、仕入先は請求だけ・無ければ `—`）
  - `pickerDocumentText(doc: SourceDocument): string`（`{yyyy/MM/dd}  ·  合計 {外税 N 円|内税 N 円|外税 N 円／内税 N 円|未確定}`。未確定は「未確定の明細があり、外税・内税の合計がどちらも 0」のときだけ。WinUI `BuildDocumentPickerCard`。凍結の中身の `documents[].amountUnconfirmed`（外税だけを見る）とは別の条件なので混ぜない）、`pickerTotalText(docs: readonly SourceDocument[]): string`（`合計  {…}`。選んだ全部が上の未確定のときだけ「合計  未確定」）
  - `adjustmentRowAmountText(a: { sign; amount }): string`（符号つき `N0`）、`summaryYen(n: number): string`（`0 円`／絶対値の `N0 円`）
  - `summaryLines(close: CloseResult): { subtotal: string; subtotalByRate: { label: string; amount: string }[]; tax: string; taxByRate: …; total: string; target: string; remaining: string }`（小計 = 取引 + 調整、率ごとは同じ率を足して 0 を除き率の昇順で `↳{率}%対象`、未確定なら小計・消費税・合計・対象額・残額が「未確定」で率の行なし）
  - `cashDisplayLabel(u: { amountUnconfirmed: boolean; difference: number }): "未決済" | "決済済み"`（未確定なら未決済、差額 0 なら決済済み。WinUI `ToCashDisplayStatus`）、`listAmountText(u: { amountUnconfirmed: boolean; targetAmount: number }): string`（`N0` か「未確定」）

- [ ] **Step 1: 落ちるテストを書く**
  - `version-content.test.ts`（legacy `settlement-print-assembler.test.ts` の 8 件と transfer-due-date の 1 件の期待値を、凍結の中身のキーに置き換えて移す）:
    - 十進数の書式は切替の `src/migration/snapshots/build-settlement-versions.ts` と同じ: 数量・単価・付帯の数量は 4 桁（`"12.0000"`）、率は税率の歴代の文字列のまま（種は DB と同じ `"10.00"`・`"8.00"`）
    - 未確定の仕入（総重量 `"12.0000"`、数量 null、単価 80）→ `documents[0].amountUnconfirmed true`、`lines[0].amountUnconfirmed true`、`lines[0].quantity "12.0000"`（総重量）、`amounts.amountUnconfirmed true`
    - 調整行 運賃 1×500 加算・標準・memo 配送 → `adjustments[0]` が `{ kind: "adjustment", name: "運賃", signLabel: "加算", quantity: "1.0000", unitPrice: "500.0000", amountExcludingTax: 500, contribution: 500, memo: "配送", taxRatePercent: "10.00", unitPriceTaxMode: "exclusive" }`。減算なら `signLabel "減算"`・`contribution -500`
    - 内税の調整 手数料 1100 → `unitPriceTaxMode "inclusive"`・`amountExcludingTax 1100`・率 `"10.00"`
    - 加算つきの販売（単価 150、加算 20、数量 2、金額 340）→ `lines[0].unitPrice "170.0000"`・`amountExcludingTax 340`（印字は加算込み）。`documentLineRow` の単価は `"150.0"`
    - 金額と締めの一致: `amounts` と `taxBuckets` が渡した `close` と同じ値
    - 並び: 8/20 の P-202608-002 と 8/05 の P-202608-001 → `lines[0].documentNumber "P-202608-001"`・`date "2026-08-05"`
    - 規格表示: 規格を使い帳票に印字する区分 → `name "紅はるか：2L"`。区分の印字をオフ → `"紅はるか"`。`printLayout.lineSpecs` に `showSpec: false` → `"紅はるか"`
    - 納品日: 支払で 8/08 の納品日がある仕入と無い仕入 → `lines[0].deliveryDate "2026-08-08"`・`lines[1].deliveryDate null`。請求は常に null
    - 請求の振込期日: header の `transferDueDate "2026-09-05"` が写る
    - 足す: 請求の明細の `supplierName` は販売の仕入先、支払は null。`offsets` は `[]`。`taxBuckets` の並びは close の並び
  - `print-layout.test.ts`: legacy の Prune 2 件と `Line_spec_override…` の prune の部分（外した伝票のメンバーを落とし 2 未満のグループを消す、表示の欄は残る、マージ済みの行と外した伝票の lineSpecs を落とす）
  - `settlement-text.test.ts`: `taxRateText({ name: "標準税率", isZeroRate: false }, 10)` = `"標準税率 (10%)"`、`8.5` → `"(8.5%)"`、非課税 → `"非課税"`。数量 `12.3456` kg → `"12.346kg"`、`2.000` → `"2kg"`。単価 `150` → `"150.0"`。金額 `formatLineAmount(1500, "exclusive")` → `"外税 1,500 円"`。`summaryYen(-1200)` = `"1,200 円"`、`summaryYen(0)` = `"0 円"`。`summaryLines`: 8% 1000・10% 2000 のバケット → `subtotalByRate` = `[{ "↳8%対象", "1,000 円" }, { "↳10%対象", "2,000 円" }]`、未確定 → 全部「未確定」。`pickerDocumentText` が `"2026/08/05  ·  合計 外税 1,000 円"` と未確定の `"2026/08/05  ·  合計 未確定"`。`cashDisplayLabel({ amountUnconfirmed: false, difference: 0 })` = 決済済み、`difference: -100` は未決済、未確定は未決済
- [ ] **Step 2: 走らせて落ちるのを見る** — `pnpm test:unit src/features/settlements/rules`（FAIL）
- [ ] **Step 3: 3 つのファイルを書く**。`buildVersionContent` の明細は legacy `fromSalesLine`／`fromPurchaseLine`＋`toLine` と同じ値（`kind "line"`、`amountExcludingTax`・`contribution` は `lineAmount ?? 0`、`taxAmount 0`、`taxRatePercent` は取引日の率、`signLabel null`、規格表示は `printLayout.lineSpecs` の上書き → 無ければ区分の既定 `usesSpecs && printSpecOnDocuments`）。明細の `unitPrice` は `unitPrice + surchargeUnitPrice`。`documents` は `amountExcludingTax` = 外税の明細の和、`amountUnconfirmed` = 未確定の明細があり外税の和が 0（legacy `collectDocuments`）。マージは当てない（印刷の段階）
- [ ] **Step 4: 通るのを見る** — 同じコマンドで PASS、`pnpm test:unit src/legacy-port` も PASS
- [ ] **Step 5: 台帳を更新する**（SettlementPrintAssembler の 8 件・SettlementTransferDueDate の Assembler 1 件・SettlementPrintMerge の Prune 3 件の移し先。legacy の本体は残す）
- [ ] **Step 6: コミット** — `git add src/features/settlements/rules src/legacy-port docs/superpowers/plans/2026-12-04-domain-port-test-ledger.md && git commit -m "feat: 請求／支払の凍結の中身と明細・サマリの見せ方"`

レビュー: `harness:harness-reviewer` と `winui-parity-reviewer`（表示の金額・税率・未確定）。

### Task 3: 締め直し・保存・削除・交付・詳細の読み取り（server）

**Files:**
- Create: `src/features/settlements/server/close-settlement-unit.ts`（`closeSettlementUnit`・`readCloseSources`・`readPrintContent`）
- Create: `src/features/settlements/server/save-settlement-unit.ts`、`void-settlement-unit.ts`、`set-delivery-status.ts`、`settlement-forms.ts`（`getSettlementForm`・`listSettlementCandidates`・`readStatusResetWarning`）
- Create: `src/features/settlements/server/save-settlement-unit.int.test.ts`、`close-settlement-unit.int.test.ts`、`settlement-forms.int.test.ts`、`settlement-unit.concurrency.int.test.ts`
- Create: `src/testing/settlement-fixtures.ts`（`settlementForm(o)`: `SaveSettlementUnitInput` の入力を作る）
- Modify: `src/features/settlements/index.ts`
- Modify: `src/legacy-port/store/document-numbering.test.ts`（`Settlement_upsert_assigns_number_when_empty`・`Settlement_is_renumbered_when_issue_month_changes` を消す）、`src/legacy-port/store/settlement-query.test.ts`（仕入の 2 件を消す）、`src/legacy-port/services/settlement-balance-service.test.ts`（`cascade_records_touched_settlement_unit` を消す。Task 4 の結合へ）、Delete: `src/legacy-port/services/settlement-document-lookup.test.ts`、台帳

**Interfaces:**
- Consumes: Task 1・2 のもの全部、`runInTransaction`・`bumpVersion`・`appendVersion`・`allocateSequence`、`conflict`・`notFound`・`BusinessError`、`periodOf`・`needsRenumber`
- Produces:
  - `closeSettlementUnit(tx: Db, unitId: string, change: "created" | "updated" | "reclosed", opts?: { version?: number; printBefore?: PrintContent | null }): Promise<{ version: number }>` — `opts.version` が無ければ `settlement_units` を `FOR UPDATE` で取り、今の version + 1 にする（伝票から呼ぶとき。期待の版を持たない）。有効な充当（`cash_allocations` の取消でないもの）・相殺（`offsets` の取消でないもの、請求側・支払側のどちらか）・繰越（`carryovers` の取消でないもの、元か先）があれば `cashLockedMessage(side)` の rule_violation。`readCloseSources` → `closeSettlement` → 締めた金額と状態の列を書く → 交付は `deliveryAfterClose(今, { reclosedByDocument: change === "reclosed", printChanged: change === "updated" && printContentChanged(opts.printBefore ?? null, 今の PrintContent), resetsDelivery })` → `buildVersionContent` → `appendVersion(tx, "settlementUnit", …)`
  - `readCloseSources(tx, unitId): Promise<{ unit: typeof settlementUnits.$inferSelect; documents: SourceDocument[]; adjustments: AdjustmentLine[]; taxCategories: TaxCategoryRates[]; roundingRules: RoundingRuleRow[] }>`（伝票は `settlement_unit_id = unitId`、支払は種別が仕入だけ、明細は line_no 順）
  - `saveSettlementUnit(userId: string, input: SaveSettlementUnitInput の出力, db?): Promise<{ id: string; unitNumber: string; version: number }>`
  - `voidSettlementUnit(userId, input: { id; version }, db?): Promise<void>`
  - `setDeliveryStatus(userId, input: { id; version; to }, db?): Promise<{ version: number }>`
  - `type SettlementFormData = { side: Side; unit: null | { id; version; unitNumber; partnerId; name; issueDate; transferDueDate; sealChoice; memo; internalMemo; deliveryStatus; cashProgress; needsSettlement; hasBeenFullySettled; allocatedTotal: number; statusResetWarning: boolean; printLayout: PrintLayout; adjustments: AdjustmentLine[] }; partners: { id: string; name: string }[]; documents: SourceDocument[]; adjustmentItems: { specId: string; categoryName: string; label: string; unitName: string }[]; taxCategories: TaxCategoryRates[]; taxOptions: { id: string; name: string }[]; roundingRules: RoundingRuleRow[] }`
  - `getSettlementForm(side: Side, id: string | null, db?): Promise<SettlementFormData | null>`（side が違う・取り消した請求／支払は null。取引先の候補は自組織を除く得意先／仕入先、登録の新しい順 → 名前（WinUI `LoadPartners` と同じく停止中も除かない）。調整の品目は「調整項目として利用する」区分の停止していない品目、区分の並び → 品目名、`label` は `itemSpecLabel`）
  - `listSettlementCandidates(input: { side: Side; partnerId: string; unitId: string | null }, db?): Promise<SourceDocument[]>`（取り消していない伝票で、未所属か `unitId` のもの。請求は得意先が一致する販売、支払は種別が仕入で伝票の仕入先か明細のどれかの仕入先が一致するもの。日付の降順 → 番号の降順）
  - `readStatusResetWarning(db: Db, unitId: string | null): Promise<boolean>`（`needsStatusResetWarning` に今の列と入出金・相殺の有無を渡す）
  - `index.ts` から上のユースケース・読み取り・型と、Task 1・2 の画面が使う rules（zod・文言・`closeSettlement`・見せ方）を出す
  - `src/testing/settlement-fixtures.ts`: `settlementForm(o: { side; partnerId; documentIds?; issueDate?; …; id?; version? })`

- [ ] **Step 1: 落ちる結合テストを書く**（`withRollback`。種は `purchase-fixtures`・`sales-fixtures`、日付は他のテストと重ならない 2093 年）
  - `save-settlement-unit.int.test.ts`:
    - 作成: 仕入 2 件（外税 1000・2000、標準 10%、支払切捨）で支払を作る → `unitNumber` が `PAY-209301-001`、`documents_total 3000`・`tax_total 300`・`clearing_amount 3300`・`target_amount 3300`・`difference 3300`・`cash_progress "unpaid"`、版 1 行（`change "created"`、`snapshot.amounts.clearingAmount 3300`・`documents.length 2`）、仕入 2 件の `settlement_unit_id` が付き、仕入の version と版の数は変わらない
    - 請求の作成: 販売で `INV-209301-001`、振込期日が入る
    - 対象取引の追加・除外: 1 件外して保存 → 外した仕入の `settlement_unit_id` が null、`clearing_amount 1100`、版 2（`updated`）、仕入の version は変わらない
    - 調整行: 1.5 × -300（外税・標準）を足す → `adjustments_total -450`、行は `sign "subtract"`・`amount 450`・`quantity "1.5"`・`unit_price "-300"`、`name` は品目名
    - 番号の付け直し: 発行日を翌月にして `renumberConfirmed: false` → `"番号の付け直しの確認が要ります"` で何も書かない、true → `PAY-209302-001`。同じ月の中で日を変えると番号はそのまま（`Settlement_is_renumbered_when_issue_month_changes`・`Settlement_upsert_assigns_number_when_empty` の移し先）
    - 交付済の請求で memo を変えて保存 → `delivery_status "needs_redelivery"`。内部メモだけ → `delivered` のまま（`Print_memo_change_marks_needs_redelivery` の結合の確かめ）
    - 版の食い違い: version 1 のまま 2 回目を保存 → `CONFLICT_MESSAGE`。`closeSettlementUnit(tx, id, "reclosed")`（伝票からの締め直しの代わり）の後に、締め直す前の version で保存 → `CONFLICT_MESSAGE`（Review Focus 2）
    - 交付の切替と削除の版: 端数処理の世代を足してから交付済にしても、その版の `taxBuckets`・`amounts` は 1 つ前の版と同じで、`header.deliveryStatus` だけ違う
    - 入れられない伝票（Review Focus 3）: 支払に販売の ID、請求に仕入の ID、収穫、取り消した仕入、別の取引先の仕入、別の支払に入った仕入 → どれも `SELECTION_CHANGED_MESSAGE` で、伝票の所属も請求／支払も変わらない
    - 明細の仕入先だけが一致する仕入は入る（`QueryPurchasesAssignableToPartner_includes_line_partner` の移し先）
    - 有効な充当がある支払（`cash_entries`・`cash_allocations` を直接入れる）の保存 → `"入出金・相殺・繰越のある支払は、まだ直せません。"`
    - 削除: `voided_at` が入り、版（`voided`）、仕入 2 件の `settlement_unit_id` が null。古い版で → conflict。削除した支払は `getSettlementForm` で null
    - 交付の切替: 未交付→交付済で version が 1 上がり版（`updated`、`snapshot.header.deliveryStatus "delivered"`）。未確定の仕入を持つ支払を交付済に → `"所属の仕入に清算重量未確定の明細があるため、交付できません。"`。再交付必要→未交付 → `CANNOT_UNINVOICE`
  - `close-settlement-unit.int.test.ts`:
    - 期待の版なしで呼ぶと version が +1 され版（`reclosed`）、交付済なら再交付必要（金額が変わらなくても）
    - 状態の列: 取引の無い支払を作ると `cash_progress "paid"`・`has_been_fully_settled true`。その後に仕入を足して保存 → `needs_settlement true`（Review Focus 5 の結合の確かめ）
    - 端数処理の世代を足しても、締め直すまで `tax_total` と最新の版の `taxBuckets` は変わらない。締め直すと変わる（`Print_assembler_keeps_snapshot_tax_when_rounding_master_changes` の後半）
  - `settlement-forms.int.test.ts`: 候補は未所属かこの請求／支払の伝票だけ・取り消しと収穫は出ない・日付の降順。請求の候補は得意先の販売（`SettlementDocumentLookup` の請求側の経路を足す）。`getSettlementForm` の `documents` が今の所属で、明細の `quantity` が未確定なら null。取引先の候補が自組織を含まない。`readStatusResetWarning` は交付済の請求で true、未交付・未決済の請求で false、null で false
  - `settlement-unit.concurrency.int.test.ts`（`src/features/sales/server/allocation-fix.concurrency.int.test.ts` の作り: 種はコミット、2 つの接続、最後に版のトリガーを止めて消す。日付は他のテストが使わない 2097 年にし、後片付けで `number_sequences` の 2097 年の行も消す。コミットした採番が残ると他のテストの `-001` が崩れるため）: 同じ仕入を 2 つの支払の作成で同時に入れる → 片方は成功、もう片方は `SELECTION_CHANGED_MESSAGE`、仕入の所属は 1 つ
- [ ] **Step 2: 走らせて落ちるのを見る** — `pnpm test:integration src/features/settlements`（FAIL）
- [ ] **Step 3: 実装する**。`saveSettlementUnit` の順:
  1. 伝票の表（請求は `sales_documents`、支払は `purchase_documents`）を、今の所属 ∪ 入力の `documentIds` で `FOR UPDATE`（ID 昇順）
  2. 既存なら `bumpVersion(tx, settlementUnits, id, version)` し、行を読み直して side と取り消しを確かめる（違えば `notFound`）。ロックの後で今の所属を読み直し、1 で取った今の所属と違えば `conflict()`（spec §6.8）。`printBefore = readPrintContent(tx, id)`
  3. 入れる伝票を確かめる（取り消していない・未所属かこの請求／支払・取引先が合う（支払は明細の仕入先も可）・支払は種別が仕入・表が side と合う＝行が見つかる）。1 つでも外れたら `SELECTION_CHANGED_MESSAGE`
  4. 取引先は `getSettlementForm` の候補と同じ条件。調整の品目は調整の区分の規格だけ（他は `notFound`）。税率区分は存在するもの
  5. 番号: 新規か `needsRenumber(今の番号, issueDate)` なら（既存で `renumberConfirmed` でなければ `"番号の付け直しの確認が要ります"`）`allocateSequence(tx, side === "receivable" ? "invoice" : "payment", periodOf(issueDate))` → `formatUnitNumber`
  6. header を書く（新規は insert）。調整行は消して入れ直す（`line_no` 1 から、`adjustmentAmount` は発行日の端数処理、`unit_name` は品目の単位）。外した伝票の `settlement_unit_id` を null、足した伝票に id。`print_layout` を `pruneLayout`
  7. `closeSettlementUnit(tx, id, 新規 ? "created" : "updated", { version, printBefore })`

  `voidSettlementUnit`: 所属の伝票を `FOR UPDATE`（ID 昇順）→ `bumpVersion` → 充当・相殺・繰越の確かめ → 伝票の `settlement_unit_id` を null・`voided_at = now()` → `appendVersion(…, "voided", …)`。`setDeliveryStatus`: `bumpVersion` → `canTransition` でなければ `CANNOT_UNINVOICE` → 交付済にするとき支払で未確定なら `PAYABLE_WEIGHT_BLOCKED.fact` → 列を書いて版（`updated`）。どちらも締め直さず締めた金額の列を書かない。版の中身は**最新の版の snapshot を写し、`header` だけ今の行で差し替える**（計算し直すと、端数処理の世代が変わった後の交付の切替で版の税が変わってしまう）
  - 状態だけの書き戻し（version を上げない。spec §8 の最後の項目）は、清算 1 には呼ぶ所が無い（状態は締め直しの中で一緒に書く）ので作らず、清算 3 の入出金の関数と一緒に作ってテストする（呼ばれないコードを先に置かない）
- [ ] **Step 4: 通るのを見る** — 同じコマンドで PASS
- [ ] **Step 5: 台帳を更新する**（DocumentNumbering 2・SettlementQuery 2・SettlementDocumentLookup 1・SettlementBalance の `cascade_records_touched_settlement_unit`（Task 4 の結合へ）の移し先）
- [ ] **Step 6: コミット** — `git add src/features/settlements src/testing/settlement-fixtures.ts src/legacy-port docs/superpowers/plans/2026-12-04-domain-port-test-ledger.md && git commit -m "feat: 請求／支払の締め直し・保存・削除・交付と詳細の読み取り"`

レビュー: `harness:harness-reviewer` と `winui-parity-reviewer`（締めた金額・状態・交付の遷移）。

### Task 4: 仕入・販売の改訂で締め直す（「直せません」を外す）

**Files:**
- Modify: `src/features/purchases/server/save-purchase.ts`（`lockEditablePurchase` は `settlementUnitId` を返し、支払に入っていても拒まない。`savePurchase(userId, input, db = getDb(), opts: { reclose?: boolean } = {})` の最後に締め直し）、`delete-purchase.ts`、`split-purchase-line.ts`（`savePurchase(userId, save, tx, { reclose: false })`）、`purchase-forms.ts`（`PurchaseFormDocument.statusResetWarning: boolean`）
- Modify: `src/features/purchases/rules/purchase-input.ts`（`settledMessage` を消す）、`src/features/purchases/components/purchase-form.tsx`、`src/features/purchases/components/supplier-flow.tsx`
- Modify: `src/features/sales/server/save-sales.ts`（`lockEditableSales` も同じ）、`delete-sales.ts`、`set-shipping.ts`、`sales-forms.ts`（`statusResetWarning`）
- Modify: `src/features/sales/rules/sales-input.ts`（`invoicedMessage` を消す）、`src/features/sales/components/sales-form.tsx`、`src/features/sales/components/sales-list.tsx`（出荷の選択の `disabled={r.invoiced}` 2 か所を外す）
- Modify: `src/app/(app)/purchases/[categoryId]/[id]/page.tsx`、`src/app/(app)/sales/[id]/page.tsx`（要精算の文言を渡す。下の注）
- 注（F11）: 仕入・販売の画面部品は client で、`@/features/settlements` の入口は server-only のユースケースも束ねるので import しない。文言はページ（server）が `statusResetWarningCopy(side)` を呼んで `statusResetCopy: { fact; caption; prompt } | null` を props で渡す（`doc.statusResetWarning` が false なら null）
- Test: `src/features/purchases/server/save-purchase.int.test.ts`・`delete-purchase.int.test.ts`・`settle-purchase-line.int.test.ts`・`split-purchase-line.int.test.ts`・`fix-purchase-line.int.test.ts`、`src/features/sales/server/sales-lifecycle.int.test.ts`（今の「直せません」の期待を締め直しの期待に書き換える）

**Interfaces:**
- Consumes: Task 3 の `closeSettlementUnit`・`readStatusResetWarning`・`saveSettlementUnit`・`settlementForm`、Task 1 の `cashLockedMessage`・`statusResetWarningCopy`（server とページから `@/features/settlements` で）
- Produces: `savePurchase(…, opts?: { reclose?: boolean })`（既定は締め直す）。`PurchaseFormDocument`・`SalesFormData["document"]` に `statusResetWarning: boolean`。`PurchaseForm`・`SalesForm` の props に `statusResetCopy: { fact: string; caption: string; prompt: string } | null`

- [ ] **Step 1: 落ちる結合テストを書く**（請求／支払は `saveSettlementUnit` で作る）
  - 仕入の保存: 支払に入った仕入の単価を 1000 → 1200 → 保存が通り、支払の `clearing_amount` が 1100 → 1320、支払の version +1 と版（`reclosed`）、交付済だったら `needs_redelivery`（`cascade_records_touched_settlement_unit` の移し先）
  - 清算重量の入力（`settlePurchaseLine`）: 未確定の仕入を持つ支払で数量 40・単価 80 → 支払の `amountUnconfirmed` が解け `documents_total 3200`、版（`reclosed`）
  - 仕入の削除: 支払に入った仕入を削除 → 仕入の `settlement_unit_id` null、支払の `clearing_amount` が残りの分に、版（`reclosed`）
  - 振り分け: 支払に入った仕入の明細を振り分け → 通り、支払の version と版の数・交付ステータスは変わらない（自走の仮決定。振り分けは未確定の明細だけが対象で、残りも未確定のままなので支払は「未確定」のまま。次の清算重量の入力で締め直る）。請求に入った販売の紐づけを移しても請求は変わらない（今のテストのまま）
  - 確定: 支払に入った仕入の明細の確定・確定の取り消しは今のまま `FIX_PAID_MESSAGE` で拒み、支払は変わらない
  - 販売の保存・削除・出荷の切替: 請求に入った販売で、それぞれ請求の `clearing_amount`（保存・削除）と版（`reclosed`）が変わり、交付済なら再交付必要（出荷の切替は金額が同じでも再交付必要）
  - 伝票の取引先を変えて保存しても、所属は外れない
  - 充当のある請求に入った販売の保存（Review Focus 1）→ `"入出金・相殺・繰越のある請求は、まだ直せません。"` で、販売の version も請求も変わらない
  - `getPurchaseForm` の `statusResetWarning` は、交付済でも未決済の支払なら false、決済済み（取引 0 円）の支払なら true（支払は交付を見ない）。`getSalesForm` は交付済の請求で true
- [ ] **Step 2: 走らせて落ちるのを見る** — `pnpm test:integration src/features/purchases src/features/sales`（FAIL）
- [ ] **Step 3: server を直す**。保存は伝票の版を書いた後に `if (unitId && opts.reclose !== false) await closeSettlementUnit(tx, unitId, "reclosed")`（仕入は種別が仕入のときだけ。収穫は所属を持たない）。削除は `voided_at` と同時に `settlement_unit_id = null` を書き、伝票の版を足してから元の `unitId` を締め直す。出荷の切替も版の後に締め直す
- [ ] **Step 4: 画面を直す**
  - 仕入・販売の詳細: 読むだけは取り消し済みのときだけ。`statusResetCopy` があれば、保存の前に要精算の確認（題「要精算の確認」、仕入は支払・出金、販売は請求・入金）を出し、［続行して保存］で今の番号の付け直し → 保存の確認へ進む（WinUI PurchaseDetailPage の順）。削除の確認の caption は「一覧に表示されなくなります。」の後ろに要精算の caption を続ける（別のダイアログにしない。WinUI と同じ）
  - `supplier-flow.tsx`: 支払済みの行にも、確定していなければ清算重量の入力のボタンを出す（「支払済み」のバッジは残す）。`canSplit` の `!r.paid` は残す（振り分けは WinUI に無い Web の機能で、支払の画面からは外さない理由が無い）
  - `sales-list.tsx`: 出荷の選択を請求に入っていても押せるようにする（今の出荷の確認はそのまま。要精算の確認は出さない。spec §6.5 の自走の仮決定）
- [ ] **Step 5: 通るのを見る** — `pnpm test:integration src/features/purchases src/features/sales` が PASS。`pnpm exec opennextjs-cloudflare build && pnpm exec playwright test e2e/purchases.spec.ts e2e/sales.spec.ts e2e/supplier-flow.spec.ts` が PASS
- [ ] **Step 6: コミット** — `git add src/features/purchases src/features/sales && git commit -m "feat: 請求／支払に入った仕入・販売を直すと締め直す"`

レビュー: `harness:harness-reviewer` と `winui-parity-reviewer`（締め直しの金額・交付・要精算の確認の出る条件）。

### Task 5: 請求一覧・支払一覧とナビ

**Files:**
- Create: `src/features/settlements/rules/settlement-list.ts`、`settlement-list.test.ts`
- Create: `src/features/settlements/server/settlement-list.ts`、`settlement-list.int.test.ts`
- Create: `src/features/settlements/components/settlement-list.tsx`、`settlement-list-filter.tsx`、`delivery-badge-menu.tsx`
- Create: `src/app/(app)/settlement-actions.ts`、`src/app/(app)/invoices/page.tsx`、`src/app/(app)/payments/page.tsx`
- Modify: `src/app/(app)/nav-items.ts`（親「お金」、子「請求」`/invoices`・「支払」`/payments`。仕入・販売・在庫の後、設定の前）、`src/components/nav-main.tsx`（`ICONS` に `money`）、`src/features/settlements/index.ts`

**Interfaces:**
- Consumes: Task 1・2 の文言・`cashDisplayLabel`・`listAmountText`・`DELIVERY_LABEL`・`canTransition`、Task 3 の `setDeliveryStatus`、`parsePeriod`・`parseKeyword`・`parsePage`・`periodPreset`・`summaryText`・`escapeLike`（`core/list-query`）、仕入・販売の一覧の絞り込みの部品の作り
- Produces:
  - `type SettlementListFilter = { from: DateOnly; to: DateOnly; partnerId: string | null; status: "open" | "paid" | "needs_settlement" | "undelivered" | "delivered" | "needs_redelivery" | null; q: string; page: number }`、`parseSettlementListFilter(query: Query, today: DateOnly): SettlementListFilter`、`toSettlementListQuery(f, today): string`（既定は当月、URL のキー `from`・`to`・`partner`・`status`・`q`・`page`）、`STATUS_OPTIONS`（すべて／未決済／決済済み／要精算／未交付／交付済／再交付必要）
  - `type SettlementListRow = { id; version; unitNumber; issueDate; name; partnerName; memo: string | null; targetAmount: number; difference: number; amountUnconfirmed: boolean; deliveryStatus: DeliveryStatus; needsSettlement: boolean }`
  - `listSettlementUnits(side: Side, f: SettlementListFilter, db?): Promise<{ rows: SettlementListRow[]; hasNext: boolean }>`（取り消していないもの、発行日の降順 → 番号の降順、50 件。未確定 = 支払で所属の仕入に `quantity IS NULL` の明細がある。状態: 未決済 = 未確定か差額 ≠ 0、決済済み = 未確定でなく差額 = 0、要精算 = `needs_settlement`、交付は列。キーワードは番号・名称・取引先名・メモ・内部メモの部分一致）
  - `getSettlementSummary(side: Side, today: DateOnly, db?): Promise<{ month: ListSummary; prevMonth: ListSummary; open: ListSummary }>`（当月・前月 = 発行日がその月、未決済 = `cash_progress <> 'paid'`。金額は未確定でない `target_amount` の和を `taxExcluded` に、未確定は `unconfirmedCount`。絞り込みと独立）
  - `listSettlementPartners(side, db?)`（絞り込みの候補。自組織を除く得意先／仕入先、登録の新しい順 → 名前）
  - Server Action（`settlement-actions.ts`）: `setDeliveryStatusAction(input)`（`requireUser` → `handleAction(SetDeliveryStatusInput)` → `refreshOnOk`）。Task 6 で保存・削除・候補の Action を足す

- [ ] **Step 1: 落ちるテストを書く**
  - `settlement-list.test.ts`: 空の query → 当月の 1 日〜末日・status null・page 1。`status=open` を読める、知らない値は null。既定の条件は `toSettlementListQuery` で空文字列
  - `settlement-list.int.test.ts`: 4 件の支払（2093-03 に 3 件 = 外税 3000 の仕入入り・未確定の仕入入り・取引なし（0 円）、2093-02 に 1 件）→ 当月の条件で 3 件・発行日の降順、未確定の行は `amountUnconfirmed true`。`status=paid` で取引なしの支払だけ、`open` で残りの 2 件、`needs_redelivery` で交付ステータスの一致。取消した支払は出ない。キーワードで内部メモに一致。サマリ（今日 2093-03-20）: `summaryText(month)` = `"3 件 / 外税 3,300 円（うち未確定 1 件）"`、`summaryText(open)` は取引なしの支払（`paid`）を含まない、`prevMonth.count 1`
- [ ] **Step 2: 走らせて落ちるのを見る** — `pnpm test:unit src/features/settlements/rules/settlement-list.test.ts && pnpm test:integration src/features/settlements/server/settlement-list.int.test.ts`（FAIL）
- [ ] **Step 3: 実装する**。画面は WinUI List と仕入・販売の一覧の作りに合わせる: 題「請求一覧」「支払一覧」、右上［新規］（`/invoices/new`）。サマリのカード 2 つ（「当月請求」／「当月支払」に `summaryText(month)` と前月比 `{件数の差の絶対値} 件`・`{金額の差の絶対値:N0} 円`（増は上向き・減は下向き、0 は灰色）、「未決済」に `summaryText(open)`）。絞り込みのカード（初期は畳む）: 「発行日（開始）」「発行日（終了）」「得意先」／「仕入先」「決済ステータス」「キーワード」（placeholder `番号・名称・得意先・メモ`／`番号・名称・仕入先・メモ`）、題の右に期間の Chip（当月／先月／先々月）、［条件をクリア］［条件を適用］。列: 請求番号／支払番号・発行日（`yyyy/MM/dd`）・名称・得意先／仕入先・請求額／支払額（`listAmountText`）・交付ステータス（バッジを押すとメニュー: 未交付・交付済は遷移できるときだけ押せ、再交付必要は押せない。今の値に印。押すと交付の切替の確認 → 交付済で未確定の支払なら確認の前に「清算重量未確定」の知らせ）・決済ステータス（`cashDisplayLabel`）・操作［編集］。行にメモがあれば title。空は「該当する項目はありません」。スマホの出し方は販売の一覧に合わせる。ページは `requireUser` → 条件を読み → `listSettlementUnits`・`getSettlementSummary`・`listSettlementPartners`
- [ ] **Step 4: 通るのを見る** — Step 2 のコマンドが PASS。`pnpm dev` で `/invoices`・`/payments` を Playwright で開き、絞り込み・ページ送り・交付のメニューを動かして確かめる
- [ ] **Step 5: コミット** — `git add src/features/settlements src/app/(app)/settlement-actions.ts src/app/(app)/invoices src/app/(app)/payments src/app/(app)/nav-items.ts src/components/nav-main.tsx && git commit -m "feat: 請求一覧・支払一覧とナビのお金"`

レビュー: `harness:harness-reviewer` と `winui-parity-reviewer`（一覧の金額・決済ステータス・サマリ）。

### Task 6: 請求／支払の詳細（対象取引の選択・調整項目・サマリ・削除・交付）

**Files:**
- Create: `src/features/settlements/components/settlement-form.tsx`、`document-picker-dialog.tsx`、`adjustment-lines.tsx`、`settlement-summary.tsx`
- Create: `src/app/(app)/invoices/new/page.tsx`、`invoices/[id]/page.tsx`、`payments/new/page.tsx`、`payments/[id]/page.tsx`
- Modify: `src/app/(app)/settlement-actions.ts`、`src/features/settlements/index.ts`

**Interfaces:**
- Consumes: Task 1〜3 のもの（`SaveSettlementUnitInput`・`firstSaveIssue`・`closeSettlement`・`adjustmentAmount`・`needsRenumber`・`sortDocuments`・`documentLineRow`・`pickerDocumentText`・`pickerTotalText`・`summaryLines`・`taxRateText`・文言、`getSettlementForm`・`listSettlementCandidates`・`saveSettlementUnit`・`voidSettlementUnit`）、`ConfirmDialog`・`BusyOverlay`・`Field`・`FormMessage`、masters の `EditPresence`（`targetType: "settlement_unit"`）
- Produces: Server Action `saveSettlementUnitAction`・`deleteSettlementUnitAction`・`listSettlementCandidatesAction`（読むだけ）。`RENUMBER_REQUIRED_MESSAGE` が返ったら番号の付け直しの確認を出して `renumberConfirmed: true` で送り直す（仕入の画面と同じ作り）

- [ ] **Step 1: 画面を書く**（E2E は Task 7。ここは Playwright で手で動かして確かめる）
  - 題「請求 新規」／「請求詳細」（支払も同じ形）。右に［交付済にする］／［未交付に戻す］（交付済のときだけ「未交付に戻す」。新規では出さない）・［キャンセル］・［保存］
  - 基本情報 1 行目: 請求番号／支払番号（入力不可。新規は placeholder「保存後採番」）・得意先＊／仕入先＊・名称＊・発行日＊・振込期日＊（請求だけ）。2 行目: 印鑑（丸印／角印／なし）・メモ・内部メモ。新規の既定は `newSettlementDefaults(today)` と取引先 = 候補の先頭。取引先を変えたら選んだ対象取引を空にする
  - 対象取引のカード: 題「対象取引」、右に［選択］。表の列は 販売番号／仕入番号・日付・仕入先（請求だけ）・品目・数量・単価・税率・金額。行は `sortDocuments` の順に各伝票の明細を line_no 順で `documentLineRow`。空は「対象取引がありません。」
  - 対象取引の選択のダイアログ: 取引先が無ければ「入力不足」の知らせ。`listSettlementCandidatesAction` で読み、伝票ごとにチェック・番号・`pickerDocumentText`・明細の表（列は対象取引の表から番号・日付を除いたもの）、下に `pickerTotalText`。候補が無ければ空の文言で［反映］を押せない。［反映］で選んだ伝票を対象取引にする（今の選択は読み込み時にチェック済み）。幅 768px 未満は画面いっぱいにし、各伝票の明細は畳んで押すと開く、［反映］は下に固定
  - 調整項目のカード: 題「調整項目」、右端［追加］。列 区分・品目・数量・単価・単価税区分（既定 外税）・税率（既定 軽減税率。表示は `taxRateText` に今日の率。§6.11）・金額（`adjustmentAmount(数量, 単価, resolveRoundingMethod(roundingRules, side, 発行日))` の符号つき `N0` を入力中に）・操作（削除）。区分の選択は `adjustmentItems` の区分名、品目はその区分の `label`。品目を選んでいない行は保存の入力に入れず黙って落とす（WinUI `IsCompleteLine`。「品目は必須」の誤りは作らない）。空は「調整項目は任意です（0件可）」
  - サマリ（右下に浮かせ、閉じた見出しは 請求額／支払額 と 残額 の `summaryYen`）: 開くと 交付と決済のバッジ（支払で未確定なら「清算重量未確定」）・請求番号／支払番号・小計（＋率の行）・消費税（＋率の行）・合計（`summaryLines`）。値は入力のたびに `closeSettlement({ side, issueDate, roundingRules, taxCategories, documents: 選んだ伝票, adjustments: 入力の行（`adjustmentAmount`）, allocations: [], offsets: [], carryovers: [], hasBeenFullySettled: unit?.hasBeenFullySettled ?? false })`
  - 保存: `firstSaveIssue` があればその題で知らせる → 既存で番号の年月がずれていれば番号の付け直しの確認 → 既存で `unit.statusResetWarning` なら要精算の確認（これが保存の確認の代わり）、無ければ保存の確認 → `BusyOverlay` で保存 → 新規は詳細へ移る。誤りは `toFormErrors` → `FormMessage`
  - ［キャンセル］はキャンセルの確認 → 一覧（条件は `?list=` で持ち回る。販売の詳細と同じ）
  - 削除: 左下（カードの外）に「この{請求|支払}を削除」、新規では出さない。削除の確認（要精算なら caption を足す）→ 一覧へ
  - 交付の切替: Task 5 と同じ確認と知らせ
  - ページ: `requireUser` → id を検証 → `getSettlementForm(side, id)` が null なら `notFound()`。`key={`${id}:${version}`}`。`EditPresence` を付ける
- [ ] **Step 2: 確かめる** — `pnpm dev` で請求と支払を 1 件ずつ作って直し、幅 390px で選択のダイアログを開いて確かめる。`node scripts/verify.mjs` が PASS
- [ ] **Step 3: コミット** — `git add src/features/settlements src/app/(app)/settlement-actions.ts src/app/(app)/invoices src/app/(app)/payments && git commit -m "feat: 請求／支払の詳細と対象取引の選択"`

レビュー: `harness:harness-reviewer` と `winui-parity-reviewer`（入力中のサマリ・調整行の金額・表示の書式）。

### Task 7: 主要フローの E2E と後片付け

**Files:**
- Create: `e2e/settlements.spec.ts`
- Modify: `e2e/global-teardown.ts`（E2E の取引先の請求／支払を消す: 伝票を消した後・取引先を消す前に、`settlement_unit_versions` を `guard_append_only` を外して消し、`settlement_units`（調整行は連鎖）を消す。伝票の `settlement_unit_id` が指すので、先に伝票を消す今の順のまま後ろに足す）

**Interfaces:**
- Consumes: Task 4〜6 の画面。`e2e/sales.spec.ts` の取引先・区分・品目の種まきの作り、`log-in.ts`

- [ ] **Step 1: 落ちる E2E を書く**（名前は `E2E` で始める。番号は正規表現で確かめる）
  - 支払: 仕入を 2 件（外税 1,000 円・2,000 円、標準税率）入れる → `/payments/new` → 仕入先を選ぶ → ［選択］→ 2 件にチェック → 「合計  外税 3,000 円」→［反映］→ 名称を入れて［保存］→ 保存の確認［保存］→ 番号が `/^PAY-\d{6}-\d{3}$/`、サマリを開いて 小計 `3,000 円`・消費税 `300 円`・合計 `3,300 円` → ［交付済にする］→ 確認［交付済にする］→ バッジ「交付済」 → 仕入の詳細で単価を直して保存（要精算の確認は出ない＝支払は交付を見ない）→ 支払を開き直すと合計が変わり、バッジ「再交付必要」 → 「この支払を削除」→ 削除の確認（約 3 秒待って）［削除する］→ 一覧に出ない → 仕入の詳細が「未算入」
  - 請求: 販売を 1 件入れる → `/invoices/new` で作る（振込期日は既定の今日）→ `INV-` の番号 → 交付済にする → 販売の詳細で数量を直して保存しようとすると「要精算の確認」→［続行して保存］→ 保存の確認 → 請求が「再交付必要」
  - スマホの幅（390px）: 支払の新規で［選択］→ ダイアログが画面いっぱいで、伝票の明細は畳まれ、押すと開く。［反映］が見えていて押せる
  - 一覧: `/payments` で当月の条件に作った支払が出て、交付のバッジのメニューで「再交付必要」が押せない
- [ ] **Step 2: 走らせて落ちるのを見る** — `pnpm exec opennextjs-cloudflare build && pnpm exec playwright test e2e/settlements.spec.ts`（Task 4〜6 が済んでいれば、落ちるのは文言・セレクタの食い違いだけのはず。その場合は画面を spec の文言に合わせて直す）
- [ ] **Step 3: 通るのを見る** — 同じコマンドで PASS。主要フロー `pnpm exec playwright test e2e/purchases.spec.ts e2e/sales.spec.ts e2e/supplier-flow.spec.ts e2e/inventory.spec.ts` も PASS。後片付けの後に開発用 DB に `E2E` の取引先の請求／支払が残っていない
- [ ] **Step 4: findings に載せる** — `docs/findings.md` の F-047 の行に、下の「自走で決めた細部」を 1 行ずつ足す（依頼者に聞くもの。編集中の離脱の確認は画面をまたぐ未決として別の行に）
- [ ] **Step 5: `node scripts/verify.mjs` を通す**
- [ ] **Step 6: コミット** — `git add e2e/settlements.spec.ts e2e/global-teardown.ts docs/findings.md && git commit -m "test: 請求／支払の主要フローの E2E"`

レビュー: `harness:harness-reviewer`（spec §8 の E2E を全部通しているか）。

---

## 自走で決めた細部（spec に書いていないもの。終わったら `docs/findings.md` の F-047 に添える）

- 振り分けは spec どおり締め直さない。支払に入った仕入でも通す（`lockEditablePurchase` が拒まなくなるため）。振り分けられるのは清算重量が未確定の明細だけで、残りも未確定のままなので、支払は「未確定」のまま・交付済にできず、次の清算重量の入力で締め直る。それまで締めた金額の列と最新の版の `lines` は振り分け前のまま（画面には「未確定」と出るので見えない）。支払の画面（supplier-flow）の `canSplit` の `!r.paid` は残す
- 状態だけの書き戻し（version を上げない）のテスト（spec §8）は清算 3 に回す。清算 1 には状態だけを書く処理が無い
- 交付の切替・削除の版の中身は最新の版の写しに header を差し替えたもの（締め直さない）
- 請求／支払の取引先の候補は WinUI どおり停止中の取引先も除かない
- 対象取引の表の行の順は 日付 → 番号 → line_no（WinUI は読み込みの順で決まっていない）。凍結の中身の `taxBuckets` は率の降順 → 名前（WinUI の印刷と同じ）
- 一覧のサマリの文字列は WinUI の `ForCountAmountSummary` と同じく `N 件 / 外税 N 円（うち未確定 N 件）`（spec の `N 件 / N 円` は略記）。`core/list-query` の `summaryText` を使う
- 一覧の交付のメニューにも確認を出す（spec §6.4。WinUI の一覧は確認なし）
- 対象取引の選択の伝票の行は WinUI の画面に出ている `{日付}  ·  合計 {金額}`（spec の `yyyy/MM/dd / 金額` は使われていない DetailText）。空の対象取引は spec の「対象取引がありません。」（WinUI のコードは「「選択」から選んでください。」を続ける）
- 編集中の離脱の確認（`UiCopy.LeaveEdit`）は作らない。Web の詳細画面はどれも持っていない（仕入・販売も）ので、画面をまたぐ作りとして findings に載せる
- 「入出金・相殺・繰越のある{請求|支払}は、まだ直せません。」（請求でも支払でも「入出金」。コントローラーの判断）
- `printContentChanged` は対象取引を集合で、調整行を中身で比べる（WinUI は並びと id。Web は保存で調整行を入れ直すため）
