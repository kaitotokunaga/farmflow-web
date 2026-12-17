# 清算 4b（繰越） Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 請求／支払の詳細の帯から、同じ取引先の前の未入金／未出金を繰越として取り込める（締め待ちの自動作成でも既定で取り込む）。繰越情報のカード・サマリの繰越の行・取引先のログの繰越の行を出す。請求／支払の削除で繰越も取り消し、元・先をその場で書き戻す（繰越のある削除の止めを外す）。画面に出る繰越額・対象額・残額・決済の状態・交付は WinUI 版と同じ（設計の仮決定の違いを除く）。legacy の BalTests 16 件と QueryTests 1 件を移し、2 つのテストファイルを消す。

**Architecture:** 4a の部品の上に足す。ロックは `lockSettlementScope` だけ（種 = 先 + 元。削除は繰越の隣をロックの中で種に足す新しい `carryoverNeighbors`）。取込は 元を 発行日 → 番号 の順に 1 件ずつ `rebalanceScope` → `liveDifference` → 候補か確かめる → `carryovers` に INSERT し、最後に 1 回 `rebalanceAndWrite`。元の交付の据え置きは `writeCounterpartClose` の中の条件（`keepDelivery`）。純粋な規則（候補・繰越の計算・文言）は `rules/carryover.ts`。

**Tech Stack:** Next.js 16 App Router、Drizzle（postgres.js）、zod、Vitest（unit / integration）、Playwright、shadcn/ui、sonner。

**Spec:** `docs/superpowers/specs/2026-12-16-settlements-offset-design.md`（4b の範囲 = §9 の表の 2 行目。§4.5〜4.7・4.9・4.11・4.13・§5.3〜5.5・5.7・§6.1・6.3・6.4・§7 の 4b・§10.1 の 8・10・17・32・38〜42）。WinUI の読み直しと裁定は `.superpowers/sdd/4b-prep/winui-reread.md`（B1〜B11・C・D）。書式は 4a の計画 `2026-12-16-settlements-offset-a.md` にそろえる（先頭の「実行後の注」が正）。

## Global Constraints

> 実行後の注（2026-12-17）: 実行は済んだ（c4d6d83〜2e89cb4）。次は実行中に置き換えた。テストのコマンドは `npx vitest run --project …` でなく `pnpm test:integration <file>`・`pnpm test:unit <file>`（前者はこの環境で動かない）。画面の確かめは `pnpm dev`（毎回 500）でなく Task 7 の E2E。新規の請求／支払の繰越情報のカードは見出しだけ（「登録はありません」は保存済みで 0 件のときだけ。WinUI に合わせた）。取引先の欄の止めは「取り消していない繰越がある」。切替の数えに `carryover_partner_mismatch` を足した。カードの「元: —」は作っていない。`.superpowers/sdd/4b-prep/winui-reread.md`（WinUI の読み直しのメモ）は作業用で、4b の締めで消した。中身で残すべきものは設計と `docs/findings.md` の F-063 に移してある。

- 4b に入れないもの: 精算の画面（4c）、印刷（設計 §5.10。繰越の元の前回の値も）、繰越の個別の取消（WinUI に無い）
- 書く前に `docs/conventions/`（features.md・core.md・app.md・platform.md）を読み、画面のタスクは `node_modules/next/dist/docs/` の該当ガイドも読む。サーバー側のデータキャッシュを使わない
- `carryovers`・`offsets`・`offset_generations` は追記と取消マークだけ（`guard_append_only`）。取消は `.set(CANCEL_MARK)`（WHERE に `cancelled = false`）
- **4a の実行で決まったこと（winui-reread.md の D の最後の行）**:
  - 請求／支払のロックは `lockSettlementScope`（`FOR NO KEY UPDATE`）だけ。1 トランザクション 1 回。請求／支払の行を書くのはトークンに入った行だけ。`settleUnitCash` の前に `lockAllocatedEntries`（`rebalanceAndWrite` が持つ）
  - 同時のテストは、守りを外すと待ちの輪が起きる形に絞る。4b で足す同時のテストは無い（計画で決めたこと 5）
  - テストは 1 ファイルずつ流す（`npx vitest run --project unit <file>`・`npx vitest run --project integration <file>`。ディレクトリごとに流さない。全体は `node scripts/verify.mjs` だけ）。結合の日付はロールバックの結合 2098 年。時間切れは単独でもう一度流し、単独で通れば F-062 として報告に書く
  - E2E は通常の `playwright.config.ts`（8787。一時の設定は作らない）。全体は 10 分の上限に 1 回で収まらないので束に分けて `pnpm exec playwright test --workers=1 <束>`: ⓪ `e2e/carryovers.spec.ts`（Task 7 で作る。単独の束）① `e2e/settlements.spec.ts e2e/partner-activity.spec.ts e2e/offsets.spec.ts` ② `e2e/purchases.spec.ts e2e/sales.spec.ts e2e/supplier-flow.spec.ts e2e/quick-purchase.spec.ts` ③ `e2e/inventory.spec.ts e2e/inventory-stocktake.spec.ts e2e/harvests.spec.ts e2e/rounding.spec.ts e2e/prices.spec.ts` ④ `e2e/auth.spec.ts e2e/company.spec.ts e2e/item-categories.spec.ts e2e/items.spec.ts e2e/partners.spec.ts e2e/tax-categories.spec.ts e2e/units.spec.ts`。E2E を流している間は verify を流さない
- 繰越の額はサーバーが実行のときに計算し直す（画面の値で書かない）。相殺の再充当は `rebalanceScope`／`rebalanceAndWrite` を通す
- 交付: 再交付必要は印字に出る額（相殺額・繰越額・対象額）が変わったときだけ（仮決定 24）。繰越の元になった・元でなくなった請求／支払は、繰越額と対象額だけが変わったなら据え置く。相殺の額か相手が同じ操作で変わったら再交付必要（設計 §5.3 の 4）
- 文言（WinUI の写し。`{未入金|未出金}`・`{入金|出金}` は side で選ぶ。定数は Task 1 の `rules/carryover.ts`）:
  - 帯: 題「繰越の取込」、本文「同取引先に繰り越せる{未入金|未出金}が {n} 件（合計 {N0} 円）あります。全部取り込むと元の要精算が解消されます。」、ボタン［繰越を取り込む］
  - ダイアログ: 題「繰越の取込」、行「{番号}  {名称}（{未入金|未出金} {N0} 円）」（名称は元の請求／支払の名称）、［取り込む］［キャンセル］。0 件「未選択」「取り込む元を選んでください。」。処理中「取り込んでいます…」。完了「繰越完了」「{n} 件を取り込みました。」。誤り「繰越エラー」、説明 `{誤り}\n内容を確認して、もう一度操作してください。`。候補でない「繰越の条件を満たしていません。」
  - カード: 見出し「繰越情報」、行「{yyyy/MM/dd}  {受入|送出} · {未入金|未出金}  {N0} 円」、次の行「元: {番号}  {名称}」／「先: {番号}  {名称}」、行が無ければ「登録はありません」
  - サマリ: 「{元の番号} からの繰越額」／「{先の番号} への繰越額」（番号が無ければ「—」）、値 `{N0} 円`
  - 自動作成: チェック「未解消の差額を繰越として取り込む（既定オン）」、結果に n > 0 のときだけ「繰越取込 {n} 件。」
  - Web で足す: 直しかけの間の注記「保存してから繰越を取り込めます」
