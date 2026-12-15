# 清算 3b（取引先） Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 取引先一覧（全体のカード・取引先ごとの 3 行）と取引先詳細（カード・ログ）を作り、取引先詳細から未充当の返金／返還と入出金の修正・取消をできるようにする。過入金の知らせに［取引先を開く］を足す。画面に出る未充当・未入金・未算入・請求額・残額・決済ステータス・要精算は WinUI 版と同じ。

**Architecture:** 書き込み（返金・取消・修正）と文言・計画の純関数は settlements（`rules/cash.ts`・`server/`）に足し、3a の `writeSettlementState`・`planFifo`・ロックの形をそのまま使う。取消と修正は共有の `lockCashEntryScope`（充当先の請求／支払 → 入金と関連の返金の順にロックし、読み直して増えていれば衝突）を通る。取引先の読み取り（ビューの一覧・取引先 1 件の集計・ログの UNION ALL）は新しい機能 `src/features/partners/`（書き込みなし）。client の部品は別の機能の `index.ts`（server のコードを出す）を import できないので、取引先詳細の画面（partners）と修正・返金のダイアログ（settlements）は app のページが URL の `?entry=`・`?refund=` でつなぐ。

**Tech Stack:** Next.js 16 App Router、Drizzle（postgres.js）、zod、Vitest（unit / integration）、Playwright、shadcn/ui、sonner。

**Spec:** `docs/superpowers/specs/2026-12-15-settlements-cash-design.md`（3b の範囲 = §9 の表の 2 行目。§9.1 は本文より優先。§10 は決めたことの全部）。決定は ADR 024。WinUI の作りは設計の冒頭の略号（SBS・PAS・PAL・PAD・UiCopy・Overpay）。期待値の元は `src/legacy-port/services/settlement-balance-service.test.ts`（BalTests）・`partner-activity-service.test.ts`（PATests）・`src/legacy-port/store/settlement-query.test.ts`、WinUI の `FarmFlow.Infrastructure.Tests/SettlementCashScenarioTests.cs`（Scn）。3a の計画 `2026-12-15-settlements-cash-a.md` と書式・テストの流し方をそろえる。

## Global Constraints

- 3b に入れないもの: 相殺・繰越（ログの種別の印は出すが行は無い）、精算の画面、ホームの通知（清算 4・ホーム）
- 書く前に `docs/conventions/`（features.md・core.md・app.md・platform.md）を読み、画面を書くタスクは `node_modules/next/dist/docs/` の該当ガイドも読む。**スキーマは変えない**（§10 の 15。変える必要が出たら、そのタスクで止めて理由を書き、依頼者に聞く）。サーバー側のデータキャッシュを使わない（F8）
- 入出金・充当・返金充当の行は追記と取消マークだけ。取消は `.set(CANCEL_MARK)`（`platform/tx/cancel-mark.ts`。WHERE に `cancelled = false`。§10 の 29）。金額を書き換えない・消さない（ADR 010）
- 3b の書き込み（返金・取消・修正）は状態の列を `writeSettlementState` でだけ書く（version を上げず版も足さない。F-013）。触れた請求／支払はすべて同じトランザクションで書き戻す
- **ロックの規律（設計 §5.4。3a の 70a1ee7 と同じ穴を作らない）**:
  - 順は 販売の伝票 → 仕入の伝票 → 仕入の明細 → 請求／支払（ID 昇順、`FOR UPDATE`）→ 入金／出金（`cash_entries`、ID 昇順）
  - 未充当を消費する処理（返金・修正の付け直し）は、使う入金の行をロックしてから未充当を読み直し、**ロックした入金だけ**を原資にする（`applyPartnerBalance` と同じ形。未充当 = `min(readPartnerBalance, ロックした入金の未充当の和)`）
  - 入金から始まる取消・修正は `lockCashEntryScope` だけを通る: ① ロックせずに充当先と関連の返金を読む → ② 充当先を ID 昇順でロック → ③ 入金と関連の返金を ID 昇順でロック → ④ 読み直し、入金が取消済なら「すでに取り消されています。」、①に無い充当先か関連の返金があれば `conflict()`。充当・返金充当の行は④の後に読む（前に読んだ id で取り消さない）
- 修正の付け直しの順は 充当日 → 充当の作成時刻 → id（§4.8・§10 の 7。同じ入金の充当なので入金の作成時刻は同じ）。作成時刻は `sortableTime` で読む。原資の FIFO は 3a の `planFifo`（入金日 → 作成時刻 → id）
- 未充当の式は 3a のまま（`readPartnerBalance`・`cash_entry_balances`）。取引先詳細は停止中の取引先も出す（自社は出さない）
- 過入金の知らせを出す場面は WinUI と同じ（WinUI のコードで確かめた）: 入金／出金の登録（詳細 Detail.xaml.cs:2605・一覧 List.xaml.cs:919）、請求／支払の保存（Detail:3685）、仕入の保存（PurchaseDetailPage.xaml.cs:1433）、販売の保存（SalesDetailPage.xaml.cs:1143）は［取引先を開く］つき。仕入先ごとの流れの清算重量の直し（§10 の 25。仕入の保存に当たる）もつける。取引先詳細の修正・取消（PAD.xaml.cs:412・452）は［取引先を開く］なしで出し、額は**取引先の未充当の前後の差**（返金の取消でも増える）。返金（PAD:594-660）・未充当の充当・削除・出荷と交付の切替では出さない
- 文言（WinUI の写し。`UiCopy.ForException` の言い換えの後の形。`{入金|出金}` などは side で選ぶ。定数・関数は Task 1 の `rules/cash.ts`）:
  - 修正: 題「{入金|出金}の修正」、fact「金額・日付の打ち間違いを直します。現金を返す操作ではありません。」、detail は内訳、caption「現金を返すときは{入金|出金}を減らさず、未充当の{返金|返還}を使います。この{入金|出金}自体が無かったときは取り消します。」、欄「{入金|出金}日 *」「{入金|出金}額（円）」「メモ」、［修正］［この{入金|出金}を取り消す］［キャンセル］、処理中「修正しています…」「取り消しています…」（返金の行でも題・欄は side の語）
  - 関連の返金: 題「{入金|出金}の修正」／「{入金|出金}の取消」、fact「{入金|出金}額を {元:N0}円 → {新:N0}円 に変更します。」／「この{入金|出金}を取り消します。」、detail「この{入金|出金}には、{n:N0}円の{返金|返還}記録があります。」（2 件以上は「合計 {n:N0}円の」）、見出し「{返金|返還}について」、問い「この{n:N0}円は、実際に相手へ返しましたか？」、「はい、実際に返した」＋「{返金|返還}記録が残っているため、この{入金|出金}は現在のままでは{修正|取り消せ}…先に{返金|返還}を取り消す必要があります。」（修正は「修正できません。」、取消は「取り消せません。」）、「いいえ、返していない」＋「{返金|返還}記録を取り消したうえで、{入金|出金}を {新:N0}円 に修正します。」／「…{入金|出金}を取り消します。」、選ぶ前「どちらかを選んでください。実際に返しているときは、先に返金／返還を取り消す必要があります。」、いいえ「「いいえ」を選んだので、下のボタンで進めます。」、［修正する］／［取り消す］［キャンセル］。はいは実行のボタンを消す（PAD.xaml.cs:470-560）
  - 返金: 題「未充当{入金|出金}の{返金|返還}」、fact「未充当{入金|出金}を現金で{返金|返還}します。」、detail「取引先：{名前}\n現在の未充当{入金|出金}：{n:N0} 円」、caption「返す額は下で変えられます。返金すると、未充当入金の残高から減ります。」／「戻す額は下で変えられます。返還すると、未充当出金の残高から減ります。」、prompt「この内容で実行しますか？」、欄「{返金|返還}日 *」「{返金|返還}する金額（円）」、［{返金|返還}］［キャンセル］、処理中「{返金|返還}しています…」、0 円「未充当{入金|出金}はありません。」、既定のメモ「未充当入金の返金」／「未充当出金の返還」
  - 内容（取り消した行）: 題「{入金|返金|出金|返還}の内容」、本文は内訳の行（§4.9）: `{種別} {N0} 円　yyyy/MM/dd`、`充当（{請求|支払}）` と `  {番号}  {N0} 円  yyyy/MM/dd` か `充当（{請求|支払}） なし`、`{返金|返還}` と `  {N0} 円  yyyy/MM/dd` か `{返金|返還} なし`、`未充当  {N0} 円`
  - サーバーの誤り: 「すでに取り消されています。」「返す金額は0より大きくしてください。」「未充当の残高を超えて返すことはできません。」「返金日／返還日は、元の入金日／出金日より前にできません。」、修正の 0「金額は0より大きい値を入力してください。」、不足「{入金|出金}{新}では{請求|支払}へ{充当}・{返金|返還}{返金}と記録されていて{不足}足りません」（各額は `yenPhrase`: 1 万の倍数（0 を含む）は「{n:N0}万」、ほかは「{n:N0}円」）、取消を止める「実際に{返した|戻した}{返金|返還}{額}が残っているときは、この{入金|出金}を取り消せません。」
  - 取引先の画面: 設計 §6.4・§6.5 と PAL.xaml.cs:248-305（「仕入 {n:N0}件 / 支払 {n:N0}円」「販売 {n:N0}件 / 請求 {n:N0}円」は 円 の前に空白なし、金額は `{N0} 円`、未算入は「外税 X 円」「内税 Y 円」「外税 X 円／内税 Y 円」）、空「該当する取引先はありません」「この期間の履歴はありません」、ログの種別「入金・返金・出金・返還」（取消は後ろに「（取消済）」）、詳細の列は明細ごとに 品目の行と数量の行（無ければ「—」）、納品日は仕入だけ（ほかは「—」）
  - 過入金の知らせ: 3a の文言に［取引先を開く］（左）を足す
