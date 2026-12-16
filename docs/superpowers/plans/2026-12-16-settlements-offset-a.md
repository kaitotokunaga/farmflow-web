# 清算 4a（相殺） Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 請求／支払の詳細で相殺を選んで登録・更新・取消でき、相殺の額が請求／支払の金額・入出金が変わるたびに「取れるだけ」に揃い直る（再充当。世代を積む）。相殺のある請求／支払も保存・伝票からの締め直し・削除ができる（`guardCashActivity` を消す）。あわせて入金繰越額（F-052）を WinUI と同じに出す。画面に出る相殺額・対象額・残額・入金繰越額・入金額・一覧の金額は WinUI 版と同じ。

**Architecture:** 請求／支払の段のロックは新しい `lockSettlementScope`（種から相殺でつながる成分を ID 昇順で `FOR UPDATE`、読み直し、トークンを返す。1 トランザクション 1 回）だけにする。再充当の計算は純関数 `rebalanceOffsets`（`rules/offsets.ts`）、書き戻しは `rebalanceAndWrite`・`writeCounterpartClose`（`server/rebalance.ts`）の 1 か所。`closeSettlementUnit` は 清算額 → 成分の再充当 → 世代 → 自分の列・状態・交付・版 → 額の変わった相手 の順に組み替える。相殺の日付とメモは `offset_generations` に持たせ、ビュー `offset_amounts` で最新を読む。

**Tech Stack:** Next.js 16 App Router、Drizzle（postgres.js）、zod、Vitest（unit / integration）、Playwright、shadcn/ui、sonner。

**Spec:** `docs/superpowers/specs/2026-12-16-settlements-offset-design.md`（4a の範囲 = §9 の表の 1 行目。§9.1 は本文より優先。§10.1 の仮決定で進める）。前提は ADR 022・023・024。WinUI の作りは設計の冒頭の略号（SBS・Detail・UiCopy・PurchaseDetail・SalesDetail）。期待値の元は `src/legacy-port/services/settlement-balance-service.test.ts`（BalTests。4a で 4 件）。書式とテストの流し方は清算 3b の計画 `2026-12-15-settlements-cash-b.md` にそろえる。

## Global Constraints

> 実行後の注（2026-12-17）: 次の 3 つは実行中に置き換えた。E2E は 8788 の一時設定でなく通常の 8787（12/12 の preview を止めたため）。新しい同時のテストは「4 本まで」でなく、守りを外すと輪が起きる形に絞る（設計 §7.3）。超過の確認の入口は `wouldExceedOffsets` でなく core の `excessOffsetWarning`（式は設計 §10.1 の 13）。ロックは `FOR NO KEY UPDATE`（仮決定 36）。

- 4a に入れないもの: 繰越の候補・取込・カード・帯・サマリの繰越の行・ログの繰越の行・自動作成の取り込み（4b）、精算の画面（4c）、印刷（§5.10）。繰越のある請求／支払の**削除**は 4b まで今の文言で止める（計画で決めたこと 3）。保存・伝票からの締め直しは繰越を読んで締める
- 書く前に `docs/conventions/`（features.md・core.md・app.md・platform.md）を読み、画面を書くタスクは `node_modules/next/dist/docs/` の該当ガイドも読む。サーバー側のデータキャッシュを使わない（F8）
- `offsets`・`carryovers`・`offset_generations` は追記と取消マークだけ（`guard_append_only`）。取消は `.set(CANCEL_MARK)`（WHERE に `cancelled = false`）。世代は INSERT だけ（ADR 010）
- **ロックの規律（設計 §5.5）**: 順は 伝票 → 請求／支払（`lockSettlementScope` だけ。ID 昇順）→ 入金／出金（ID 昇順）。1 トランザクションで `lockSettlementScope` は 1 回（種は先に全部集める）。請求／支払の行を書くのはトークンに入った行だけ（`writeSettlementState`・`writeCounterpartClose`・`rebalanceAndWrite` はトークンを引数に取る）。`settleUnitCash` の前に、超過外しが触りうる入金の行を ID 昇順で `FOR UPDATE`（仮決定 27。Task 5・7）
- 相殺の額はサーバーが実行のときに計算し直す。画面の値で書かない（§2.3）。再充当は `rebalanceOffsets` を通す
- 交付: 再交付必要は印字に出る額（相殺額・繰越額・対象額）が変わったときだけ。自分にも相手にも同じ。日付・メモだけの世代では version・版・交付を触らない（仮決定 24）。伝票からの締め直しは清算 1 のまま
- 文言（WinUI の写し。`{請求|支払}` などは side で選ぶ。定数・関数は Task 4 の `rules/offsets.ts`）:
  - 選択: 題「相殺の選択」、1 行目「清算額：{N0} 円　／　いま相殺に回せる額：{N0} 円」、「相殺額合計：{N0} 円」「相殺後の残枠：{N0} 円」、行「{番号}  {名称}（いま相殺に回せる額 {N0} 円）」、欄「メモ（全相殺共通）」、［登録］（既存 0 件）／［更新］、［キャンセル］、処理中「保存しています…」、失敗の題「保存に失敗しました」。相手 0 件「相殺可能な{支払|請求}がありません。」、自分の余地 0「いま相殺に回せる額がないため、相殺できません。」（どちらも主ボタンを押せない）。全部 0「相殺できません」「相殺額は0より大きい必要があります。」。新規のヒント「保存後に「選択」から登録できます。」
  - 取消（UiCopy.cs:72-77）: 題「相殺の取消」、fact「この相殺を取り消します。」、caption「請求と支払の相殺が無くなります。入金や出金の記録はそのままです。」、prompt「この内容で取り消しますか？」、処理中「削除しています…」、失敗の題「削除できません」。取消済は既存の `CASH_MESSAGES.alreadyCancelled`
  - カード: 見出し「相殺情報」［選択］、行「{番号}  {名称}」と「相殺額 {N0} 円」、開くと「相殺内容」: 「相手の{支払|請求}対象額（相殺前）」「相殺額」「相殺後の相手{支払|請求}対象額」「相殺後の{請求|支払}対象額」（= 自分の清算額 − この相殺額）、メモ（無ければ「—」）、［取り消す］。行が無ければ「登録はありません」
  - 入金繰越額: サマリの行「入金繰越額」／「支払繰越額」、値 `- {N0} 円`（> 0 のときだけ）
  - 相殺の超過（UiCopy.cs:96-103）: fact「相殺に回している額が、いま相殺できる額を超えています。」、caption「超えた分の相殺は自動で減り、相殺の相手も合わせて再計算されます。」、prompt「この内容で続行しますか？」
  - 取引先の変更の止め: 「入金・相殺・繰越のある請求は、得意先を変えられません。」／「出金・相殺・繰越のある支払は、仕入先を変えられません。」
- 画面部品は同じ機能の `rules/` を直接 import し、`server/` は `import type` だけ（F12）。`index.ts` には app と他の機能が使うものだけを足す（F11）
- テストの実行: 単体 `npx vitest run --project unit <path>`、結合 `npx vitest run --project integration <path>`。結合の日付はロールバックの結合 2098 年、同時の結合 2099 年。同時の結合は負荷で 5 秒の時間切れになることがある（F-062）。**新しく足す同時のテストは 4 本まで**（Task 1 の 2・Task 6 の 1・Task 7 の 1）で、どれも「そのロックを外すと落ちる」形にする
- 各タスクの最後に `node scripts/verify.mjs`。E2E を流している間は verify を流さない（同じ DB を使う）
- E2E は 8787 が別のプロセスに使われているので 8788 で: `netstat -ano | findstr :8788` で空きを確かめる → `playwright.config.ts` の `baseURL`・`webServer.url` を `http://localhost:8788`、`webServer.command` を `pnpm exec opennextjs-cloudflare preview --port 8788` に置き換えた `playwright.tmp8788.config.ts` を作る → `pnpm exec opennextjs-cloudflare build` → `pnpm exec playwright test -c playwright.tmp8788.config.ts --workers=1 <specs>` を全体 600 秒に収まるよう何回かに分ける（下の「E2E の束」）→ 一時の設定を消し、`git status` に残っていないことを確かめる。webServer の出力に `localhost:8788` を見る
  - E2E の束: ① `e2e/settlements.spec.ts e2e/partner-activity.spec.ts`（Task 9 で `e2e/offsets.spec.ts` も）② `e2e/purchases.spec.ts e2e/sales.spec.ts e2e/supplier-flow.spec.ts e2e/quick-purchase.spec.ts` ③ `e2e/inventory.spec.ts e2e/inventory-stocktake.spec.ts e2e/harvests.spec.ts e2e/rounding.spec.ts e2e/prices.spec.ts` ④ `e2e/auth.spec.ts e2e/company.spec.ts e2e/item-categories.spec.ts e2e/items.spec.ts e2e/partners.spec.ts e2e/tax-categories.spec.ts e2e/units.spec.ts`
