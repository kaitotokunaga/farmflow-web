# 清算 4c（精算） Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** メニュー「お金 › 精算」の画面で、取引先ごとに差額の残る請求／支払をチェックし、相殺（新しい組を足す）→ 入金／出金 → 前からの未充当の充当 を 1 回の操作で行う。チェックした請求／支払に既存の相殺が無ければ、結果（相殺額・充当・残額・決済の状態・交付）は WinUI の詳細で同じ操作を順にしたときと同じ（違う所は設計の仮決定 43〜53）。

**Architecture:** 4a・4b・清算 3 の部品の上に足す。1 トランザクションで `lockSettlementScope`（チェックした全部とその成分）→ 入金の行のロック（取引先の原資と成分に充当を持つ入金を 1 つの文で）→ `rebalanceScope` → 余地から新しい相殺を足す → `rebalanceAndWrite` → 書き戻した後の残額へ入金の行と充当。相殺の組と現金の割り振りは純関数（`rules/settle-partner.ts`）で、画面の見込み（列の値）とサーバーの実行（計算し直した値）が同じ関数を使う。`postCash`・`applyPartnerBalance` は自分でトランザクションとロックを取るので呼ばず、行を足す所と「入金の行のロック／原資の読み取り」を tx を受け取る部品に切り出して使う。

**Tech Stack:** Next.js 16 App Router、Drizzle（postgres.js）、zod、Vitest（unit / integration）、Playwright、shadcn/ui、sonner。

**Spec:** `docs/superpowers/specs/2026-12-16-settlements-offset-design.md`（4c の範囲 = §9 の表の 3 行目。§4.12・§5.2 の `planSettlement`・§5.5 の表の精算の行・§5.6・§5.9・§6.5・§7 の 4c・§8 の「精算の入金の行のロック」・§10.1 の 14〜16・18・28・43〜53）。WinUI の読み直しと裁定は `.superpowers/sdd/4c-prep/winui-reread.md`（A・B・C・D）。書式は 4b の計画 `2026-12-17-settlements-offset-b.md` にそろえる。

## Global Constraints

> 実行後の注（2026-12-17）: 実行は済んだ（fe5c7fb〜4c の締めのコミット）。計画の文のうち、実行中に置き換わったものは次のとおり（タスクの本文は直していない）。同時のテストは 3 本（:173 の見出しは「1 本」、:148・決めたこと 14 は「2 本」のまま。反対側の入金／出金のロックの証明になるのは 3 本目 = 出金 D（D < E）が P と P2 に充当を持ち、別の成分の相殺の選択と同時に走る形。2 本目は「待つ」ことだけを見ていて、ロックの指定が無くても通る）。入力の誤りの文言（決めたこと 15）に「同じ請求／支払が 2 回選ばれています。」「入金か出金かが決まっていません。」が足りない。`SETTLE_COPY` に `cancelLabel`「キャンセル」を足した。Task 1 の Consumes の `formatN0`・`SETTLE_LABEL`・`payableWeightBlocked` は規則でなく画面・サーバーが使う。Task 3 は `unconfirmedUnitIds` でなく `cash-state.ts` の `isUnconfirmedUnit`・`ownEntries` を共用し、`index.ts` に型は出していない。Task 6 は `e2e/offsets.spec.ts` も変えた（`createPurchase` を helpers に移した）。確認の行の計算は全体のレビューの後に画面から規則へ移した。verify は、マシンのメモリが足りず結合テストが 5 秒／10 秒の時間切れで落ちることがあり、落ちたファイルを単独で流し直して確かめた回がある（`docs/findings.md` の F-063）。

- 4c に入れないもの: 繰越・返金・入出金の修正（取引先詳細・請求／支払の詳細のまま。設計 §2.2）、印刷、P2 §5.4 の絵の「未決済のみ」のチェック（計画で決めたこと 10）
- 書く前に `docs/conventions/`（features.md・core.md・app.md・platform.md）を読み、画面のタスクは `node_modules/next/dist/docs/` の該当ガイドも読む。サーバー側のデータキャッシュを使わない
- **テスト**: 単体 `pnpm test:unit <file>`、結合 `pnpm test:integration <file>`（`npx vitest run --project …` はこの環境で動かない）。1 ファイルずつ流す（ディレクトリごとに流さない。全体は `node scripts/verify.mjs` だけ）。結合は `withRollback`・日付は 2098 年、同時の結合は 2099 年。時間切れは単独でもう一度流し、単独で通れば F-062 として報告に書く
- **画面の確かめ**: `pnpm dev` を使わない（この環境では毎回 500）。Playwright（preview。通常の `playwright.config.ts`・8787）で確かめる。全体は 10 分に収まらないので束に分けて `pnpm exec playwright test --workers=1 <束>`: ⓪ `e2e/settle.spec.ts`（Task 6 で作る。単独）⓪′ `e2e/carryovers.spec.ts` ① `e2e/settlements.spec.ts e2e/partner-activity.spec.ts e2e/offsets.spec.ts` ② `e2e/purchases.spec.ts e2e/sales.spec.ts e2e/supplier-flow.spec.ts e2e/quick-purchase.spec.ts` ③ `e2e/inventory.spec.ts e2e/inventory-stocktake.spec.ts e2e/harvests.spec.ts e2e/rounding.spec.ts e2e/prices.spec.ts` ④ `e2e/auth.spec.ts e2e/company.spec.ts e2e/item-categories.spec.ts e2e/items.spec.ts e2e/partners.spec.ts e2e/tax-categories.spec.ts e2e/units.spec.ts`。**E2E を流している間は verify を流さない**（同じ DB を使う）
- **E2E は請求の側（入金）と支払の側（出金）の両方**（4b は請求の側だけだった）。スマホの幅 390px でも
- **4a・4b の決まり**:
  - 請求／支払の行のロックは `lockSettlementScope` だけ。1 トランザクション 1 回・`FOR NO KEY UPDATE`・ID 昇順。請求／支払の行を書くのはトークンに入った行だけ。相殺・繰越の書き戻しは `rebalanceAndWrite`（`rebalanceScope`・`writeCounterpartClose`・`writeSettlementState`）を通す
  - ロックの順は 伝票 → 請求／支払 → 入金／出金。入金／出金の段も ID 昇順で、精算は 1 つの文で取る（Review Focus 1）
  - Postgres の待ちの輪（40P01）は `conflict` で返る（仮決定 37）。自動のやり直しは足さない
  - `offsets`・`offset_generations`・`cash_entries`・`cash_allocations` は追記と取消マークだけ。精算は取消マークを 1 つも付けない
  - 文言と表示の整形は `rules/`。app は薄く（`requireUser` → `handleAction` → ユースケース → `refreshOnOk`）。別の機能・app には `index.ts` から。画面部品は同じ機能の `rules/` を直接 import し、`server/` は `import type` だけ