- 円の整形は Task 1 の `formatYen`（`core/decimal`）。日付は `formatDateSlash`。語は `cashLabel`・`sideLabel`・`partnerLabel`
- 画面部品は同じ機能の `rules/` を直接 import し、`server/` は `import type` だけ（F12）。`index.ts` には app と他の機能が使うものだけを足す（F11）。partners → settlements・purchases・sales の向きだけ（F1）
- テストの実行: 単体 `npx vitest run --project unit <path>`、結合 `npx vitest run --project integration <path>`。結合の日付はロールバックの結合 2098 年、同時の結合 2099 年（§10 の 36）。各タスクのコミットの前に `node scripts/verify.mjs`。E2E を流している間は verify を流さない（DB を共有する）
- 実装者への注意: `pnpm dev` は DB の接続を溜める（F-060）。画面を手で確かめる段ごとに dev を起動し直す。dev の DB のトリガーを一時的に無効にしたら必ず戻す。`.env*` は読まない
- コミットは main に、パスを明示して（`(app)` を含むパスは引用符で囲む）。メッセージの末尾は空行のあとに `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`。push しない
- レビュー: 全タスク `harness:harness-reviewer`。金額・状態・未充当・文言の写しに触れるタスク（1〜4・6）は `winui-parity-reviewer` も

## Review Focus

1. 2 人が同じ入金を同時に取り消す・［取り消す］の二度押し: 1 回だけ取り消され、後の方は「すでに取り消されています。」→ Task 2 の同時の結合
2. 取引先詳細で入金を開いた後に、別の人がその入金の未充当を別の請求に充当する・返金する。それから修正・取消を押す: 画面が開いたときに見た 生きている充当の先と関連の返金（`seenUnitIds`・`seenRefundIds`）に無いものが増えていれば、知らない請求の充当を黙って外さず、聞いていない返金で止めず、衝突で止まる（画面はトーストを出してダイアログを閉じ、読み直す）。見たものが減っているだけなら通る → Task 2・3 の結合（見ていない充当先・返金・減っただけ）と同時の結合（取消／修正と充当、2 つの順）
3. 返金の行（負）・取り消した行を押す: 返金の行は修正のダイアログ（取消はできる。修正は WinUI どおり不足の文言で止まる）、取り消した行は「…の内容」だけ → Task 3 の結合と Task 6 の Playwright
4. ログが 50 件を超える取引先（同じ日・同じ作成時刻の行が多い）: 2 ページ目に 1 ページ目の行が重複も欠落もしない → Task 4 の結合（51 行）
5. URL の `?entry=` に別の取引先の入金 id・取り消し済みの id を入れる: 別の取引先のものは開かず、取り消し済みは内容だけ → Task 6 の Playwright とページの読み取り

---

### Task 1: 円の整形を core に寄せ、返金・取消・修正・内訳・取引先の文言の規則（rules）と legacy の規則の期待値

**Files:**
- Modify: `src/core/decimal.ts`・`decimal.test.ts`（`formatYen`）、`src/core/overpay.ts`、`src/features/settlements/rules/cash.ts`・`settlement-text.ts`・`components/cash-card.tsx`（重複の `yen` と直書きを `formatYen` に）
- Modify: `src/features/settlements/rules/cash.ts`・`cash.test.ts`（3b の規則と文言）
- Create: `src/features/partners/rules/partner-activity.ts`、`partner-activity.test.ts`
- Modify: `src/legacy-port/services/settlement-balance-service.test.ts`・`partner-activity-service.test.ts`（移した `it` を消す）、台帳 `docs/superpowers/plans/2026-12-04-domain-port-test-ledger.md`

**Interfaces:**
- Consumes: 3a の `planFifo`・`CASH_MESSAGES`・`entryDateRequiredMessage`・`cashErrorCopy`・`CASH_BUSY`・`Side`、`cashLabel`・`sideLabel`、`formatN0`・`formatDateSlash`・`Id`・`DateOnly`、`core/list-query` の `pick`・`first`・`parsePage`
- Produces:
  - `src/core/decimal.ts`: `formatYen(n: number): string`（`{N0} 円`。負は `-1,500 円`）。`core/overpay.ts`・`cash.ts`・`settlement-text.ts` の `const yen` と `cash-card.tsx` の直書きはこれにする（`document-amounts.ts` の `yen` は「円」を付けないので別のまま）
  - `cash.ts` の文言: `CASH_MESSAGES` に `alreadyCancelled`・`refundNonPositive`・`refundOverBalance`・`refundBeforeEntry`、`refundLabel(side)`（返金／返還）、`refundDateRequiredMessage(side)`、`defaultRefundMemo(side)`、`cashEntryKindLabel(side, amount)`（入金・返金・出金・返還）、`yenPhrase(n)`、`shortageMessage(side, newAmount, claim, refund)`、`cancelBlockedMessage(side, refundTotal)`、`cashEditCopy(side)`、`relatedRefundCopy(side, i: { forCancel: boolean; originalAmount: number; newAmount: number; refundTotal: number; count: number })`、`cancelConfirmCopy(side, amount)`（Web で足す: 題「{入金|出金}の取消」、fact「この{入金|返金|出金|返還}を取り消します。」、確定「取り消す」）、`refundCopy(side, i: { partnerName: string; balance: number })`、`cashSummaryTitle(side, amount)`、`CASH_BUSY` に `replace`・`cancel`、`refundBusy(side)`。`cashErrorCopy` の「入力不足」に `refundDateRequiredMessage(side)` を足す
  - `cash.ts` の規則: `keptRefunds<T extends { id: string }>(related: readonly T[], cancelRefundIds: readonly string[]): T[]`（取り消すと答えたもの以外は残す。WinUI `KeptRelatedRefunds`）、`asksAboutRefunds(i: { amount: number; newAmount: number | null; relatedCount: number }): boolean`（`newAmount` null = 取消。正の入金で関連が 1 件以上、かつ取消か減額のときだけ true。PAD.xaml.cs:461-470）、`type ReplaceClaim = { id: string; unitId: string; amount: number; allocationDate: DateOnly; createdAt: string }`、`replaceShortage(side, newAmount, claims: readonly ReplaceClaim[], keptRefundTotal: number): string | null`（順に `min(充当, 残り)` を足した額で `新 − 付け直す額 − 残す返金 < 0` なら不足の文言。部屋は見ない＝WinUI の試算）、`planReapply(claims: readonly ReplaceClaim[], newAmount: number, entryDate: DateOnly, rooms: Readonly<Record<string, number>>): { unitId: string; amount: number; allocationDate: DateOnly }[]`（充当日 → 作成時刻 → id の順に `min(充当, 残り, その請求の残りの部屋)`、部屋は使った分だけ減らす、充当日は元と入金日の遅い方、0 の行は作らない）
  - `cash.ts` の内訳: `type BreakdownRow = { kind: "entry"; label: string; amount: number; date: DateOnly } | { kind: "claim"; label: string; unitNumber: string; amount: number; date: DateOnly } | { kind: "refund"; label: string; amount: number; date: DateOnly } | { kind: "unallocated"; amount: number }`、`cashEntryBreakdownRows(e: { side: Side; amount: number; entryDate: DateOnly }, claims: readonly { unitNumber: string; amount: number; allocationDate: DateOnly }[], refunds: readonly { amount: number; refundDate: DateOnly }[]): BreakdownRow[]`（未充当 = 正なら 額 − 充当 − 返金、負は 0。取り消した入金でも生きている充当だけで出す。取り消した入金の未充当は 0（WinUI の `UnallocatedOf`）。入力 `e` に `cancelled: boolean` を持つ＝WinUI `DescribeCashEntry`）、`cashEntryBreakdownLines(side, rows): string[]`
  - `cash.ts` の入力（zod。issue は path `[]`。3a と同じ書き方）: `RefundPartnerBalanceInput { partnerId: Id; side; amount: number; refundDate: string; memo?: string }`（順: 1 未満・整数でない → `refundNonPositive` → int32 超え → `amountTooLarge` → 日付 → `refundDateRequiredMessage`。memo は trim、空は null）、`CancelCashEntryInput { entryId: Id; cancelRefundIds: Id[] }`、`ReplaceCashEntryInput { entryId: Id; side; amount: number; entryDate: string; memo?: string; cancelRefundIds: Id[] }`（順: 0・NaN・整数でない → `zeroAmount` → 絶対値が int32 超え → `amountTooLarge` → 日付 → `entryDateRequiredMessage`。負は通す）
  - `partner-activity.ts`: `PARTNER_LOG_KINDS = ["purchase","sales","issue","receivable","payable","receipt","disbursement","offset","carryover"] as const`、`type PartnerLogKind`、`LOG_KIND_LABEL`、`SAME_DAY_RANK: Record<PartnerLogKind, number>`（入出金 3・相殺／繰越 2・請求／支払 1・ほか 0。PAS:176-183）、`comparePartnerLogs(a, b)`（`{ date; kind; createdAt; id }` を 日付 → 順位 → 作成時刻 → id の降順）、`cashLogTitle(side, amount, cancelled)`、`documentTotalsText(ex, inc)`（WinUI `DocumentTotalsDisplay.Format`）、`purchaseLogAmountText(i: { ex: number; inc: number; unconfirmed: boolean })`（未確定かつ両方 0 なら「未確定」）、`isAlertAmount(ex: number, inc = 0)`（どちらかが正）、`purchaseActivityText(count, total)`・`salesActivityText(count, total)`、`PARTNER_LIST_COPY`・`PARTNER_DETAIL_COPY`（題・カードの 4 行・列・空・絞り込みの語・［一覧へ］）、`type PartnerListFilter = { partnerId: string | null; purchase: "all" | "needs"; sales: "all" | "needs"; q: string }`・`parsePartnerListFilter(query)`・`toPartnerListQuery(f)`、`type PartnerLogFilter = { kinds: PartnerLogKind[]; from: DateOnly | null; to: DateOnly | null; page: number }`・`parsePartnerLogFilter(query)`（`kinds` は `,` 区切り、無い・不正は全部、日付は片方だけでも可、逆でも入れ替えない（WinUI は 0 件））・`toPartnerLogQuery(f, open?: { entry?: string; refund?: "receivable" | "payable" })`（既定の値は書かない。`open` は詳細のダイアログを開く `entry`・`refund` の値を足す）

