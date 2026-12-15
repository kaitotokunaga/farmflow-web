# 清算 3a（入出金と充当） Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 請求／支払の詳細と一覧から入金／出金を登録して対象額まで充当し、余りを未充当にする。未充当は次の請求／支払に充当でき、入出金のある請求／支払も伝票の改訂・保存・削除ができる（超過は外して未充当に、入金済の後の増額は要精算）。画面に出る請求額・残額・決済ステータス・要精算・未充当は WinUI 版と同じ。

**Architecture:** 状態の導き方・2 回の計算（超過外し）・FIFO・文言は `rules/cash.ts` の純関数。server は `server/cash-state.ts` の `settleUnitCash`（充当を読み、2 回の計算で外す充当を取り消し・残す行を足し、状態の列を書く）を、締め直し（`closeSettlementUnit`）と状態だけの書き戻し（`writeSettlementState`）が共有する。状態だけの書き戻しは version を上げず版も足さない。登録（`postCash`）と充当（`applyPartnerBalance`）は 1 トランザクションで、請求／支払 → 入金の行の順にロックする。過入金の知らせは、型と文言を `core/overpay.ts`、ダイアログを `components/form/overpay-notice.tsx` に置き、settlements・仕入・販売の画面が使う。

**Tech Stack:** Next.js 16 App Router、Drizzle（postgres.js）、zod、Vitest（unit / integration）、Playwright、shadcn/ui、sonner。

**Spec:** `docs/superpowers/specs/2026-12-15-settlements-cash-design.md`（3a の範囲 = §9 の表の 1 行目。§9.1 は本文より優先）。前提は ADR 022・023、F-051・F-059。WinUI の作りは設計の冒頭の表の略号（SBS・Detail・List・UiCopy・Overpay）。期待値の元は `src/legacy-port/services/settlement-balance-service.test.ts`（BalTests）と `src/legacy-port/store/settlement-query.test.ts`。

## Global Constraints

- 3a に入れないもの: 返金／返還、入出金の修正・取消、取引先一覧・詳細とナビ「取引先」、知らせの［取引先を開く］（3b）。相殺・繰越（清算 4）
- 書く前に `docs/conventions/`（features.md・core.md・app.md・platform.md）を読み、画面を書くタスクは `node_modules/next/dist/docs/` の該当ガイドも読む。スキーマは変えない（設計 §5.6。F9）。サーバー側のデータキャッシュを使わない（F8）
- 入出金・充当の行は追記と取消マークだけ。取消は Task 2 の `CANCEL_MARK`（`platform/tx/cancel-mark.ts`。`cancelled = true`・`cancelled_at = now()`・`cancelled_by` = `runInTransaction` が入れた `app.user_id`。F6）で書く。金額を書き換えない・消さない
- 状態の列 = `allocated_total`・`difference`・`cash_progress`・`needs_settlement`・`has_been_fully_settled`。入出金の書き込みは同じトランザクションでこれを書き、**version を上げず版も足さない**（F-013）。税・清算額は計算し直さず、締めた金額の列（`target_amount`）を使う
- ロックの順: 販売の伝票 → 仕入の伝票 → 仕入の明細 → 請求／支払（ID 昇順、`FOR UPDATE`）→ 入金／出金（`cash_entries`、ID 昇順）。未充当を消費する処理は、使う入金の行をロックしてから未充当を読み直す。超過外しは入金の行をロックしない
- 並びの決め手: 入金日 → 入金の作成時刻 → 充当の作成時刻 → id（§9.1 の 3。超過外しはこの逆順）。全部が同じ行の間の順をテストの期待値にしない
- 未充当は `cash_entry_balances` と同じ式（`views.ts`:187-219）。取引先の未充当は、未リンクの返金があれば `符号つき合計 − 請求充当`、無ければ `未充当の合計`（`partner_activity_summaries` の `balances` と同じ。停止中の取引先も出す）
- 金額・日付・クローズ扱い・未確定の支払・取り消した請求／支払・side の違いはサーバーでも止める（A4）
- 文言（そのまま使う。`{入金|出金}` などは side で選ぶ。定数・関数は Task 1 の `rules/cash.ts` に置く。WinUI の写しの出典は設計 §6.1・§6.2）:
  - 登録: 題「{入金|出金}の登録」、fact「この{請求|支払}に{入金|出金}を登録します。」、caption「入金日は実際に受け取った日です。この請求へ充当します。余った額は未充当入金になります。」／「出金日は実際に払った日です。この支払へ充当します。余った額は未充当出金になります。」、prompt「この内容で登録しますか？」、欄「{入金|出金}日 *」「{入金|出金}額（円）」、［登録］［キャンセル］、処理中「登録しています…」、ボタン［{入金|出金}を登録］
  - 入力の誤り: 負 → 題「登録できません」・「お金を返す操作は、取引先詳細の返金から行ってください。」／「お金を戻してもらう操作は、取引先詳細の返還から行ってください。」。0 → 題「入力不足」・「金額は0より大きい値を入力してください。」。日付 → 題「入力不足」・「{入金|出金}日を入力してください。」／「充当日を入力してください。」。どれも本文の後に改行と「入力を直してから、もう一度操作してください。」
  - クローズ扱い: 題「登録できません」、「{入金済|出金済}のため、追加の{入金|出金}は登録できません。」＋改行＋「金額を変えるときは、取引先詳細から打ち間違いの修正をします。」
  - 未確定の支払: `payableWeightBlocked("出金")`／`payableWeightBlocked("充当")` = 題「清算重量未確定」、fact「所属の仕入に清算重量未確定の明細があるため、{出金|充当}できません。」、caption「仕入詳細で清算重量を入力し、重量を確定してから操作してください。」
  - サーバーの誤り: 題「登録できません」、本文 = 文言 + 改行 + 「内容を確認して、もう一度操作してください。」。文言は「充当日は、入金日／出金日より前にできません。」「未充当の残高を超えて充てることはできません。」「充てる金額は0より大きくしてください。」
  - 充当: 題「未充当{入金|出金}の充当」、fact「未充当{入金|出金} {額:N0} 円を、この{請求|支払}の未{入金|出金}に充てます。」、detail「対象：{番号}／未充当{入金|出金}：{n:N0} 円／まだ{入金|出金}されていない額：{m:N0} 円／充てる額：{額:N0} 円」（／は改行）、caption「いま現金は動きません。すでに受け取っている入金を、この請求に割り当てます。」／「いま現金は動きません。すでに払っている出金を、この支払に割り当てます。」、prompt「この内容で実行しますか？」、欄「充当日 *」、［充当する］［キャンセル］、処理中「充てています…」。充当できない: 題「充当」・「未充当{入金|出金}を充てられる残高、またはまだ{入金|出金}されていない額がありません。」
  - 帯: 要精算「入金済のあとに金額が更新され、追加で受け取る差額が {差額:N0} 円あります。」／「出金済のあとに金額が更新され、追加で支払う差額が {差額:N0} 円あります。」と［精算する］。充当「未充当入金が {n:N0} 円あります。今回の請求へ {m:N0} 円まで充当できます。」／「未決済の支払です。未充当出金が {n:N0} 円あり、今回の支払へ {m:N0} 円まで充当できます。」と［充当する］
  - カード: 題「{入金|出金}情報」、行「未充当{入金|出金}」`{N0} 円` と［充当］、新規「保存後にヘッダの登録ボタンから追加できます。」、空「登録はありません」、入金の行 `yyyy/MM/dd`・`{金額:N0} 円`（取消は後ろに「（取消済）」）・メモ
  - サマリ: 合計の下の線の後に「相殺額」と「{入金|出金}額」（`summaryYen`。未確定でも値を出す。WinUI Detail.xaml.cs:1978-1992）
  - 過入金の知らせ: 題「未充当{入金|出金}」、fact「{入金|出金}が対象額より多いため、余り {n:N0} 円を未充当{入金|出金}にしました。」、detail「今回の余り：{n:N0} 円／現在の未充当{入金|出金}：{m:N0} 円」、caption「未充当入金は、次回の請求への充当や返金に利用できます。」／「未充当出金は、次回の支払への充当や返還に利用できます。」、［閉じる］
  - Web で足す: `cashLockedMessage` を「相殺・繰越のある{請求|支払}は、まだ直せません。」に、取引先を変える保存「入金のある請求は、得意先を変えられません。」／「出金のある支払は、仕入先を変えられません。」