- 画面部品は同じ機能の `rules/` を直接 import し、`server/` は `import type` だけ。`index.ts` には app と他の機能が使うものだけを足す
- 各タスクの最後に `node scripts/verify.mjs`
- 手元の docker の `farm_flow_web_dev`・`farm_flow_web_test` 以外に何も流さない。4b にスキーマの変更は無い（部分一意 `carryovers_live_from_key` は 4a で入った）
- `pnpm dev` は画面を確かめたら止める（F-060）。`.env*` は読まない
- コミットは main に、パスを明示して `git add`（`(app)` を含むパスは引用符で囲む）。git log の形（`feat: …`・`test: …`。日本語）、末尾は空行のあと `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`。push しない。`docs/findings.md`・ADR・設計書は書き換えない
- レビュー: 全タスク `harness:harness-reviewer`。繰越額・状態・交付・文言の写しに触れるタスク（1・2・3・4・5・6）は `winui-parity-reviewer` も

## Review Focus

1. 繰越の鎖 A → B → C で B を削除: 2 本とも取消、A は要精算（旗が立ったまま）・交付据え置き、C の受入が減り再交付必要。B は元でも先でもある → Task 4
2. 繰越の後に先 B の発行日を元 A より前に直し（何も止めない。仮決定 40）、B の帯から A を取り込もうとする／A の帯から B を取り込もうとする: 前者は「外へ繰り越していない」で、後者は循環で止まる（発行日の条件だけでは通ってしまう） → Task 1（規則）と Task 3（結合）
3. 繰越の後に元 A の販売を減らす（清算額 3,000 → 1,000、入金なし）: 繰越額 3,000 のまま、A の対象額 −2,000・決済済み・残額 −2,000（SBS:224-240） → Task 3
4. 相殺 A–P を持つ元 A を B へ取り込んだ後、P の清算額を上げてから B を削除: A の相殺上限が戻り、A–P が増える → A は `keepDeliveryOf` に入っていても再交付必要（ID の集合で一律に抑えない） → Task 4（据え置く側は Task 2・3）
5. 同じ元 A を、2 人が別々の先 B1・B2 の帯から取り込む: 後の取込は止まり、繰越は 1 本。同時なら `lockSettlementScope` の③（種の繰越の隣が増えた）で `conflict`、前後なら「繰越の条件を満たしていません。」 → Task 3（前後の結合）。③ は 4a の `settlement-unit.concurrency.int.test.ts`「種の繰越の隣が増えた」が見る

---

### Task 1: 繰越の規則と文言（rules）

**Files:**
- Modify: `src/features/settlements/rules/carryover.ts`・`carryover.test.ts`、`rules/settlement-text.ts`・`settlement-text.test.ts`（`summaryLines` に繰越の行）
- Modify: `src/legacy-port/services/settlement-balance-service.test.ts`、台帳 `docs/superpowers/plans/2026-12-04-domain-port-test-ledger.md`（43 行）

**Interfaces:**
- Consumes: `DateOnly`、`formatYen`・`formatN0`、`Side`、`Id`・`Version`（zod）、`cashLabel`
- Produces（`rules/carryover.ts`）:
  - `type CarryoverLink = { id: string; fromUnitId: string; toUnitId: string; amount: number; date: DateOnly }`（取り消していない繰越）
  - `type CarryoverSourceUnit = { id: string; side: Side; partnerId: string; issueDate: DateOnly; unitNumber: string; voided: boolean; amountUnconfirmed: boolean; difference: number }`
  - `isCarryoverCandidate(to: { id: string; side: Side; partnerId: string; issueDate: DateOnly }, from: CarryoverSourceUnit, links: readonly CarryoverLink[]): boolean` — 設計 §4.5 の条件: 別の請求／支払・同じ side・同じ取引先・削除していない・`from.issueDate < to.issueDate`・`from` が元の繰越が無い・循環しない（`from` から受入を逆にたどって `to` に着かない）・`difference > 0`・清算重量未確定の支払でない（仮決定 42）
  - `compareCarryoverSources(a: { issueDate: DateOnly; unitNumber: string }, b): number`（発行日 → 番号。番号は JS の文字列の比べ方 = Ordinal）
  - `carryoverAccepted(unitId: string, links: readonly CarryoverLink[]): number`（受入 − 払出）
  - `carryoverSummaryLines(unitId: string, links: readonly CarryoverLink[], numberOf: (unitId: string) => string | null): { receive: { label: string; amount: number }[]; payout: { label: string; amount: number }[] }`（並びは 日付 → id。仮決定 39）
  - `carryoverCardText(side: Side, row: { direction: "in" | "out"; date: DateOnly; amount: number; counterpartNumber: string; counterpartName: string }): { head: string; party: string }`
  - `CARRYOVER_COPY`（Global Constraints の帯・ダイアログ・カード・誤り・注記の文言）、`carryoverBandText(side, count, total)`、`carryoverRowText(side, { unitNumber, name, difference })`、`carryoverDoneText(n)`、`carryoverErrorCopy(e: { message: string }): { title: string; description: string }`
  - `ImportCarryoversInput`（zod）: `{ unitId: Id; side; version: Version; fromUnitIds: Id[] }`（1 件以上、重複不可。0 件の文言は「取り込む元を選んでください。」）
- Produces（`rules/settlement-text.ts`）: `summaryLines(close, cashCarryover = 0, carryover: ReturnType<typeof carryoverSummaryLines> = { receive: [], payout: [] })` に `carryoverReceive: { label: string; amount: string }[]`・`carryoverPayout`（値は `{N0} 円`。清算重量未確定でも出す。WinUI Detail.xaml.cs:1784-1809）