- [ ] **Step 1: 落ちるテストを書く**
  - `decimal.test.ts`: `formatYen(0) = "0 円"`、`(1234567) = "1,234,567 円"`、`(-1500) = "-1,500 円"`
  - `cash.test.ts`（`describe` に元の C# 名）:
    - `Refund_fifo_links_multiple_sources_in_full`: `planFifo([{E1, 2098-08-01, 30000}, {E2, 2098-08-02, 20000}], 50000, "2098-08-10")` → `[{E1,30000},{E2,20000}]`・`remaining 0`
    - `Cash_entry_breakdown_includes_claim_refund_and_unallocated` と Web 版のみ `cash_entry_breakdown_rows_carry_label_amount_date`: `cashEntryBreakdownRows({ side: "receivable", amount: 700000, entryDate: "2098-08-20" }, [{ unitNumber: "INV-209808-001", amount: 500000, allocationDate: "2098-08-20" }], [{ amount: 200000, refundDate: "2098-08-21" }])` = `[{entry, 入金, 700000}, {claim, 請求, INV-209808-001, 500000}, {refund, 返金, 200000, 08-21}, {unallocated, 0}]`。`cashEntryBreakdownLines` = `["入金 700,000 円　2098/08/20", "充当（請求）", "  INV-209808-001  500,000 円  2098/08/20", "返金", "  200,000 円  2098/08/21", "未充当  0 円"]`。充当・返金が無い支払の返還 −2000 → `["返還 -2,000 円　…", "充当（支払） なし", "返還 なし", "未充当  0 円"]`
    - `yenPhrase`: 600000 → `"60万"`、0 → `"0万"`、1500 → `"1,500円"`、−1500 → `"-1,500円"`。`shortageMessage("receivable", 600000, 500000, 200000)` = 「入金60万では請求へ50万・返金20万と記録されていて10万足りません」、`("receivable", 500000, 500000, 200000)` は「…20万足りません」、`("receivable", -1500, 0, 0)` = 「入金-1,500円では請求へ0万・返金0万と記録されていて1,500円足りません」。`cancelBlockedMessage("receivable", 200000)` = 「実際に返した返金20万が残っているときは、この入金を取り消せません。」、支払は「実際に戻した返還…この出金を…」
    - `keptRefunds`: 関連 [R1, R2]・取り消す [R1] → [R2]、取り消す [] → [R1, R2]、関連に無い id は無視
    - `asksAboutRefunds`: 正 7000 → 5000・関連 1 → true、7000 → 7000（日付だけ）→ false、7000 → 8000 → false、取消・関連 1 → true、関連 0 → false、負の入金 → false
    - `replaceShortage`/`planReapply`: 充当 [U1 1000（08-20）, U2 800（09-05）]・新 1500・部屋 {U1:1000, U2:800} → `[{U1,1000,08-20},{U2,500,09-05}]`。同じ請求への 2 行 [U 2000（09-01）, U 3000（09-02）]・新 4000・部屋 {U:5000} → `[{U,2000},{U,2000}]`。入金日 09-03 が元の充当日 09-01 より後 → その行の充当日は 09-03。部屋 0 → 行を作らない。`replaceShortage` は 新 500000・充当 [500000]・返金 200000 → 文言、新 700000 → null
    - zod: `RefundPartnerBalanceInput` の 0・1.5 → 「返す金額は0より大きくしてください。」、2147483648 → 「金額が大きすぎます。」、日付 `""` → 「返金日を入力してください。」（支払は「返還日…」）、memo `"  "` → null。`ReplaceCashEntryInput` の 0 → 「金額は0より大きい値を入力してください。」、−1500 は通る、−2147483649 → 「金額が大きすぎます。」、日付なし → 「入金日を入力してください。」
    - 文言: `cashEditCopy("payable").caption`、`relatedRefundCopy("receivable", { forCancel: false, originalAmount: 700000, newAmount: 500000, refundTotal: 200000, count: 1 })` の fact「入金額を 700,000円 → 500,000円 に変更します。」・detail「この入金には、200,000円の返金記録があります。」・question・noCaption、count 2 の「合計 」、`refundCopy("payable", { partnerName: "山田商店", balance: 2000 }).detail` = 「取引先：山田商店\n現在の未充当出金：2,000 円」、`cashErrorCopy("receivable", { message: "返金日を入力してください。" }).title` = 「入力不足」
  - `partner-activity.test.ts`（`describe("PartnerActivityServiceTests")` に元の名）:
    - `Same_day_logs_put_disbursement_above_payable_above_purchase`・`Same_day_logs_put_receipt_above_receivable_above_sales`: 同じ日・作成時刻の 出金・支払・仕入（入金・請求・販売）を逆に並べて `comparePartnerLogs` で並べると 出金 → 支払 → 仕入。日付が新しい行が先、同じ日・同じ種別は作成時刻 → id の降順
    - `Refund_log_title_says_refund_not_receipt`: `cashLogTitle("receivable", 1500, false) = "入金"`、`(…, -500, false) = "返金"`、`("payable", -500, true) = "返還（取消済）"`
    - `documentTotalsText`: (0, 800) → 「内税 800 円」、(500, 300) → 「外税 500 円／内税 300 円」、(0, 0) → 「外税 0 円」。`purchaseLogAmountText({ ex: 0, inc: 0, unconfirmed: true })` = 「未確定」、`({ ex: 1000, inc: 0, unconfirmed: true })` = 「外税 1,000 円」。`purchaseActivityText(12, 900000)` = 「仕入 12件 / 支払 900,000円」。`isAlertAmount(0, 0)` false、`(0, 1)` true、`(-500)` false
    - フィルタ: `parsePartnerListFilter({ purchase: "needs", q: " 山田 " })` → `{ partnerId: null, purchase: "needs", sales: "all", q: "山田" }`、不正な id は null。`parsePartnerLogFilter({ kinds: "receipt,disbursement,x" })` → `kinds [receipt, disbursement]`、`{}` → 全部・期間 null・page 1、`{ from: "2098-08-31", to: "2098-08-01" }` は入れ替えない。`toPartnerLogQuery(parsePartnerLogFilter({}))` = `""`、`toPartnerLogQuery(parsePartnerLogFilter({ kinds: "receipt" }), { entry: E })` = `"kinds=receipt&entry=E"`、`parsePartnerLogFilter` は `entry`・`refund` を読まない（条件に入れない）
- [ ] **Step 2: 走らせて落ちるのを見る** — `npx vitest run --project unit src/core/decimal.test.ts src/features/settlements/rules src/features/partners/rules`（FAIL）
- [ ] **Step 3: 実装する**（純関数だけ。`formatYen` に寄せたあと、3a の既存のテスト（`cash.test.ts`・`settlement-text.test.ts`・`overpay.test.ts`）が変わらず通ること）
- [ ] **Step 4: 通るのを見る** — 同じコマンドで PASS
- [ ] **Step 5: legacy から消す**（`feature-rules` スキルの手順 5）— BalTests の `Refund_fifo_links_multiple_sources_in_full`・`Cash_entry_breakdown_includes_claim_refund_and_unallocated`・Web 版のみ `cash_entry_breakdown_rows_carry_label_amount_date`、PATests の `Same_day_*` 2 件・`Refund_log_title_says_refund_not_receipt` を消す（`Refund_fifo_*` の「未充当 0」「返金充当 2 行」は Task 2 の結合 S23 が見る）。使わなくなった import・ヘルパーも消す。台帳の `SettlementBalance`・`PartnerActivityService` の行に日付と移し先を足す。`npx vitest run --project unit src/legacy-port` が PASS
- [ ] **Step 6: `node scripts/verify.mjs` を通す**
- [ ] **Step 7: コミット** — `git add src/core/decimal.ts src/core/decimal.test.ts src/core/overpay.ts src/features/settlements/rules src/features/settlements/components/cash-card.tsx src/features/partners/rules src/legacy-port/services docs/superpowers/plans/2026-12-04-domain-port-test-ledger.md && git commit`（「feat: 返金・取消・修正と取引先のログの規則と文言」）

レビュー: `harness:harness-reviewer` と `winui-parity-reviewer`（`yenPhrase` の万と 0、不足の試算、付け直しの順と部屋、残す返金の既定、内訳の未充当、同じ日の順位、文言の写し）。

### Task 2: 返金／返還と取消（server）と、入金から始まるロック

**Files:**
- Create: `src/features/settlements/server/refund-partner-balance.ts`・`refund-partner-balance.int.test.ts`、`cash-entry-scope.ts`、`cancel-cash-entry.ts`・`cancel-cash-entry.int.test.ts`
- Modify: `src/core/overpay.ts`・`overpay.test.ts`（`partnerId`）、`src/features/settlements/server/cash-state.ts`（`writeSettlementState` の `opts`・`overpayOf`）・`post-cash.ts`・`void-settlement-unit.ts`（知らせの値を `overpayOf` で）、`overpay` を `toEqual` で見ている結合テスト（`partnerId` を足す: `cash-state.int.test.ts`・`close-settlement-unit.int.test.ts`・`post-cash.int.test.ts`・`save-settlement-unit.int.test.ts`、`src/features/purchases/server/save-purchase.int.test.ts`・`settle-purchase-line.int.test.ts`、`src/features/sales/server/save-sales.int.test.ts`。漏れは `grep -rln "overpay" src --include=*.test.ts` で確かめる）、`cash.concurrency.int.test.ts`（足す。`afterAll` で `cash_refund_allocations` も消す）、`src/features/settlements/index.ts`（入力 2 つ・関数 2 つ）
- Modify: `src/legacy-port/services/settlement-balance-service.test.ts`、台帳