- 額はサーバーが実行のときに計算し直す（画面の値・列の差額で書かない。仮決定 52）。画面が送るのはチェックした id と version・額・現金の側・日付・メモだけ
- 完了の定義: 各タスクの最後に `node scripts/verify.mjs`。画面は E2E（Task 6）
- 手元の docker の `farm_flow_web_dev`・`farm_flow_web_test` 以外に何も流さない。4c にスキーマの変更は無い。`.env*` は読まない
- コミットは main に、パスを明示して `git add`（`(app)` を含むパスは引用符で囲む）。git log の形（`feat: …`・`refactor: …`・`test: …`。日本語）、末尾は実行するセッションの attribution の行。push しない。`docs/findings.md`・ADR・設計書は書き換えない
- レビュー: 全タスク `harness:harness-reviewer`。額・状態・交付・WinUI との比べに触れるタスク（1・3・4・6）は `winui-parity-reviewer` も

## Review Focus

1. **入金の行のロックを 2 回に分けない**: `rebalanceAndWrite` の `lockAllocatedEntries`（成分に充当を持つ入金）の後で取引先の原資をもう一度 ID 昇順に取ると、大きい ID を持ったまま小さい ID を待ち、返金・別の請求への未充当の充当（入金だけを ID 昇順に取る）と待ちの輪になる。精算は 2 つの集合を 1 つの文で `rebalanceAndWrite` の前に取り、原資を読むのは後。今回の入金の行はロックしない（同じトランザクションの新しい行）→ Task 2（部品）と Task 4（同時の結合 1 本）
2. **入金日が過去で、それより新しい未充当がある**（4c-4）: 新しい未充当を使わず残し、止まらない。額は min(入金日以前の未充当 + 今回の余り, 残額) → Task 1（規則）と Task 4（結合）
3. **切替で入った古い列**（相殺が揃い切っていない成分。列の差額が実際と違う）をチェックして精算: 余地は `rebalanceScope` の後の値で、見込みと違う額の相殺が足され、結果に実際の額が返る → Task 4
4. **既存の相殺**: チェックした請求の既存の相殺（相手はチェックの外）は額・日付・メモ・世代とも変わらず、新しい組だけ足す。既に結んでいる組をチェックしても 2 本目を作らない（部分一意の違反にしない）→ Task 1 と Task 4
5. **確認を開いた後の入金**（version は変わらない）: 残額が無くなっていれば「入金する残額がありません。」で相殺ごと何も書かれない。残額が減っただけなら実際の額で通り、余りは未充当・過入金の知らせ。画面が見た現金の側（`cashSide`）をサーバーが決め直さない → Task 4

---

### Task 1: 精算の規則と文言（rules）

**Files:**
- Create: `src/features/settlements/rules/settle-partner.ts`・`settle-partner.test.ts`

**Interfaces:**
- Consumes: `DateOnly`、`Id`、`Version`、`formatN0`・`formatYen`、`Side`、`cashLabel`、`FifoSource`・`planFifo`・`CASH_MESSAGES`・`SETTLE_LABEL`（`rules/cash.ts`）、`compareCarryoverSources`（`rules/carryover.ts`。発行日 → 番号の Ordinal）、`payableWeightBlocked`、`WEIGHT_UNCONFIRMED`、`Overpay`（`core/overpay`）
- Produces:
  - `type SettleUnit = { id: string; issueDate: DateOnly; unitNumber: string; room: number }`（`room` = 相殺に回せる額 = 残額。0 以上）
  - `planSettlementOffsets(i: { receivables: readonly SettleUnit[]; payables: readonly SettleUnit[]; linked: readonly { receivableId: string; payableId: string }[] }): { receivableId: string; payableId: string; amount: number }[]` — 請求を 発行日 → 番号 の順に、支払も同じ順に、額 = min(請求の残りの余地, 支払の残りの余地)。`linked` の組と額 0 の組は返さない
  - `NEW_CASH_ENTRY = "new"`（今回の入金の行を指す仮の id）
  - `planSettlementCash(i: { units: readonly { id: string; issueDate: DateOnly; unitNumber: string; difference: number }[]; amount: number; entryDate: DateOnly; sources: readonly FifoSource[]; balance: number }): { direct: { unitId: string; amount: number } | null; applied: { unitId: string; allocations: { cashEntryId: string; amount: number }[] }[]; rest: number }` — `units` は現金の側のチェックした請求／支払、`sources`・`balance` は今回の入金を入れる前の取引先の原資と未充当。差額 > 0 の最も古い 1 件へ `direct` = min(額, 差額)。余りを `NEW_CASH_ENTRY` の原資（入金日 = `entryDate`、同じ入金日の中で最後）として足し、次の件から順に min(差額, `entryDate` 以前の原資の残り, 上限の残り) を `planFifo` の順で取る（上限 = `balance` + 余り）。`rest` = 今回の入金に残る未充当。差額 > 0 の件が無ければ `direct: null`・`rest: amount`
  - `previewSettlement(i: { receivables: readonly SettleUnit[]; payables: readonly SettleUnit[]; linked: … }): { offsets: ReturnType<typeof planSettlementOffsets>; remaining: { receivable: number; payable: number }; cashSide: Side | null; defaultAmount: number }` — `cashSide` は 残りの請求の合計 − 残りの支払の合計 の符号（0 は null）、`defaultAmount` はその絶対値
  - `SettlePartnerInput`（zod）: `{ partnerId: Id; receivables: { id: Id; version: Version }[]; payables: { id: Id; version: Version }[]; amount: number; cashSide: "receivable" | "payable" | null; entryDate: string; memo: string | null }`。誤りは 1 つだけ（path `[]`）: 合わせて 0 件 →「精算する請求／支払を選んでください。」、id の重複 → invalid、額が整数でない・負 →「金額は0以上で入力してください。」、額 > 2147483647 → `CASH_MESSAGES.amountTooLarge`、額 > 0 で `cashSide` が null → invalid、日付でない →「日付を入力してください。」。`memo` は前後の空白を落とし空なら null
  - `type SettleResult = { offsetCount: number; offsetTotal: number; cash: { side: Side; amount: number; appliedTotal: number } | null; overpay: Overpay | null }`
  - `SETTLE_COPY`: `title`「精算」、列「取引先」「もらう」「払う」「差引」「最古の未決済」、見出し「未入金の請求」「未出金の支払」、`unconfirmedReason`「清算重量未確定のため選べません。」、`nothing`「精算する内容がありません。」、`dateLabel`「日付」、`memoLabel`「メモ」、`confirmTitle`「精算の確認」、`busy`「精算しています…」、`doneTitle`「精算完了」、`failTitle`「精算できません」、`empty`「未決済の請求・支払はありません。」
  - `noRemainingMessage(side: Side)` =「入金する残額がありません。」／「出金する残額がありません。」
  - `settlePreviewText(p: { offsetTotal: number; remaining: number; cashSide: Side | null }): string` =「相殺 6,000 円 → 残り 9,000 円（受取）」（payable は「（支払）」、null は括弧なし）
  - `settleOffsetRowText(r: { receivableNumber: string; payableNumber: string; amount: number }): string` =「R-0008 × P-0031  3,500 円」、`settleCashRowText(side: Side, r: { unitNumber: string; amount: number; fromBalance: number }): string` =「R-0012 に入金 9,500 円（うち前からの未充当 1,000 円）」（`fromBalance` 0 なら括弧なし）
  - `settleDoneText(r: SettleResult): string` =「相殺 2 件（6,000 円）、入金 9,000 円。」（相殺だけ「相殺 1 件（2,000 円）。」、現金だけ「入金 12,000 円。」）
  - `parseSettleQuery(query: Record<string, string | string[] | undefined>): { partnerId: string | null }`（`partner` が Id でなければ null）