- 日付の表示は `formatDateSlash`、円は `summaryYen`／`formatN0`。語は `cashLabel`・`sideLabel`・`partnerLabel`（`rules/settlement-input`）を使う
- 画面部品は同じ機能の `rules/` を直接 import し、`server/` は `import type` だけ（F12）。`index.ts` には app と他の機能が使うものだけを足す（F11）
- テストの実行は単体 `npx vitest run --project unit <path>`、結合 `npx vitest run --project integration <path>`。結合の日付はロールバックの結合 2098 年、同時の結合 2099 年（どちらも他のテストが使っていない）
- 各タスクのコミットの前に `node scripts/verify.mjs` を通す。コミットはパスを明示し、`(app)` を含むパスは引用符で囲む
- 画面を変えるタスク（4・5）は Playwright で動かして確かめる。金額・清算の結果に触れるタスク（1〜5）のレビューは `harness:harness-reviewer` と `winui-parity-reviewer`

## Review Focus

1. 入金を登録・充当した直後の詳細: 版は上がらないのでページの `key`（`${id}:${version}`）で部品は作り直されない。残額・バッジ・帯・入金情報・未充当・プレビューが props から読み直される（`useState` に入れない）→ Task 4 の Playwright と Task 6 の E2E（再読み込みせずに残額が変わる）
2. ［登録］の二度押し・同じ請求への同時の 2 入金: 合計の充当は対象額を超えず、余りは未充当。満額の後の 2 件目はクローズ扱いで止まる → Task 3 の結合（満額の後の 2 件目）と同時の結合
3. 対象額が 0 以下の請求（調整で 0）: 入金なしで決済済み = クローズ扱いで［入金を登録］は押せず、サーバーも止める。既定の金額は `max(1, …)` → Task 1 の単体（`isCashClosed`・`defaultCashAmount`）と Task 3 の結合
4. 同じ取引先の未充当を 2 つの請求へ同時に充当: 1 つの入金の充当の合計は入金額を超えない → Task 3 の同時の結合
5. 入金のある請求の得意先を変える保存（画面は欄を押せないので、細工した入力）: 止まり、充当も取引先もそのまま → Task 2 の結合

---

### Task 1: 状態・超過外し・FIFO・入力・文言（rules）と legacy の規則の期待値

**Files:**
- Create: `src/features/settlements/rules/cash.ts`、`cash.test.ts`、`src/core/overpay.ts`、`src/core/overpay.test.ts`
- Modify: `src/features/settlements/rules/settlement-close.ts`（状態の部分を `deriveSettlementState` に出す）、`settlement-input.ts`（`cashLockedMessage` の文言、`payableWeightBlocked`、`partnerLockedMessage`）、`settlement-input.test.ts`、`settlement-text.ts`（`summaryLines` に `offset`・`cash`）、`settlement-text.test.ts`
- Modify: `src/features/settlements/components/settlement-form.tsx`・`server/set-delivery-status.ts`（`PAYABLE_WEIGHT_BLOCKED` → `payableWeightBlocked("交付")`。動きは変えない）
- Modify: `src/legacy-port/services/settlement-balance-service.test.ts`（移した `it` と `CashDisplayAndNotificationTests` を消す）

**Interfaces:**
- Consumes: `closeSettlement`・`deriveCashProgress`・`CloseResult`・`Side`・`CashProgress`（`settlement-close`）、`cashLabel`・`sideLabel`・`partnerLabel`（`settlement-input`）、`INPUT_ERROR_CAPTION`・`summaryYen`（`settlement-text`）、`Id`・`DateOnly`・`formatN0`・`formatDateSlash`・`AMOUNT_TOO_LARGE_MESSAGE`
- Produces:
  - `settlement-close.ts`: `type SettlementState = CloseResult["state"]`、`deriveSettlementState(i: { targetAmount: number; amountUnconfirmed: boolean; allocations: readonly { amount: number }[]; hasBeenFullySettled: boolean }): SettlementState`（`closeSettlement` はこれを呼ぶ。今のテストはそのまま通る）
  - `src/core/overpay.ts`: `type Overpay = { side: "receivable" | "payable"; amount: number; balance: number }`、`overpayCopy(o: Overpay): { title: string; fact: string; detail: string; caption: string; closeLabel: "閉じる" }`
  - `cash.ts` の型: `type UnitAllocation = { id: string; cashEntryId: string; entryDate: DateOnly; entryCreatedAt: string; createdAt: string; amount: number; allocationDate: DateOnly }`、`type FifoSource = { id: string; entryDate: DateOnly; createdAt: string; unallocated: number }`
  - `planUnallocation(allocations: readonly UnitAllocation[], excess: number): { cancelIds: string[]; keep: { cashEntryId: string; amount: number; allocationDate: DateOnly }[] }`
  - `settleWithCash(i: { targetAmount: number; amountUnconfirmed: boolean; hasBeenFullySettled: boolean; allocations: readonly UnitAllocation[] }): { state: SettlementState; cancelIds: string[]; keep: { cashEntryId: string; amount: number; allocationDate: DateOnly }[]; released: number }`（`released` = 外した額。1 回目の差額 < 0 なら `planUnallocation(allocations, −差額)` → 外した後の充当で 2 回目。2 回目の `hasBeenFullySettled` は 1 回目の結果、`resetsDelivery` は 2 回の OR）
  - `postCashAllocation(amount: number, difference: number): number`（`min(amount, max(0, difference))`）、`defaultCashAmount(u: { difference: number; targetAmount: number }): number`、`isCashClosed(u: { cashProgress: CashProgress; needsSettlement: boolean }): boolean`、`balanceApplyAmount(balance: number, difference: number): number`（`min(balance, max(0, difference))`）、`canApplyBalance(side: Side, u: { balance: number; difference: number; cashProgress: CashProgress }): boolean`（支払だけ決済済みでないことも見る）
  - `planFifo(sources: readonly FifoSource[], amount: number, date: DateOnly): { allocations: { cashEntryId: string; amount: number }[]; remaining: number }`
  - zod `PostCashInput`: 入力 `{ unitId: Id; side: "receivable"|"payable"; amount: number; entryDate: string; memo?: string }`、出力は `entryDate: DateOnly`・`memo: string | null`（trim、空は null）。検証の順（issue は path `[]`）: 負（`negativeCashMessage(side)`）→ 0・NaN・整数でない（「金額は0より大きい値を入力してください。」）→ int32 超え（`AMOUNT_TOO_LARGE_MESSAGE`）→ 日付（「{入金|出金}日を入力してください。」）
  - zod `ApplyPartnerBalanceInput`: `{ unitId: Id; side; amount: number; allocationDate: string }`。順: 1 未満・整数でない（「充てる金額は0より大きくしてください。」）→ 日付（「充当日を入力してください。」）
  - 文言（Global Constraints のとおり）: `CASH_MESSAGES = { allocationBeforeEntry, overBalance, nonPositive, zeroAmount, allocationDateRequired }`、`negativeCashMessage(side)`、`entryDateRequiredMessage(side)`、`registerCashLabel(side)`、`registerCashCopy(side)`（`{ title; fact; caption; prompt; dateLabel; amountLabel; confirmLabel: "登録"; cancelLabel: "キャンセル" }`）、`cashClosedCopy(side)`（`{ title; fact; caption }`）、`noRoomCopy(side)`（`{ title: "充当"; message }`）、`applyBalanceCopy(side, u: { unitNumber: string; balance: number; room: number; amount: number })`、`needsSettlementText(side, difference)`、`SETTLE_LABEL = "精算する"`、`balanceBandCopy(side, balance, amount)`（`{ title; text; confirmLabel: "充当する" }`）、`cashCardCopy(side)`（`{ title; balanceLabel; applyLabel: "充当"; newUnit; empty }`）、`cashEntryRowText(e: { entryDate: DateOnly; amount: number; cancelled: boolean })`（`{ dateText; amountText }`）、`CASH_BUSY = { post: "登録しています…", apply: "充てています…" }`、`cashErrorCopy(side, e: { code: string; message: string }): { title; description }`（入力不足の 3 つ → 「入力不足」＋`INPUT_ERROR_CAPTION`、負 → 「登録できません」＋`INPUT_ERROR_CAPTION`、それ以外 → 「登録できません」＋「内容を確認して、もう一度操作してください。」）
  - `settlement-input.ts`: `payableWeightBlocked(action: string): { title; fact; caption }`、`partnerLockedMessage(side)`
  - `settlement-text.ts`: `summaryLines(close)` に `offset: string`（`summaryYen(amounts.offsetAmount)`）と `cash: string`（`summaryYen(state.allocatedTotal)`）を足す（未確定でも値）