**Interfaces:**
- Consumes: Task 1 の zod・`keptRefunds`・`cancelBlockedMessage`・`CASH_MESSAGES`・`defaultRefundMemo`、3a の `planFifo`・`readPartnerBalance`・`writeSettlementState`・`sortableTime`・`CANCEL_MARK`・`seedCash`・`seedInvoices`・`postCash`・`applyPartnerBalance`
- Produces:
  - `type Overpay = { side; partnerId: string; amount: number; balance: number }`（`core/overpay.ts`。［取引先を開く］の行き先のため）、`overpayOf(tx: Db, partnerId: string, side: Side, amount: number): Promise<Overpay>`（`cash-state.ts`。`balance` は書いた後の `readPartnerBalance`。3a の 3 つの作り手 `settleUnitCash`・`postCash`・`voidSettlementUnit` もこれにする）
  - `writeSettlementState(tx: Db, unitId: string, opts?: { clearSettledIfNoCash?: boolean }): Promise<{ overpay: Overpay | null }>`（`clearSettledIfNoCash` で取り消していない充当の和が 0 なら、`settleUnitCash` に渡す `hasBeenFullySettled` を false にする＝WinUI `ClearSettledFlagIfNoCash`。取消だけが使う）
  - `refundPartnerBalance(userId: string, input: RefundPartnerBalanceInput, db: Db = getDb()): Promise<void>` — 取引先が無い・自社 → `notFound()` → その取引先・side の取り消していない正の入金を ID 昇順で `FOR UPDATE` → ロックした入金の未充当を `cash_entry_balances` から読み直す → 額 > `min(readPartnerBalance, ロックした和)` なら `refundOverBalance` → `planFifo(…, 額, 返金日)` の `remaining > 0` なら `refundBeforeEntry` → 負の入金の行（memo は入力か `defaultRefundMemo`）と返金充当（FIFO 満額）
  - `cash-entry-scope.ts`: `lockCashEntryScope(tx: Db, entryId: string): Promise<{ entry: { id: string; side: Side; partnerId: string; amount: number; entryDate: DateOnly; memo: string | null }; related: { id: string; amount: number; entryDate: DateOnly }[]; unitIds: string[] }>`（Global Constraints の ①〜④。充当先 = その入金と関連の返金の充当（取消を問わない。WinUI `AllocatedUnitIds`）の先で、削除していない請求／支払。関連の返金 = その入金を原資とする取り消していない返金充当の先の、取り消していない負の入金（入金日 → 作成時刻 → id）。無い → `notFound()`、取消済 → `CASH_MESSAGES.alreadyCancelled`（rule_violation）、増えた → `conflict()`。①の後に取り消された返金は related から落ちるだけ）
  - `cancelCashEntry(userId: string, input: CancelCashEntryInput, db: Db = getDb()): Promise<{ overpay: Overpay | null }>` — `lockCashEntryScope` → 前の未充当 → 正の入金で `keptRefunds(related, ids)` が残れば `cancelBlockedMessage(side, Σ|残す返金の額|)` → 取り消す返金と入金それぞれの 請求充当・返金充当（原資側も返金側も）・行を `CANCEL_MARK` → `unitIds` を `writeSettlementState(tx, id, { clearSettledIfNoCash: true })` → 後の未充当。差 > 0 なら `overpayOf(tx, partnerId, side, 差)`

- [ ] **Step 0: 知らせの値に `partnerId`** — `Overpay` に足し、3a の 3 つの作り手を `overpayOf` にし、上の結合テストの期待値に `partnerId` を足す（動きは変えない）。`npx vitest run --project unit src/core` と `npx vitest run --project integration src/features/settlements src/features/purchases src/features/sales` が PASS
- [ ] **Step 1: 落ちる結合テストを書く**（`withRollback`、2098 年。額は WinUI のテストのまま。`seedInvoices` の対象額は 数量 × 100 円）
  - `refund-partner-balance.int.test.ts`:
    - `Apply_and_refund_partner_balance`: 入金 200000（08-01、充当なし）と 300000 の請求 → 200000 を 09-05 で充当 → `allocated_total 200000`・`difference 100000`・未充当 0・充当日 09-05 → 入金 50000（09-06）→ 50000 を 09-07 で返金 → 未充当 0、−50000 の行（memo「未充当入金の返金」）、返金充当 1 行 50000 の原資は 50000 の入金、その入金の未充当 0
    - S23（`Refund_fifo_links_*` の結合）: 3000（08-01）・2000（08-02）から 5000 を 08-10 で → 負の行 1・返金充当 2（3000・2000）・未充当 0。S22: 10000 から 3000（08-21）・2000（08-22）→ 負の行 2・返金充当 2・未充当 5000
    - `Refund_rejects_date_before_source_receipt`: 50000（08-20）から 08-10 で 50000 → `refundBeforeEntry`、負の行は無い
    - S21（2 入金を 1 請求へ）は 3a の `apply-partner-balance.int.test.ts`「FIFO…」と同じ形なので足さない（台帳に書く）
    - WinUI `Partner_refund_clears_unallocated_receipt`: 5000 の請求に 7000 → 未充当 2000 → 2000 を返金 → 未充当 0（ログの「返金」・−2000 は Task 4）
    - 未充当を超える額・未充当 0 → `refundOverBalance`。支払の側は memo「未充当出金の返還」。別の取引先の入金は使わない。停止中の取引先も返金できる。版と請求／支払の行は変わらない
  - `cancel-cash-entry.int.test.ts`:
    - `Full_receipt_cancel_clears_settled_flag_to_unpaid`: 1000 の請求に 1000 → 取消 → `has_been_fully_settled false`・`allocated_total 0`・`cash_progress "unpaid"`・`needs_settlement false`。入金の行は残り `cancelled true`・`cancelled_by = USER`。version と版の数は前と同じ
    - 旗を下ろすのは充当 0 のときだけ: 5000 の請求に 3000・2000 の 2 入金（決済済み・旗 true）→ 3000 を取消 → `partial`・`needs_settlement true` → 2000 も取消 → `unpaid`・`needs_settlement false`
    - `Allocation_overpay_apply_cancel_and_refund`（額は C# の 100 倍）: 10000 の請求 A に 15000 → A は paid・未充当 5000・入金の行 1 → 8000 の請求 B に 5000 を充当 → B `partial`・未充当 0・入金の行は増えない → その入金を取消 → A・B とも `allocated_total 0`・`unpaid`・未充当 0 → A に 15000 を入れ直し → 未充当 5000 → 5000 を返金 → 未充当 0・取り消していない充当の数は返金の前と同じ・A `allocated_total 10000`
    - `S16_cancel_rejects_when_related_refund_is_kept`: 500000 の請求に 700000・200000 を返金（08-21）→ `cancelRefundIds []` で取消 → 「実際に返した返金20万が残っているときは、この入金を取り消せません。」、入金も返金も取り消されない
    - `S16_cancel_also_cancels_refund_when_not_actually_refunded`: 同じ形で `cancelRefundIds [R]` → 入金と返金が取消・取り消していない返金充当 0・未充当 0・請求 `difference 500000`・`allocated_total 0`。`overpay null`
    - S18: 5000 の請求に 7000・2000 を返金 → 返金だけを取消 → 入金は生きている・未充当 2000・`overpay { side: "receivable", amount: 2000, balance: 2000 }`（PAD の知らせ）。S24: 充当なしの 4000 から 1500 を返金 → 返金を取消 → 未充当 4000
    - 二重: 取り消した入金をもう一度 → 「すでに取り消されています。」。BalTests:749 の形（未確定に戻して出金 3200 の充当が全部外れた支払）の出金を取消 → 止まらず、支払の状態は変わらない（取り消した充当の先も書き戻す対象）
  - `cash.concurrency.int.test.ts` に（3a と同じ `race`。どれも「そのロックを外すと待ちの数が足りずに落ちるか、合計を超える」形）:
    - 返金と充当を同時（未充当 1000 の入金 1 つ、`lockEntry`）: 先の方だけ通り、後は `overBalance`（充当）か `refundOverBalance`（返金）。その入金の請求充当＋返金充当は 1000
    - 返金と返金を同時: 同じ。片方だけ通る
    - 返金のロックの文の後にコミットされた入金（3a の 3 本目と同じ作り。`cash_refund_allocations` を `ACCESS EXCLUSIVE` で止める）: 先の返金は `refundOverBalance`、後の充当は通る。新しい入金の充当＋返金充当は 1000
    - 取消と充当を同時（入金 3000 = 請求 U1 に 1000・未充当 2000、U2 は 2000、`lockEntry`）: 取消が先 → 充当は `overBalance`。充当が先 → 取消は `CONFLICT_MESSAGE`、U2 の充当 2000 はそのまま。どちらも全部の入金で `cash_entry_balances.unallocated_amount >= 0`
    - 取消と締め直しを同時（5000 の請求に 5000、`lockUnit`。2 つの順）: 締め直し（`edit("40")`）が先 → 取消の後、その入金の取り消していない充当 0（締め直しが足した残す行も）・請求 `allocated_total 0`・`unpaid`・旗 false。取消が先 → 対象 4000・充当 0
    - 同じ入金を 2 人が同時に取消: 片方だけ通り、後は「すでに取り消されています。」
    - 取消と返金を同時（5000 の請求に 7000、`lockEntry`。2 つの順）: 返金（2000）が先 → 取消（`cancelRefundIds []`）は `CONFLICT_MESSAGE`（①で読んでいない返金。`lockCashEntryScope` の読み直しを外すと、返金充当が取り消されて繋がっていない返金が残り落ちる）。取消が先 → 返金は `refundOverBalance`。どちらも `cash_entry_balances.unlinked_refund_amount` の和が 0
- [ ] **Step 2: 走らせて落ちるのを見る** — `npx vitest run --project integration src/features/settlements/server/refund-partner-balance.int.test.ts src/features/settlements/server/cancel-cash-entry.int.test.ts src/features/settlements/server/cash.concurrency.int.test.ts`（FAIL）
- [ ] **Step 3: 実装する**（`import "server-only"`・責務コメント・`runInTransaction` の 1 つ。返金は `applyPartnerBalance` のロックと読み直しの形を写す）
- [ ] **Step 4: 通るのを見る** — 同じコマンドと `npx vitest run --project integration src/features/settlements src/features/purchases src/features/sales` が PASS
- [ ] **Step 5: legacy から消す**（`feature-rules` の手順 5）— BalTests の `Full_receipt_cancel_clears_settled_flag_to_unpaid`・`Apply_and_refund_partner_balance`・`Allocation_overpay_apply_cancel_and_refund`・`Refund_rejects_date_before_source_receipt`・`S16_*` 2 件を消し、台帳に移し先。`npx vitest run --project unit src/legacy-port` が PASS
- [ ] **Step 6: `node scripts/verify.mjs` を通す**
- [ ] **Step 7: コミット** — `git add src/core/overpay.ts src/core/overpay.test.ts src/features/settlements/server src/features/settlements/index.ts src/features/purchases/server src/features/sales/server src/legacy-port/services/settlement-balance-service.test.ts docs/superpowers/plans/2026-12-04-domain-port-test-ledger.md && git commit`（「feat: 未充当の返金／返還と入出金の取消」）