- [ ] **Step 1: 落ちるテストを書く**（`settle-partner.test.ts`。数字は設計 §7.5 の 4c）
  - 4c-1 の相殺: R1（07-31・R-0008・3,500）・R2（08-31・R-0012・11,500）・P1（08-15・P-0031・6,000）→ `[{R1,P1,3500},{R2,P1,2500}]`。`previewSettlement` は `remaining { receivable: 9000, payable: 0 }`・`cashSide "receivable"`・`defaultAmount 9000`
  - 4c-3: 請求 2,000・支払 4,000 → `[{…,2000}]`・`cashSide "payable"`・`defaultAmount 2000`
  - 発行日が同じ 07-31 の "R-10"（1,000）と "R-9"（1,000）、支払 1,500 → "R-10" に 1,000・"R-9" に 500（Ordinal）
  - Review Focus 4: 4c-6 の R1（余地 2,000）・P1（3,000）・`linked []` → `[{R1,P1,2000}]`・残り payable 1,000。R・P とも余地 > 0 で `linked [{R,P}]` → `[]`。余地 0 の請求は組を作らない
  - 古い列の見込み: R（5,000）・P1（4,000）・P2（3,000）・`linked [{R,P1}]` → 相殺 `[{R,P2,3000}]`・`remaining { receivable: 2000, payable: 4000 }`・`cashSide "payable"`・`defaultAmount 2000`
  - 4c-2 の現金: units R1 3,500・R2 11,500、額 12,000、`entryDate "2026-12-16"`、sources `[U（2026-08-01・1,000）]`・`balance 1000` → `direct { R1, 3500 }`、`applied [{ R2, [{ U, 1000 }, { "new", 8500 }] }]`、`rest 0`
  - Review Focus 2（4c-4）: sources U1（08-01・1,000）・U2（11-20・2,000）・`balance 3000`、`entryDate "2026-10-31"`、額 5,000 → `direct { R1, 3500 }`、`applied [{ R2, [{ U1, 1000 }, { "new", 1500 }] }]`、`rest 0`（U2 は出てこない）
  - 4c-5: 額 2,000・sources U1 1,000 → `direct { R1, 2000 }`、`applied [{ R2, [{ U1, 1000 }] }]`、`rest 0`（R1 に U1 は充てない）
  - 余り: R1 3,500 だけ・額 5,000 → `direct 3500`・`applied []`・`rest 1500`。差額 > 0 の件が無い・額 3,000 → `direct null`・`rest 3000`
  - 上限: 未リンクの返金で `balance 400`、sources U1 1,000、R1 3,500・R2 11,500・額 3,500 → `applied [{ R2, [{ U1, 400 }] }]`
  - 同じ入金日: sources U（`entryDate` と同じ日・500）、R1 1,000・R2 5,000・R3 2,000・額 3,000 → R2 は U 500 → "new" 2,000 の順。R3 は原資が尽きて `applied` に出ない
  - 入力: `receivables: []`・`payables: []` →「精算する請求／支払を選んでください。」、額 −1・1.5 →「金額は0以上で入力してください。」、額 0・`cashSide: null` は valid、額 100・`cashSide: null` は invalid、`entryDate: ""` →「日付を入力してください。」、`memo: "  "` → null
  - 文言: `settlePreviewText({ offsetTotal: 6000, remaining: 9000, cashSide: "receivable" })`、`noRemainingMessage("payable")`、`settleOffsetRowText`・`settleCashRowText("receivable", { unitNumber: "R-0012", amount: 9500, fromBalance: 1000 })`・`settleDoneText` の 3 つの形（上の例の文字列）、`parseSettleQuery({ partner: "x" })` → null
- [ ] **Step 2: 走らせて落ちるのを見る** — `pnpm test:unit src/features/settlements/rules/settle-partner.test.ts`（FAIL）
- [ ] **Step 3: 実装する**（純関数だけ。責務コメント）
- [ ] **Step 4: 通るのを見る** — 同じコマンドで PASS
- [ ] **Step 5: `node scripts/verify.mjs` を通す**
- [ ] **Step 6: コミット** — `git add src/features/settlements/rules/settle-partner.ts src/features/settlements/rules/settle-partner.test.ts`（「feat: 精算の相殺の組・現金の割り振り・文言の規則」）