- スキーマは `src/platform/db/schema/` を直して `pnpm db:generate`、生成された SQL を読む。手元の docker の `farm_flow_web_dev`（`pnpm db:migrate`。`DATABASE_URL` の向け先は依頼者が dev にしている）と `farm_flow_web_test`（結合テストの前に作り直される）には流してよい。`postgres`（旧）・`farm_flow_web_rehearsal`・本番には流さない
- 実装者への注意: `pnpm dev` は DB の接続を溜める（F-060）。画面を手で確かめたら dev を止める。`.env*` は読まない
- コミットは main に、パスを明示して `git add`（`(app)` を含むパスは引用符で囲む）。`docs/conventions/` にコミットの文の決まりは無いので、git log の形（`feat: …`・`refactor: …`・`test: …`。日本語）にし、末尾は空行のあとに `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`。push しない。`docs/findings.md`・ADR・設計書は書き換えない（台帳に載せるのは依頼者）
- レビュー: 全タスク `harness:harness-reviewer`。金額・状態・相殺額・文言の写しに触れるタスク（2・4・5・6・7・9）は `winui-parity-reviewer` も

## Review Focus

1. 1 取引先の請求・支払が数十件、全部が相殺でつながる大きい成分: 1 件の保存で成分の全部をロックし、時間切れにならず、どの請求／支払でも 相殺合計 ≤ 相殺上限 → Task 5 の結合（請求 15・支払 15 の鎖）
2. 同じ請求と支払の組の相殺を 2 人が同時に作る（R の詳細で P を選ぶのと、P の詳細で R を選ぶのが同時）: 片方だけ通り、後は衝突。取り消していない相殺は 1 本 → Task 6 の同時の結合。部分一意の違反が conflict で返ることは Task 3 で DB と `handleAction` の両方で見る
3. 相殺の選択のダイアログを開いた後に、相手の支払が削除される: 削除で相殺は取消済みになり seen は通る（減っただけ）。選んだ中に削除された相手があれば衝突で止まり、何も書かない → Task 6 の結合
4. 入金の修正で、取消により相殺が増えて付け直しの余地が無くなる: 全部が未充当になり、過入金の知らせの額はその全額 → Task 7 の結合
5. 切替で入った揃い切っていない成分（相殺が相殺上限を超えている）に、交付の切替だけをする: 相手の額が動き、相手に `reclosed` の版が足され、交付済なら再交付必要。自分は清算 1 のまま → Task 5 の結合

---

### Task 1: ロックの入れ替え（`lockSettlementScope`。動きは変えない）

設計 §5.5 の 6 か所はコードで確かめ、行番号はどれも合っていた: `cash-state.ts`:158-174 `lockCashUnit`（FOR UPDATE は :171）、`cash-entry-scope.ts`:107-114（②）、`close-settlement-unit.ts`:375-383（`opts.version` が無い道の `UPDATE … version + 1`）、`save-settlement-unit.ts`:171、`set-delivery-status.ts`:25、`void-settlement-unit.ts`:35。表に無い 7 か所目 `cash-state.ts`:185-195 `writeSettlementState` の `FOR UPDATE`（呼び手が既にロックした行を取り直す）もここで替える（計画で決めたこと 1）。

**Files:**
- Create: `src/features/settlements/server/settlement-scope.ts`・`settlement-scope.int.test.ts`
- Modify: `src/features/settlements/server/cash-state.ts`・`cash-entry-scope.ts`・`close-settlement-unit.ts`・`save-settlement-unit.ts`・`set-delivery-status.ts`・`void-settlement-unit.ts`・`post-cash.ts`・`apply-partner-balance.ts`・`cancel-cash-entry.ts`・`replace-cash-entry.ts`・`auto-create-settlement-units.ts`、`settlement-unit.concurrency.int.test.ts`（足す）、`src/testing/settlement-fixtures.ts`（`seedOffset`）
- Modify（呼び方だけ。期待値は変えない）: `writeSettlementState`・`closeSettlementUnit` を `withRollback` の `db` に直に呼ぶテスト（`cash-state.int.test.ts`:30、`close-settlement-unit.int.test.ts`:57・106・155・169・248、`cancel-cash-entry.int.test.ts`:269、`post-cash.int.test.ts`:454、`save-settlement-unit.int.test.ts`:408・669）。同じ `db` で 2 回ロックすると 1 回目の印で止まるので、1 回ずつ `runInTransaction(db, USER, (tx) => …)` で包み、`writeSettlementState` には `lockSettlementScope(tx, [id], { component: false })` のトークンを渡す
- 触らない: purchases・sales の `closeSettlementUnit(tx, id, "reclosed")` の呼び手（opts なしのまま）

**Interfaces:**
- Consumes: `conflict`・`notFound`（`platform/errors`）、`offsets`・`carryovers`・`settlementUnits`（schema）
- Produces:
  - `type SettlementScope`（ブランド付き。`{ readonly unitIds: readonly string[] }`、ID 昇順。`lockSettlementScope` の外で作れない）
  - `readOffsetComponent(db: Db, seedIds: readonly string[]): Promise<string[]>`（ロックせずに、取り消していない相殺で種から BFS。`WITH RECURSIVE` の 1 文。種を含み ID 昇順。繰越はたどらない）
  - `readCarryoverNeighbors(db: Db, unitIds: readonly string[]): Promise<string[]>`（その請求／支払が元か先の、取り消していない繰越の相手）
  - `lockSettlementScope(tx: Db, seedIds: readonly string[], opts?: { component?: boolean }): Promise<SettlementScope>` — ① `component !== false` なら `readOffsetComponent`、false なら種だけ ② ID 昇順で `SELECT id FROM settlement_units … FOR UPDATE` ③ 読み直し: 成分に①に無い id があれば `conflict()`、種の繰越の隣に①の時点に無い id があれば `conflict()`（減っただけは通す）④ tx に印（`WeakSet<Db>`）。同じ tx の 2 回目は `Error("lockSettlementScope は 1 トランザクションで 1 回")`。種が空ならロックせず空のトークン。無い・削除した種で止めない（呼び手が今までどおり `notFound()`）。印は tx のオブジェクトに付くので、入れ子の savepoint（`withRollback` の中のユースケース）は別に数える
  - `assertInScope(scope: SettlementScope, unitId: string): void`（無ければ `Error`。プログラムの誤り）
  - `lockCashUnit(tx, unitId, side)` は `lockSettlementScope(tx, [unitId], { component: false })` の後に今の SELECT（FOR UPDATE を外す）。戻り値に `scope: SettlementScope` を足す
  - `writeSettlementState(tx: Db, scope: SettlementScope, unitId: string, opts?: { clearSettledIfNoCash?: boolean }): Promise<{ overpay: Overpay | null }>`（`assertInScope` の後、FOR UPDATE なしで読む）
  - `CashEntryScope` に `scope: SettlementScope`（②を `lockSettlementScope(tx, first.unitIds)` に。充当先が 0 件でも呼ぶ）
  - `closeSettlementUnit(tx: Db, unitId: string, change: "created" | "updated" | "reclosed", opts?: { version: number; scope: SettlementScope | null; printBefore?: PrintContent | null }): Promise<{ version: number; overpay: Overpay | null }>`（opts なし = 伝票から: `lockSettlementScope([unitId])` → `version + 1`。`scope: null` は同じトランザクションで作ったばかりの行（他から見えない。保存の新規・自動作成）
  - 保存・交付の切替: `lockSettlementScope([id])` → `bumpVersion`（ロック済みの行なので待たない）→ `closeSettlementUnit(…, { version, scope })`。新規は `scope: null`
  - 削除: `readCarryoverNeighbors([id])` → `lockSettlementScope([id, …隣])` → `bumpVersion`（伝票のロックの後。順は今のまま）
  - `seedOffset(db: Db, o: { partnerId: string; receivableUnitId: string; payableUnitId: string; amount: number; offsetDate: DateOnly }): Promise<string>`（`offsets` と世代 1 を入れて id を返す。Task 1〜4 のテストが使う）

- [ ] **Step 1: 落ちる結合テストを書く**
  - `settlement-scope.int.test.ts`（`withRollback`、2098 年）: 同じ取引先の R1・P1・R2・P2 で 相殺 R1–P1・P1–R2 → `lockSettlementScope([R1])` の `unitIds` = {R1, P1, R2}（P2 は入らない）。R2–P2 の相殺を取消マークしてから足すと P2 は入らない。`{ component: false }` → [R1]。空の種 → []。同じ tx で 2 回目 → 「lockSettlementScope は 1 トランザクションで 1 回」。`writeSettlementState(tx, scope, P2)` → `assertInScope` の Error
  - `settlement-unit.concurrency.int.test.ts` に 2 本（`race` は使わない。holder が自分の tx で種を `FOR UPDATE` で押さえ → `lockSettlementScope([R])` を別の接続で走らせ `waitForWaiters(1)` → holder が相殺 R–P（または繰越 X → R）を足してコミット）:
    - 成分が増えた: `lockSettlementScope` は `CONFLICT_MESSAGE`（③の読み直しを外すと P をロックせずに通って落ちる）
    - 種の繰越の隣が増えた: 同じく `CONFLICT_MESSAGE`