レビュー: `harness:harness-reviewer`（ロックの順・読み直し・ロックした入金だけを原資・旗を下ろすのは取消だけ・version と版を書かない）と `winui-parity-reviewer`（返金の FIFO・取消で残す返金・旗・知らせの額）。

### Task 3: 入出金の修正（server）

**Files:**
- Create: `src/features/settlements/server/replace-cash-entry.ts`・`replace-cash-entry.int.test.ts`
- Modify: `cash.concurrency.int.test.ts`（足す）、`src/features/settlements/index.ts`（`ReplaceCashEntryInput`・`replaceCashEntry`）
- Modify: `src/legacy-port/services/settlement-balance-service.test.ts`、台帳

**Interfaces:**
- Consumes: Task 1 の `ReplaceCashEntryInput`・`keptRefunds`・`replaceShortage`・`planReapply`・`ReplaceClaim`・`CASH_MESSAGES`、Task 2 の `lockCashEntryScope`・`writeSettlementState`・`overpayOf`、3a の `readPartnerBalance`・`sortableTime`・`CANCEL_MARK`
- Produces: `replaceCashEntry(userId: string, input: ReplaceCashEntryInput, db: Db = getDb()): Promise<{ id: string; overpay: Overpay | null }>` — 次の順（SBS:1256-1351）:
  1. `lockCashEntryScope`。`entry.side !== input.side` → `notFound()`。前の未充当を読む
  2. 元の取り消していない請求充当を `ReplaceClaim[]` で読む（作成時刻は `sortableTime`）。残す返金 = `keptRefunds(related, cancelRefundIds)`、残す額 = 元の入金からその返金への取り消していない返金充当の額の和（WinUI の返金の全額でなく。計画で決めたこと 12）
  3. `replaceShortage` が文言を返せば rule_violation。残す返金の返金日が新しい入金日より前なら `refundBeforeEntry`
  4. 元の入金と取り消す返金を、Task 2 と同じく充当・返金充当ごと `CANCEL_MARK`
  5. 新しい行（side・取引先・新しい入金日・額・`memo = input.memo ?? 元の memo`・`replaces_entry_id = 元`）
  6. 元の充当先を `writeSettlementState` して `difference` を読み、部屋 = `max(0, difference)` → `planReapply` → 充当を入れる → 残す返金に新しい行からの返金充当（2 の額）
  7. `scope.unitIds` を `writeSettlementState`（旗は下ろさない）→ 後の未充当。差 > 0 なら `overpayOf(tx, partnerId, side, 差)`

- [ ] **Step 1: 落ちる結合テストを書く**（`withRollback`、2098 年）
  - `Replace_cash_entry_cancels_original_and_posts_new`: 500000 の請求に 500000（08-20）→ 400000・08-21・memo「修正」で修正 → 元は取消、新しい行 400000（`replaces_entry_id` = 元）、請求 `difference 100000`・`needs_settlement true`
  - S15: 3000 に 3000（08-20）→ 3000・08-18 で修正 → 新しい充当の充当日は 08-20（元のまま）。08-25 で修正 → 08-25。S19: 日付だけの修正 → 元の行は 08-20・3000 のまま、新しい行は新しい日付・3000
  - `S17_replace_overpaid_receipt_and_cancel_matching_refund`: 500000 の請求に 700000・200000 を返金（08-21）→ 500000 に `cancelRefundIds [R]` → 元と返金が取消・生きている入金の和 500000・未充当 0・請求 `difference 0`・`paid`。S17b: 支払で同じ（5000・7000・返還 2000 → 5000）→ `difference 0`
  - `Replace_does_not_silently_cancel_related_refund`: 同じ形で `cancelRefundIds []`・500000 → 「入金50万では請求へ50万・返金20万と記録されていて20万足りません」、元も返金も生きている。`S17_keep_refund_rejects_when_new_receipt_cannot_cover_claim_and_refund`: 600000 → 「…10万足りません」
  - 残す返金の付け直し: 700000・返金 200000 → 750000 に増額（聞かない）→ 返金は生きていて新しい行からの返金充当 200000・新しい行の未充当 50000・`overpay { amount: 50000, balance: 50000 }`。返金日 08-21 より後の 08-25 で修正 → `refundBeforeEntry`
  - 複数の原資の返金（計画で決めたこと 12）: 3000（08-01）・2000（08-02）から 5000 を返金（08-10）→ 3000 の入金を 4000 に増額 → 新しい行からの返金充当 3000・2000 の入金の返金充当はそのまま・返金の返金充当の和 5000・未充当 1000
  - 部屋: 1 入金を 2 請求へ（S20: 1000 の請求に 1800 → 800 の請求に 800 を充当）→ 1500 に修正 → 1 件目 1000・2 件目 500、2 件目は `partial`・`needs_settlement true`。同じ請求に 2 行（5000 の請求へ未充当から 2000（09-01）・3000（09-02））→ 4000 に修正 → 充当 2000・2000・`allocated_total 4000`
  - 返金の行の修正（WinUI どおり）: 返金 −2000 を −1500 に → 「入金-1,500円では請求へ0万・返金0万と記録されていて1,500円足りません」。+1000 に → 通り、返金は取消・新しい行は正の 1000（入金になる）・原資の未充当は返金の分だけ戻る
  - 取り消した入金 → 「すでに取り消されています。」、side の違い → not_found、version と版は変わらない
  - `cash.concurrency.int.test.ts` に:
    - 修正と充当を同時（入金 3000 = U1 に 1000・未充当 2000、U2 は 2000、`lockEntry`。2 つの順）: 修正（1000 へ）が先 → 充当は `overBalance`。充当が先 → 修正は `CONFLICT_MESSAGE`。どちらも全部の入金で `unallocated_amount >= 0`
    - 修正と返金を同時（5000 の請求に 7000、`lockEntry`。2 つの順）: 返金（2000）が先 → 修正（5000・`cancelRefundIds []`）は `CONFLICT_MESSAGE`。修正が先 → 返金は `refundOverBalance`。どちらも `cash_entry_balances.unlinked_refund_amount` の和が 0（繋がっていない返金ができない）
- [ ] **Step 2: 走らせて落ちるのを見る** — `npx vitest run --project integration src/features/settlements/server/replace-cash-entry.int.test.ts src/features/settlements/server/cash.concurrency.int.test.ts`（FAIL）
- [ ] **Step 3: `replace-cash-entry.ts` を書く**
- [ ] **Step 4: 通るのを見る** — 同じコマンドで PASS
- [ ] **Step 5: legacy から消す** — BalTests の `Replace_cash_entry_cancels_original_and_posts_new`・`S17_*` 2 件・`Replace_does_not_silently_cancel_related_refund` を消し、台帳に移し先。`npx vitest run --project unit src/legacy-port` が PASS
- [ ] **Step 6: `node scripts/verify.mjs` を通す**
- [ ] **Step 7: コミット** — `git add src/features/settlements/server src/features/settlements/index.ts src/legacy-port/services/settlement-balance-service.test.ts docs/superpowers/plans/2026-12-04-domain-port-test-ledger.md && git commit`（「feat: 入出金の修正」）

レビュー: `harness:harness-reviewer`（ロック・読み直しの後に充当を読む・書き戻しの範囲）と `winui-parity-reviewer`（不足の試算と文言・付け直しの順と部屋と充当日・残す返金・要精算）。

### Task 4: 取引先の読み取り（一覧・集計・ログ）と入出金の内容

**Files:**
- Create: `src/features/partners/server/partner-summaries.ts`・`partner-summaries.int.test.ts`、`partner-logs.ts`・`partner-logs.int.test.ts`、`src/features/partners/index.ts`
- Create: `src/core/line-caption.ts`・`line-caption.test.ts`（`lineCaption` を `purchases/rules/purchase-list.ts` から、`salesLineCaption` を `sales/rules/sales-list.ts` から移す。テストも移し、元のファイルは import に直す）
- Modify: `src/features/settlements/server/settlement-forms.ts`（`getCashEntryDetail`）・`settlement-forms.int.test.ts`、`src/features/settlements/index.ts`
- Modify: `src/legacy-port/services/settlement-balance-service.test.ts`（`Partner_activity_summary_keeps_unconfirmed_out_of_open`）、`partner-activity-service.test.ts` を**消す**、`src/legacy-port/store/settlement-query.test.ts`（`QueryCashEntriesForPartner_filters_kind`）、台帳