レビュー: `harness:harness-reviewer` と `winui-parity-reviewer`（古い順 × 古い順の min・`PostCash` の充当額・未充当の充当が充当日より後の入金を飛ばすこと・4c-1〜4c-6 の数字）。

### Task 2: 部品の切り出し（動きは変えない）

今のコードで確かめたこと: `postCash`（`post-cash.ts`:21-51）と `applyPartnerBalance`（`apply-partner-balance.ts`:20-43）は `runInTransaction` と `lockCashUnit`（= `lockSettlementScope([自分], { component: false })`。1 トランザクション 1 回）を自分で持ち、列の差額を読む。`selectOffsets` も自分で `lockSettlementScope` を呼ぶ。どれも精算の中からは呼べない。`lockPartnerSources`（`cash-state.ts`:95-130）は「ロック」と「ロックした入金の未充当と残高の読み取り」を続けて行う。`selectOffsets` からは切り出さない（相殺を足す所は INSERT 2 つで、精算は取消も世代も積まない。Task 4 に書く）。

**Files:**
- Create: `src/features/settlements/server/cash-posting.ts`
- Modify: `src/features/settlements/server/post-cash.ts`・`apply-partner-balance.ts`・`cash-state.ts`・`cash-state.int.test.ts`

**Interfaces:**
- Consumes: `allocatedEntryIds`・`SettlementScope`（`settlement-scope.ts`）
- Produces:
  - `insertPostedCash(tx: Db, unit: { id: string; side: Side; partnerId: string }, i: { amount: number; allocated: number; entryDate: DateOnly; memo: string | null }): Promise<string>`（`cash-posting.ts`。入金／出金の行と、`allocated` > 0 なら充当 1 行（充当日 = `entryDate`）。返すのは入金の id。ロック・検証・状態の書き戻しはしない）
  - `insertBalanceAllocations(tx: Db, unit: { id: string; side: Side }, allocations: readonly { cashEntryId: string; amount: number }[], allocationDate: DateOnly): Promise<void>`（`cash-posting.ts`。空なら何もしない）
  - `lockPartnerEntries(tx: Db, partnerId: string, side: Side, alsoAllocatedTo?: SettlementScope): Promise<string[]>`（`cash-state.ts`。その取引先・side の取り消していない正の入金と、`alsoAllocatedTo` の請求／支払に取り消していない充当を持つ入金を、**1 つの文で** ID 昇順に `FOR UPDATE`。返すのは前者の id だけ）
  - `readLockedSources(tx: Db, partnerId: string, side: Side, entryIds: readonly string[]): Promise<{ sources: FifoSource[]; balance: number }>`（`cash-state.ts`。今の `lockPartnerSources` の後半。`balance` = min(`readPartnerBalance`, 原資の未充当の和)）
  - `lockPartnerSources(tx, partnerId, side)` は署名も動きも今のまま（中身は上の 2 つ）。`postCash` は `insertPostedCash`、`applyPartnerBalance` は `insertBalanceAllocations` を呼ぶ形に替える（検証・`writeSettlementState`・過入金の知らせは今のまま）

- [ ] **Step 1: 落ちる結合テストを書く**（`cash-state.int.test.ts`、2098 年）
  - `readLockedSources`: 未充当 1,000 の入金 E1・全部充当済みの E2・取り消した E3 → `lockPartnerEntries` は [E1, E2]、`readLockedSources(…, ids)` は sources [E1]・`balance 1000`。ロックの後に同じ tx で足した E4（500）は ids に入れなければ出ず、入れれば出る（`balance 1500`）
  - `lockPartnerEntries(tx, X, "receivable", scope)`: scope の支払に充当を持つ出金 D があっても、返るのは請求の側の入金の id だけ
  - `lockPartnerSources` の今のテストはそのまま
- [ ] **Step 2: 走らせて落ちるのを見る** — `pnpm test:integration src/features/settlements/server/cash-state.int.test.ts`（FAIL）
- [ ] **Step 3: 実装する**
- [ ] **Step 4: 通るのを見る** — 同じファイルと、動きを変えていない門として `post-cash.int.test.ts`・`apply-partner-balance.int.test.ts`・`refund-partner-balance.int.test.ts`・`cash.concurrency.int.test.ts` を 1 つずつ（期待値を触らずに PASS）
- [ ] **Step 5: `node scripts/verify.mjs` を通す**
- [ ] **Step 6: コミット** — `git add src/features/settlements/server`（「refactor: 入金の行と充当の INSERT、入金の行のロックと原資の読み取りを部品に分ける」）

レビュー: `harness:harness-reviewer`（既存の 3 つの呼び手の動きが同じ・ロックが 1 つの文で ID 昇順・部品がトランザクションと請求／支払のロックを持たない）。

### Task 3: 読み取り（精算の表）

**Files:**
- Create: `src/features/settlements/server/settlement-board.ts`・`settlement-board.int.test.ts`
- Modify: `src/features/settlements/server/cash-state.ts`（未確定の SQL の条件を 1 つ出して `unconfirmedUnitIds` と表の集計で使う）、`src/features/settlements/index.ts`

**Interfaces:**
- Consumes: `readLockedSources`（Task 2。ロックせずに読むだけ）、`readLiveOffsets`、`unconfirmedUnitIds`
- Produces:
  - `type SettlementBoardRow = { partnerId: string; partnerName: string; receivable: number; payable: number; net: number; oldestIssueDate: DateOnly | null }`
  - `listSettlementBoard(db: Db = getDb()): Promise<SettlementBoardRow[]>` — 削除していない請求／支払のうち、差額 > 0 のものか清算重量未確定の支払が 1 件以上ある取引先。`receivable`・`payable` は差額 > 0 の差額の合計（未確定の支払は入れない。SQL の集計）、`net` = `receivable` − `payable`、`oldestIssueDate` は合計に入れた行の最小の発行日。並びは |`net`| の大きい順 → 取引先名 → id
  - `type SettlementBoardUnit = { id: string; version: number; unitNumber: string; name: string; issueDate: DateOnly; difference: number; amountUnconfirmed: boolean }`
  - `type SettlementBoardPartner = { partnerId: string; partnerName: string; receivables: SettlementBoardUnit[]; payables: SettlementBoardUnit[]; linked: { receivableId: string; payableId: string }[]; sources: Record<Side, { sources: FifoSource[]; balance: number }> }`
  - `getSettlementBoardPartner(partnerId: string, db: Db = getDb()): Promise<SettlementBoardPartner | null>` — 行は表と同じ条件、並びは 発行日 → `unit_number COLLATE "C"`。`linked` は行どうしの取り消していない相殺の組。`sources` は取引先の取り消していない正の入金／出金の未充当（見込み用。id は `lockPartnerEntries` と同じ条件でロックせずに読み、`readLockedSources` に渡す）。取引先が無ければ null
  - `index.ts`: `listSettlementBoard`・`getSettlementBoardPartner`・型 2 つ