- [ ] **Step 1: 落ちるテストを書く**（`cash.test.ts`。`describe` に元の C# 名）
  - `settleWithCash`（2 回の計算。入金日 2098-08-20）:
    - `Partial_receipt_then_invoice_decrease_auto_deposits`: 対象 400000・充当 [500000]・旗 false → `released 100000`、`state.difference 0`・`cashProgress "paid"`・`needsSettlement false`、`keep = [{ 400000 }]`
    - `Transfer_overpay_to_deposit_clears_difference_without_cash_move`: 対象 500000・充当 [700000] → `released 200000`・`cancelIds = [その id]`・`keep = [{ cashEntryId: 同じ入金, amount: 500000, allocationDate: 元の充当日 }]`・`allocatedTotal 500000`・paid
    - `Recalc_unallocates_existing_overpay_to_deposit`: 同じ入力で `allocatedTotal 500000`・`difference 0`
    - 設計 §7.2 の S1: 対象 5000・充当 [7000] → `released 2000`・paid。S4: 対象 3000・充当 [4000]（元の対象 10000 に 4000 入金）→ `released 1000`・`allocatedTotal 3000`・paid
    - `Settled_unit_can_enter_needs_settlement`（S3）: 対象 1500・充当 [1000]・旗 true → `released 0`・`cashProgress "partial"`・`needsSettlement true`・`hasBeenFullySettled true`・`difference 500`
    - `Payable_with_disbursement_resets_delivery_when_weight_becomes_unconfirmed`: 対象 0・未確定 true・充当 [3200]・旗 true → `released 3200`・`resetsDelivery true`・`allocatedTotal 0`・`cashProgress "unpaid"`・`needsSettlement false`・`hasBeenFullySettled false`
  - `planUnallocation`: A（入金 08-01・300）・B（入金 08-05・500）・C（入金 08-05 で B より後に作成・200）。超過 600 → `cancelIds [C, B]`・`keep [{ B の入金, 100, B の充当日 }]`。超過 200 → `[C]`・`keep []`。超過 1000 → 全部・`keep []`。入金日と入金の作成時刻が同じなら充当の作成時刻の新しい順 → id の降順
  - `planFifo`: E1（09-01・未充当 300）・E2（09-03・500）・E3（09-10・1000）。600・09-05 → `[{E1,300},{E2,300}]`・`remaining 0`。1000・09-05 → `[{E1,300},{E2,500}]`・`remaining 200`。600・08-31 → `[]`・`remaining 600`。未充当 0 の行は飛ばす。同じ入金日は作成時刻 → id
  - `Receipt_over_target_is_absorbed_on_save`: `postCashAllocation(700000, 500000) = 500000`、`(1000, -200) = 0`、`(300, 500) = 300`
  - `defaultCashAmount`: `{ difference: 3000, targetAmount: 5000 } = 3000`、`{ 0, 5000 } = 5000`、`{ 0, 0 } = 1`、`{ -200, -500 } = 1`。`isCashClosed`: paid・要精算でない → true、paid・要精算 → false、partial → false（対象 0 の請求は paid なので true。Review Focus 3）。`canApplyBalance`: 請求は balance > 0 かつ差額 > 0、支払はそれに加えて paid でない
  - zod: `PostCashInput` の amount −1 → 負の文言（請求・支払）、0 → 0 の文言、1.5 → 0 の文言、2147483648 → `AMOUNT_TOO_LARGE_MESSAGE`、日付 `""` → 「入金日を入力してください。」・支払は「出金日…」、負かつ日付なし → 負の文言（順）。memo `"  振込 "` → `"振込"`、`""` → null。`ApplyPartnerBalanceInput` の 0 → 「充てる金額は0より大きくしてください。」、日付なし → 「充当日を入力してください。」
  - 文言: `registerCashCopy("payable").caption`、`applyBalanceCopy("receivable", { unitNumber: "INV-209808-001", balance: 2000, room: 3000, amount: 2000 })` の fact「未充当入金 2,000 円を、この請求の未入金に充てます。」と detail、`needsSettlementText("payable", 3000)`、`balanceBandCopy("payable", 2000, 1500).text`、`cashEntryRowText({ entryDate: "2098-12-12", amount: 1000, cancelled: true })` = `{ dateText: "2098/12/12", amountText: "1,000 円（取消済）" }`、`cashClosedCopy`、`cashErrorCopy` の 3 つの題
  - `src/core/overpay.test.ts`: `overpayCopy({ side: "receivable", amount: 2000, balance: 5000 })` の 4 つ（「入金が対象額より多いため、余り 2,000 円を未充当入金にしました。」「今回の余り：2,000 円\n現在の未充当入金：5,000 円」…）と支払の caption
  - `settlement-close.test.ts` に: `deriveSettlementState` が `closeSettlement(…).state` と同じ（今のテストの入力 2 つ）
  - `settlement-text.test.ts` に: `Cash_display_prefers_needs_settlement_then_carryover` の 8 行（`it.each`。`detailCashLabel(progress)` が unpaid・partial → 未決済、paid → 決済済み。要精算・繰越・入金の有無の列は結果を変えない）。`summaryLines` の `offset` が `"0 円"`・`cash` が `"5,000 円"`、未確定でも `cash` は値
  - `settlement-input.test.ts`: `payableWeightBlocked("出金").fact`、`cashLockedMessage("receivable")` = 「相殺・繰越のある請求は、まだ直せません。」、`partnerLockedMessage("payable")`