**Interfaces:**
- Consumes: Task 1 の partners の rules、`partnerActivitySummaries`（ビュー）、`core/line-caption`・`itemSpecLabel`・`escapeLike`、masters の `BASE_SPEC_NAME`（index）
- Produces:
  - `type PartnerSummary = typeof partnerActivitySummaries.$inferSelect`
  - `listPartnerSummaries(filter: PartnerListFilter, db: Db = getDb()): Promise<PartnerSummary[]>`（ビュー。並びは名前順（WinUI の本番 PartnerActivitySummaryReader.cs:49）→ id。要対応 = その系統の 未算入（外税・内税）・未入金／未出金・未充当のどれかが正。キーワードは名前の `ILIKE`）、`listPartnerOptions(db?): Promise<{ id: string; name: string }[]>`、`sumPartnerSummaries(db?): Promise<Omit<PartnerSummary, "partnerId" | "partnerName" | "isSupplier" | "isCustomer">>`（ビュー全体の SQL の sum。絞り込みに関係なく）
  - `getPartnerSummary(partnerId: string, db?): Promise<PartnerSummary | null>`（ビューの SQL（`views.ts`:240-312）を取引先 1 件に絞って写し、最後の条件だけ `p.id = $1 AND NOT p.is_system_company`（停止中も出す）。無い・自社は null）
  - `type PartnerLogRow = { kind: PartnerLogKind; date: DateOnly; id: string; number: string; title: string; deliveryDate: string; detail: { title: string; caption: string }[]; amountText: string; memo: string; cancelled: boolean; href: string | null; cashEntryId: string | null; canEditCash: boolean }`、`listPartnerLogs(partnerId: string, filter: PartnerLogFilter, db?): Promise<{ rows: PartnerLogRow[]; hasNext: boolean }>` — 1 つの `UNION ALL`（仕入: その取引先の取り消していない `kind = purchase`、販売: 得意先、出庫: 明細の仕入先がその取引先の販売、請求／支払: 取り消していないもの、入出金: その取引先の全部（取消も））に種別・期間の WHERE、`ORDER BY 日付 DESC, 順位 DESC（SAME_DAY_RANK の CASE）, created_at DESC, id DESC, 種別 DESC`（同じ販売が販売と出庫の両方になるので最後に種別。販売が上・出庫が下。WinUI は販売を先に足す安定な並べ替え）、`LIMIT 51 OFFSET (page−1)×50`。そのページの行だけ明細・番号を読み、文は partners の rules で作る。入出金の番号 = 取り消していない充当の先頭、無ければ取り消した充当の先頭（先頭 = 充当の作成時刻 → id の古い方）の請求／支払の番号、href はその請求／支払。仕入の href は `/purchases/{明細の品目の区分}/{id}`（在庫のログ `inventory-text.ts`:102 と同じ）、販売・出庫は `/sales/{id}`、請求は `/invoices/{id}`、支払は `/payments/{id}`。品目の行は仕入一覧の `specTitle` と同じ規則（規格を使う区分で、ベースでも「規格1」…の既定名でもない規格だけ名前を出す）。販売の品目の行の頭は明細の仕入先名（無ければ「-」）、出庫は得意先名
  - `getCashEntryDetail(entryId: string, db?): Promise<CashEntryDetail | null>`、`type CashEntryDetail = { id: string; side: Side; partnerId: string; amount: number; entryDate: DateOnly; memo: string | null; cancelled: boolean; claims: { unitNumber: string; amount: number; allocationDate: DateOnly }[]; refunds: { amount: number; refundDate: DateOnly }[]; related: { id: string; amount: number }[] }`（claims・refunds は取り消していないものだけ（充当日 → 作成時刻 → id、返金は返金充当の作成時刻 → id）、related は Task 2 の関連の返金）

- [ ] **Step 1: 落ちる結合テストを書く**（`withRollback`、2098 年）
  - `partner-summaries.int.test.ts`（PATests の名で）:
    - `Billed_remaining_is_open_and_unconfirmed_is_zero`: 1000 の販売を請求にする → `receivableOpen = receivableTargetTotal > 0`・`unassignedReceivableTaxExcluded 0`（販売の税の区分は fixture のまま。内税なら内税の列）
    - `Payable_target_total_is_issued_amount_not_unassigned_or_open`: 仕入 1000（支払に入れる）と 500（入れない）、支払に 400 を出金 → `payableTargetTotal` = 支払の `target_amount`、`payableOpen = target − 400`、未算入 500
    - `Unassigned_totals_keep_inclusive_separate`: 内税の仕入 800・販売 1200 → 外税 0・内税 800／1200
    - `Partner_activity_summary_keeps_unconfirmed_out_of_open`（BalTests）: 入金 3000（充当なし）と未算入の販売 1000 → `receivableOpen 0`・未算入 1000・`depositBalance 3000`・`salesCount 1`・`receivableTargetTotal 0`・`purchaseCount 0`
    - Web 版のみ「清算重量未確定の仕入の支払は支払総額に入らない」（数量 null の明細の仕入を支払に入れる → `payableTargetTotal 0`）
    - `QueryCashEntriesForPartner_filters_kind`: 得意先に入金 1000・出金 200 → `depositBalance 1000`・`prepaidBalance 200`、別の取引先は 0
    - `ListSummaries_matches_query_scan_on_in_memory` の読み替え: 利用中の取引先では `getPartnerSummary` = `listPartnerSummaries` のその行（全部の列）。停止中にすると一覧に出ず、`getPartnerSummary` は出る。自社は null
    - 絞り込み: 仕入の要対応は未出金・未算入・未充当出金のどれかが正の取引先だけ、キーワード（部分一致・大文字小文字）、取引先の指定。`sumPartnerSummaries` は絞り込みに関係なく全体（Web 版のみ「sum は全体の行に足し上げ」）
  - `partner-logs.int.test.ts`:
    - `Same_day_logs_put_*`（SQL の並び）: 同じ日の仕入 → 支払 → 出金 の順に作る → ログの種別は 出金・支払・仕入
    - `Cancelled_cash_stays_in_logs_with_cancelled_mark`: 入金を取消 → 入金の行は 1 つ・`cancelled true`・`canEditCash false`・題に「取消済」。`getPartnerSummary` の `receivableTargetTotal > 0`・`receivableOpen = receivableTargetTotal`
    - `S17_replace_overpaid_receipt_and_cancel_matching_refund` のログ（Task 3 で消した C# の 3 行）: 修正の後、入金の種別で 700000 の取消・−200000 の取消・500000 の生きている行
    - `Partner_refund_clears_unallocated_receipt` のログ: −2000 の行の題「返金」
    - `Supplier_logs_include_issue_from_sales_source_partner`: 販売（明細の仕入先 = 仕入先）→ 仕入先のログに出庫 1 行（番号は販売の番号・金額「—」・品目の行の頭が得意先名・数量の行に 10）、得意先のログに出庫は無く販売がある
    - `Purchase_log_has_delivery_date_and_detail`: 納品日 08-03 の仕入 → `deliveryDate "2098/08/03"`・詳細が空でない・`amountText "外税 1,000 円"`。`Purchase_and_sales_logs_split_exclusive_and_inclusive_amounts`: 内税 800 → 「内税 800 円」、外税 500＋内税 300 → 「外税 500 円／内税 300 円」、内税の販売 1200 → 「内税 1,200 円」。`Unconfirmed_weight_purchase_log_amount_is_pending`: 清算重量が未確定の仕入 → 「未確定」
    - Web 版のみ「listLogs は区分・期間で絞る」: 仕入だけの種別・期間で絞る
    - 番号と href: 入金の行の番号は充当先の請求の番号。超過で充当を全部外された入金は取り消した充当の先の番号。返金の行（充当なし）は番号 ""・href null。仕入の href の区分。削除した伝票・請求は出ない
    - ページ送り（Review Focus 4）: 同じ日・同じ作成時刻（1 トランザクションで作る）の入金 51 行 → 1 ページ目 50 行・`hasNext true`、2 ページ目 1 行、2 つのページの id に重複が無く合わせて 51
  - `settlement-forms.int.test.ts` に `getCashEntryDetail`: 700000（500000 を請求へ）・返金 200000 → claims 1・refunds 1・related 1。取り消した入金は claims・refunds が空・`cancelled true`
- [ ] **Step 2: 走らせて落ちるのを見る** — `npx vitest run --project integration src/features/partners src/features/settlements/server/settlement-forms.int.test.ts`（FAIL）
- [ ] **Step 3: 実装する**（partners の server は `import "server-only"`・責務コメント・`db: Db = getDb()`。集計は SQL（F7）。`line-caption` を移した後、`npx vitest run --project unit src/core src/features/purchases src/features/sales` も PASS）
- [ ] **Step 4: 通るのを見る** — 同じコマンドで PASS
- [ ] **Step 5: legacy を消す** — `partner-activity-service.test.ts` を消す（残りの 9 件と Web 版のみ 2 件は上へ移した。Web 版のみ「aggregates の partnerActivitySummaries があればそちらを使う」は落とす: Web に集計の差し替えが無い）。BalTests の `Partner_activity_summary_keeps_unconfirmed_out_of_open`、`settlement-query.test.ts` の `QueryCashEntriesForPartner_filters_kind` を消す（`settlement-query.test.ts` は清算 4 の 1 件が残るので消さない）。台帳の 3 行。`npx vitest run --project unit src/legacy-port` が PASS
- [ ] **Step 6: `node scripts/verify.mjs` を通す**
- [ ] **Step 7: コミット** — `git add src/features/partners src/core/line-caption.ts src/core/line-caption.test.ts src/features/purchases/rules src/features/sales/rules src/features/settlements/server/settlement-forms.ts src/features/settlements/server/settlement-forms.int.test.ts src/features/settlements/index.ts src/legacy-port docs/superpowers/plans/2026-12-04-domain-port-test-ledger.md && git commit`（「feat: 取引先の集計とログの読み取り」）

レビュー: `harness:harness-reviewer`（集計は SQL・ビューと 1 件の読み取りの式が同じ・partners → 他の機能は index だけ・`line-caption` の移動）と `winui-parity-reviewer`（カードと 3 行の値・要対応・ログの並びと番号・金額の文）。

### Task 5: 取引先一覧・取引先詳細の画面（読み取り）とナビ

**Files:**
- Create: `src/features/partners/components/partner-cards.tsx`（仕入・販売の 2 枚。一覧と詳細で共有）、`partner-activity-list.tsx`、`partner-activity-detail.tsx`（カード・ログの絞り込み・ログ・ページ送り）
- Create: `src/app/(app)/partners/page.tsx`、`src/app/(app)/partners/[id]/page.tsx`
- Modify: `src/features/partners/index.ts`、`src/app/(app)/nav-items.ts`、`src/components/nav-main.tsx`（`NavIcon` に `"partners"` = `UsersIcon`）

**Interfaces:**
- Consumes: Task 1 の partners の rules、Task 4 の読み取り
- Produces: `PartnerActivityList({ filter, rows, totals, options })`、`PartnerActivityDetail({ summary, filter, logs, hasNext })`（入出金の行の押下と［返金］／［返還］は `Link`。URL は部品の中で `toPartnerLogQuery(filter, { entry })`・`(filter, { refund })` から作る（他の一覧の `href({ page })` と同じ。Server Component から関数を props で渡さない）。ダイアログは Task 6）