- [ ] **Step 2: 走らせて落ちるのを見る** — `npx vitest run --project integration src/features/settlements/server/settlement-scope.int.test.ts src/features/settlements/server/settlement-unit.concurrency.int.test.ts`（FAIL）
- [ ] **Step 3: 実装して 6＋1 か所を入れ替える**（`import "server-only"`・責務コメント。動きは変えない: 既存のテストの期待値は 1 つも変えない）
- [ ] **Step 4: 門** — 同じコマンド、`npx vitest run --project integration src/features/settlements src/features/purchases src/features/sales`（既存の同時実行の 4 ファイル `cash.concurrency`・`settlement-unit.concurrency`・`auto-create-settlement-units.concurrency`・`sales/server/allocation-fix.concurrency` を含む）が PASS。時間切れが出たら単独でもう一度流し、単独で通れば F-062 として報告に書く
- [ ] **Step 5: `node scripts/verify.mjs` を通す**
- [ ] **Step 6: 全部の E2E**（Global Constraints の手順で、束 ①〜④ を `--workers=1` で）。終わったら一時の設定を消す
- [ ] **Step 7: コミット** — `git add src/features/settlements/server src/testing/settlement-fixtures.ts && git commit`（「refactor: 請求／支払の段のロックを lockSettlementScope に寄せる」）

レビュー: `harness:harness-reviewer`（1 件を先にロックする道が残っていないか・1 トランザクション 1 回・トークンの無い書き込みが無いか・動きを変えていないか）。

### Task 2: 入金繰越額（F-052）

**Files:**
- Create: `src/features/settlements/rules/carryover.ts`・`carryover.test.ts`
- Modify: `src/features/settlements/rules/cash.ts`（`UnitAllocation` に 2 列）・`cash.test.ts`、`server/cash-state.ts`（`readUnitAllocations` の select に 2 列。WHERE は変えない）、`rules/settlement-text.ts`・`settlement-text.test.ts`、`server/settlement-list.ts`・`settlement-list.int.test.ts`、`components/settlement-summary.tsx`・`settlement-form.tsx`・`settlement-list.tsx`、`server/replace-cash-entry.int.test.ts`（足す）
- Modify: `src/legacy-port/services/settlement-balance-service.test.ts`、台帳 `docs/superpowers/plans/2026-12-04-domain-port-test-ledger.md`（43 行）

**Interfaces:**
- Consumes: `readUnitAllocations`・`summaryYen`・`formatYen`・`cashLabel`
- Produces:
  - `UnitAllocation` に `entryAmount: number`・`entryCancelled: boolean`
  - `cashCarryoverApplied(allocations: readonly Pick<UnitAllocation, "entryDate" | "allocationDate" | "amount" | "entryAmount" | "entryCancelled">[]): number`（入金が取り消されておらず正の額で、充当日 > 入金日 の充当の合計。SBS:141-166。請求／支払の充当は同じ side の入金だけなので値は 1 つ）
  - `cashCarryoverLabel(side): string`（「入金繰越額」／「支払繰越額」）
  - `summaryLines(close: CloseResult, cashCarryover = 0)` に `cashCarryover: string | null`（> 0 なら `- {N0} 円`）。`cash` = `summaryYen(max(0, allocatedTotal − cashCarryover))`、`target`（閉じた見出しの請求額／支払額）= 対象額 − 入金繰越額。`remaining` はそのまま。未確定のときは今のまま（`cashCarryover` も出さない）
  - `listAmountText(u: { amountUnconfirmed: boolean; targetAmount: number; cashCarryover: number })`（対象額 − 入金繰越額）
  - `SettlementListRow` に `cashCarryover: number`。一覧と `getSettlementSummary` の合計は SQL の同じ式（`a.allocation_date > e.entry_date AND NOT a.cancelled AND NOT e.cancelled AND e.amount > 0` の和を引く。F7）

- [ ] **Step 1: 落ちるテストを書く**
  - `carryover.test.ts`（`describe("SettlementBalanceServiceTests")`）`Cash_carryover_applied_counts_only_later_allocations`: 08-15 の入金 1000 から 08-20 に 700、08-20 の入金 500 から 08-20 に 300 → 700。Web 版のみ: 取り消した入金・負の入金の充当は数えない
  - `settlement-text.test.ts`: 対象額 5000・充当 3000・入金繰越額 700 → `cashCarryover "- 700 円"`・`cash "2,300 円"`・`target "4,300 円"`・`remaining "2,000 円"`。0 → `cashCarryover null`。`cashCarryoverLabel("payable") = "支払繰越額"`。`listAmountText({ amountUnconfirmed: false, targetAmount: 5000, cashCarryover: 700 }) = "4,300"`
  - `settlement-list.int.test.ts`: 2098-08-15 の未充当 700 を 08-20 に請求へ充当 → 一覧の `cashCarryover 700`、`getSettlementSummary` の当月の額は 対象額 − 700。同じ日の入金の直接の充当は 0
  - `replace-cash-entry.int.test.ts`: 08-20 の入金 300 を同じ日に請求へ → 入金日を 08-15 に直す → 一覧の `cashCarryover 300`（付け直しの充当日は 08-20 のまま）
- [ ] **Step 2: 走らせて落ちるのを見る** — `npx vitest run --project unit src/features/settlements/rules` と `npx vitest run --project integration src/features/settlements/server/settlement-list.int.test.ts src/features/settlements/server/replace-cash-entry.int.test.ts`（FAIL）
- [ ] **Step 3: 実装する**（サマリの行は 相殺額 → 入金繰越額（あれば）→ 入金額 の順。§4.13。詳細は `data.unit.allocations` から部品の中で `cashCarryoverApplied` を出す。読み取りは増やさない）
- [ ] **Step 4: 通るのを見る** — 同じコマンドで PASS
- [ ] **Step 5: legacy から消す**（`feature-rules` の手順 5）— BalTests の `Cash_carryover_applied_counts_only_later_allocations` を消し、台帳 43 行に日付と移し先。`npx vitest run --project unit src/legacy-port` が PASS
- [ ] **Step 6: 画面を確かめる** — `pnpm dev` を起動し、未充当を後の日付で充当した請求のサマリに「入金繰越額 - 700 円」、入金額・閉じた見出しの請求額・一覧の金額が 700 減り、残額は変わらないことを Playwright で見る。dev を止める
- [ ] **Step 7: `node scripts/verify.mjs` を通す**
- [ ] **Step 8: コミット** — `git add src/features/settlements/rules src/features/settlements/server src/features/settlements/components src/legacy-port/services/settlement-balance-service.test.ts docs/superpowers/plans/2026-12-04-domain-port-test-ledger.md && git commit`（「feat: 入金繰越額をサマリと一覧に出す（F-052）」）

レビュー: `harness:harness-reviewer`（集計は SQL・一覧とサマリの式が同じ）と `winui-parity-reviewer`（充当日 > 入金日・正の入金だけ・入金額と請求額と一覧から引く・残額は変えない）。

### Task 3: スキーマ（世代の日付とメモ・ビュー・部分一意）と切替

設計 §9 が 4a を「§5.8 全部」とするので、繰越の部分一意と precheck の 2 つもここで入れる（4b に回さない）。

**Files:**
- Modify: `src/platform/db/schema/settlements.ts`・`views.ts`・`views.int.test.ts`（:380-396 の `toEqual` に 2 列）・`transactions.int.test.ts`（世代の INSERT に `offset_date`）、`drizzle/`（生成）
- Modify: `src/platform/tx/version.ts`（`CONFLICT_UNIQUE_CONSTRAINTS` に名を変えて 2 つ足す）・`src/platform/action-result.ts`、`src/platform/action-result.int.test.ts`（無ければ作る）
- Modify: `src/migration/copy-settlements.ts`（:68-70 の世代の INSERT）・`precheck.ts`・`precheck.int.test.ts`・`copy.int.test.ts`・`fixtures/legacy-sample.ts`（要れば）、`src/testing/settlement-fixtures.ts`（`seedOffset` に `memo?`・世代の `offset_date`）
- Modify: `e2e/global-teardown.ts`（`offsets`・`offset_generations` を入出金と同じ形でトリガーを外して消す。請求／支払より先）