- [ ] **Step 2: 走らせて落ちるのを見る** — `npx vitest run --project unit src/features/settlements/rules src/core/overpay.test.ts`（FAIL）
- [ ] **Step 3: 実装する**（純関数だけ。`settleWithCash` の 2 回目に渡す充当は「cancelIds を除き keep を足した」額の列。`resetsDelivery` は 1 回目 OR 2 回目）。`summaryLines` に足した 2 つは `settlement-form.tsx` の金額が大きすぎるときの代わりの値（`lines` の直書き）にも足す（`AMOUNT_TOO_LARGE_MESSAGE`）
- [ ] **Step 4: 通るのを見る** — 同じコマンドで PASS
- [ ] **Step 5: legacy から消す** — BalTests から上の 6 件（`Partial_receipt_*`・`Transfer_overpay_*`・`Receipt_over_target_*`・`Recalc_unallocates_*`・`Settled_unit_can_enter_*`・`Payable_with_disbursement_*`）と `describe("CashDisplayAndNotificationTests")` を消す（`feature-rules` スキルの手順 5）。使わなくなった import・ヘルパーも消す。台帳（`docs/superpowers/plans/2026-12-04-domain-port-test-ledger.md`）の `SettlementBalance` の行の備考に、日付と移し先のテスト名を足す。`npx vitest run --project unit src/legacy-port` が PASS
- [ ] **Step 6: `node scripts/verify.mjs` を通す**
- [ ] **Step 7: コミット** — `git add src/features/settlements/rules src/features/settlements/components/settlement-form.tsx src/features/settlements/server/set-delivery-status.ts src/core/overpay.ts src/core/overpay.test.ts src/legacy-port/services/settlement-balance-service.test.ts docs/superpowers/plans/2026-12-04-domain-port-test-ledger.md && git commit -m "feat: 入出金の状態・超過外し・FIFO と入出金の文言"`

レビュー: `harness:harness-reviewer` と `winui-parity-reviewer`（2 回の計算・外す順・一部の外し方・交付と旗・既定の金額・文言の写し）。

### Task 2: 状態の書き戻しと、入出金のある請求／支払の締め直し・保存・削除・要精算の確認（server）

**Files:**
- Create: `src/features/settlements/server/cash-state.ts`、`cash-state.int.test.ts`、`src/platform/tx/cancel-mark.ts`
- Modify: `src/features/settlements/server/close-settlement-unit.ts`（`closeOf` の `allocations: []` をやめ `settleUnitCash` を呼ぶ、`guardCashActivity` を相殺・繰越だけに、`readCashActivity` に `liveCashEntries`、`hasUnconfirmedLine` を移して export、戻り値に `overpay`）、`void-settlement-unit.ts`（充当の取消・戻り値）、`save-settlement-unit.ts`（取引先を変える保存を止める・戻り値）、`set-delivery-status.ts`（`hasUnconfirmedLine` を import・戻り値）、`settlement-forms.ts`（`readStatusResetWarning` の条件）
- Modify: `close-settlement-unit.int.test.ts`・`save-settlement-unit.int.test.ts`・`settlement-forms.int.test.ts`（足す。清算 1 の「入出金があると止まる」テストは相殺・繰越だけに直す）
- Modify: `src/testing/settlement-fixtures.ts`（`seedCash`）
- Modify: `src/legacy-port/store/settlement-query.test.ts`（`QueryAllocationsForUnit_and_entry` を消す）

**Interfaces:**
- Consumes: Task 1 の `settleWithCash`・`UnitAllocation`・`Overpay`・`partnerLockedMessage`・`cashLockedMessage`
- Produces:
  - `src/platform/tx/cancel-mark.ts`: `CANCEL_MARK = { cancelled: true, cancelledAt: sql\`now()\`, cancelledBy: sql\`nullif(current_setting('app.user_id', true), '')::uuid\` }`（取消の列。`app.user_id` を読むのは platform/tx だけ。`run-in-transaction.ts` と同じ置き場）
  - `cash-state.ts`: `readUnitAllocations(db: Db, unitId: string): Promise<UnitAllocation[]>`（取り消していない充当と入金の日付・作成時刻）、`readPartnerBalance(db: Db, partnerId: string, side: Side): Promise<number>`（Global Constraints の式。`cash_entry_balances` を取引先・side で集計）、`settleUnitCash(tx: Db, unit: { id: string; side: Side; partnerId: string; hasBeenFullySettled: boolean }, amounts: { targetAmount: number; amountUnconfirmed: boolean }): Promise<{ state: SettlementState; overpay: Overpay | null }>`（`settleWithCash` → `cancelIds` を取消・`keep` を新しい充当（side・入金・請求／支払・額・元の充当日）→ 状態の列を書く。`released > 0` なら `overpay = { side, amount: released, balance: readPartnerBalance(後) }`）、`writeSettlementState(tx: Db, unitId: string): Promise<{ overpay: Overpay | null }>`（請求／支払を `SELECT … FOR UPDATE` → `target_amount` と `hasUnconfirmedLine` で `settleUnitCash`。version・版・交付ステータスは書かない）
  - `close-settlement-unit.ts`: `hasUnconfirmedLine(db: Db, unitId: string): Promise<boolean>`（set-delivery-status から移す。未確定の判定はこれ 1 つ）、`readCashActivity` の戻りに `liveCashEntries: boolean`（その請求／支払への充当（取消を問わない）から辿った、取り消していない入金がある）、`closeSettlementUnit(...)` の戻り `Promise<{ version: number; overpay: Overpay | null }>`
  - `voidSettlementUnit(...)`: `Promise<{ overpay: Overpay | null }>`（取り消していない充当を全部取り消す。入金の行は残る。overpay の amount = 取り消した額の和）
  - `saveSettlementUnit(...)`: 戻りに `overpay: Overpay | null`。`setDeliveryStatus(...)`: `Promise<{ version: number; overpay: Overpay | null }>`
  - `src/testing/settlement-fixtures.ts`: `seedCash(db: Db, o: { side: Side; partnerId: string; amount: number; entryDate: DateOnly; unitId?: string; allocated?: number; allocationDate?: DateOnly }): Promise<{ entryId: string; allocationId: string | null }>`（行を直接入れる。状態の列は書かない）

- [ ] **Step 1: 落ちる結合テストを書く**（`withRollback`、日付 2098 年。請求／支払は今の fixture（`insertSale`・`seedPurchase`・`settlementForm` → `saveSettlementUnit`）で作る）
  - `cash-state.int.test.ts`:
    - F-051 (3): 5000 の請求に `seedCash` で 3000 の充当 → `writeSettlementState` → 列が `allocated_total 3000`・`difference 2000`・`cash_progress "partial"`、`settlement_units.version` と `settlement_unit_versions` の行数は前と同じ、交付ステータスも同じ
    - 超過: 5000 の請求に 7000 の充当 → `overpay = { side: "receivable", amount: 2000, balance: 2000 }`、元の充当は `cancelled true`・`cancelled_by = USER`、新しい充当 5000（充当日は元のまま）、入金の行は 1 行で金額 7000
    - `readPartnerBalance`: 未充当 2000 の入金と、返金充当の無い −500 の返金がある取引先 → `符号つき合計 − 請求充当`。返金が無ければ未充当の合計。停止中の取引先も読む
    - `QueryAllocationsForUnit_and_entry`（legacy の移し先）: 充当 300 を 1 つ → `readUnitAllocations(その請求)` が 1 件（入金日つき）、別の請求は 0 件、取り消した充当は出ない
  - `close-settlement-unit.int.test.ts` に（S1・S2・S4、設計 §4.4）: 入金 7000（充当 5000）のある請求の販売を 4000 に直す（`saveSales`）→ 止まらずに締め直し、`difference 0`・paid、未充当 3000、版は `reclosed` が 1 つ、入金の行の金額は 7000 のまま。交付済なら再交付必要。相殺か繰越のある請求は「相殺・繰越のある請求は、まだ直せません。」で止まる
    - 3200 の出金のある交付済の支払の仕入を清算重量未確定に戻す → 交付ステータス `undelivered`・充当は全部取消・`has_been_fully_settled false`・未充当出金 3200（BalTests:749 の結合）
  - `save-settlement-unit.int.test.ts` に: 入金のある請求の名称を変えて保存できる（`overpay null`）。調整行で対象額を下げて保存 → `overpay` の額が外した額。取引先を変える保存は `partnerLockedMessage("receivable")` で止まり、充当と取引先は元のまま（Review Focus 5）。充当を全部外された請求（入金の充当が取り消し済み）は取引先を変えられる。削除（`voidSettlementUnit`）で充当が取り消され入金は残る・`overpay = { amount: 充当額, balance }`、入出金の無い削除は `overpay null`
  - `settlement-forms.int.test.ts` の `readStatusResetWarning` に: 超過で充当を全部外された入金だけが残る請求でも true、その入金の行を取消マークにすると（テストで `update cash_entries set cancelled = true`）false