- [ ] **Step 1: 画面を書く**（設計 §6.4・§6.5 の絵と Global Constraints の文言。一覧・詳細とも `requireUser` → URL の条件を検証 → 読み取り）
  - ナビ: 親「取引先」（`/partners`）を「お金」の次・「設定」の前に。マスタの取引先は「設定 › 取引先」のまま
  - 一覧: カード 2 枚（絞り込みに関係なく全体。支払総額／請求総額は赤にしない、ほかは `isAlertAmount` で `text-destructive`）、畳んだ絞り込み（取引先・仕入・販売・キーワード、［条件をクリア］［条件を適用］。条件は URL）、表（取引先の 2 行目は旗のある系統だけ、セルは 3 行、旗が無くても 0 円で出す、操作の［✎］で詳細へ。行の押下では移らない）、空「該当する取引先はありません」。ページ送りなし。幅 390 は取引先ごとのカード
  - 詳細: 題は取引先名、［一覧へ］、カード（［返金］は販売のカード・［返還］は仕入のカードの題の行の右。未充当 0 以下は押せない）、ログの絞り込み（9 種別の印・開始・終了、既定は全部・期間なし）、ログの表（列「日付・種別・番号・納品日・詳細・金額・メモ」、取消は薄く（`opacity-45` 相当のトークン）、番号は href があれば `Link`、入出金の行は行全体を押せる）、空「この期間の履歴はありません」、ページ送りは他の一覧と同じ（［前のページ］ n ［次のページ］）。幅 390 は行ごとのカード
  - 自社・無い id は `notFound()`
- [ ] **Step 2: Playwright で確かめる** — `pnpm dev` を起動し直して: ナビ「取引先」→ 一覧のカードと行 →［✎］→ 詳細のカード・ログ（入金・請求・販売の順）→ 種別の絞り込みで入金だけ → 番号から請求の詳細へ → 幅 390px で一覧と詳細。`node scripts/verify.mjs` が PASS
- [ ] **Step 3: コミット** — `git add src/features/partners "src/app/(app)/partners" "src/app/(app)/nav-items.ts" src/components/nav-main.tsx && git commit`（「feat: 取引先一覧と取引先詳細」）

レビュー: `harness:harness-reviewer`（app が薄い・URL の条件・部品の import）。

### Task 6: 修正・取消・返金のダイアログと Action、過入金の知らせの［取引先を開く］

**Files:**
- Create: `src/features/settlements/components/cash-edit-dialog.tsx`（修正・関連の返金の問い・取消の確認・取り消した行の内容）、`refund-dialog.tsx`
- Modify: `src/app/(app)/settlement-actions.ts`（Action 3 つ）、`src/app/(app)/partners/[id]/page.tsx`（`?entry=`・`?refund=` でダイアログを出す）、`src/features/settlements/index.ts`（部品 2 つ）
- Modify: `src/core/overpay.ts`（`partnerDetailHref`）、`src/components/form/overpay-notice.tsx`（`onOpenPartner`）
- Modify: `src/features/settlements/components/settlement-form.tsx`・`settlement-list.tsx`、`src/features/purchases/components/purchase-form.tsx`・`supplier-flow.tsx`、`src/features/sales/components/sales-form.tsx`（［取引先を開く］）

**Interfaces:**
- Consumes: Task 1 の文言・zod・`asksAboutRefunds`・`cashEntryBreakdownRows`/`Lines`・`cashAmountFromField`・`cashErrorCopy`、Task 2・3 のユースケース、Task 2 の `Overpay`（`partnerId` つき）、Task 4 の `getCashEntryDetail`・`getPartnerSummary`、Task 5 の詳細、`ConfirmDialog`（`irreversible`）・`BusyOverlay`
- Produces:
  - `partnerDetailHref(partnerId: string): string`（`/partners/{id}`。`Overpay.partnerId` は Task 2）
  - `OverpayNotice({ overpay, onClose, onOpenPartner? }: { overpay: Overpay | null; onClose: () => void; onOpenPartner?: () => void })`（`onOpenPartner` があるときだけ［取引先を開く］を［閉じる］の左に。押すと呼び手が知らせを消して `partnerDetailHref` へ移る。閉じた後の移り先（`then`）は走らせない）
  - Server Action: `refundPartnerBalanceAction(input: unknown): Promise<ActionResult<void>>`、`cancelCashEntryAction(input: unknown): Promise<ActionResult<{ overpay: Overpay | null }>>`、`replaceCashEntryAction(input: unknown): Promise<ActionResult<{ id: string; overpay: Overpay | null }>>`（`requireUser` → `handleAction` → 呼び出し → `refreshOnOk`）
  - `CashEditDialog({ detail: CashEntryDetail; replace; cancel; closeHref: string })`、`RefundDialog({ partnerId; partnerName; side; balance; refund; closeHref; today })`（閉じる・成功で `router.replace(closeHref)`）

- [ ] **Step 1: 画面を書く**（Global Constraints の文言）
  - ページ: `?entry=` は `getCashEntryDetail` で読み、その取引先の入金でなければ出さない（Review Focus 5）。`?refund=` は side を検証し、`summary` の未充当が 0 以下なら出さない（別の取引先の `?entry=` と同じ）
  - 修正（取り消していない行）: 欄は 入金日（既定は元）・額（元。負も入る。`cashAmountFromField`）・メモ（元）。［修正］→ `ReplaceCashEntryInput.safeParse` の誤りは `cashErrorCopy` のトースト → `asksAboutRefunds` なら関連の返金の問い（ラジオ。はいで実行のボタンを消す、いいえで［修正する］）→ 送る `cancelRefundIds` は「いいえ」のときだけ `related` の全部 → `BusyOverlay label={CASH_BUSY.replace}`。［この{入金|出金}を取り消す］→ 関連の返金があれば同じ問い（取消の文言）、無ければ `cancelConfirmCopy` の確認。どちらも確定は `irreversible`（約 3 秒）
  - 取り消した行: 題 `cashSummaryTitle`、本文 `cashEntryBreakdownLines`、［閉じる］だけ
  - 返金: 欄は 返金日（既定は今日）・額（既定は未充当。`cashAmountFromField`）。誤りは `cashErrorCopy`、処理中 `refundBusy(side)`。成功の知らせは出さない（§10 の 38 と同じ）
  - 修正・取消の成功で `overpay` があれば `OverpayNotice`（［取引先を開く］なし）、閉じてから `closeHref` へ。成功の後は `refreshOnOk` でページが同じ `?entry=`（取り消し済み）のまま読み直されるので、ダイアログは成功した時点で閉じた状態を持ち、`router.replace(closeHref)` までは読み直した `detail` で内容のダイアログを開き直さない
  - ［取引先を開く］: 請求／支払の詳細の登録と保存、一覧の登録、仕入・販売の詳細の保存、仕入先ごとの流れの直しの `OverpayNotice` に `onOpenPartner` を渡す（削除・交付の切替は知らせ自体が出ない）
- [ ] **Step 2: Playwright で確かめる** — `pnpm dev` を起動し直して: 請求に多めに入金 → 知らせの［取引先を開く］→ 取引先詳細 →［返金］で一部 → ログに「返金」→ 入金の行で減額 → 問いで「はい」にすると実行のボタンが消える →「いいえ」で修正 → 新しい入金の行で取消（3 秒は押せない）→「入金（取消済）」が薄く残り、押すと「入金の内容」。返金の行を −1500 に修正すると不足の文言のトースト。もう一度返金してから返金の行を取り消す → 知らせ（［閉じる］だけ・余りは返金の額）→［閉じる］で何も開いていない。`?entry=` に別の取引先の入金 id → 何も開かない。幅 390px で修正のダイアログ。`node scripts/verify.mjs` が PASS
- [ ] **Step 3: コミット** — `git add src/features/settlements src/features/purchases src/features/sales src/core/overpay.ts src/components/form/overpay-notice.tsx "src/app/(app)/settlement-actions.ts" "src/app/(app)/partners" && git commit`（「feat: 取引先詳細から入出金を修正・取消・返金する」）

レビュー: `harness:harness-reviewer`（app が薄い・client の部品が他の機能の index を import しない・知らせの値が 1 か所）と `winui-parity-reviewer`（問いを出す条件・送る答え・文言・知らせの場面と額）。

### Task 7: E2E・台帳・F-061

**Files:**
- Create: `e2e/partner-activity.spec.ts`（`e2e/partners.spec.ts` は既存の取引先マスタのスペックと同じ名前のため）、`e2e/settlement-helpers.ts`（共通の手順）
- Modify: `docs/superpowers/plans/2026-12-04-domain-port-test-ledger.md`、`docs/findings.md`（F-061 を起票）
- 触らない: `playwright.config.ts`（一時の設定は別のファイルで作って消す）、`e2e/global-teardown.ts`（E2E の取引先の返金充当・入出金は 3a で消すようにしてある。足りなければ直す）

**Interfaces:**
- Consumes: Task 5・6 の画面。`e2e/settlements.spec.ts` の作り方（取引先は `E2E` で始めて一意、額は画面の請求額から計算、番号は正規表現）。同じ関数が要れば `partner-activity.spec.ts` に写さず、`e2e/settlement-helpers.ts` に移して両方から使う（Playwright はスペックから別のスペックを import できない）

- [ ] **Step 1: E2E を書く**（`e2e/partner-activity.spec.ts`）
  - 販売 → 請求 → ［入金を登録］で「請求額 + 1000」→ 知らせ「…余り 1,000 円を未充当入金にしました。」→［取引先を開く］→ 取引先詳細（題が取引先名）・販売のカードの未充当入金 1,000 円（赤）
  - ［返金］→ 既定 1000 を 400 にして［返金］→ ログに「返金」・-400 円、未充当 600 円
  - 入金の行 → 修正で額を「請求額 + 600」に → 問い →「はい」で［修正する］が消える →「いいえ」→［修正する］→ ログに「入金（取消済）」「返金（取消済）」と新しい入金、未充当 600 円
  - 新しい入金の行 → ［この入金を取り消す］→ 確認（約 3 秒後に押せる）→「入金（取消済）」が薄く残り、押すと「入金の内容」。請求の詳細は 未決済・要精算の帯なし、取引先の未入金 = 請求額
  - ナビ「取引先」→ キーワードで取引先名 → 行の 3 行（未算入・未入金・未充当入金）→［✎］で詳細
  - スマホの幅（390px）: 取引先詳細のログがカードで出て、入金の行を押すと修正のダイアログが画面いっぱいで［修正］が見えて押せる（［キャンセル］で閉じる）