**Interfaces:**
- Produces:
  - `offset_generations.memo text NULL`、`offset_generations.offset_date date NOT NULL`
  - ビュー `offsetAmounts`: `{ offsetId, generation, amount, memo: string | null, offsetDate: DateOnly }`（最新の世代の行）
  - 部分一意 `offsets_live_pair_key` = `(receivable_unit_id, payable_unit_id) WHERE NOT cancelled`、`carryovers_live_from_key` = `(from_unit_id) WHERE NOT cancelled`
  - `CONFLICT_UNIQUE_CONSTRAINTS`（今の 3 つ＋上の 2 つ。`handleAction` がこの一覧の一意違反を `conflict` にする）
  - precheck の blocking 2 つ: `offset_live_pair_duplicate`（取り消していない相殺で同じ (請求, 支払) の余り）、`carryover_live_from_duplicate`（取り消していない繰越で同じ元の余り）
  - 切替の世代: 全部の世代に `offset_date = e.entry_date`、最新の世代（世代番号の最大）にだけ `memo = e.memo`

- [ ] **Step 1: 落ちるテストを書く**
  - `views.int.test.ts`: 世代 (1, 500, 12-01, null)・(3, 300, 12-05, "後")・(2, 700, 12-03, "中") → `{ generation: 3, amount: 300, memo: "後", offsetDate: "2026-12-05" }`
  - 部分一意: 同じ組の取り消していない相殺の 2 本目の INSERT は一意違反（制約名 `offsets_live_pair_key`）、1 本目を取消マークした後は入る。繰越も同じ（`carryovers_live_from_key`）。`handleAction(z.object({}), {}, () => 2 本目を入れる)` は `{ ok: false, error: { code: "conflict" } }`
  - `precheck.int.test.ts`: legacy に同じ組の生きた相殺 2 本・同じ元の生きた繰越 2 本 → blocking にそれぞれ 1。片方が取消なら 0
  - `copy.int.test.ts`: 世代 2 つの旧の相殺（メモ「旧メモ」・日付 08-10）→ 世代 1・2 とも `offset_date 08-10`、`memo` は世代 2 だけ
- [ ] **Step 2: 走らせて落ちるのを見る** — `npx vitest run --project integration src/platform src/migration`（FAIL）
- [ ] **Step 3: スキーマを直して `pnpm db:generate`、生成された SQL を読む**
  - 中身を確かめる: 列 2 つ、`offset_amounts` の DROP → CREATE（`security_invoker = true` のまま）、部分 index 2 つ。ほかの表・ビューに差が出ていない
  - `offset_date` は生成のまま（`ADD COLUMN … NOT NULL`）で流す。手で直さない・トリガーを外さない。どの DB もマイグレーションはデータを入れる前に流れる（dev・test の `offsets`・`offset_generations`・`carryovers` は 0 行と確かめた。リハーサル・本番は空の DB に migrate してから写す）。流す前に dev・test の行数が 0 かをもう一度確かめ、0 でなければ止めて報告する。旧の日付は `copy-settlements.ts` が写す
- [ ] **Step 4: 実装して通るのを見る** — 同じコマンドで PASS（`farm_flow_web_test` は結合の前に作り直される）。`pnpm db:migrate` で `farm_flow_web_dev` に流し、`npx vitest run --project integration src/features` も PASS
- [ ] **Step 5: `node scripts/verify.mjs` を通す**
- [ ] **Step 6: コミット** — `git add src/platform/db/schema src/platform/tx/version.ts src/platform/action-result.ts src/platform/action-result.int.test.ts drizzle src/migration src/testing/settlement-fixtures.ts e2e/global-teardown.ts && git commit`（「feat: 相殺の世代に日付とメモ、相殺と繰越の部分一意」）

レビュー: `harness:harness-reviewer`（生成された SQL と手の直し・適用済みのマイグレーションに触れていない・precheck は blocking・名を変えた定数の呼び手）。

### Task 4: 相殺の規則（rules）

**Files:**
- Create: `src/features/settlements/rules/offsets.ts`・`offsets.test.ts`
- Modify: `src/features/settlements/rules/version-content.ts`・`version-content.test.ts`（`offsets` を入力に）、`server/close-settlement-unit.ts`（`buildVersionContent` に `offsets: []` を渡すだけ。中身は Task 5）

**Interfaces:**
- Consumes: `DateOnly`、`formatYen`・`formatN0`、`sideLabel`・`cashLabel`、Task 3 の列（型だけ）
- Produces:
  - `offsetCapacity(i: { clearingAmount: number; carryover: number; allocatedTotal: number }): number` = max(0, 清算額 + 繰越 − 充当累計)
  - `offsetRoom(i: { capacity: number; offsets: readonly { counterpartId: string; amount: number }[]; excludeCounterpartId?: string }): number` = max(0, 上限 − `excludeCounterpartId` と結んでいない相殺の合計)
  - `type OffsetLink = { id: string; receivableId: string; payableId: string; amount: number; date: DateOnly }`
  - `rebalanceOffsets(i: { capacity: ReadonlyMap<string, number>; offsets: readonly OffsetLink[] }): { id: string; next: number }[]`（変わったものだけ。並びは 日付 → id。1 件ずつ next = min(請求側の余地, 支払側の余地)、余地 = max(0, その側の上限 − その側のこの相殺以外の今の額の合計)。変わるものが無くなるまで巡を繰り返し、上限 `offsets.length + 1` 巡で止める。0 でも消さない）
  - `planOffsetSelection(i: { ownRoom: number; picked: readonly { unitId: string; room: number }[] }): { unitId: string; amount: number }[]`（選んだ順に 額 = min(残り, room)、残りから引く。**0 の行も返す**。計画で決めたこと 5）
  - `OFFSET_COPY`・`offsetDialogCopy(side)`・`offsetHeaderText(clearingAmount, ownRoom)`・`offsetRowText(i: { unitNumber: string; name: string; room: number })`・`offsetDetailLines(side, i: { counterpartTargetBefore: number; amount: number; ownClearingAmount: number })`・`cancelOffsetCopy`・`EXCESS_OFFSET_WARNING`（Global Constraints の文言）
  - `buildVersionContent` の入力に `offsets: readonly { offsetId: string; amount: number }[]`（`version-content.ts`:167 の `offsets: []` 固定をやめる）

- [ ] **Step 1: 落ちるテストを書く**（`offsets.test.ts`）
  - `offsetCapacity`: {10000, 0, 8000} → 2000、{10000, 500, 0} → 10500、{10000, −500, 0} → 9500、{1000, 0, 3000} → 0
  - `offsetRoom`: 上限 9000・相殺 [P31 2500, P29 1000] → 5500、`excludeCounterpartId P31` → 8000、上限 1000・相殺 3000 → 0
  - `rebalanceOffsets`（設計 §4.3 の例。R の上限 3000、P1・P2 の上限 4000、o1 = R–P1 4000、o2 = R–P2 1000）: 同じ日・id の順 [o1, o2] → `[{o1, 2000}]`（o2 は 1000 のまま）。o2 の日付が前 → `[{o1, 3000}, {o2, 0}]`。増える: R 上限 6000・P 上限 4000・相殺 2000 → 4000。2 巡目で拾う: R 上限 5000、o1 = R–P1（P1 上限 5000）0、o2 = R–P2（P2 上限 1000）5000、順 [o1, o2] → `[{o1, 4000}, {o2, 1000}]`（1 巡なら o1 0 で 4000 が余る）。成分が 2 つに分かれていても互いに触らない。変わらなければ []
  - 性質（乱数の種を固定した自前の PRNG。fast-check は入れない）: 200 組（請求・支払 2〜8 件、相殺 1〜15 本、上限 0〜10000、額 0〜10000、日付 3 種）で、3 巡以内で止まり、結果に当て直して `rebalanceOffsets` がもう一度 [] を返し、どの請求／支払でも 相殺合計 ≤ 上限
  - `planOffsetSelection`: ownRoom 9000・[P31 2500, P29 8000] → [2500, 6500]、逆の順 → [8000, 1000]、ownRoom 0 → [0, 0]、room 0 の相手 → 0 で次へ
  - 文言: `offsetHeaderText(12000, 9000)` = 「清算額：12,000 円　／　いま相殺に回せる額：9,000 円」、`offsetRowText({ unitNumber: "P-0031", name: "○○農園", room: 2500 })` = 「P-0031  ○○農園（いま相殺に回せる額 2,500 円）」、`offsetDialogCopy("receivable").noCounterpart` = 「相殺可能な支払がありません。」、`offsetDetailLines("receivable", { counterpartTargetBefore: 6000, amount: 2500, ownClearingAmount: 12000 })` の 4 行（「相手の支払対象額（相殺前） 6,000 円」…「相殺後の請求対象額 9,500 円」）
  - `version-content.test.ts`: `offsets: [{ offsetId: O, amount: 2500 }]` → snapshot の `offsets` が同じ
- [ ] **Step 2: 走らせて落ちるのを見る** — `npx vitest run --project unit src/features/settlements/rules`（FAIL）
- [ ] **Step 3: 実装する**（純関数だけ。`buildVersionContent` の呼び手 `close-settlement-unit.ts` は Task 5 まで `offsets: []` を渡す）
- [ ] **Step 4: 通るのを見る** — 同じコマンドで PASS
- [ ] **Step 5: `node scripts/verify.mjs` を通す**
- [ ] **Step 6: コミット** — `git add src/features/settlements/rules src/features/settlements/server/close-settlement-unit.ts && git commit`（「feat: 相殺上限・再充当・相殺の選択の規則と文言」）