- [ ] **Step 2: 走らせて落ちるのを見る** — `npx vitest run --project integration src/features/settlements`（FAIL）
- [ ] **Step 3: 実装する**
  - `closeSettlementUnit`: 金額は今どおり `closeOf`（`allocations: []` のまま金額だけ使う）→ 金額の列と印刷調整を書く → `settleUnitCash(tx, unit, { targetAmount, amountUnconfirmed })` → `deliveryAfterClose` の `resetsDelivery` は `settleUnitCash` の state のもの → 版の中身は `{ ...close, state }`
  - `guardCashActivity` は `offsets || carryovers` だけで止める。`readStatusResetWarning` は `liveCashEntries || offsets`
  - `saveSettlementUnit`: 既存で `existing.partnerId !== input.partnerId` かつ取り消していない充当があれば `BusinessError("rule_violation", partnerLockedMessage(side))`（取引先の役割の確かめより前）
  - 取消は `.set(CANCEL_MARK)`。新しい充当の `created_by` はトリガーが入れる
- [ ] **Step 4: 通るのを見る** — 同じコマンドと `npx vitest run --project integration src/features/purchases src/features/sales` が PASS（戻り値が変わった `closeSettlementUnit` の呼び手は型だけ合わせる）
- [ ] **Step 5: legacy から消す** — `settlement-query.test.ts` の `QueryAllocationsForUnit_and_entry` を消し（`feature-rules` の手順 5）、台帳の `SettlementQuery` の行に移し先を足す。`npx vitest run --project unit src/legacy-port` が PASS
- [ ] **Step 6: `node scripts/verify.mjs` を通す**
- [ ] **Step 7: コミット** — `git add src/features/settlements/server src/platform/tx/cancel-mark.ts src/testing/settlement-fixtures.ts src/legacy-port/store/settlement-query.test.ts docs/superpowers/plans/2026-12-04-domain-port-test-ledger.md && git commit -m "feat: 入出金のある請求／支払の締め直し・削除と状態だけの書き戻し"`

レビュー: `harness:harness-reviewer`（状態だけの書き戻しが version・版・交付を書かない、超過外しが `settleUnitCash` 1 か所、`guardCashActivity` が相殺・繰越だけ）と `winui-parity-reviewer`（締め直しの結果・削除で入金が残る・要精算の確認の条件）。

### Task 3: 入金／出金の登録と未充当の充当（server）

**Files:**
- Create: `src/features/settlements/server/post-cash.ts`、`post-cash.int.test.ts`、`apply-partner-balance.ts`、`apply-partner-balance.int.test.ts`、`cash.concurrency.int.test.ts`
- Modify: `src/features/settlements/index.ts`（`PostCashInput`・`ApplyPartnerBalanceInput`・`postCash`・`applyPartnerBalance`）

**Interfaces:**
- Consumes: Task 1 の zod・`postCashAllocation`・`isCashClosed`・`balanceApplyAmount`・`planFifo`・`payableWeightBlocked`・`CASH_MESSAGES`・`noRoomCopy`・`cashClosedCopy`、Task 2 の `writeSettlementState`・`readPartnerBalance`・`hasUnconfirmedLine`
- Produces:
  - `postCash(userId: string, input: PostCashInput, db: Db = getDb()): Promise<{ overpay: Overpay | null }>` — 請求／支払を `FOR UPDATE` → 無い・取り消した・side が違う → `notFound()`、支払で `hasUnconfirmedLine` → `payableWeightBlocked("出金").fact`、`isCashClosed` → `cashClosedCopy(side).fact`（rule_violation）→ 入金の行（取引先 = 請求／支払の取引先）→ `postCashAllocation(額, difference)` が正なら充当 1 行（充当日 = 入金日）→ `writeSettlementState`。overpay = 余り > 0 なら `{ side, amount: 余り, balance: readPartnerBalance(後) }`
  - `applyPartnerBalance(userId: string, input: ApplyPartnerBalanceInput, db: Db = getDb()): Promise<void>` — 請求／支払を `FOR UPDATE` → 無い・取り消した・side が違う → `notFound()`、支払で `hasUnconfirmedLine` → `payableWeightBlocked("充当").fact`（クローズ扱いは見ない。差額 0 は下の `noRoomCopy` で止まる。支払の「決済済みでない」も差額 > 0 で満たす）→ その取引先・side の取り消していない正の入金を ID 昇順で `FOR UPDATE` → `readPartnerBalance` で読み直し、額 > 未充当なら `CASH_MESSAGES.overBalance` → 額を `balanceApplyAmount(額, difference)` に切り、0 なら `noRoomCopy(side).message` → `cash_entry_balances` からその入金の未充当を読んで `planFifo(…, 額, 充当日)`、`remaining > 0` なら `CASH_MESSAGES.allocationBeforeEntry` → 充当を入れる → `writeSettlementState`

- [ ] **Step 1: 落ちる結合テストを書く**（`withRollback`、2098 年）
  - `post-cash.int.test.ts`:
    - 対象額ちょうど・一部・超過: 5000 の請求に 5000 → paid・overpay null。2000 → partial・`difference 3000`。7000（Review Focus の §9.1 の 2）→ 入金の行 1 行（7000）・充当 1 行（5000、`allocation_date` = 入金日）・paid・`overpay { amount: 2000, balance: 2000 }`
    - `Posting_cash_does_not_mark_needs_redelivery`: 交付済の請求に満額 → 交付済のまま・paid。version と版の行数は前と同じ
    - `Posted_cash_transaction_amount_is_not_rewritten`（WinUI の `Billed_sale_increase_via_use_case_needs_settlement`・`Given_settled_when_invoice_increases_then_needs_settlement`）: 10000 の請求に 10000 → 販売を 12000 に（`saveSales`）→ 入金の行は 10000 のまま・取消でない・`needs_settlement true`・`has_been_fully_settled true`。仕入でも同じ（`Billed_purchase_increase_via_use_case_needs_settlement`、`savePurchase`）
    - 止まるもの: `Payable_with_unconfirmed_weight_blocks_payment_registration`（未確定の支払に 1000 → `payableWeightBlocked("出金").fact`、入出金の行は無い）、クローズ扱い（満額の後にもう 1 回 → `cashClosedCopy("receivable").fact`。Review Focus 2）、対象 0 の請求（調整で 0）→ 同じ（Review Focus 3）、要精算の請求には登録できる、取り消した請求・side の違う入力 → not_found
    - `Void_unit_leaves_receipt_unallocated`: 1000 の請求に 1000 → 削除 → 入金は取消でない・1000・取り消していない充当なし・`readPartnerBalance 1000`
    - シナリオ（`Pipeline_purchase_sales_settlement_cash_and_print` の入金まで・`Pipeline_via_auto_create_then_cash` の入金の半分）: 自動作成した請求に入金 → paid、未充当 0
  - `apply-partner-balance.int.test.ts`:
    - `Void_unallocated_receipt_applies_to_next_invoice`（S10）: 1000 の請求に 1000 → 削除 → 次の 1000 の請求に 1000 を充当（09-05）→ paid・`allocated_total 1000`・未充当 0・入金の行の数は増えない・充当の `cash_entry_id` は最初の入金
    - FIFO: 未充当 300（09-01）と 500（09-03）の入金、差額 600 の請求に 600 → 300 と 300 の 2 行
    - `Apply_rejects_allocation_date_before_receipt_date`: 09-10 の 200000 の入金、300000 の請求に 200000 を 09-05 で → `CASH_MESSAGES.allocationBeforeEntry`、充当は増えない
    - 未充当を超える額 → `overBalance`、差額を超える額は差額まで、差額 0 → `noRoomCopy` の文言、未確定の支払 → `payableWeightBlocked("充当").fact`、別の取引先の入金は使わない
  - `cash.concurrency.int.test.ts`（`settlement-unit.concurrency.int.test.ts` と同じ作り: 種はコミット、別の接続 2 つ、最後に `guard_append_only` を止めて `cash_allocations`・`cash_entries`・版を消す。日付は 2099 年。`number_sequences` の 2099 年の行も消す）:
    - 同じ 5000 の請求に 4000 の入金を 2 つ同時 → 充当の合計 5000、入金の行 2 つ、未充当 3000
    - 未充当 1000 の入金 1 つを、2 つの 1000 の請求に同時に充当 → 片方だけ通り（もう片方は `overBalance`）、その入金の充当の合計は 1000（Review Focus 4）
    - 入金と販売の減額（`saveSales`）を同時 → どちらの順でも、最後の状態 = `settleWithCash` の結果（差額 ≥ 0、充当の合計 ≤ 対象額）