- [ ] **Step 1: 落ちる結合テストを書く**（2098 年。`seedOffsetParties`・`seedCash`・`seedOffset`）
  - 取引先 X: R1（07-31・3,500）・R2（08-31・11,500）・P1（08-15・6,000）・清算重量未確定の支払 Pu・入金済みで差額 0 の請求 R0・削除した請求 → 行 `{ receivable: 15000, payable: 6000, net: 9000, oldestIssueDate: "2098-07-31" }`
  - 取引先 Y（請求 2,000・支払 4,000）→ `net −2000`。X が先（|9,000| > |2,000|）
  - 未確定の支払だけの取引先 Z → `{ receivable: 0, payable: 0, net: 0, oldestIssueDate: null }` で最後
  - `getSettlementBoardPartner(X)`: receivables [R1, R2]、payables [P1, Pu（`amountUnconfirmed true`）]、R0 と削除した請求は無い。08-01 の未充当入金 1,000 → `sources.receivable` は `{ sources: [1 件], balance: 1000 }`、`sources.payable` は空・0。R1–P1 に相殺を `seedOffset` で入れると `linked [{ R1, P1 }]`。無い取引先 → null
- [ ] **Step 2: 走らせて落ちるのを見る** — `pnpm test:integration src/features/settlements/server/settlement-board.int.test.ts`（FAIL）
- [ ] **Step 3: 実装する**（`import "server-only"`・責務コメント）
- [ ] **Step 4: 通るのを見る** — 同じコマンドと `cash-state.int.test.ts` が PASS
- [ ] **Step 5: `node scripts/verify.mjs` を通す**
- [ ] **Step 6: コミット** — `git add src/features/settlements/server src/features/settlements/index.ts`（「feat: 精算の表の読み取り」）

レビュー: `harness:harness-reviewer`（集計は SQL・未確定の判定が 1 つ・index の出し過ぎ）と `winui-parity-reviewer`（差額の合計が一覧・詳細の残額と合う・未確定の扱い）。

### Task 4: 精算のユースケース（`settlePartner`）

**Files:**
- Create: `src/features/settlements/server/settle-partner.ts`・`settle-partner.int.test.ts`
- Modify: `src/features/settlements/server/cash.concurrency.int.test.ts`（2 本足す）、`src/features/settlements/index.ts`（`SettlePartnerInput`・`settlePartner`・型 `SettleResult`）

**Interfaces:**
- Consumes: Task 1 の `planSettlementOffsets`・`planSettlementCash`・`NEW_CASH_ENTRY`・`SETTLE_COPY.nothing`・`noRemainingMessage`・`SettlePartnerInput`・`SettleResult`、Task 2 の `insertPostedCash`・`insertBalanceAllocations`・`lockPartnerEntries`・`readLockedSources`、4a・4b の `lockSettlementScope`・`rebalanceScope`・`offsetCapacities`・`readLiveOffsets`・`readLiveCarryovers`・`rebalanceAndWrite`・`offsetRoom`・`unconfirmedUnitIds`・`writeSettlementState`・`overpayOf`・`payableWeightBlocked`
- Produces: `settlePartner(userId: string, input: SettlePartnerInput, db: Db = getDb()): Promise<SettleResult>` — 1 トランザクション（設計 §5.9 の 1〜8）:
  1. `lockSettlementScope(tx, チェックした全部の id)`
  2. チェックした行を読む。無い・削除済・side が入力の並びと違う・取引先が `partnerId` でない → `notFound()`。version が違う → `conflict()`。清算重量未確定の支払がある → `rule_violation`（`payableWeightBlocked("精算").fact`）
  3. `amount > 0` なら `lockPartnerEntries(tx, partnerId, cashSide, scope)`（id を持っておく）
  4. `rebalanceScope(tx, scope)` → チェックした行の余地 = `offsetRoom({ capacity: offsetCapacities(…), offsets: その行の最新の相殺 })` → `planSettlementOffsets`（`linked` = チェックした行どうしの取り消していない相殺）→ 組ごとに `offsets` と `offset_generations`（世代 1・額・`offsetDate` = `entryDate`・`memo`）を INSERT
  5. `amount === 0` で新しい組が 0 → `rule_violation`（`SETTLE_COPY.nothing`）
  6. `rebalanceAndWrite(tx, scope, { operatedUnitId: null, offsetsChangedOf: 新しい組の両側 })`
  7. `amount > 0` なら: `cashSide` の側のチェックした行の列の差額（6 が書いた値）と `readLockedSources(tx, partnerId, cashSide, 3 の id)` で `planSettlementCash`。`direct` が null → `rule_violation`（`noRemainingMessage(cashSide)`）。`insertPostedCash`（`allocated` = `direct.amount`）→ `applied` を `NEW_CASH_ENTRY` を入金の id に替えて `insertBalanceAllocations`（充当日 = `entryDate`）→ 現金を入れた行それぞれに `writeSettlementState`
  8. 返す: `offsetCount`・`offsetTotal`（新しい組）、`cash`（`appliedTotal` = `direct` と `applied` の合計）、`overpay` = `rest` > 0 なら `overpayOf(tx, partnerId, cashSide, rest)`