- [ ] **Step 1: 落ちるテストを書く**（`carryover.test.ts`。legacy の 2026-08 の値をそのまま。`describe("SettlementBalanceTests")` に C# 名のまま）
  - `Compute_carryover_receive_lines_returns_source_numbers_and_amounts`: R-OLD → R-NEW 1,200（取消の 500 は links に入れない）→ receive `[{ label: "R-OLD からの繰越額", amount: 1200 }]`
  - `Compute_carryover_payout_lines_returns_destination_numbers_and_amounts`: → payout `[{ "R-NEW への繰越額", 2300 }]`
  - `Compute_carryover_receive_lines_support_multiple_sources`: R-A 700（08-10）・R-B 900（08-11）→ この順で 2 行。Web 版のみ: 同じ日なら id の順
  - `Compute_carryover_payout_lines_support_multiple_destinations_and_ignore_cancelled`: R-A 1,000・R-B 1,500
  - `Compute_carryover_accepted_returns_incoming_minus_outgoing`: 3,000 受入・1,200 払出 → 1800。`…_can_be_negative_when_outgoing_exceeds_incoming`: 500・1,200 → −700。`…_ignores_cancelled_and_non_carryover_entries`: links 空 → 0
  - `…_uses_fallback_label_when_source_missing`・`…_destination_missing`: `numberOf` が null → 「— からの繰越額」800・「— への繰越額」600
  - `Compute_carryover_lines_ignore_non_carryover_and_unrelated_entries`: 関係ない請求の繰越は出ない → receive `[R-SRC 1400]`、payout `[R-DST 1400]`
  - `Carryover_source_requires_earlier_issue_and_no_outgoing`（規則の部分）: 先 08-10 に、同じ日 08-10 の元 → false、07-01 の未交付の元 → true、07-01 の元 → true
  - `Carryover_rejects_circular_and_duplicate_outgoing`（規則の部分）: links [A → B]（A 06-01、B 07-10）で `isCarryoverCandidate(to A, from B)` → false、`(to B, from A)` → false（外へ繰り越し済み）。Review Focus 2: B の発行日を 05-01 に直した形でも `(to A, from B)` は false（循環）
  - `Carryover_sources_are_positive_difference_only`（規則の部分）: difference −10000 → false、5000 → true、0 → false
  - Web 版のみ: 別の取引先・別の side・削除済み・自分自身 → false。清算重量未確定の支払の元 → false。`compareCarryoverSources` で 07-01 の "R-10" と "R-9" → "R-10" が先（Ordinal）
  - 文言: `carryoverBandText("receivable", 2, 3500)` = 「同取引先に繰り越せる未入金が 2 件（合計 3,500 円）あります。全部取り込むと元の要精算が解消されます。」、`carryoverRowText("payable", { unitNumber: "P-0008", name: "○○農園 7月分支払", difference: 1200 })` = 「P-0008  ○○農園 7月分支払（未出金 1,200 円）」、`carryoverCardText("receivable", { direction: "in", date: "2026-08-20", amount: 1200, counterpartNumber: "R-0008", counterpartName: "7月分" })` = `{ head: "2026/08/20  受入 · 未入金  1,200 円", party: "元: R-0008  7月分" }`、`carryoverErrorCopy({ message: "x" })` = `{ title: "繰越エラー", description: "x\n内容を確認して、もう一度操作してください。" }`、`ImportCarryoversInput` の `fromUnitIds: []` と重複は invalid
  - `settlement-text.test.ts`: receive [R-0008 1200]・payout [R-0020 500] → `carryoverReceive [{ label: "R-0008 からの繰越額", amount: "1,200 円" }]`・`carryoverPayout`。未確定の `close` でも同じ 2 つが出る。省略すると `[]`
- [ ] **Step 2: 走らせて落ちるのを見る** — `npx vitest run --project unit src/features/settlements/rules/carryover.test.ts`、続けて `…/settlement-text.test.ts`（FAIL）
- [ ] **Step 3: 実装する**（純関数だけ）
- [ ] **Step 4: 通るのを見る** — 同じ 2 つのコマンドで PASS
- [ ] **Step 5: legacy から消す**（`feature-rules` の手順 5）— BalTests の `Compute_carryover_*` 10 件を消す（`Carryover_*` 4 件は結合の部分が残るので Task 3 で消す）。台帳 43 行に日付と移し先。`npx vitest run --project unit src/legacy-port/services/settlement-balance-service.test.ts` が PASS
- [ ] **Step 6: `node scripts/verify.mjs` を通す**
- [ ] **Step 7: コミット** — `git add src/features/settlements/rules src/legacy-port/services/settlement-balance-service.test.ts docs/superpowers/plans/2026-12-04-domain-port-test-ledger.md && git commit`（「feat: 繰越の候補・計算・文言の規則」）

レビュー: `harness:harness-reviewer` と `winui-parity-reviewer`（候補の条件・循環・Ordinal・受入 − 払出・文言の写し・未確定でも繰越の行）。

### Task 2: 繰越の部品（ロックの隣・差額・交付の据え置き）

**Files:**
- Create: `src/features/settlements/server/carryovers.ts`・`carryovers.int.test.ts`
- Modify: `src/features/settlements/server/settlement-scope.ts`・`settlement-scope.int.test.ts`、`server/rebalance.ts`・`rebalance.int.test.ts`
- Modify: `src/testing/settlement-fixtures.ts`（`seedCarryover`、`seedOffsetParties` の `receivable`／`payable` に発行日）

**Interfaces:**
- Consumes: 4a の `lockSettlementScope`・`readCarryoverNeighbors`・`assertInScope`・`readLiveOffsets`・`readLiveCarryovers`・`closeAmounts`・`writeCounterpartClose`・`rebalanceAndWrite`、Task 1 の `CarryoverLink`
- Produces:
  - `lockSettlementScope(tx, seedIds, opts?: { component?: boolean; carryoverNeighbors?: boolean })` — `carryoverNeighbors: true` なら ① で種の繰越の隣を読んで種に足してから成分を読む。③ で「元の種の繰越の隣」を読み直し、①に無い id があれば `conflict()`（今の③の確かめはそのまま）。削除が自分で隣を読んでから渡す今のすき間（4a の申し送り）を閉じる
  - `readCarryoverLinks(db: Db, filter: { partnerId: string; side: Side }): Promise<CarryoverLink[]>`（取り消していない繰越。日付 → id）
  - `liveDifference(tx: Db, scope: SettlementScope, unitId: string): Promise<number>` = `closeAmounts`（列の清算額・`readLiveOffsets` の最新の額・`readLiveCarryovers`）の対象額 − 取り消していない充当の合計。列の `difference` は読まない（`rebalanceScope` の後は古い）
  - `writeCounterpartClose(tx, scope, unitId, opts: { clearSettledIfNoCash?: boolean; offsetsChanged?: boolean; keepDelivery?: boolean })` — `printChanged` = 相殺額が変わった ∨ `offsetsChanged` ∨（¬`keepDelivery` ∧（繰越額 ∨ 対象額が変わった））
  - `rebalanceAndWrite(tx, scope, opts: { operatedUnitId: string | null; clearSettledIfNoCash?: readonly string[]; offsetsChangedOf?: readonly string[]; keepDeliveryOf?: readonly string[] })`（`keepDeliveryOf` の id に `keepDelivery: true`。設計 §5.3 の `resetDeliveryOf` の名前を決め直した）
  - `seedCarryover(db: Db, c: { partnerId: string; side: Side; fromUnitId: string; toUnitId: string; amount: number; carryoverDate: DateOnly }): Promise<string>`（行だけ。請求／支払の列は書かない）、`seedOffsetParties` の `receivable(quantity, opts?: { issueDate?: DateOnly })`・`payable(quantity, partner?, opts?)`

- [ ] **Step 1: 落ちる結合テストを書く**（`withRollback`、2098 年）
  - `settlement-scope.int.test.ts`: 繰越 A → B と相殺 A–P → `lockSettlementScope([B], { carryoverNeighbors: true }).unitIds` = {A, B, P}。`carryoverNeighbors` なしは [B] の成分だけ
  - `carryovers.int.test.ts`: R（清算額 10,000）に相殺 4,000（世代 2 が 3,000）・受入 500・入金 3,000 → `liveDifference` = 4,500（列は書かずに）。`readCarryoverLinks` は取消を出さず、日付 → id
  - `rebalance.int.test.ts`（交付の据え置き。どれも交付済）:
    - 据え置く: 列の揃った A（清算額 3,500）と B に繰越 A → B 3,500 を `seedCarryover` で入れ、`rebalanceAndWrite(tx, scope, { operatedUnitId: B, keepDeliveryOf: [A] })` → A は `delivered`・差額 0・`reclosed` の版 1 つ、B は `needs_redelivery`
    - 据え置かない: A（清算額 10,000）と P（清算額 8,000）の相殺 4,000、繰越 A → B 6,000 の列が揃った状態で繰越を取消マーク → `rebalanceAndWrite(…, { keepDeliveryOf: [A] })` → 相殺の世代 8,000、A は `needs_redelivery`（相殺額が変わった）
    - `keepDeliveryOf` なしで同じ 1 つ目 → A も `needs_redelivery`