- [ ] **Step 2: 走らせて落ちるのを見る** — `npx vitest run --project integration src/features/settlements/server/post-cash.int.test.ts src/features/settlements/server/apply-partner-balance.int.test.ts src/features/settlements/server/cash.concurrency.int.test.ts`（FAIL）
- [ ] **Step 3: `post-cash.ts`・`apply-partner-balance.ts` を書く**（`import "server-only"`・責務コメント・`runInTransaction` の 1 つ）
- [ ] **Step 4: 通るのを見る** — 同じコマンドで PASS
- [ ] **Step 5: legacy から消す**（`feature-rules` の手順 5。台帳の `SettlementBalance` の行に移し先を足す）— BalTests の `Posted_cash_transaction_amount_is_not_rewritten`・`Posting_cash_does_not_mark_needs_redelivery`・`Payable_with_unconfirmed_weight_blocks_payment_registration`・`Apply_rejects_allocation_date_before_receipt_date`・`Void_unit_leaves_receipt_unallocated`・`Void_unallocated_receipt_applies_to_next_invoice` を消す。`npx vitest run --project unit src/legacy-port` が PASS
- [ ] **Step 6: `node scripts/verify.mjs` を通す**
- [ ] **Step 7: コミット** — `git add src/features/settlements/server src/features/settlements/index.ts src/legacy-port/services/settlement-balance-service.test.ts docs/superpowers/plans/2026-12-04-domain-port-test-ledger.md && git commit -m "feat: 入金／出金の登録と未充当の充当"`

レビュー: `harness:harness-reviewer`（ロックの順・未充当を読み直す・サーバーの確かめ）と `winui-parity-reviewer`（登録の充当額・FIFO・未充当の式）。

### Task 4: 詳細の入金情報・帯・サマリ・ダイアログと Action

**Files:**
- Create: `src/features/settlements/components/cash-card.tsx`、`cash-entry-dialog.tsx`、`apply-balance-dialog.tsx`、`src/components/form/overpay-notice.tsx`
- Modify: `src/features/settlements/server/settlement-forms.ts`（詳細の値）、`settlement-forms.int.test.ts`、`components/settlement-form.tsx`、`components/settlement-summary.tsx`
- Modify: `src/app/(app)/settlement-actions.ts`（Action 2 つ）、`src/app/(app)/invoices/[id]/page.tsx`・`src/app/(app)/payments/[id]/page.tsx`・`src/app/(app)/invoices/new/page.tsx`・`src/app/(app)/payments/new/page.tsx`（Action を渡す。新規の画面でも props は要る）

**Interfaces:**
- Consumes: Task 1 の文言・`settleWithCash`・`defaultCashAmount`・`isCashClosed`・`canApplyBalance`・`balanceApplyAmount`・`overpayCopy`、Task 2 の `readUnitAllocations`・`readPartnerBalance`、Task 3 の `postCash`・`applyPartnerBalance`、`ConfirmDialog`・`BusyOverlay`・`numberFromField`
- Produces:
  - `SettlementFormData["unit"]` に `targetAmount: number`・`difference: number`・`partnerBalance: number`・`allocations: UnitAllocation[]`・`cashEntries: { id: string; entryDate: DateOnly; amount: number; memo: string | null; cancelled: boolean }[]`（その請求／支払への充当（取消を問わない）から辿った入金すべて。並びは入金日 → 作成時刻 → id）
  - Server Action `postCashAction(input: unknown): Promise<ActionResult<{ overpay: Overpay | null }>>`、`applyPartnerBalanceAction(input: unknown): Promise<ActionResult<void>>`（`requireUser` → `handleAction` → 呼び出し → `refreshOnOk`）
  - 部品の型（ファイルの中）: `type PostCash = (input: z.input<typeof PostCashInput>) => Promise<ActionResult<{ overpay: Overpay | null }>>`・`type ApplyBalance = (input: z.input<typeof ApplyPartnerBalanceInput>) => Promise<ActionResult<void>>`。`SettlementForm` の props に `postCash: PostCash`・`applyBalance: ApplyBalance`。`save`・`remove`・`setDelivery` の結果の型に `overpay`
  - `CashEntryDialog({ side, unit: { id; unitNumber; difference; targetAmount }, postCash, onDone: (overpay: Overpay | null) => void, onClose })`（一覧も使う）
  - `OverpayNotice({ overpay: Overpay | null; onClose: () => void })`（`components/form`。`core/overpay` だけを import）

- [ ] **Step 1: 落ちる結合テストを書く**（`settlement-forms.int.test.ts`）: 7000 の入金（5000 の請求に充当し 2000 は未充当）と、取り消した 1000 の入金（テストで取消マーク）→ `getSettlementForm` の `cashEntries` が入金日の順に 2 行（取消は `cancelled true`）・`partnerBalance 2000`・`allocations` は取り消していないものだけ。対象を 4000 に減らして締め直した後も、充当を外された入金は `cashEntries` に残る。`npx vitest run --project integration src/features/settlements/server/settlement-forms.int.test.ts` で FAIL → `getSettlementForm` を直して PASS
- [ ] **Step 2: 画面を書く**（設計 §6.1・§6.2 の絵と Global Constraints の文言）
  - 題の右: ［交付済にする］の右に［{入金|出金}を登録］。新規とクローズ扱い（`isCashClosed`）では押せない（要精算中は押せる）。支払でプレビューが未確定なら押すと `payableWeightBlocked("出金")` のトースト。直しかけでも押せる
  - 帯: 要精算（`needs_settlement`）は赤の帯と［精算する］（登録のダイアログを差額を既定で開く）。充当は `canApplyBalance` のとき青の帯（`bg-notice`）と［充当する］
  - 入金情報のカード（調整項目の下）: §6.1 のとおり。［充当］は `canApplyBalance` のときだけ。メモはスマホで 2 行目
  - 登録のダイアログ（shadcn Dialog。スマホは画面いっぱい・［登録］は下に固定）: 日付（既定は今日）・金額（既定 `defaultCashAmount`、`numberFromField`）→ 送る前に `PostCashInput.safeParse` で `cashErrorCopy` のトースト → 確認の 3 段の後［登録］→ `BusyOverlay label={CASH_BUSY.post}` → 失敗は `cashErrorCopy`、成功で `overpay` があれば `OverpayNotice`
  - 充当のダイアログ: 額は `balanceApplyAmount`（入力させない）、充当日（既定は今日）。差額か未充当が 0 なら `noRoomCopy` のトースト。処理中 `CASH_BUSY.apply`
  - サマリ: 合計の下の線の後に「相殺額」`lines.offset`・「{入金|出金}額」`lines.cash`
  - プレビュー: `closeSettlement` の結果に、`settleWithCash({ targetAmount, amountUnconfirmed, hasBeenFullySettled, allocations: data.unit.allocations })` の state を差して `summaryLines` に渡す（保存と同じ残額）。バッジ・帯・カードの値は props（Review Focus 1）
  - 取引先の欄: `unit.allocations.length > 0` なら押せない
  - 保存・削除・交付の切替の成功で `overpay` があれば `OverpayNotice` を出し、閉じてから今どおり移る（§9.1 の 1）