- [ ] **Step 1: 落ちる結合テストを書く**（`settle-partner.int.test.ts`、2098 年。請求／支払は `seedOffsetParties` に発行日を渡す。未充当は `seedCash`。交付は `setDeliveryStatus` で交付済に。日付は設計の月日を 2098 年に、「今日」は 2098-12-16）
  - 4c-1: R1（07-31・3,500）・R2（08-31・11,500）・P1（08-15・6,000）、3 件とも交付済、`amount 9000`・`cashSide "receivable"`・`memo "m"` → 相殺 2 本（R1×P1 3,500・R2×P1 2,500。`offset_date` 2098-12-16・メモ "m"）、入金 1 行（9,000・メモ "m"）と充当 R2 9,000、3 件とも差額 0・`paid`、3 件とも `needs_redelivery`・`reclosed` の版（`offsets[]` 入り）。戻り `{ offsetCount: 2, offsetTotal: 6000, cash: { side: "receivable", amount: 9000, appliedTotal: 9000 }, overpay: null }`
  - 4c-2: 08-01 の未充当 1,000、R1・R2（交付済）、`amount 12000` → R1 に充当 3,500、R2 に 2 行（08-01 の入金から 1,000・今回の入金から 8,500。充当日はどれも 12-16）、R2 の差額 2,000、取引先の未充当 0、R1・R2 は `delivered` のまま・version は変わらない。`appliedTotal 13000`・`overpay null`
  - 4c-3: 請求 2,000・支払 4,000、`amount 2000`・`cashSide "payable"` → 相殺 2,000、出金 2,000、両方 `paid`
  - Review Focus 2（4c-4）: 未充当 U1（08-01・1,000）・U2（11-20・2,000）、`entryDate 2098-10-31`・`amount 5000` → R2 の充当は U1 1,000 と今回 1,500、U2 の未充当は 2,000 のまま、R2 の差額 9,000、止まらない
  - 4c-5: 未充当 U1 1,000、`amount 2000` → R1 は差額 1,500・`partial`、R2 に U1 から 1,000、取引先の未充当 0
  - Review Focus 4（4c-6）: R1（5,000）と P2（3,000）の相殺 3,000 を `selectOffsets` で作る（日付 2098-09-01・メモ "old"）、P1（08-10・3,000）。R1・P1 をチェック、`amount 1000`・`cashSide "payable"` → R1×P2 は世代 1 のまま（額 3,000・日付 09-01・メモ "old"）・取消されない、新しい R1×P1 2,000（日付 12-16）、P1 に出金 1,000、R1・P1 とも差額 0。R1・P2 の組をチェックに入れても（P2 は差額 0）2 本目はできず、部分一意の違反にならない
  - Review Focus 3（古い列）: R（07-31・5,000）・P1（08-10・4,000）・P2（08-20・3,000）、`seedOffset` で R×P1 1,000（列は書かない = 切替で入った揃い切っていない形）。3 件をチェック、`amount 2000`・`cashSide "payable"` → R×P1 に世代 2 の 4,000、新しい R×P2 は **1,000**（列で見込んだ 3,000 ではない）、出金 2,000 は P2 へ、3 件とも差額 0。戻り `{ offsetCount: 1, offsetTotal: 1000, cash: { side: "payable", amount: 2000, appliedTotal: 2000 }, overpay: null }`
  - Review Focus 5: R1（3,000）に、version を読んだ後で `postCash` 3,000 → `amount 3000`・`cashSide "receivable"` で「入金する残額がありません。」、入金の行は増えない。R1（3,000）・P1（1,000）で `postCash` が 2,000 のとき: 相殺 1,000 を足すと残額が無いので同じ文言で止まり、相殺も残らない（全部戻る）。`postCash` が 1,000 のときは通り、R1×P1 1,000・R1 に充当 1,000・`overpay` は額 2,000。側が入れ替わる形: R1（3,000）・P1（2,000）（画面は入金 1,000）に `postCash` 2,500 → `amount 1000`・`cashSide "receivable"` は「入金する残額がありません。」で、相殺（500 になるはず）も入金も出金も書かれない（残額 1,500 は P1 の側。サーバーは出金に付け替えない）
  - 何もしない: R1 だけ・`amount 0` →「精算する内容がありません。」。相殺上限 0（全部入金済み）の請求と支払・`amount 0` も同じ
  - 止め: version の違い → `CONFLICT_MESSAGE`。別の取引先の請求を混ぜる・削除した請求・`payables` に請求の id → not_found。清算重量未確定の支払 →「所属の仕入に清算重量未確定の明細があるため、精算できません。」
- [ ] **Step 2: 同時の結合を 1 本書く**（`cash.concurrency.int.test.ts`。:591「返金 1,000 が E小 を待つ間に E大 を取消」と同じ仕掛け `race(lockEntry(small), …)`・2099 年）— 請求 U（10,000）に E大（3,000 全部充当）、同じ取引先に E小（5,000・充当なし。id は E小 < E大）。E小 を止めている間に、返金 1,000 と U の精算（`amount 1000`）を同時に → どちらも通る（40P01 にならない）、U の充当の合計 4,000、E小 の未充当 4,000、どの入金も未充当 ≥ 0。精算が E大（U に充当を持つ）を先に取ってから E小 を待つ作りだと、E小 を取った返金と輪になる形。**もう 1 本（Task 2 のレビューで足した）**: 相殺の相手の支払 P に充当を持つコミット済みの出金 D を、相手のトランザクションが `lockEntry(D)` で止めている間に、請求 U と P の精算（`amount` > 0）を流す → 精算は D が放されるまで終わらない（`lockPartnerEntries` の `alsoAllocatedTo` が反対側の入金／出金を実際にロックする証明）。放した後に通り、結果は 1 人で流したときと同じ
- [ ] **Step 3: 走らせて落ちるのを見る** — `pnpm test:integration src/features/settlements/server/settle-partner.int.test.ts`（FAIL）
- [ ] **Step 4: 実装する**（`import "server-only"`・責務コメント・`runInTransaction` の 1 つ）
- [ ] **Step 5: 通るのを見る** — 同じコマンドと `pnpm test:integration src/features/settlements/server/cash.concurrency.int.test.ts` が PASS
- [ ] **Step 6: `node scripts/verify.mjs` を通す**
- [ ] **Step 7: コミット** — `git add src/features/settlements/server src/features/settlements/index.ts`（「feat: 精算（相殺・入金／出金・未充当の充当を 1 トランザクションで）」）

レビュー: `harness:harness-reviewer`（Review Focus 1: ロックの順と 1 つの文・`lockSettlementScope` 1 回・トークンの外を書かない・原資を読むのが書き戻しの後・既存のユースケース関数を呼んでいない）と `winui-parity-reviewer`（4c-1〜4c-6 の数字・充当日・交付・入金繰越額になる充当）。

### Task 5: 画面・Action・メニュー