- [ ] **Step 2: 走らせて落ちるのを見る** — 3 つのファイルを 1 つずつ（FAIL）
- [ ] **Step 3: 実装する**（`carryovers.ts` は `import "server-only"`・責務コメント）
- [ ] **Step 4: 通るのを見る** — 3 つのファイルを 1 つずつ、続けて `writeCounterpartClose`・`rebalanceAndWrite` を使う今の `select-offsets.int.test.ts`・`cancel-offset.int.test.ts`・`cancel-cash-entry.int.test.ts` を 1 つずつ流して PASS
- [ ] **Step 5: `node scripts/verify.mjs` を通す**
- [ ] **Step 6: コミット** — `git add src/features/settlements/server src/testing/settlement-fixtures.ts && git commit`（「feat: 繰越の隣をロックの中で読み、繰越の元の交付を据え置く部品」）

レビュー: `harness:harness-reviewer`（ロックの中で種を足す・③の読み直し・`liveDifference` が列を読まない・トークンの外を書かない）と `winui-parity-reviewer`（据え置きの条件が SBS:1580 と合う）。

### Task 3: 繰越の取込（`importCarryovers`）

**Files:**
- Create: `src/features/settlements/server/import-carryovers.ts`・`import-carryovers.int.test.ts`
- Modify: `src/features/settlements/index.ts`（`ImportCarryoversInput`・`importCarryovers`）
- Modify: `src/legacy-port/services/settlement-balance-service.test.ts`、台帳 43 行

**Interfaces:**
- Consumes: Task 1 の `isCarryoverCandidate`・`compareCarryoverSources`・`CARRYOVER_COPY.notCandidate`・`ImportCarryoversInput`、Task 2 の `readCarryoverLinks`・`liveDifference`・`rebalanceAndWrite({ keepDeliveryOf })`、4a の `lockSettlementScope`・`rebalanceScope`・`hasUnconfirmedLine`
- Produces:
  - `importCarryovers(userId: string, input: ImportCarryoversInput, today: DateOnly, db: Db = getDb()): Promise<{ version: number }>` — 1 トランザクション:
    1. `lockSettlementScope(tx, [unitId, ...fromUnitIds])`
    2. 先が無い・削除済・side 違い → `notFound()`。version が違う → `conflict()`。先が清算重量未確定の支払でも止めない（仮決定 38）
    3. 元を読む。無い id → `notFound()`。元を `compareCarryoverSources` で並べる
    4. 元ごとに: `rebalanceScope(tx, scope)` → `liveDifference` → `isCarryoverCandidate`（`links` は `readCarryoverLinks` をそのたびに。未確定は `hasUnconfirmedLine`）。候補でなければ `rule_violation`「繰越の条件を満たしていません。」（全部戻る。仮決定 8）→ `carryovers` に INSERT（額 = その差額、日付 = `today`、`partnerId`・`side` は先の値）
    5. `rebalanceAndWrite(tx, scope, { operatedUnitId: unitId, keepDeliveryOf: fromUnitIds })` の version を返す

- [ ] **Step 1: 落ちる結合テストを書く**（`withRollback`、2098 年。請求は `seedOffsetParties` に発行日を渡して作る。交付は `setDeliveryStatus` で交付済に）
  - 設計 §7.5 の 1 つ目と `Carryover_source_requires_earlier_issue_and_no_outgoing`（結合の部分）: A（07-31・清算額 3,500・交付済）、B（08-31・交付済）→ [A] → 繰越 1 本（3,500・日付 = today）、A は 差額 0・`paid`・`has_been_fully_settled true`・`delivered`・`reclosed` の版（`amounts.carryoverAmount −3500`）、B は 繰越額 3,500・対象額 +3,500・`needs_redelivery`・`reclosed` の版。戻りの version は B の今の version
  - `Carryover_after_partial_cash_shows_partially_carried_over`: A（清算額 10,000）に 07-15 の入金 3,000 → [A] → 繰越 7,000、A は `paid`・`delivered`
  - 同じ発行日の A → 「繰越の条件を満たしていません。」、繰越 0 本
  - 全部か無し（§7.5）: A1・A2 を選び、A2 に入金して差額 0 にしてから [A1, A2] → 「繰越の条件を満たしていません。」、繰越 0 本、A1 の列は変わらない
  - 仮決定 41（D。元 2 件と先が同じ支払 P と相殺でつながった形）: P（清算額 5,000）、A1（07-01・3,000）、A2（07-15・6,000）、B（08-31・1,000）。相殺は `seedOffset` で A1–P 1,000（07-05。取れるだけより少ない = 切替で入った揃い切っていない形）・A2–P 2,000（07-20）・B–P 1,000（08-31）。列は書かない（`rebalanceAndWrite` が揃える）。[A2, A1] の順で送る → 繰越は A1 1,000（再充当で A1–P が 2,000 に増えた後の差額。再充当せずに列や seed の値で読むと 2,000 になって落ちる）が先・A2 4,000 が後（`created_at` の順）、A1–P に世代 2 の 2,000、A2–P・B–P は変わらない、B の対象額 5,000・差額 5,000、A1・A2 は差額 0、P の `offset_amount` 5,000・対象額 0
  - 注: 相殺が取れるだけに揃っている成分では、元の順を変えても結果は同じ（先の相殺上限が上がっても、相手 P が埋まっていれば先の相殺は増えず、P に余地があれば元の相殺は元の上限で切られて差額 0）。順の違いが Web で見える数は作れないので、このテストは「元ごとに再充当してから差額を読む」と「発行日の順に作る」を見る
  - B6（§7.5）: B（3,000）と P（5,000）の相殺 3,000、P は交付済、A（2,000）→ 相殺は 5,000 に増え、B の対象額 0、P の対象額 0・`needs_redelivery`・`reclosed`
  - S6（§7.5。`S6_carryover_amount_unchanged_on_destination_decrease`）: A（3,000）→ B（販売 5,000）の後、B の販売を 2,000 に直して締め直す → 繰越 3,000 のまま取消されず、B の対象額 5,000
  - Review Focus 3: A（3,000）→ B の後、A の販売を 1,000 に直して締め直す → 繰越 3,000、A の対象額 −2,000・`paid`・差額 −2,000
  - 仮決定 38: 清算重量未確定の仕入を持つ支払 B へ A を取り込める。仮決定 42: 清算重量未確定の支払 A は「繰越の条件を満たしていません。」
  - `Carryover_sources_are_positive_difference_only`（結合の部分）: 入金 20,000 の A（清算額 10,000）→ 「繰越の条件を満たしていません。」
  - `Carryover_rejects_circular_and_duplicate_outgoing`（結合の部分）と Review Focus 5・2: A → B を取り込んだ後、[A] を B2 へ → 止まる。B の発行日を A より前に直し（保存は通る。仮決定 40）、B を A へ → 止まる。部分一意の違反にはならない（繰越は 1 本）
  - version の違い → `CONFLICT_MESSAGE`。削除した先 → not_found。無い元の id → not_found