- [ ] **Step 3: Playwright で確かめる** — `pnpm dev` で: 5000 の請求に 2000 → 再読み込みせずに残額 3,000 円・未決済・入金情報に 1 行 → ［入金を登録］の既定が 3000 → 7000 を入れると知らせ（余り 4,000 円）→ 決済済み・ボタンが押せない → 2 件目の請求に青の帯 →［充当する］→ 決済済み → 幅 390px で登録のダイアログ。`node scripts/verify.mjs` が PASS
- [ ] **Step 4: コミット** — `git add src/features/settlements src/components/form/overpay-notice.tsx "src/app/(app)/settlement-actions.ts" "src/app/(app)/invoices" "src/app/(app)/payments" && git commit -m "feat: 請求／支払の詳細から入金／出金を登録・充当する"`

レビュー: `harness:harness-reviewer`（app が薄い・部品の import F12・cash の値が props から）と `winui-parity-reviewer`（画面の文言・残額・バッジ・帯の条件）。

### Task 5: 一覧の［入金を登録］と、仕入・販売・交付の切替からの過入金の知らせ

**Files:**
- Modify: `src/features/settlements/server/settlement-list.ts`（行に `cashProgress`）、`settlement-list.int.test.ts`、`components/settlement-list.tsx`、`components/delivery-badge-menu.tsx`（`SetDelivery` の結果に `overpay`）
- Modify: `src/app/(app)/invoices/page.tsx`・`src/app/(app)/payments/page.tsx`（`postCashAction` を渡す）
- Modify: `src/features/purchases/server/save-purchase.ts`・`delete-purchase.ts`、`src/features/sales/server/save-sales.ts`・`delete-sales.ts`・`set-shipping.ts`（`closeSettlementUnit` の `overpay` を返す）、各 `*.int.test.ts`
- Modify: `src/features/purchases/components/purchase-form.tsx`・`src/features/sales/components/sales-form.tsx`（結果の型と知らせ）、`src/app/(app)/purchases/[categoryId]/actions.ts`・`src/app/(app)/sales/actions.ts`（戻りの型だけ）

**Interfaces:**
- Consumes: Task 2 の `closeSettlementUnit(...).overpay`、Task 4 の `CashEntryDialog`・`OverpayNotice`・`PostCash`、Task 1 の `isCashClosed`・`payableWeightBlocked`・`cashClosedCopy`・`registerCashLabel`
- Produces:
  - `SettlementListRow` に `cashProgress: CashProgress`。`SettlementList` の props に `postCash: PostCash`
  - `savePurchase(...)`・`saveSales(...)`: 戻りに `overpay: Overpay | null`。`deletePurchase(...)`・`deleteSales(...)`: `Promise<{ overpay: Overpay | null }>`。`setShippingStatus(...)`: `Promise<{ version: number; overpay: Overpay | null }>`（支払／請求に入っていなければ null）

- [ ] **Step 1: 落ちる結合テストを書く**: 入金 5000 の請求の販売を 3000 に直す `saveSales` → `overpay { side: "receivable", amount: 2000, balance: 2000 }`、販売の削除 → 請求の対象 0 で `overpay` の額 = 充当額、出荷の切替は額が変わらないので null。仕入の保存・削除も同じ（side `payable`）。`settlement-list.int.test.ts` で行の `cashProgress`。`npx vitest run --project integration src/features/purchases src/features/sales src/features/settlements/server/settlement-list.int.test.ts` で FAIL → 実装 → PASS
- [ ] **Step 2: 画面を書く**
  - 一覧の操作の列: ［編集］の左にアイコンのボタン（`aria-label` = `{番号} の{入金|出金}を登録`）。押すと 未確定（`amountUnconfirmed`）→ `payableWeightBlocked("出金")`、クローズ扱い → `cashClosedCopy` を先に知らせて止める（List.xaml.cs:827-854 の順）、どちらでもなければ `CashEntryDialog`。スマホのカードは下の操作に同じ 2 つ
  - 交付のバッジの切替（一覧・詳細）・仕入と販売の詳細の保存／削除／出荷の切替: 成功で `overpay` があれば `OverpayNotice`、閉じてから今どおり移る（移らない操作はその場）
- [ ] **Step 3: Playwright で確かめる** — 一覧の行の［入金を登録］で一部 → 行の決済が動かず残額が減る → 残りで 決済済み → もう一度押すとクローズ扱いの知らせ。入金の多い請求の販売を減額して保存 → 知らせ → 閉じると販売の詳細へ。`node scripts/verify.mjs` が PASS
- [ ] **Step 4: コミット** — `git add src/features/settlements src/features/purchases src/features/sales "src/app/(app)/invoices/page.tsx" "src/app/(app)/payments/page.tsx" "src/app/(app)/purchases/[categoryId]/actions.ts" "src/app/(app)/sales/actions.ts" && git commit -m "feat: 一覧から入金を登録し、伝票の改訂の超過を知らせる"`

レビュー: `harness:harness-reviewer`（機能の向き: 仕入・販売 → settlements の index・core・components/form だけ）と `winui-parity-reviewer`（一覧の止め方の順・知らせの額）。

### Task 6: E2E・後片付け・台帳・F-051

**Files:**
- Modify: `e2e/settlements.spec.ts`（末尾に足す。`createCategoryAndItem(page, { weight?: boolean })` に重量清算の区分を足す。既存のテストの動きは変えない）
- Modify: `e2e/global-teardown.ts`（請求／支払を消す前に、E2E の取引先の `cash_allocations`・`cash_refund_allocations`・`cash_entries` を、`guard_append_only` を外している間に消す。充当の FK が restrict なので請求／支払より先）
- Modify: `docs/superpowers/plans/2026-12-04-domain-port-test-ledger.md`（`SettlementBalance`・`SettlementQuery` の行）、`docs/findings.md`（F-051 を「対応済み（清算 3a）」に、F-059 に下の「計画で決めたこと」を足す）
- 触らない（一時だけ書き換えて戻す）: `playwright.config.ts`

**Interfaces:**
- Consumes: Task 4・5 の画面、同じファイルの `seed`・`createSales`・`createPurchase`・`createUnit`・`saveUnit`・`deliver`・`openSummary`

- [ ] **Step 1: E2E を書く**（取引先は `E2E` で始めて一意に。販売の税率は区分の既定で決まるので額を固定しない: 金額はサマリの「請求額」を読んで数にし、そこから計算する。番号は正規表現）
  - 請求 A（販売 1 件）: ［入金を登録］で 1 → 再読み込みせずにサマリの残額が「請求額 − 1」・入金額「1 円」・バッジ 未決済・入金情報に 1 行（Review Focus 1）→ 一覧の行の［入金を登録］で既定（= 残額）のまま登録 → 行の決済が 決済済み → 販売の単価を 2,000 円に直して保存 → A の詳細に要精算の帯（「入金済のあとに金額が更新され、追加で受け取る差額が … 円あります。」）→［精算する］の既定の金額が帯の差額 → そのまま登録 → 決済済み・帯が消える
  - 請求 B（同じ得意先の別の販売）: 最初の入金で「残額 + 1000」を入れる（§9.1 の 2）→ 知らせ「入金が対象額より多いため、余り 1,000 円を未充当入金にしました。」→［閉じる］→ 決済済み・カードの未充当入金 1,000 円
  - 請求 C（同じ得意先の別の販売）: 青の帯「未充当入金が 1,000 円あります。…」→［充当する］→ 確認 →［充当する］→ 残額が「請求額 − 1000」（請求額が 1000 以下なら 決済済み）→ C を削除 → 知らせ「…余り 1,000 円を未充当入金にしました。」（外れた充当）→［閉じる］で一覧へ → B のカードの未充当入金が 1,000 円
  - 支払: 重量清算の区分（`createCategoryAndItem(page, { weight: true })`。`e2e/supplier-flow.spec.ts` の区分の作り方）で、総重量だけを入れて清算重量を空にした仕入（このファイルに `createUnconfirmedPurchase(page, seed)` を足す。`createPurchase` は数量を入れるので使わない）→ 支払を作る →［出金を登録］で「清算重量未確定」の知らせ、入金情報は「登録はありません」のまま
  - スマホの幅（390px）: 登録のダイアログが画面いっぱいで［登録］が見えて押せる（［キャンセル］で閉じる）