**Files:**
- Create: `src/app/(app)/settle/page.tsx`、`src/features/settlements/components/settle-board.tsx`
- Modify: `src/app/(app)/settlement-actions.ts`、`src/app/(app)/nav-items.ts`、`src/features/settlements/index.ts`

**Interfaces:**
- Consumes: Task 1 の文言・`previewSettlement`・`planSettlementCash`・`parseSettleQuery`、Task 3 の読み取り、Task 4 の `settlePartner`、`ConfirmDialog`・`BusyOverlay`・`Field`・`OverpayNotice`、`todayJst`
- Produces:
  - `settlePartnerAction(input: unknown): Promise<ActionResult<SettleResult>>`（`requireUser` → `handleAction(SettlePartnerInput, input, (i) => settlePartner(userId, i))` → `refreshOnOk`）
  - ページ `/settle`: `requireUser()` → `parseSettleQuery(await searchParams)` → `listSettlementBoard()` と、`partnerId` があれば `getSettlementBoardPartner` → `<SettleBoard rows partner today settle={settlePartnerAction} />`
  - `SettleBoard({ rows, partner, today, settle })`（client。`index.ts` から出す）
  - `nav-items.ts`: 「お金」の子に `{ href: "/settle", label: "精算" }` を「支払」の後に

- [ ] **Step 1: 画面を書く**（設計 §6.5 の絵。文言は Task 1 の定数と関数だけ）
  - 取引先の表: 行を押すと `/settle?partner=<id>`。0 件は `SETTLE_COPY.empty`
  - 開いた取引先: 請求と支払を左右に。差額 > 0 の行は既定でチェック。清算重量未確定の支払はチェックできず、金額の代わりに `WEIGHT_UNCONFIRMED`、下に `unconfirmedReason`
  - 見込みの行は `settlePreviewText(previewSettlement(…))`（余地 = max(0, 列の差額)）。チェックを変えるたびに計算し直し、額の欄の名前（入金／出金）と既定の額を付け替える（手で直した額は、側が変わったら既定に戻す）。`cashSide` が null なら額の欄を出さない。日付の欄（既定 = `today`）とメモは常に出す
  - ［精算する］（`SETTLE_LABEL`）は、チェックが 0 件・「額 0 で見込みの相殺が 0」のとき押せない
  - 確認（`ConfirmDialog`・`confirmTitle`）: `settleOffsetRowText` の行と、`planSettlementCash`（`partner.sources[cashSide]`）からの `settleCashRowText` の行
  - 実行: `BusyOverlay`（`busy`）→ 通ったらトースト（`doneTitle`・`settleDoneText(r.data)`）、`overpay` があれば `OverpayNotice`。誤り・衝突はトースト（`failTitle`・誤りの文言）で、表は読み直す
  - スマホ（幅 390）: 取引先の表はカードの列（取引先名・差引・最古）。開くと請求 → 支払の順に縦、下に固定の額・日付の欄と［精算する］
- [ ] **Step 2: `node scripts/verify.mjs` を通す**（画面の動きは Task 6 の E2E で確かめる。`pnpm dev` は使わない）
- [ ] **Step 3: コミット** — `git add "src/app/(app)/settle" "src/app/(app)/settlement-actions.ts" "src/app/(app)/nav-items.ts" src/features/settlements`（「feat: お金 › 精算の画面」）

レビュー: `harness:harness-reviewer`（app が薄い・ページの 1 行目で `requireUser`・client の部品の import・文言が rules・色のトークン・index の出し過ぎ）。

### Task 6: E2E・全体のレビュー

**Files:**
- Create: `e2e/settle.spec.ts`
- Modify（要るときだけ）: `e2e/settlement-helpers.ts`（`offsets.spec.ts` の `createPurchase` など、支払を作る手順を 2 つの spec で使うなら移す）

後片付け（`e2e/global-teardown.ts`）と取引先のログ（`partner-logs.ts`）は変えない: 精算が書くのは `offsets`・`offset_generations`・`cash_entries`・`cash_allocations` と請求／支払の列・版だけで、どれも今の後片付けとログの枝が扱っている。legacy-port に精算の期待値は無い（計画で決めたこと 13）。

- [ ] **Step 1: E2E を書く**（取引先は `E2E` で始めて一意。得意先かつ仕入先。額は画面の値から）
  - 請求の側: 請求 2 件（発行日を昨日と今日）と支払 1 件（支払 < 請求の合計）→ お金 › 精算 → 表に自分の取引先（もらう・払う・差引）→ 開く → 3 件チェック済み・見込みの行「相殺 … → 残り …（受取）」・欄は「入金」で既定 = 残り →［精算する］→ 確認の行 →「精算完了」のトースト → 取引先が表から消える → 請求 2 件と支払の詳細は決済済み、古い請求のサマリの相殺額、支払の相殺情報 → 取引先詳細のログに「相殺」と「入金」
  - 支払の側: 請求 1 件 < 支払 1 件 → 見込みは「（支払）」・欄は「出金」→ 精算 → 両方決済済み、支払の出金情報に 1 行
  - 何もしない: 請求だけの取引先で額を 0 にすると［精算する］が押せない
  - スマホの幅（390px）: 取引先のカード → 開く → 下の固定の欄と［精算する］が見えて押せる → 精算できる
- [ ] **Step 2: 束で流す** — Global Constraints の束 ⓪〜④。落ちたら文言・セレクタを設計に合わせて直す（画面を直したら Task 5 のファイルもこの区切りに入れる）。後片付けの後に開発用 DB に `E2E` の取引先の相殺・入出金が残っていない
- [ ] **Step 3: `node scripts/verify.mjs` を通す**（E2E が終わってから）
- [ ] **Step 4: コミット** — `git add e2e/settle.spec.ts e2e/settlement-helpers.ts`（「test: 精算の E2E（請求の側・支払の側・スマホの幅）」）

レビュー（全体）: `harness:harness-reviewer`（ロックの規律・部品の切り出しで既存の動きが変わっていない・app が薄い・E2E の後片付け）と `winui-parity-reviewer`（4c-1〜4c-6・交付・表の合計）。`.superpowers/sdd/4c-prep/winui-reread.md` を消すのは controller（4c の締め）。

---

## 対応表（設計の精算の節・winui-reread.md → タスク）