- [ ] **Step 2: 走らせて落ちるのを見る** — `npx vitest run --project integration src/features/settlements/server/import-carryovers.int.test.ts`（FAIL）
- [ ] **Step 3: 実装する**（`import "server-only"`・責務コメント・`runInTransaction` の 1 つ）
- [ ] **Step 4: 通るのを見る** — 同じコマンドで PASS
- [ ] **Step 5: legacy から消す** — BalTests の `Carryover_source_requires_earlier_issue_and_no_outgoing`・`Carryover_rejects_circular_and_duplicate_outgoing`・`Carryover_sources_are_positive_difference_only`・`Carryover_after_partial_cash_shows_partially_carried_over` を消し、台帳 43 行（規則の部分は Task 1、結合の部分はここ）。`npx vitest run --project unit src/legacy-port/services/settlement-balance-service.test.ts` が PASS
- [ ] **Step 6: `node scripts/verify.mjs` を通す**
- [ ] **Step 7: コミット** — `git add src/features/settlements/server src/features/settlements/index.ts src/legacy-port/services/settlement-balance-service.test.ts docs/superpowers/plans/2026-12-04-domain-port-test-ledger.md && git commit`（「feat: 繰越の取込」）

レビュー: `harness:harness-reviewer`（ロックの種・1 件ずつの再充当・最後に 1 回の書き戻し・全部か無し）と `winui-parity-reviewer`（額 = 再充当の後の差額・元の状態と旗・交付の据え置き・先の再交付必要・相殺の増え方）。

### Task 4: 削除で繰越を取り消す

**Files:**
- Modify: `src/features/settlements/server/void-settlement-unit.ts`、`rules/settlement-input.ts`（`cashLockedMessage` を消す）・`settlement-input.test.ts`（:223-224 を `partnerLockedMessage` だけに）
- Create: `src/features/settlements/server/void-settlement-unit.int.test.ts`
- Modify（止まる期待を通る期待に）: `src/features/settlements/server/rebalance.int.test.ts`（:258-284「…繰越のある請求の削除は今の文言で止まる」）、`save-settlement-unit.int.test.ts`（:597-628「…削除は止まる」）
- Modify: `src/legacy-port/services/settlement-balance-service.test.ts`、台帳 43 行

**Interfaces:**
- Consumes: Task 2 の `lockSettlementScope({ carryoverNeighbors: true })`・`rebalanceAndWrite({ keepDeliveryOf })`
- Produces: `voidSettlementUnit`（入力・戻りは今のまま）の流れ: 伝票のロック → `lockSettlementScope(tx, [id], { carryoverNeighbors: true })`（自分で隣を読まない）→ `bumpVersion` → 今の流れ（`readCashActivity` の止めを消す）→ 相殺を取消マーク → 繰越を取消マーク（`returning` で元・先）→ `rebalanceAndWrite(tx, scope, { operatedUnitId: null, keepDeliveryOf: 自分が先だった繰越の元 })`。元に `clearSettledIfNoCash` を渡さない（B2）。先の超過外しは知らせない（戻りの overpay は自分の充当の分だけ）

- [ ] **Step 1: 落ちる結合テストを書く**（`void-settlement-unit.int.test.ts`、2098 年）
  - `Void_unit_cancels_offset_and_carryover_without_removing_rows`・`Remove_settlement_cancels_instead_of_deleting`（1 本にまとめる）: R に相殺 R–P 2,000 と繰越 X → R 500 → R を削除 → 相殺・繰越とも `cancelled true`・`cancelled_at` あり、行は残る（件数が同じ）、P・X は削除されていない
  - §7.5（B2）: 繰越 A → B 3,500（A は入金なし・交付済）→ B を削除 → A は 差額 3,500・`unpaid`・`needs_settlement true`・`has_been_fully_settled true`・`delivered`・`reclosed` の版
  - §7.5: A（清算額 5,000・入金 1,500）→ B を削除 → A は残額 3,500・要精算
  - §7.5（B1）: 繰越 A → B 3,500、B（清算額 2,000）に入金 5,000・交付済 → A を削除 → B の対象額 2,000・充当 2,000、取引先の未充当 +3,000、B は `needs_redelivery`・`reclosed`。戻りの `overpay` は null
  - Review Focus 1: A → B → C で B を削除 → 2 本とも取消、A は要精算・`delivered`、C の繰越額が B → C の分だけ下がり `needs_redelivery`
  - Review Focus 4: A（10,000）と P（4,000）の相殺 4,000、A を B へ取り込み（Task 3 の `importCarryovers`）、A を交付済にし、P の仕入を増やして清算額 8,000 → B を削除 → 相殺の世代 8,000、A は `needs_redelivery`
  - 直した期待: `rebalance.int.test.ts` の繰越のある請求の削除は通り、繰越は取消。`save-settlement-unit.int.test.ts` の繰越のある支払の削除も通る
  - `settlement-input.test.ts`: `cashLockedMessage` の行を消す（import も）
- [ ] **Step 2: 走らせて落ちるのを見る** — `void-settlement-unit.int.test.ts`・`rebalance.int.test.ts`・`save-settlement-unit.int.test.ts` を 1 つずつ（FAIL）
- [ ] **Step 3: 実装する**（責務コメントの「繰越のある請求／支払は 4b まで止める」を直す）
- [ ] **Step 4: 通るのを見る** — 同じ 3 つと `npx vitest run --project unit src/features/settlements/rules/settlement-input.test.ts` が PASS。`grep -rn "cashLockedMessage\|まだ直せません" src e2e` が legacy-port の外で 0 件
- [ ] **Step 5: legacy から消す** — BalTests の `Void_unit_cancels_offset_and_carryover_without_removing_rows`・`Remove_settlement_cancels_instead_of_deleting` を消し、台帳 43 行
- [ ] **Step 6: `node scripts/verify.mjs` を通す**
- [ ] **Step 7: コミット** — `git add src/features/settlements/server src/features/settlements/rules src/legacy-port/services/settlement-balance-service.test.ts docs/superpowers/plans/2026-12-04-domain-port-test-ledger.md && git commit`（「feat: 請求／支払の削除で繰越も取り消し、元と先を書き戻す」）

レビュー: `harness:harness-reviewer`（ロックの前に読まない・トークンの外を書かない・止めと文言が残っていない）と `winui-parity-reviewer`（元は旗が立ったまま要精算・先の超過外し・交付）。

### Task 5: 詳細の画面（帯・取込のダイアログ・繰越情報のカード・サマリ）と Action