- [ ] **Step 2: 8788 で走らせる**（8787 は別のプロセスが使う。§10 の 36）
  1. `netstat -ano | findstr :8788` で空いていることを確かめる
  2. `playwright.config.ts` を写した `playwright.tmp8788.config.ts` を作る（`use.baseURL`・`webServer.url` を `http://localhost:8788`、`webServer.command` を `pnpm exec opennextjs-cloudflare preview --port 8788`）
  3. `pnpm exec opennextjs-cloudflare build`
  4. Playwright は全体 600 秒なので 3 回に分ける: `pnpm exec playwright test -c playwright.tmp8788.config.ts e2e/partner-activity.spec.ts` → `… e2e/settlements.spec.ts`（知らせの部品を変えたので）→ `… e2e/purchases.spec.ts e2e/sales.spec.ts e2e/supplier-flow.spec.ts`（主要フロー）。webServer の出力に `localhost:8788` を見る。落ちたら文言・セレクタを設計に合わせて直す（画面を直したら Task 5・6 のファイルもこのコミットに入れる）
  5. `playwright.tmp8788.config.ts` を消し、`git status` に残っていないことを確かめる。後片付けの後に開発用 DB に `E2E` の取引先の入出金・返金充当・請求が残っていない
- [ ] **Step 3: 台帳と findings** — 台帳の数を合わせる: `SettlementBalance` は 3b の 13 件と Web 版のみ 1 件を移し終え、残りは清算 4 の 19 件（ファイルは残す）。`PartnerActivityService` は 12 件と Web 版のみ 3 件（移した 2・落とした 1）でファイルを消した。`SettlementQuery` は残り 1 件（清算 4）。`docs/findings.md` に F-061「清算 3b の計画・実装で決めたこと」（状態: 仮決定、起票 2026-12-15）を起票し、下の「計画で決めたこと」を 1 行ずつ書き、「依頼者に聞くこと」を案として足す。実装で増えた判断もここに足す
- [ ] **Step 4: `node scripts/verify.mjs` を通す**（E2E が終わってから）
- [ ] **Step 5: コミット** — `git add e2e/partner-activity.spec.ts e2e/settlement-helpers.ts e2e/settlements.spec.ts docs/superpowers/plans/2026-12-04-domain-port-test-ledger.md docs/findings.md && git commit`（「test: 取引先と入出金の修正・取消・返金の E2E」）

レビュー（全タスク）: `harness:harness-reviewer`（ロックの順と読み直し、ロックした入金だけを原資、`writeSettlementState` だけが状態を書く、旗を下ろすのは取消だけ、app が薄い、client の部品の import、集計は SQL、index の出し過ぎ）と `winui-parity-reviewer`（返金の FIFO、取消で残す返金、修正の試算・付け直し・不足の文言、カードと 3 行、ログの並びと番号、知らせの場面と額、文言の写し）。

---

## 計画で決めたこと（設計に書いていないもの・設計と今のコードの食い違い・WinUI と違うもの。Task 7 で F-061 に載せる）

1. 円の整形（`{N0} 円`）の重複 3 か所（`core/overpay.ts`・`rules/cash.ts`・`rules/settlement-text.ts`）と `cash-card.tsx` の直書きを `core/decimal.ts` の `formatYen` に寄せる
2. 取引先詳細の修正・取消の後にも過入金の知らせを出す（WinUI PAD.xaml.cs:412・452。［取引先を開く］なし）。額は取引先の未充当の前後の差で、返金の取消でも出る（S18 で 2,000 円）。返金の後は出さない
3. ［取引先を開く］は WinUI の `offerOpenPartner: true` の 5 か所（詳細と一覧の登録、請求／支払・仕入・販売の保存）に加え、仕入先ごとの流れの清算重量の直し（§10 の 25 で仕入の保存に当たるとしたもの）にも付ける。`Overpay` に `partnerId` を足し、知らせの値は `overpayOf` 1 か所で作る
4. 修正・取消・返金のダイアログは settlements の部品、取引先の画面は partners の部品で、app のページが URL の `?entry=`・`?refund=` でつなぐ（設計 §5.1 の「partners が settlements の部品を使う」と違う。client の部品は他の機能の `index.ts`（server のコードを出す）を import できない）
5. 取引先詳細のカードは、ビューと同じ式を取引先 1 件に絞った SQL で読む（停止中も出す。自社は出さない）。一覧と全体のカードはビュー
6. ログは SQL の `UNION ALL` で絞り込み・並び・50 件のページ送り。ページ送りは他の一覧と同じ［前のページ］ n ［次のページ］で、総ページ数は出さない（設計 §6.5 の絵の「1 / 3」と違う）
7. ログの並びの最後の決め手は 作成時刻 → id（どれも降順）→ 種別。WinUI の請求／支払は作成時刻を持たず id だけ
8. 入出金の行の番号は、取り消していない充当の先頭（無ければ取り消した充当の先頭）の請求／支払の番号。先頭は充当の作成時刻 → id の古い方（WinUI は読んだ順）
9. 仕入の行の番号の行き先の区分は、明細の品目の区分（在庫のログと同じ）
10. 取消・修正で書き戻す請求／支払は、その入金と関連の返金の充当（取り消した充当も）の先で、削除していないもの（WinUI `AllocatedUnitIds`。削除したものは除く）。充当 0 で旗を下ろすのは取消だけ（WinUI どおり。修正では下ろさない）
11. 取消・修正はロックの後に充当先と関連の返金を読み直し、①で読んでいない請求／支払・返金があれば衝突（「他の人（または WinUI 版）が先に保存しました。開き直してください」）。①の後に取り消された返金は飛ばす
12. 修正で残す返金を新しい行に付け直す額は、元の入金からその返金への返金充当の額（WinUI は返金の全額を付け直すので、2 つの原資にまたがる返金では付け過ぎるか不足で止まる）。不足の試算の返金額も同じ額。原資が 1 つの返金では WinUI と同じ
13. 修正のメモが空なら元のメモのまま（WinUI `memo ?? original.Memo`。メモを空にする修正はできない）
14. 返金の行（負）の修正は WinUI どおり: 負の額へは不足の文言で止まり（例「入金-1,500円では請求へ0万・返金0万と記録されていて1,500円足りません」）、正の額へは通って返金が入金に変わる。取消はできる。設計 §4.8 の「返金の行も修正できる」は、WinUI のコードでは額を直す形では成り立たない
15. 修正の金額 0 の文言は WinUI の言い換えのまま「金額は0より大きい値を入力してください。」で、題は「入力不足」（WinUI は「登録できません」）
16. 取消（関連の返金が無いとき）に確認のダイアログ（約 3 秒の待ち。A5）を足す。WinUI は修正のダイアログの［この入金を取り消す］で確認なしに取り消す。関連の返金の問いの［取り消す］も 3 秒待つ
17. 返金のメモは入力で受けるが、ダイアログに欄を出さない（WinUI どおり。既定のメモ「未充当入金の返金」／「未充当出金の返還」）
18. 返金・修正・取消の誤りと止める知らせはトースト（§10 の 22 と同じ）。成功の知らせは出さない（§10 の 38 と同じ）
19. `lineCaption`・`salesLineCaption` を `src/core/line-caption.ts` に移す（仕入・販売の一覧と取引先のログの 3 つで使う。rules は他の機能を import できない）
20. ナビの「取引先」は「お金」の次・「設定」の前（今のナビは 在庫 → お金 の順なので、設計 §5.1 の「在庫の次」とは並びが合わない）。アイコンは `UsersIcon`
21. 一覧の要対応・キーワード（取引先名の部分一致、大文字小文字を問わない `ILIKE`）は SQL の WHERE
22. `settlement-query.test.ts` は 3b の後も残す（清算 4 の `QuerySettlementsForUnit_returns_offsets_and_carryovers`。設計 §7.1 は消せると書く）。`partner-activity-service.test.ts` は消す
23. PATests の Web 版のみ「aggregates の partnerActivitySummaries があればそちらを使う」は落とす（Web に集計の差し替えが無い）。`ListSummaries_matches_query_scan_on_in_memory` は「一覧のビューの行と 1 件の読み取りが同じ」に読み替える。`Same_day_*` は rules の比較関数と結合（SQL の並び）の両方で見る
24. 清算重量未確定の判定（ログの「未確定」・支払総額）は Web の明細の金額 null（WinUI は清算重量 0）
25. 返金・取消・修正は期待の版を持たない（追記のイベント）。二重の取消は「すでに取り消されています。」
26. 未充当 0 以下の［返金］／［返還］は押せない（WinUI どおり）。URL で `?refund=` を直接開いても出さない（WinUI の「未充当入金はありません。」は押せないボタンの先なので Web では出る道が無い）
27. 修正の付け直しの充当日は、元の充当日と新しい入金日の遅い方（WinUI どおり）。順は 充当日 → 充当の作成時刻 → id
28. E2E は `e2e/partner-activity.spec.ts`（新。`e2e/partners.spec.ts` は既存の取引先マスタのスペック）。8788 の一時の設定は `playwright.tmp8788.config.ts` を作って消す（3a の計画の「`playwright.config.ts` を書き換えて戻す」でなく §10 の 36 の形）

## 依頼者に聞くこと（案。F-061 に載せる）

1. 返金の行（負）の修正（14）: WinUI どおり、負の額への修正は不足の文言で止まり、正の額への修正は返金が入金に変わる（どちらも WinUI のコードのまま）でよいか。Web は返金の額を直せるようにし、正への修正は止めるか
2. 修正で残す返金の付け直しの額（12）: 原資にまたがる返金で WinUI と違う（付け過ぎない）でよいか
3. 取消の前の確認（16）: WinUI に無い 3 秒待ちの確認を足してよいか