レビュー: `harness:harness-reviewer` と `winui-parity-reviewer`（相殺上限の式と 0 の切り・逐次の余地・同じ日の順・選択の min の順・文言の写し）。

### Task 5: 締め直しと再充当（`rebalanceAndWrite`）・`guardCashActivity` を消す・削除の相殺

**Files:**
- Create: `src/features/settlements/server/rebalance.ts`・`rebalance.int.test.ts`
- Modify: `src/features/settlements/server/settlement-scope.ts`（`lockAllocatedEntries`）、`close-settlement-unit.ts`（組み替え・`guardCashActivity` を消す・`readCloseSources` と `closeOf` に相殺・繰越）、`void-settlement-unit.ts`、`save-settlement-unit.ts`（取引先の変更の止め :194-199）、`settlement-forms.ts`（`readCashActivity` の呼び手はそのまま）、`rules/settlement-input.ts`・`settlement-input.test.ts`（`partnerLockedMessage` の文言）
- Modify（「まだ直せません」の期待値）: `close-settlement-unit.int.test.ts`:267、`post-cash.int.test.ts`:447-457、`save-settlement-unit.int.test.ts`:605-623、`src/features/purchases/server/save-purchase.int.test.ts`:373-384、`src/features/sales/server/sales-lifecycle.int.test.ts`:143-154（保存・締め直しは通る。繰越のある削除だけ今の文言で止まる）
- Modify: `src/legacy-port/services/settlement-balance-service.test.ts`、台帳 43 行

**Interfaces:**
- Consumes: Task 1 の `SettlementScope`・`lockSettlementScope`・`assertInScope`、Task 3 の `offsetAmounts`、Task 4 の `offsetCapacity`・`rebalanceOffsets`・`buildVersionContent` の `offsets`、`settleUnitCash`・`readUnitAllocations`・`copyLatestSnapshot`・`printContentChanged`・`deliveryAfterClose`
- Produces:
  - `lockAllocatedEntries(tx: Db, scope: SettlementScope): Promise<void>`（トークンの請求／支払に取り消していない充当を持つ入金を ID 昇順で `FOR UPDATE`。仮決定 27）
  - `rebalanceScope(tx: Db, scope: SettlementScope, override?: { unitId: string; clearingAmount: number }): Promise<Set<string>>`（成分の取り消していない相殺（削除していない請求／支払どうし）を `offsetAmounts` で読み、相殺上限 = `offsetCapacity`（清算額は列 `clearing_amount`、`override` の 1 件だけはその値。繰越は取り消していない受入 − 払出。充当累計は `readUnitAllocations` の和）→ `rebalanceOffsets` → 変わった相殺に世代（日付・メモは前の世代を引き継ぐ）→ 相殺合計が列 `offset_amount` と違う請求／支払の id を返す）
  - `writeCounterpartClose(tx: Db, scope: SettlementScope, unitId: string, opts?: { clearSettledIfNoCash?: boolean }): Promise<{ version: number; overpay: Overpay | null }>`（税を計算し直さない。`version + 1` → `offset_amount`・`carryover_amount`・`target_amount`（= 清算額 − 相殺 + 繰越）→ `settleUnitCash` → 交付済で 3 つの額のどれかが変わったら再交付必要 → `copyLatestSnapshot` の `amounts` の 3 つ・`offsets[]`（中身を持つ版だけ）・header を差し替えて `reclosed`）
  - `rebalanceAndWrite(tx: Db, scope: SettlementScope, opts: { operatedUnitId: string | null; clearSettledIfNoCash?: readonly string[] }): Promise<{ version: number | null; overpay: Overpay | null }>`（`lockAllocatedEntries` → `rebalanceScope` → 返った id（と、入出金の操作で額が変わりうる充当先）に `writeCounterpartClose`、ほかの成分の請求／支払に `writeSettlementState` → 操作した 1 件の今の version と、その 1 件の超過だけ。削除した請求／支払は飛ばす）
  - `closeSettlementUnit` の順（§5.3）: ロック（opts なしのとき）→ `readCloseSources`（相殺の最新の額・取り消していない繰越も読む）→ 自分の新しい清算額 → `rebalanceScope(tx, scope, { unitId, clearingAmount })`（`scope: null` の新しい行は飛ばす）→ 最新の相殺・繰越で `closeOf` → 列 → `lockAllocatedEntries` → `settleUnitCash` → 交付（`reclosedByDocument: change === "reclosed"` は伝票からだけ。`printChanged` は `updated` で今のまま）→ 版（`offsets[]` 入り）→ 他に額の変わった請求／支払へ `writeCounterpartClose`
  - `readPrintContent`（保存の「前」）は書く前の DB の相殺・繰越で `closeOf`（再充当の前の値。ここで空の相殺を渡すと相殺のある請求の保存が毎回再交付必要になる）
  - `voidSettlementUnit`: `guardCashActivity` を消し、取り消していない繰越があれば `cashLockedMessage(side)` で止める（4b まで）。相殺があれば取消マーク → `rebalanceAndWrite(tx, scope, { operatedUnitId: null })`（相手の成分）
  - 保存の取引先の変更の止め: `allocations || offsets || carryovers`。`partnerLockedMessage(side)` = Global Constraints の文言

- [ ] **Step 1: 落ちる結合テストを書く**（`rebalance.int.test.ts`、`withRollback`、2098 年。相殺は `seedOffset` で入れる。R は清算額 10,000、P は 4,000）
  - `Offset_generation_keeps_original_entry_amount`（設計 §7.5 の 2 つ目）: 相殺 R–P 4,000 → P の仕入を減らして清算額 2,500 → 世代 2 が 2,500、世代 1 は 4,000 のまま、R の対象額 7,500、R に `reclosed` の版が 1 つ増え、その版の `offsets` = [{O, 2500}]・`amounts.targetAmount 7500`。交付済の R は再交付必要。P の仕入を 4,000 に戻す → 世代 3 が 4,000（増える）
  - 印字に出る額が変わらない: 相殺のある R を額を変えずに保存 → P の version・版・交付は変わらない。R の交付も変わらない
  - 「まだ直せません」で止まらない: 相殺のある R の保存・伝票からの締め直しが通る（上の 5 ファイルの期待値を直す）。繰越のある請求の保存も通り、対象額に繰越が入る。繰越のある請求の削除は「相殺・繰越のある請求は、まだ直せません。」
  - 削除: 相殺 R–P のある P を削除 → 相殺は `cancelled true`（行は残る）、R の対象額 10,000・`reclosed` の版、交付済の R は再交付必要（仮決定 10）
  - 取引先の変更: 相殺のある R の得意先を変える保存 → 「入金・相殺・繰越のある請求は、得意先を変えられません。」
  - Review Focus 1: 同じ取引先の請求 15・支払 15 を相殺で 1 本の鎖にし、1 件の伝票を減額して締め直す → 通る。どの請求／支払でも 相殺合計 ≤ 相殺上限
  - Review Focus 5: 相殺 R–P を相殺上限を超える額で入れ（R 4,000・P の上限 2,500）、R の交付を切り替える → 相殺に世代 2,500、P に `reclosed`、R は `updated` の版で、交付は清算 1 のまま
- [ ] **Step 2: 走らせて落ちるのを見る** — `npx vitest run --project integration src/features/settlements/server/rebalance.int.test.ts`（FAIL）
- [ ] **Step 3: 実装する**（`import "server-only"`・責務コメント。`guardCashActivity` を消し、`cashLockedMessage` は削除の止めに残す）
- [ ] **Step 4: 通るのを見る** — 同じコマンドと `npx vitest run --project integration src/features/settlements src/features/purchases src/features/sales` と `npx vitest run --project unit src/features/settlements` が PASS
- [ ] **Step 5: legacy から消す** — BalTests の `Offset_generation_keeps_original_entry_amount` と `Heal_does_not_bump_revision_for_already_synced_documents`（落とす: Web に起動時の修復が無い）を消し、台帳 43 行。`npx vitest run --project unit src/legacy-port` が PASS
- [ ] **Step 6: `node scripts/verify.mjs` を通す**
- [ ] **Step 7: コミット** — `git add src/features/settlements src/features/purchases/server/save-purchase.int.test.ts src/features/sales/server/sales-lifecycle.int.test.ts src/legacy-port/services/settlement-balance-service.test.ts docs/superpowers/plans/2026-12-04-domain-port-test-ledger.md && git commit`（「feat: 締め直しで相殺を再充当し、相殺のある請求／支払を直せるようにする」）

レビュー: `harness:harness-reviewer`（締め直しの順・書き戻しは 1 か所・税を計算し直さない・トークンの外を書かない・入金の行を先取りしてから超過外し）と `winui-parity-reviewer`（相殺上限の入力・世代・対象額・交付）。