| 出どころ | タスク |
|---|---|
| §4.12 表の条件・未確定の支払（C-7・A-5。仮決定 46） | 3・5 |
| §4.12 相殺の組・順（A-3・A-4・C-5。仮決定 14・45・50） | 1・4 |
| §4.12 現金の割り振り（A-1・C-1・C-2・C-3・C-9。仮決定 15・43・47・48・53） | 1・4 |
| §5.9 部品の切り出し（仮決定 28） | 2 |
| §5.9 実行の順・計算し直し（D。仮決定 52）・相殺の日付（A-2。44）・交付（C-6。51） | 4 |
| §5.9 何もしない入力（C-4。仮決定 49） | 1・4・5 |
| §5.5・§8 入金の行のロック | 2・4 |
| §5.6 version と開いた後の入金 | 4 |
| §6.5 絵・文言・名前の区別 | 1・5 |
| §7.2・§7.3・§7.5 の 4c-1〜4c-6（B） | 1・4 |
| §7.4 E2E（請求の側・支払の側・390px） | 6 |
| 既存の相殺の日付とメモを書き換えない（C-8。仮決定 45） | 4 |

## 計画で決めたこと（設計に書いていないもの・裁定と今のコードの食い違い）

1. 入力に `cashSide`（画面が見た現金の側）を持たせ、サーバーは側を決め直さない。開いた後の入金で残額の側が変わっても、「入金」と見せた額を出金として書かない。その側に残額が無ければ仮決定 49 の文言で止まる
2. 入金の行のロックは 1 つの文（取引先の原資 ∪ 成分に充当を持つ入金・ID 昇順）で、`rebalanceAndWrite` の**前**に取る。原資と残高を読むのは `rebalanceAndWrite` の後。裁定 52 の順（`rebalanceAndWrite` → `lockPartnerSources`）からロックだけ前に出した（2 回に分けると返金・別の請求への充当と待ちの輪になる。入金／出金の取消・修正の ③ と同じ形）。額 0 のときは取引先の原資を取らない（`rebalanceAndWrite` の `lockAllocatedEntries` だけ）
3. `planSettlement`（設計 §5.2）は `planSettlementOffsets`・`planSettlementCash` の 2 つの純関数と、見込み用の `previewSettlement` にする。今回の入金は関数の中で `NEW_CASH_ENTRY` の原資として足し、サーバーはロック済みの原資を 1 回読んで関数に渡す（裁定 47 の「充当のたびに原資と残高を読み直す」は、ロック済みで他から変わらないので、関数の中で順に減らす形にした。入金の行はロックしない）
4. 余地は max(0, 差額) と同じ値（相殺上限 − 相殺合計）。画面の見込みは列の差額、サーバーは裁定どおり `offsetCapacities` と最新の相殺から出す。列が古くて見込みの残額が両側に残るとき、見込みの現金の側は 残りの請求 − 残りの支払 の符号、既定の額はその絶対値
5. 2 件目からの充当の額には、取引先の未充当（`readPartnerBalance`。未リンクの返金があると原資の和より小さい）の上限も掛ける（`applyPartnerBalance` の「未充当の残高を超えて充てることはできません。」と同じ守り。精算は止めずに上限まで）
6. 切り出す部品は `cash-posting.ts` の `insertPostedCash`・`insertBalanceAllocations` と、`cash-state.ts` の `lockPartnerEntries`・`readLockedSources`。`selectOffsets` からは切り出さない（精算は相殺の取消も既存の世代も書かない。足すのは INSERT 2 つ）。設計 §5.1 の「充当日を引数に取る」は、充当日 = 引数の入金日として満たす
7. 表に出す行は 差額 > 0 の請求／支払と、清算重量未確定の支払（列の差額に関わらず。全部の仕入が未確定だと列の差額は 0 で、裁定 46 の「差額 > 0」だけだと行が出ない）。合計と最古の未決済は差額 > 0 で未確定でない行だけ。未確定の判定は書き込みと同じ `cash-state.ts` の条件（`line_amount IS NULL`）。請求／支払の一覧（`settlement-list.ts`:52）は `quantity IS NULL` で見ていて揃っていない（4c では一覧を直さない。controller への申し送り）。同点の並びは 取引先名 → id
8. チェックして送られた清算重量未確定の支払は `rule_violation`（`payableWeightBlocked("精算").fact`）。別の取引先・side 違い・削除済みは not_found、version は conflict
9. メモは新しい相殺（世代 1）と入金／出金の行の両方に入れる（画面のメモの欄は 1 つ）
10. 画面は `/settle` の 1 ページで、開く取引先は `?partner=<id>`。P2 §5.4 の絵の「未決済のみ」のチェックは作らない（表は差額の残るものだけ）
11. 結果は `SettleResult`（新しい相殺の件数と合計・入金／出金の額と充てた合計・過入金）。過入金は今回の入金の行に残った未充当（> 0 のとき。清算 3 の `OverpayNotice`）。トーストは常に実際の額
12. 画面の主ボタンは既存の `SETTLE_LABEL`（「精算する」）を使う。詳細の要精算の帯の同じ文言との区別は設計 §6.5
13. 足さないもの: 取引先のログの枝・E2E の後片付け・台帳の更新・ほかの画面からの入口（ホームは未作成。メニューだけ）。legacy-port に精算の期待値は無い（`settlement-balance-service.test.ts`・`settlement-query.test.ts` は 4b で消した。台帳 43・50 行の清算 4 の残りは 0。WinUI に精算の画面が無いので元のテストも無い）
14. 同時のテストは 2 本（2 本目は反対側の入金／出金のロックの証明。Task 2 のレビューで足した）（Review Focus 1。`cash.concurrency.int.test.ts` の :591 と同じ仕掛け）
15. 入力の誤りの文言は Web だけ: 「精算する請求／支払を選んでください。」「金額は0以上で入力してください。」「日付を入力してください。」

## 依頼者に聞くこと（案。設計 §10.2 の 15〜21 のほか）

1. 画面の主ボタンの文言を、詳細の要精算の帯と同じ「精算する」のままにする（12）でよいか。帯の方は入金／出金の登録を開くだけで、動きが違う
2. 清算重量未確定の支払を、列の差額が 0 でも精算の表に出す（7）でよいか
3. メモを新しい相殺と入金／出金の両方に入れる（9）でよいか
4. P2 §5.4 の絵の「未決済のみ」のチェックを作らない（10）でよいか
5. ホームや取引先詳細から精算の画面への入口は足さない（13）でよいか