**Files:**
- Create: `src/features/settlements/components/carryover-card.tsx`・`carryover-import-dialog.tsx`
- Modify: `src/features/settlements/server/carryovers.ts`（読み取り 2 つ）・`settlement-forms.ts`・`settlement-forms.int.test.ts`、`components/settlement-form.tsx`（帯・カードの順）・`settlement-summary.tsx`（繰越の行と線）、`src/app/(app)/settlement-actions.ts`、`src/features/settlements/index.ts`
- Modify: `src/legacy-port/store/settlement-query.test.ts`、台帳 50 行

**Interfaces:**
- Consumes: Task 1 の文言・`carryoverSummaryLines`・`carryoverCardText`、Task 3 の `importCarryovers`、`ConfirmDialog`・`BusyOverlay`
- Produces:
  - `type CarryoverCardRow = { id: string; direction: "in" | "out"; counterpartId: string; counterpartNumber: string; counterpartName: string; amount: number; date: DateOnly }`（取り消していない繰越。日付 → id）
  - `type CarryoverCandidate = { unitId: string; unitNumber: string; name: string; difference: number }`（`isCarryoverCandidate` を列の差額で。並びは 発行日 → `unit_number COLLATE "C"`）
  - `readCarryoverRows(db: Db, unitId: string): Promise<CarryoverCardRow[]>`・`readCarryoverCandidates(db: Db, to: { id; side; partnerId; issueDate }): Promise<CarryoverCandidate[]>`（`carryovers.ts`）
  - `SettlementFormData` の保存済みの `unit` に `carryovers: CarryoverCardRow[]`・`carryoverCandidates: CarryoverCandidate[]`
  - `importCarryoversAction(input: unknown): Promise<ActionResult<{ version: number }>>`（`requireUser` → `handleAction(ImportCarryoversInput, …, (i) => importCarryovers(userId, i, todayJst(new Date())))` → `refreshOnOk`）
  - `CarryoverCard({ side, rows })`、`CarryoverImportDialog({ side, unitId, version, candidates, importCarryovers, onClose })`

- [ ] **Step 1: 落ちる読み取りのテストを書く** — `settlement-forms.int.test.ts`:
  - `QuerySettlementsForUnit_returns_offsets_and_carryovers`: R に相殺 R–P 100 と繰越 X → R 300、取引先に未充当の入金 50 → R の `offsets` 1 行・`carryovers` 1 行（`in`・X の番号と名称・300）・`cashEntries` は空。X の `carryovers` は `out` の 1 行
  - 候補: 先 B（08-31）に、07-31 の差額 > 0 の A は出る（`difference` は列）、同じ日・差額 0・外へ繰り越し済み・別の取引先・清算重量未確定の支払は出ない。並びは発行日 → 番号
  - `npx vitest run --project integration src/features/settlements/server/settlement-forms.int.test.ts` が FAIL → 実装 → PASS
- [ ] **Step 2: 画面を書く**（設計 §6.1・§6.3 の絵。Global Constraints の文言）
  - 帯: `carryoverCandidates` が 1 件以上の保存済みで出す（黄・閉じられない。今の未充当の帯と同じ形）。［繰越を取り込む］は直しかけの間は押せず「保存してから繰越を取り込めます」（取込で先の版が上がり、画面を作り直すため）。清算重量未確定の支払でも押せる（仮決定 38）
  - ダイアログ: 既定で全部チェック。0 件で押すとトースト「未選択」「取り込む元を選んでください。」。`BusyOverlay`「取り込んでいます…」。通ったらトースト「繰越完了」「{n} 件を取り込みました。」で閉じる。誤り・衝突は `carryoverErrorCopy` のトーストの後に閉じて読み直す
  - カードの順は 繰越情報 → 相殺情報 → 入金情報（設計 §4.13）。新規は「登録はありません」（追加のボタンは無い）
  - サマリ: 合計 → 線 → 受入の行（あれば）→ 線（受入の行があるときだけ）→ 相殺額 → 入金繰越額 → 入金額 → 払出の行（あれば）→ 線。値は `summaryLines` に `carryoverSummaryLines(unit.id, links, numberOf)` を渡して出す（`unit.carryovers` から組む）
  - スマホ（幅 390）: カードは 1 列、帯のボタンは本文の下に全幅、ダイアログは全画面のシート
- [ ] **Step 3: Playwright で確かめる** — `pnpm dev` を起動し: 発行日を昨日にした請求 A と今日の請求 B を作る → B の帯 →［繰越を取り込む］→［取り込む］→ B のカードとサマリの受入の行、A のサマリの払出の行と決済済み、A に帯が出ない。B の入力を変えると帯のボタンが押せない。幅 390px で帯とダイアログ。dev を止める
- [ ] **Step 4: legacy から消す** — `settlement-query.test.ts` の `QuerySettlementsForUnit_returns_offsets_and_carryovers` を移した。ファイルはこれで空になるので消す。台帳 50 行
- [ ] **Step 5: `node scripts/verify.mjs` を通す**
- [ ] **Step 6: コミット** — `git add src/features/settlements "src/app/(app)/settlement-actions.ts" src/legacy-port/store/settlement-query.test.ts docs/superpowers/plans/2026-12-04-domain-port-test-ledger.md && git commit`（「feat: 詳細の繰越の帯・取込のダイアログ・繰越情報のカードとサマリの繰越の行」）

レビュー: `harness:harness-reviewer`（app が薄い・client の部品の import・候補の読み取り・index の出し過ぎ）と `winui-parity-reviewer`（帯とダイアログとカードの文言・名称は請求／支払の名称・サマリの並びと線・未確定でも繰越の行）。

### Task 6: 取引先のログの繰越の行・自動作成の取り込み・切替の数え

**Files:**
- Modify: `src/features/partners/server/partner-logs.ts`（`arms()` に繰越の枝・`readCarryoverUnits`）・`partner-logs.int.test.ts`、`src/features/partners/rules/partner-activity.ts`（`logHref` に `side`）・`partner-activity.test.ts`
- Modify: `src/features/settlements/rules/auto-create.ts`・`auto-create.test.ts`、`server/auto-create-settlement-units.ts`・`auto-create-settlement-units.int.test.ts`、`components/pending-close.tsx`、`src/app/(app)/settlement-actions.ts`（戻りの型）
- Modify: `src/migration/precheck.ts`・`precheck.int.test.ts`