### Task 6: 相殺の選択と取消のユースケース

**Files:**
- Create: `src/features/settlements/server/select-offsets.ts`・`select-offsets.int.test.ts`、`cancel-offset.ts`・`cancel-offset.int.test.ts`
- Modify: `src/features/settlements/rules/offsets.ts`・`offsets.test.ts`（zod 2 つ）、`settlement-unit.concurrency.int.test.ts`（足す）、`src/features/settlements/index.ts`
- Modify: `src/legacy-port/services/settlement-balance-service.test.ts`、台帳 43 行

**Interfaces:**
- Consumes: Task 1 の `lockSettlementScope`、Task 4 の `offsetRoom`・`planOffsetSelection`・`OFFSET_COPY`、Task 5 の `rebalanceAndWrite`、`hasUnconfirmedLine`・`payableWeightBlocked`・`CASH_MESSAGES.alreadyCancelled`
- Produces:
  - `SelectOffsetsInput`（zod）: `{ unitId: Id; side; version: int; picked: Id[]（重複不可・空も可）; memo: string | null（trim、空は null）; seenOffsetIds: Id[] }`、`CancelOffsetInput`: `{ offsetId: Id; unitId: Id; side; version: int }`
  - `selectOffsets(userId: string, input: SelectOffsetsInput, db: Db = getDb()): Promise<{ version: number }>` — ロックせずに今の相手を読む → `lockSettlementScope([unitId, ...picked, ...今の相手])` → 自分が無い・削除・side 違い → `notFound()` → version が違えば `conflict()` → 未確定の支払なら `payableWeightBlocked("相殺")` → `picked` の誰かが 同じ取引先・反対の side でない → `notFound()`、削除済・未確定の支払 → `conflict()` → 自分の取り消していない相殺に `seenOffsetIds` に無いものがあれば `conflict()` → 自分の余地（実行のときの相殺上限。仮決定 25）と相手ごとの `offsetRoom(…, excludeCounterpartId: 自分)` で `planOffsetSelection` → 新しい相手が全部 0 で既存の相手も選んでいなければ `rule_violation`「相殺額は0より大きい必要があります。」（何も書かない）→ 選ばれない今の相手の相殺を取消マーク → 残す相手は額・日付・メモのどれかが違えば世代（日付は既存の最初の相殺（日付 → id の先頭）の日付。額 0 も残す）→ 新しい相手（額 > 0）は相殺と世代 1（日付は同じ、無ければ今日）→ `rebalanceAndWrite(tx, scope, { operatedUnitId: unitId })`
  - `cancelOffset(userId: string, input: CancelOffsetInput, db: Db = getDb()): Promise<{ version: number }>` — 相殺を読む（無い・`unitId` が両側のどちらでもない → `notFound()`）→ `lockSettlementScope([両側])` → 取消済 → `rule_violation` `CASH_MESSAGES.alreadyCancelled` → 自分の version → 取消マーク → `rebalanceAndWrite(tx, scope, { operatedUnitId: unitId })`
  - `index.ts`: `SelectOffsetsInput`・`CancelOffsetInput`・`selectOffsets`・`cancelOffset`

- [ ] **Step 1: 落ちるテストを書く**（`withRollback`、2098 年。R 清算額 10,000、P 4,000、どちらも入出金なし）
  - `offsets.test.ts`: `picked` の重複・`memo "  "` → null
  - `select-offsets.int.test.ts`:
    - 登録（§7.5 の 1 つ目）: R で [P] → 相殺 4,000（世代 1）、R の対象額 6,000、P の対象額 0・`cash_progress "paid"`、交付済の P は再交付必要、R・P に `reclosed` の版
    - `Apply_offset_selections_keeps_logical_id_and_cancels_deselected`: もう一度 [P]・memo「更新」→ 相殺の id は同じ、世代 2 は同じ額で memo「更新」、日付は世代 1 のまま、R・P の version と交付は変わらない（仮決定 24）。[] → 相殺は取消、R の取り消していない相殺 0
    - 選んだ順: P1（清算額 2,500）・P2（8,000）、R 9,000 → [P1, P2] で 2,500・6,500、[P2, P1] で選び直すと 8,000・1,000
    - 残り 0 の結んでいる相手（§7.5）: P の上限がほかの相殺で使い切られ R–P が 0 → [P] で更新 → 相殺は取り消されず 0 のまま
    - 全部 0: R の余地 0 で新しい [P] → 「相殺額は0より大きい必要があります。」、相殺の行が無い
    - seen（§7.5）: 相殺 2 本を見た後に 3 本目が足され、`seenOffsetIds` が 2 本 → `CONFLICT_MESSAGE`、何も変わらない。見た 1 本が取り消されているだけなら通る
    - version の違い → `CONFLICT_MESSAGE`。別の取引先の P → not_found。清算重量未確定の P を選ぶ → `CONFLICT_MESSAGE`、未確定の P の詳細から選ぶ → 「所属の仕入に清算重量未確定の明細があるため、相殺できません。」
    - Review Focus 3: P を見た後に P を削除（相殺は取消済）→ [P] で更新 → `CONFLICT_MESSAGE`、何も書かない。[] で更新 → 通る
  - `cancel-offset.int.test.ts`: 取消 → R の対象額 10,000・P 4,000、両方に `reclosed`。もう一度 → 「すでに取り消されています。」。version の違い → `CONFLICT_MESSAGE`
  - `settlement-unit.concurrency.int.test.ts` に 1 本（Review Focus 2。2099 年、`race(lockUnit(R と P の小さい ID))`）: R の詳細で [P]（`seenOffsetIds []`）と P の詳細で [R]（同じ）を同時 → 片方だけ通り、後は `CONFLICT_MESSAGE`（見ていない相殺が増えた）、取り消していない R–P の相殺は 1 本（`lockSettlementScope` を外すと両方が新しい相殺を足し、部分一意の違反で落ちる）
- [ ] **Step 2: 走らせて落ちるのを見る** — `npx vitest run --project unit src/features/settlements/rules/offsets.test.ts` と `npx vitest run --project integration src/features/settlements/server/select-offsets.int.test.ts src/features/settlements/server/cancel-offset.int.test.ts src/features/settlements/server/settlement-unit.concurrency.int.test.ts`（FAIL）
- [ ] **Step 3: 実装する**（`import "server-only"`・責務コメント・`runInTransaction` の 1 つ）
- [ ] **Step 4: 通るのを見る** — 同じコマンドで PASS
- [ ] **Step 5: legacy から消す** — BalTests の `Apply_offset_selections_keeps_logical_id_and_cancels_deselected` を消し、台帳 43 行（4a の 4 件が終わり、残りは 4b の 16 件）。`npx vitest run --project unit src/legacy-port` が PASS
- [ ] **Step 6: `node scripts/verify.mjs` を通す**
- [ ] **Step 7: コミット** — `git add src/features/settlements/rules src/features/settlements/server src/features/settlements/index.ts src/legacy-port/services/settlement-balance-service.test.ts docs/superpowers/plans/2026-12-04-domain-port-test-ledger.md && git commit`（「feat: 相殺の選択と取消」）

レビュー: `harness:harness-reviewer`（ロックの種・seen・version の確かめ・日付とメモだけの世代で version を上げない）と `winui-parity-reviewer`（選択の順と min・最初の相殺の日付とメモ・選び直しの取消・対象額）。

### Task 7: 入出金の取消・修正への組み込み

**Files:**
- Modify: `src/features/settlements/server/cancel-cash-entry.ts`・`cancel-cash-entry.int.test.ts`、`replace-cash-entry.ts`・`replace-cash-entry.int.test.ts`、`cash-entry-scope.ts`（③）、`cash.concurrency.int.test.ts`（足す）

**Interfaces:**
- Consumes: Task 1 の `CashEntryScope.scope`、Task 5 の `rebalanceAndWrite`・`lockAllocatedEntries`
- Produces:
  - `lockCashEntryScope` の③: 入金と関連の返金に、トークンの請求／支払に取り消していない充当を持つ入金を加え、1 つの文で ID 昇順に `FOR UPDATE`（後の `rebalanceAndWrite` の `lockAllocatedEntries` はロック済みの行の取り直しになり、待たない）
  - `cancelCashEntry`: `cancelCashRows` の後の `writeSettlementState` の繰り返しを `rebalanceAndWrite(tx, scope, { operatedUnitId: null, clearSettledIfNoCash: unitIds })` に。知らせは今のまま（取引先の未充当の前後の差）
  - `replaceCashEntry`: `cancelCashRows` → 新しい行 → 元の充当先に `writeSettlementState` していたところを `rebalanceAndWrite(tx, scope, { operatedUnitId: null })` に（部屋は再充当の後の `difference`）→ `planReapply` → 付け直し → 最後の `writeSettlementState`（付け直しは差額までなので相殺は変わらない）