- [ ] **Step 2: 8788 で走らせる**（8787 は別のプロセスが使う。`reuseExistingServer: true` のまま 8787 に向けると別のサーバーを使ってしまう）
  1. `netstat -ano | findstr :8788` で空いていることを確かめる
  2. `playwright.config.ts` を一時だけ書き換える: `use.baseURL` と `webServer.url` を `http://localhost:8788`、`webServer.command` を `pnpm exec opennextjs-cloudflare preview --port 8788`（ビルドは下で先に流す。`--port` は `wrangler dev` に渡る）
  3. `pnpm exec opennextjs-cloudflare build && pnpm exec playwright test e2e/settlements.spec.ts`。webServer の出力に `localhost:8788` で起動したことを見る。落ちたら文言・セレクタを設計に合わせて直す（画面を直したら Task 4・5 のファイルもこのコミットに入れる）
  4. 主要フロー: `pnpm exec playwright test e2e/purchases.spec.ts e2e/sales.spec.ts e2e/supplier-flow.spec.ts`
  5. `git checkout -- playwright.config.ts` で戻し、`git diff --quiet playwright.config.ts` を確かめる（コミットに入れない）。後片付けの後に開発用 DB に `E2E` の取引先の入出金・請求／支払が残っていない
- [ ] **Step 3: 台帳と findings** — 台帳の `SettlementBalance` の行（Task 1・3 で移し先を足してある）の数を合わせ、残す分（3b: 返金・取消・修正・内訳・`Partner_activity_summary_*` の 13 件と Web 版のみ 1 件。清算 4: 繰越・相殺 19 件。落とす: `Heal_*`・`fk_linked_*` 2 件・`removed_document_*`）を書く。`SettlementQuery` の行に `QueryAllocationsForUnit_and_entry` の移し先と残り 2 件（3b・清算 4）。ファイルは消さない: `settlement-balance-service.test.ts`（3b・清算 4）、`partner-activity-service.test.ts`（3b）、`settlement-query.test.ts`（3b・清算 4）。`docs/findings.md` の F-051 を「対応済み（清算 3a。(1) Task 2、(2) Task 2、(3) `cash-state.int.test.ts`）」にし、F-059 の「今」に下の「計画で決めたこと」を 1 行ずつ足す
- [ ] **Step 4: `node scripts/verify.mjs` を通す**
- [ ] **Step 5: コミット** — `git add e2e/settlements.spec.ts e2e/global-teardown.ts docs/superpowers/plans/2026-12-04-domain-port-test-ledger.md docs/findings.md && git commit -m "test: 入出金と充当の E2E"`

レビュー（全タスク）: `harness:harness-reviewer`（ロックの順、状態だけの書き戻しが version・版・交付を書かない、超過外しが締め直しと書き戻しで `settleUnitCash` 1 か所、`guardCashActivity` が相殺・繰越だけ、サーバーの確かめ、app が薄い、集計は SQL、index の出し過ぎ）と `winui-parity-reviewer`（2 回の計算・外す順・一部の外し方・交付と旗、登録の充当額と既定の金額、未充当の式、FIFO、文言の写し）。

---

## 計画で決めたこと（設計に書いていないもの・設計と今のコードの食い違い。Task 6 で F-059 に足す）

- 過入金の知らせの部品は `settlements/components/overpay-notice.tsx`（設計 §5.1）でなく `src/components/form/overpay-notice.tsx`、型と文言は `src/core/overpay.ts` に置く（食い違い）。仕入・販売の画面は client の部品で、settlements の `index.ts` は server のコードを出すので import できない。今 client の部品が別の機能の `index.ts` を import している例も無い
- 状態だけの書き戻し（`writeSettlementState`）は交付ステータスを書かない（設計 §5.1 は「交付ステータスを書く」）。未確定の支払への出金・充当を止める（§4.2）ので、書き戻しで `resetsDelivery` が立つ道が無い。立つのは伝票からの締め直しで、それは版の中で書く
- 共有の部品は `writeSettlementState` の下に `settleUnitCash(tx, unit, amounts)` を置き、締め直しは金額を計算してからこれを呼ぶ（締め直しは今の充当を読み直すので、§5.2 のとおり同じ 2 回の計算を通る）
- `cancelled_by` は `runInTransaction` が入れた `app.user_id` を SQL で読んで入れる。`closeSettlementUnit` は userId を受けず、仕入・販売から呼ばれるため
- 未確定の判定は `set-delivery-status.ts` の `hasUnconfirmedLine` を `close-settlement-unit.ts` に出して 1 つにする（一覧の SQL とビューは触らない）
- `PAYABLE_WEIGHT_BLOCKED`（「交付」が入った定数）は `payableWeightBlocked(action)` にし、交付の 2 か所は `payableWeightBlocked("交付")`
- 入金のメモは入力の zod では任意で受けるが、登録のダイアログには欄を出さない（WinUI の登録のダイアログに欄が無い。設計 §5.3 は入力にメモを持つ）
- 直しかけの詳細でも［入金を登録］・［充当する］は押せる（入出金は版を上げず、入力は残る。保存はその時の充当で締め直す）
- 仕入先ごとの流れ（`settlePurchaseLine`。中で `savePurchase` を通り締め直す）と振り分けからは知らせを出さない（設計 §4.4・§6.6・§9.1 に無い。未充当は正しく増える）
- 一覧の交付のバッジの切替でも知らせを出す（§9.1 の 1 の交付の切替を一覧にも当てはめる）
- 入金の登録で入金の行の作成時刻と充当の作成時刻が同じトランザクションの時刻になる（§9.1 の 3 のとおり。並びは入金の作成時刻で決まる）
- E2E の 8788 の手順は清算 2 の計画に無かった（清算 2 は 8787 で走らせている）ので、`playwright.config.ts` を一時だけ書き換えて戻す手順として書いた
- 結合テストの年は 2098（ロールバック）・2099（同時）。2090〜2097 は他のテストが使っている
- 過入金の知らせの額は、外した充当の額（締め直し・削除）と充当しなかった余り（登録）から出し、`balance` は書いた後の取引先の未充当を読む（設計 §5.3 の「前後の未充当の差」と同じ値。前を読まずに済む）
- 入出金の誤り・止める知らせは、ほかの Web の画面と同じくトーストで出す（WinUI はモーダル）。過入金の知らせだけはダイアログ（設計の仮決定 10）
- 取消の列を入れる `CANCEL_MARK` を `platform/tx/cancel-mark.ts` に置く（`app.user_id` を読むのは platform/tx だけにする）
- 充当（`applyPartnerBalance`）はクローズ扱いを見ず、差額 0 は「充当」の文言で止める（設計 §6.2。差額 0 の請求は必ずクローズ扱いなので、先に見ると「充当」の文言が出ない）
- E2E の額は販売の税率を固定せず、画面の請求額から計算する