**Interfaces:**
- Consumes: Task 1 の `isCarryoverCandidate`・`compareCarryoverSources`、Task 2 の `liveDifference`・`readCarryoverLinks`・`rebalanceAndWrite({ keepDeliveryOf })`、4a の `lockSettlementScope`・`rebalanceScope`・`closeSettlementUnit(…, "created", { version: 1, scope: null })`
- Produces:
  - ログの繰越の枝: 種別 `carryover`、取引先は `carryovers.partner_id`、日付 `carryover_date`、番号は先の番号（先を削除していれば空・行き先なし。B5）、額 `amount`、メモなし、取消は「繰越（取消済）」。並びは今のまま（同じ日は `SAME_DAY_RANK` の 2）
  - `logHref(r: { kind; id; categoryId?; unitId?; side?: "receivable" | "payable" | null })` の `carryover`: `unitId` があれば side で `/invoices/{id}`／`/payments/{id}`
  - `AutoCreateInput` に `importCarryovers: z.boolean().default(true)`。`IMPORT_CARRYOVERS_LABEL`。`autoCreateResultText(side, createdCount, importedCount = 0)`（n > 0 のときだけ「\n繰越取込 {n} 件。」を足す）
  - `autoCreateSettlementUnits(userId, input, today, db): Promise<{ createdCount: number; importedCount: number }>` — 伝票のロック → 束を作る → `importCarryovers` なら束の取引先ごとに元の候補を**ロックの前に列で**読む（同じ side・削除していない・発行日 < today・外へ繰り越していない・列の差額 > 0）→ 候補があれば全部で 1 回 `lockSettlementScope(tx, 全部の元)` → 束ごとに `insertSettlementUnit` → その取引先の元を `compareCarryoverSources` の順に 1 件ずつ `rebalanceScope` → `liveDifference` → `isCarryoverCandidate`（候補でなければ飛ばして数えない。仮決定 32）→ `carryovers` に INSERT → `closeSettlementUnit(tx, id, "created", { version: 1, scope: null })`（新しい行は繰越を読んで締める）→ 全部の束の後、`lockSettlementScope` を呼んだなら（取り込んだ元が 0 件でも。ループの `rebalanceScope` が積んだ世代の列を揃えるため）`rebalanceAndWrite(tx, scope, { operatedUnitId: null, keepDeliveryOf: 取り込んだ元 })`
  - pending-close: 確認のダイアログ（`ConfirmDialog` の children）にチェック（既定でオン）。結果のトーストは `autoCreateResultText`
  - precheck の blocking `void_unit_live_offset_carryover`: 取り消していない相殺・繰越（kind 2・3）で、請求・支払・元・先のどれかの最新のリビジョンが `is_void`

- [ ] **Step 1: 落ちるテストを書く**
  - `partner-activity.test.ts`: `logHref({ kind: "carryover", id, unitId: U, side: "payable" })` = `/payments/U`、`unitId: null` → null
  - `partner-logs.int.test.ts`: 繰越 A → B 1,200（Task 3 の `importCarryovers`）→ 取引先のログに「繰越」・番号 B・`1,200 円`・メモ空。B を削除 → 「繰越（取消済）」・番号空・href null。同じ日の 入金・繰越・請求 は 入金 → 繰越 → 請求
  - `auto-create.test.ts`: `autoCreateResultText("receivable", 1, 1)` = 「1 件の請求を作成しました。\n繰越取込 1 件。」、`(…, 1, 0)` は今の文。`AutoCreateInput` の `importCarryovers` 省略は true
  - `auto-create-settlement-units.int.test.ts`（Scn S9）: 2098-07-31 の未入金の請求 A（交付済）と 08 月の未算入の販売、today 2098-08-31 → 作った請求に繰越 A 1 本・対象額に入る・`created` の版 1 つ（`reclosed` は無い）、A は差額 0・`delivered`・`reclosed`、`importedCount 1`。`importCarryovers: false` → 繰越 0 本・`importedCount 0`。A の発行日が today → 取り込まない。取引先 2 つにそれぞれ元 → `importedCount 2`
  - `precheck.int.test.ts`: legacy の請求の最新のリビジョンを `is_void` にし、その請求の生きた繰越 1 本 → blocking `void_unit_live_offset_carryover` 1。繰越を取消にすると 0
- [ ] **Step 2: 走らせて落ちるのを見る** — 5 つのファイルを 1 つずつ（FAIL）
- [ ] **Step 3: 実装する**（pending-close のチェックは `Checkbox` と `Label`。ロックの順は 伝票 → 請求／支払（元）→ 番号 → 新しい請求／支払。設計 §5.5）
- [ ] **Step 4: 通るのを見る** — 同じ 5 つと `auto-create-settlement-units.concurrency.int.test.ts` が PASS
- [ ] **Step 5: 画面を確かめる** — `pnpm dev` で締め待ちの確認のダイアログにチェック（既定オン）、作った後のトーストに「繰越取込 1 件。」。dev を止める
- [ ] **Step 6: `node scripts/verify.mjs` を通す**
- [ ] **Step 7: コミット** — `git add src/features/partners src/features/settlements "src/app/(app)/settlement-actions.ts" src/migration && git commit`（「feat: 取引先のログの繰越の行・自動作成の繰越の取り込み・切替の数え」）

レビュー: `harness:harness-reviewer`（partners → settlements の向きを増やさない・ロックの順・1 トランザクション 1 回・新しい行はトークンに入れない・precheck は blocking）と `winui-parity-reviewer`（ログの番号と額・自動作成の取り込みと知らせ・元の交付）。

### Task 7: E2E・後片付け・台帳と legacy のファイルを消す

**Files:**
- Create: `e2e/carryovers.spec.ts`。Modify: `e2e/settlement-helpers.ts`（`createUnit` に `issueDate?: string` を足し、「発行日＊」に入れる）、`e2e/global-teardown.ts`（`carryovers` を消す）
- Delete: `src/legacy-port/services/settlement-balance-service.test.ts`
- Modify: 台帳 43・50 行

**Interfaces:**
- Produces: `global-teardown.ts` の `appendOnly` に `carryovers` を足し、`delete from carryovers where partner_id in (E2E の取引先)` を `cash_allocations` の後・`settlement_units` の前に
- E2E の発行日: 元の請求は新規の画面で「発行日＊」を昨日にして作る（新規は番号の付け直しの確認が出ない）

- [ ] **Step 1: E2E を書く**（取引先は `E2E` で始めて一意、額は画面の値から）
  - 販売 2 件 → 請求 A（発行日 = 昨日）と B（今日）→ B の帯の本文と［繰越を取り込む］→ ダイアログの行（A の番号と名称）→［取り込む］→「繰越完了」→ B の繰越情報（受入 · 未入金・「元: A の番号  A の名称」）とサマリ「A の番号 からの繰越額」→ A の詳細は決済済み・サマリ「B の番号 への繰越額」・帯なし
  - B を削除 → A に要精算の帯
  - 取引先詳細のログに「繰越」と「繰越（取消済）」
  - 自動作成: 未算入の販売と、発行日が昨日の未入金の請求 → 締め待ちで自分の取引先だけ選ぶ → 確認のダイアログのチェックはオンのまま［実行］→ トーストに「繰越取込 1 件。」→ 作った請求に繰越情報
  - スマホの幅（390px）: 帯のボタンとダイアログの［取り込む］が見えて押せる
- [ ] **Step 2: 束で流す** — Global Constraints の束 ⓪〜④。落ちたら文言・セレクタを設計に合わせて直す（画面を直したら Task 5・6 のファイルもこの区切りに入れる）。後片付けの後に開発用 DB に `E2E` の取引先の繰越が残っていない
- [ ] **Step 3: legacy を消す** — `settlement-balance-service.test.ts` に残る Web 版のみ 3 件（`fk_linked_*` 2・`removed_document_in_scoped_table_does_not_break_recalculation`。台帳どおり落とす）ごとファイルを消す。本体（`settlement-balance-service.ts` など）は他の legacy と `src/migration` が import するので残す。`npx vitest run --project unit src/legacy-port` が PASS
- [ ] **Step 4: 台帳** — 43 行に 4b の数: 移した 16（`Compute_carryover_*` 10 → Task 1、`Carryover_*` 4 → Task 1・3、`Void_*`・`Remove_*` → Task 4）・落とした Web 版のみ 3、清算 4 の残り 0、`settlement-balance-service.test.ts` を消した。50 行に `QuerySettlementsForUnit_*` → Task 5、`settlement-query.test.ts` を消した
- [ ] **Step 5: `node scripts/verify.mjs` を通す**（E2E が終わってから）
- [ ] **Step 6: コミット** — `git add e2e/carryovers.spec.ts e2e/settlement-helpers.ts e2e/global-teardown.ts src/legacy-port/services/settlement-balance-service.test.ts docs/superpowers/plans/2026-12-04-domain-port-test-ledger.md && git commit`（「test: 繰越の E2E と後片付け、legacy の清算のテストを移し終える」）