- [ ] **Step 1: 落ちる結合テストを書く**（2098 年。R 清算額 10,000、P 4,000）
  - 取消（§7.5 の 3 つ目）: R に入金 8,000 → 相殺 R–P は R の上限 2,000 で切られて 2,000 → 入金を取消 → 相殺に世代 4,000、R の対象額 6,000・残額 6,000、P の対象額 0・決済済み、R・P に `reclosed` の版
  - 修正: 同じ形で入金 8,000 を 8,000 のまま日付だけ直す → 相殺 4,000、付け直しは 6,000、未充当 2,000、知らせ 2,000
  - Review Focus 4: P の清算額 10,000、R に入金 6,000（相殺は 4,000 で切られる）→ 6,000 のまま修正 → 相殺 10,000、付け直し 0、全部 6,000 が未充当、`overpay.amount 6000`
  - 相殺の無い入金の取消・修正は今のまま（既存のテストが通る）
  - `cash.concurrency.int.test.ts` に 1 本（2099 年。相殺 R–P、P に出金を充当。2 つの順。`race(lockUnit(R と P の小さい ID))`）: R の保存と P の出金の取消を同時 → どちらも通り（待ちの輪にならない）、相殺の額は P の上限どおり、全部の入金で `unallocated_amount >= 0`（成分のロックか③の入金の先取りを外すと deadlock で落ちる）
- [ ] **Step 2: 走らせて落ちるのを見る** — `npx vitest run --project integration src/features/settlements/server/cancel-cash-entry.int.test.ts src/features/settlements/server/replace-cash-entry.int.test.ts src/features/settlements/server/cash.concurrency.int.test.ts`（FAIL）
- [ ] **Step 3: 実装する**
- [ ] **Step 4: 通るのを見る** — 同じコマンドと `npx vitest run --project integration src/features/settlements src/features/partners` が PASS
- [ ] **Step 5: `node scripts/verify.mjs` を通す**
- [ ] **Step 6: コミット** — `git add src/features/settlements/server && git commit`（「feat: 入出金の取消・修正で相殺を再充当する」）

レビュー: `harness:harness-reviewer`（ロックの順・入金の先取りが 1 つの文・トークンの外を書かない）と `winui-parity-reviewer`（取消で相殺が増える・付け直しの上限は再充当の後の差額・知らせの額）。

### Task 8: 詳細の画面（相殺情報のカード・選択のダイアログ・サマリ）と Action

**Files:**
- Create: `src/features/settlements/components/offset-card.tsx`・`offset-select-dialog.tsx`
- Modify: `src/features/settlements/server/settlement-forms.ts`・`settlement-forms.int.test.ts`（相殺の読み取り）、`components/settlement-form.tsx`（カードの順・プレビュー）、`src/app/(app)/settlement-actions.ts`、`src/features/settlements/index.ts`

**Interfaces:**
- Consumes: Task 4 の文言・`offsetCapacity`・`offsetRoom`・`planOffsetSelection`、Task 6 のユースケースと zod、`ConfirmDialog`・`BusyOverlay`
- Produces:
  - `type OffsetCardRow = { id: string; counterpartId: string; counterpartNumber: string; counterpartName: string; counterpartTargetBefore: number; amount: number; memo: string | null; date: DateOnly }`（取り消していない相殺。並びは 日付 → id）
  - `type OffsetCandidate = { unitId: string; unitNumber: string; name: string; room: number; linked: boolean; documents: string[]; clearingAmount: number; offsetAmount: number; targetAmount: number }`（同じ取引先・反対の side・削除していない・自分以外で、`room > 0` か `linked`。並びは番号の降順。`documents` は `pickerDocumentText` の行）
  - `SettlementFormData` の保存済みの `unit` に `offsets: OffsetCardRow[]`・`offsetDialog: { clearingAmount: number; ownRoom: number; candidates: OffsetCandidate[] }`・`carryoverAmount: number`
  - `selectOffsetsAction(input: unknown): Promise<ActionResult<{ version: number }>>`・`cancelOffsetAction(input: unknown): Promise<ActionResult<{ version: number }>>`（`requireUser` → `handleAction` → 呼び出し → `refreshOnOk`）
  - `OffsetCard({ side, rows, ownClearingAmount, canSelect, saved, onSelect, cancel })`、`OffsetSelectDialog({ side, unitId, version, dialog, existing: OffsetCardRow[], select, onClose })`

- [ ] **Step 1: 落ちる読み取りのテストを書く** — `settlement-forms.int.test.ts`: 相殺 R–P 2,500（メモ「m」）→ R の `offsets` 1 行（相手の番号・名前・`counterpartTargetBefore` = P の清算額・2500・「m」）、`offsetDialog.ownRoom` = R の相殺上限、P は `linked true`。P の残りが 0 でも候補に出る。別の取引先・削除済・同じ side は出ない。取り消した相殺は出ない。`npx vitest run --project integration src/features/settlements/server/settlement-forms.int.test.ts` が FAIL → 実装 → PASS
- [ ] **Step 2: 画面を書く**（Global Constraints の文言。設計 §6.1・§6.2 の絵）
  - カードの順は 相殺情報 → 入金情報。新規は［選択］を押せずヒント。清算重量未確定の支払は［選択］を押せない（仮決定 19）
  - ダイアログ: 開いたときの選んだ順は 既に結んでいる相手（番号の降順）。チェックを外して付け直すと後ろ。「相殺額合計」「相殺後の残枠」は `planOffsetSelection` で選ぶたびに出し直す（画面の見込み。実行のときにサーバーが計算し直す）。行を開くと相手の対象取引と 合計・相殺額・対象額。メモの既定は既存の最初の相殺のメモ。送る `seenOffsetIds` は開いたときの `existing` の id。誤り・衝突はトースト（`cashErrorCopy` と同じ形）
  - 取消: `cancelOffsetCopy` の確認（`irreversible` なし。WinUI どおり）→ `BusyOverlay`「削除しています…」
  - サマリ: 相殺額は今の `lines.offset`。入力中のプレビューの `closeSettlement` に保存済みの相殺（`latestAmount`）と `carryoverAmount`（繰越の受入 − 払出を 1 行で）を入れる（再充当はしない。§5.7）
  - スマホ（幅 390）: カードは 1 列、相殺の行は「番号 名前 / 額」の 2 行、ダイアログは全画面のシート
- [ ] **Step 3: Playwright で確かめる** — `pnpm dev` を起動し: 支払 P と請求 R を作る → R の詳細で［選択］→ P をチェックして［登録］→ カードの行・サマリの相殺額・残額 → メモだけ変えて［更新］→ 行を開いて［取り消す］→ カードが「登録はありません」。幅 390px でダイアログ。dev を止める。`node scripts/verify.mjs` が PASS
- [ ] **Step 4: コミット** — `git add src/features/settlements "src/app/(app)/settlement-actions.ts" && git commit`（「feat: 請求／支払の詳細で相殺を選択・取消する」）

レビュー: `harness:harness-reviewer`（app が薄い・client の部品の import・候補と額の読み取りは SQL・index の出し過ぎ）と `winui-parity-reviewer`（ダイアログの並びと文言・選んだ順・カードの相殺内容の 4 行）。

### Task 9: ログの相殺の行・仕入／販売の確認の文言・E2E

**Files:**
- Modify: `src/features/partners/server/partner-logs.ts`（`arms()` に相殺の枝）・`partner-logs.int.test.ts`
- Create: `src/core/offset-excess.ts`・`offset-excess.test.ts`
- Modify: `src/features/settlements/server/settlement-forms.ts`（`readOffsetGuard`）・`index.ts`（`readOffsetGuard`・`EXCESS_OFFSET_WARNING`）、`src/features/purchases/server/purchase-forms.ts`・`components/purchase-form.tsx`、`src/features/sales/server/sales-forms.ts`・`components/sales-form.tsx`、`src/app/(app)/purchases/[categoryId]/[id]/page.tsx`、`src/app/(app)/sales/[id]/page.tsx`
- Create: `e2e/offsets.spec.ts`。Modify: `e2e/settlement-helpers.ts`（要れば）
- Modify: 台帳 43 行（4a の数の突き合わせ）

**Interfaces:**
- Consumes: Task 3 の `offsetAmounts`、Task 4 の `EXCESS_OFFSET_WARNING`、Task 8 の画面
- Produces:
  - ログの相殺の枝: 種別 `offset`、取引先は `offsets.partner_id`（仮決定 12）、日付・メモは最新の世代、番号は請求側の番号（href は請求の詳細）、額は最新の世代（§10.2 の 3 で聞く）、取消は「相殺（取消済）」。並びは今のまま（同じ日は `SAME_DAY_RANK` の 2）
  - `readOffsetGuard(db: Db, unitId: string | null): Promise<{ offsetTotal: number; clearingAmount: number } | null>`（取り消していない相殺の最新の額の合計と列の清算額。相殺が無ければ null）
  - `wouldExceedOffsets(i: { offsetTotal: number; clearingAmount: number; removedTaxExcluded: number; addedTaxExcluded: number }): boolean` = offsetTotal > clearingAmount − removed + added（WinUI PurchaseDetail:1573-1583 の近似。内税・税の端数は見ない）
  - 仕入の詳細の保存: 要精算の確認を出すときに `wouldExceedOffsets`（removed = 保存済みの外税合計、added = 入力中の外税合計）なら確認の文言を `EXCESS_OFFSET_WARNING` に差し替え。仕入・販売の削除: 要精算の確認か超過（removed = この伝票の外税合計、added 0）があるとき補足を差し替え（超過なら `EXCESS_OFFSET_WARNING.caption`、無ければ今のまま）。文言はページが settlements の `index.ts` から渡す（`statusResetCopy` と同じ）

- [ ] **Step 1: 落ちるテストを書く**
  - `offset-excess.test.ts`: {4000, 10000, 7000, 0} → true、{4000, 10000, 6000, 0} → false、{4000, 10000, 7000, 1000} → false
  - `partner-logs.int.test.ts`: 相殺 R–P（2,500 → 世代 2 で 2,000、メモ「m」）→ 取引先のログに「相殺」・番号 R・`2,000 円`・「m」・日付は世代 2 の日付。取り消すと「相殺（取消済）」。同じ日の 入金・相殺・請求 は 入金 → 相殺 → 請求
- [ ] **Step 2: 走らせて落ちるのを見る** — `npx vitest run --project unit src/core/offset-excess.test.ts` と `npx vitest run --project integration src/features/partners/server/partner-logs.int.test.ts`（FAIL）→ 実装 → PASS
- [ ] **Step 3: E2E を書く**（`e2e/offsets.spec.ts`。取引先は `E2E` で始めて一意、額は画面の値から）
  - 同じ取引先で 支払 P と請求 R を作る → R の詳細で［選択］→ P を選んで［登録］→ カードに P の番号、サマリの相殺額と残額 → R を保存しても止まらない →［取り消す］→ 相殺額 0 円
  - 未充当を後の日付で充当: R に多めに入金（今日）→ 別の請求 R2 で未充当を翌日の日付で充当 → R2 のサマリに「入金繰越額 - X 円」、一覧の金額 = 対象額 − X
  - 取引先詳細のログに「相殺」と「相殺（取消済）」
  - スマホの幅（390px）: 相殺の選択のダイアログが画面いっぱいで［登録］が見えて押せる
- [ ] **Step 4: 8788 で走らせる** — Global Constraints の手順で束 ①（`e2e/offsets.spec.ts` を足す）〜④ を全部。落ちたら文言・セレクタを設計に合わせて直す（画面を直したら Task 8 のファイルもこのコミットに入れる）。一時の設定を消し、後片付けの後に開発用 DB に `E2E` の取引先の相殺・世代が残っていない
- [ ] **Step 5: 台帳** — 43 行に 4a の数を足す: 移した 3（`Cash_carryover_*` → Task 2、`Offset_generation_*` → Task 5、`Apply_offset_selections_*` → Task 6）・落とした 1（`Heal_*`）、残りは 4b の 16 件（`settlement-balance-service.test.ts` は残す）。50 行（QueryTests）は変えない（4b）
- [ ] **Step 6: `node scripts/verify.mjs` を通す**（E2E が終わってから）
- [ ] **Step 7: コミット** — `git add src/features/partners src/core/offset-excess.ts src/core/offset-excess.test.ts src/features/settlements src/features/purchases src/features/sales "src/app/(app)/purchases" "src/app/(app)/sales" e2e/offsets.spec.ts e2e/settlement-helpers.ts docs/superpowers/plans/2026-12-04-domain-port-test-ledger.md && git commit`（「feat: ログの相殺の行と仕入・販売の相殺の超過の確認、相殺の E2E」）

レビュー（全タスク）: `harness:harness-reviewer`（ロックの順と 1 トランザクション 1 回・トークン・書き戻しの 1 か所・日付とメモだけの世代・交付の決まり・partners → settlements の向き・app が薄い・集計は SQL・index の出し過ぎ）と `winui-parity-reviewer`（再充当の順と逐次の余地・相殺上限・選択の min の順・入金繰越額・サマリの行・ログの額・超過の確認の近似）。

---

## 計画で決めたこと（設計に書いていないもの・設計と今のコードの食い違い）

1. `writeSettlementState`（`cash-state.ts`:185-195）も請求／支払を `FOR UPDATE` している（設計 §5.5 の表に無い 7 か所目）。Task 1 でトークンを引数に取らせ、自分ではロックしない
2. 作ったばかりの請求／支払（保存の新規・自動作成）は `closeSettlementUnit` に `scope: null` を渡す（他のトランザクションから見えないのでロックが要らない。1 トランザクション 1 回のロックを束ごとに呼ばないため）
3. 繰越のある請求／支払の削除は 4b まで今の文言「相殺・繰越のある{請求|支払}は、まだ直せません。」で止める（`cashLockedMessage` とそのテストは 4b で消す）。保存・伝票からの締め直しは繰越を読んで締めるので止めない。設計 §5.4 は `cashLockedMessage` を 4a で消すと読めるが、削除の繰越の取消は 4b の範囲
4. 1 トランザクション 1 回の印は tx のオブジェクトに付ける（入れ子の savepoint は別に数える。今 savepoint の中で請求／支払をロックする道は無い: `splitPurchaseLine` の `savePurchase` は `reclose: false`）
5. `planOffsetSelection` は 0 の行も返す（設計 §5.2 は「額 > 0 だけ」だが、§5.6 の「既に結んでいる相手は 0 でも残す」と合わせるため）。「相殺額は0より大きい必要があります。」は、新しい相手が全部 0 で、既に結んでいる相手を選んでいないときだけ（既存を 0 で残す更新は通す）
6. 相殺の選択・取消は自分の version を確かめるが、上げるのは額が変わったときだけ（設計 §5.5 の「自分にも reclosed の版」と仮決定 24 の「日付・メモだけでは version を触らない」を合わせた）
7. `deliveryAfterClose`（`delivery-status.ts`:30-37）は既に「伝票から締め直した」と「印字が変わった」を別の入力で持つ。変えるのは呼び手（`close-settlement-unit.ts`:402-406）と `writeCounterpartClose` だけ
8. 保存の「前」（`readPrintContent`）は書く前の相殺・繰越で締める。今の `closeOf` は空の相殺を渡すので、そのままだと相殺のある請求／支払の保存が毎回再交付必要になる
9. スキーマの `offset_date` は生成のままの `ADD COLUMN … NOT NULL`（コントローラーの判断で変更。どの DB もデータを入れる前に migrate するので、トリガーを外す埋めは要らない。既に写したリハーサルの DB は手順書どおり作り直す）
10. 部分一意の制約名は `offsets_live_pair_key`・`carryovers_live_from_key`。`VERSION_UNIQUE_CONSTRAINTS` を `CONFLICT_UNIQUE_CONSTRAINTS` に名を変える（版に限られなくなるため）
11. 入金繰越額の入力に `UnitAllocation` の `entryAmount`・`entryCancelled` を足す（`readUnitAllocations` の WHERE は変えない）。値は請求／支払の side の 1 つ（Web の充当は同じ side の入金だけ。WinUI の入金・出金の 2 つの片方は常に 0）
12. 相殺の選択で、選んだ相手が削除済・清算重量未確定なら衝突、別の取引先・同じ side・無い相手は not_found
13. 相殺の取消の確認は 3 秒待ちにしない（WinUI の確認のまま。入出金の取消（3b の 16）とは違う）
14. 選択のダイアログの行を開いて見せる相手の内訳は、対象取引の行（`pickerDocumentText`）と 合計・相殺額・対象額 の 3 行（WinUI の内訳の表・調整項目・サマリの全部は写さない）
15. 仕入の保存の超過の確認は仕入の詳細だけ（仕入先ごとの流れの保存には足さない）。近似の式は core の `wouldExceedOffsets`（仕入・販売の 2 つの機能が使う）
16. 再充当の性質テストは自前の種つき PRNG（fast-check は入っていないので足さない）
17. `rebalanceAndWrite` の `resetDeliveryOf`（設計 §5.3。繰越の元の交付の据え置き）は 4a では入れない（繰越を作らないので使う人がいない）。4b で足す
18. 新しい同時のテストは 4 本（ロックの読み直し 2・同じ組の同時の選択 1・保存と出金の取消の待ちの輪 1）。部分一意の違反は同時の選択では成分のロックが先に衝突にするので、DB と `handleAction` の結合（Task 3）で見る

## 依頼者に聞くこと（案）

1. 繰越のある請求／支払の削除を 4b まで止めたままにする（3）でよいか
2. 既に結んでいる相手を 0 で残す更新は「相殺額は0より大きい必要があります。」で止めない（5）でよいか
3. 相殺の取消の確認に 3 秒待ちを付けない（13）でよいか