レビュー（全体）: `harness:harness-reviewer`（ロックの規律・書き戻しの 1 か所・交付の据え置きが条件であること・app が薄い・E2E の後片付け）と `winui-parity-reviewer`（候補・額・状態・交付・サマリ・ログ・自動作成）。

---

## 対応表（設計の繰越の節・winui-reread.md・4a の申し送り → タスク）

| 出どころ | タスク |
|---|---|
| §4.5 候補・作成・旗・S6・後の直し（B8） | 1・3 |
| §4.6 帯・ダイアログ（B9）・自動作成（A5） | 5・6 |
| §4.7 計算・サマリの行・カード（B7・B9） | 1・5 |
| §4.9 削除（A3・B1・B2） | 4 |
| §4.11・§5.7 ログ（B5） | 6 |
| §4.13 サマリの線（B10） | 1・5 |
| §5.3 交付の据え置き（B3） | 2 |
| §5.4・§5.5 取込・削除・自動作成のロック | 2・3・4・6 |
| §7.3・§7.5 の 4b・Scn S6（B11）・先の相殺が増える（B6）・未確定の先（B4） | 3・4・6・7 |
| D: 1 件ずつの再充当（仮決定 41）・日付 → id（39）・止めない（40）・未確定の先（38） | 3・1・3・3 |
| 4a の申し送り: 削除の隣のすき間 / teardown の `carryovers` / `cashLockedMessage` と削除の止め / precheck の数え / 交付の据え置きの名前 / legacy の 16 件 | 2・4 / 7 / 4 / 6 / 2 / 1・3・4・7 |

## 計画で決めたこと（設計に書いていないもの・設計と今のコードの食い違い）

1. 交付の据え置きの名前は `rebalanceAndWrite` の `keepDeliveryOf` と `writeCounterpartClose` の `keepDelivery`（設計 §5.3 の `resetDeliveryOf` は意味と逆に読めるので決め直した）。条件は「相殺額が変わらず相手も変わらないとき、繰越額・対象額の変化では再交付必要にしない」
2. 取込の 1 件ずつの再充当（仮決定 41）は、元ごとに `rebalanceScope` だけを呼び、書き戻しは最後に 1 回の `rebalanceAndWrite`（先の版は 1 つ）。差額は列でなく `liveDifference` で計算する（`rebalanceScope` は列を書かないので）
3. 自動作成の新しい請求／支払はトークンに入れない（ロックは 1 回なので）。繰越を INSERT してから `"created"`（`scope: null`）で締める（`readCloseSources` が繰越を読む）。元は最後に 1 回の `rebalanceAndWrite`。元の候補はロックの前に列で読み、ロックの後は 1 件ずつ実際の差額で確かめる（ロックの種に入れた元だけを見るので、トークンの外は触らない）。候補が無ければ `lockSettlementScope` を呼ばない
4. 削除のすき間（4a の申し送り）は `lockSettlementScope` の `carryoverNeighbors` で閉じる（隣をロックの中で読み、③で読み直す）。同時のテストは足さない（すき間は 2 つの読みの間で、決まった順を作れない）。4a の「種の繰越の隣が増えた」が③を見る
5. 4b で同時のテストは足さない。同じ元を 2 つの先へ同時に取り込むと、後の方は③（種の繰越の隣が増えた）で `conflict` になり、部分一意の違反までは行かない。前後の形は Task 3 の結合で見る
6. 取込の元の id が無ければ not_found、あるが候補でない（別の取引先・side・削除済みを含む）なら「繰越の条件を満たしていません。」（WinUI は候補の判定で同じ文言）
7. 「繰越できるのは、まだ入金／出金されていない分だけです。」（UiCopy.cs:245）は使わない。候補の条件に差額 > 0 が入るので、Web では届かない
8. 帯とダイアログは同じ読み取りの値で開き、押したときに読み直さない（WinUI の「押したら 0 件で帯を閉じる」は Web では起きない。古ければサーバーが止める）。帯のボタンは直しかけの間は押せない（相殺と同じ理由）。清算重量未確定の支払では止めない（仮決定 38）
9. サマリの繰越の行は清算重量未確定でも出す（WinUI の `FillCarryoverSummaryPanels` は未確定を見ない）。入金繰越額の行の未確定の扱い（4a）は変えない
10. 自動作成のチェックは確認のダイアログの中に置く（WinUI は期間のダイアログ。Web の締め待ちに期間のダイアログは無い）。結果はトーストの文に改行で足す
11. `logHref` に `side` を足す（繰越は先が請求か支払かで行き先が違う。partners は settlements の型を import しないので文字列の型で）
12. 切替の数え `void_unit_live_offset_carryover`（削除済みの請求／支払に取り消していない相殺・繰越）は blocking（Web の読み取りは削除が必ず相殺・繰越を取り消す前提。4a の最終レビューの申し送り）
13. 取込の日付は Action の `todayJst(new Date())`（相殺の選択と同じ）。自動作成の繰越の日付も `today`
14. `Remove_settlement_cancels_instead_of_deleting` は削除の結合にまとめる（Web に繰越の個別の取消は無い）。Web 版のみ 3 件は台帳どおり落とす。2 つの legacy のテストファイルは 4b で消す
15. 元が清算重量未確定の支払なら候補でない（仮決定 42）ので、WinUI の取込で元を決済済みに強める処理（SBS:1047-1053）は写さない。Web の導出（`deriveSettlementState`）が差額 0 で旗を立てる
16. 候補の並びの番号は Ordinal: SQL は `unit_number COLLATE "C"`、rules は JS の文字列の比べ方
17. 取引先のログの繰越の行の番号は、先を削除していれば空・行き先なし（4a の相殺の行と同じ。B5）
18. 繰越の読み取りと差額の部品は新しい `server/carryovers.ts` に置く（設計 §5.1 の表に無い。`rebalance.ts` は相殺の再充当と書き戻しに絞る）
19. 仮決定 41 の「元の順」が結果を変える数は、相殺が揃い切った成分では作れない（Task 3 の注）。テストは「元ごとに再充当してから差額を読む」と「発行日の順に作る」を見る

## 依頼者に聞くこと（案）

1. 切替の数え（削除済みの請求／支払に取り消していない相殺・繰越）を blocking にする（12）でよいか。0 でなければ切替が止まる
2. 自動作成の「繰越として取り込む」のチェックを、確認のダイアログの中に置く（10）でよいか
3. 詳細の帯の［繰越を取り込む］を、入力を直しかけの間は押せなくする（8。WinUI は押せる）でよいか
