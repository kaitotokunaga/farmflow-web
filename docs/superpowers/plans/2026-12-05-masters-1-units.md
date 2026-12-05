# マスタ 1: 共通の型と単位 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 設定の「単位」で、マスタ共通の型（一覧の検索・並べ替え、新規ダイアログ、詳細の編集、利用停止／再開、競合、作業中の確認）を作り、ほかのマスタが写せるお手本にする。

**Architecture:** 業務の入力規則は `src/features/masters/rules/`（zod）、読み書きは `src/features/masters/server/units.ts`（`runInTransaction`・`bumpVersion`）、共通の画面部品は `src/features/masters/components/`。ルートは `src/app/(app)/settings/units/`（layout に一覧、`[id]` に詳細）。Server Action は `requireUser` → `handleAction` → ユースケース → `refresh()`。

**Tech Stack:** Next.js 16 App Router（Server Action、`refresh` は `next/cache`）、Drizzle、zod 4、shadcn（base-nova・base-ui の `render`）、@dnd-kit、sonner、Vitest、Playwright。

**Spec:** `docs/superpowers/specs/2026-12-05-masters-settings-design.md`（業務仕様は `../FarmFlow/docs/requirements/functional/masters.md` の「単位」「必須の振る舞い」）

## Global Constraints

- 書く前に `docs/conventions/` の該当ファイル（features.md・app.md・README.md）とお手本を読む。全ファイルに `// 責務: …`（shadcn の生成物は除く。ADR 011）
- 書き込みは `server/` のユースケースだけ。`runInTransaction(db, userId, fn)`。画面から Drizzle を呼ばない
- サーバー側のデータキャッシュを使わない。保存の後は Server Action で `refresh()`（`next/cache`）
- 文言（WinUI 版と同じ）: 新規ダイアログの題「単位を追加」、欄「名称」、一覧の停止中は名前の後ろに「（停止）」、詳細の停止中の印「利用停止中」、ボタン「保存」「利用を停止する」「利用を再開する」、未選択「選択されていません。」、保存の通知「単位を保存しました。」
- 停止の確認: 題「利用停止」、本文「「{name}」の利用を停止します。」「新規の選択には出なくなります。これまでの記録はそのまま残ります。」「この内容で停止しますか？」、ボタン「停止する」「キャンセル」。再開は確認なし
- 作業中の確認: 題「作業中の確認」、本文「ほかの人（または WinUI 版）が作業中の可能性があります。」「誰が作業中かは分かりません。現場で確認してください。」「このまま続行しますか？」、ボタン「続行」「戻る」
- 停止・削除系のボタンは赤地に白文字（`bg-destructive text-white`）
- 名前の重複の文言「同じ名前があります」（名称の欄の下）。競合は `CONFLICT_MESSAGE`（`platform/errors`）
- 新規の並び順は「今の最大＋1」（0 件なら 0）。並べ替えは見えている一覧を 0 から振り直し、`version` を見ず上げない
- コミットしない（依頼者の指示。ver1 で一括）。各タスクの終わりは「コミット」の代わりに `node scripts/verify.mjs` を通す

## Review Focus

1. 前後に空白だけの名前・空白を含む名前 → 前後を削って保存。空なら「名称を入力してください」（Task 2 のテスト）
2. 前後の空白だけ違う同じ名前 → 重複として「同じ名前があります」（Task 3 のテスト）
3. 別のタブで先に保存された後の保存・停止 → 上書きせず競合の文言（Task 3 のテスト）
4. 名前で絞り込み中のドラッグ → つまみを出さない（Task 5 の E2E）
5. `/settings/units/abc` や存在しない id → 404 で、落ちない（Task 5 の E2E）

---

### Task 1: platform — 欄のエラーを業務エラーで返す・作業中の確認を app から呼べる形

**Files:**
- Modify: `src/platform/errors.ts`、`src/platform/action-result.ts`、`src/platform/action-result.test.ts`
- Modify: `src/platform/presence/presence.ts`、`src/platform/presence/presence.int.test.ts`
- Modify: `eslint.config.mjs`（app の deep に `platform/presence`）、`src/testing/eslint-boundaries.test.ts`、`AGENTS.md`（置き場の表の app の行）、`docs/conventions/app.md`（A2）

**Interfaces:**
- Produces:
  - `class BusinessError(code: ErrorCode, message: string, fieldErrors?: Record<string, string[]>)`（`readonly fieldErrors?`）
  - `handleAction` は `BusinessError.fieldErrors` を `ActionResult` の `error.fieldErrors` に入れて返す
  - `presence.ts`: `export const PresenceTarget = z.object({ targetType: z.enum(presenceTarget.enumValues), targetId: z.uuid() })`、`export async function touchPresence(target: z.infer<typeof PresenceTarget>, userId: string, now: Date, db: Db = getDb()): Promise<{ editedByOthers: boolean }>`（heartbeat してから isEditedByOthers）、`export async function leavePresence(target, userId: string, db: Db = getDb()): Promise<void>`

- [ ] **Step 1: 失敗するテストを書く**
  - `action-result.test.ts`: `it("BusinessError の fieldErrors を返す")` — run が `new BusinessError("invalid_input", "同じ名前があります", { name: ["同じ名前があります"] })` を投げると `{ ok: false, error: { code: "invalid_input", message: "同じ名前があります", fieldErrors: { name: ["同じ名前があります"] } } }`
  - `presence.int.test.ts`: `test("touchPresence は自分の印を残し、他の人がいれば editedByOthers")` — user A の touch → `{ editedByOthers: false }`、続けて user B の touch → `{ editedByOthers: true }`、A の leave の後に B の touch → `false`
  - `eslint-boundaries.test.ts`: `["app が platform/presence を import", "src/app/x.tsx", imp("@/platform/presence/presence"), false]`
- [ ] **Step 2: 走らせて失敗を見る** — `pnpm vitest run src/platform src/testing/eslint-boundaries.test.ts`
- [ ] **Step 3: 実装する**（上の Interfaces のとおり。lint は app の deep リストに `"platform/presence"` を足す。AGENTS.md・app.md の app が import してよいものに `platform/presence` を足す）
- [ ] **Step 4: 走らせて通るのを見る** — 同じコマンドで PASS
- [ ] **Step 5: `node scripts/verify.mjs`** が「✔ 検証が通りました」

### Task 2: masters/rules — 単位の入力と、マスタ共通の入力

**Files:**
- Create: `src/features/masters/rules/master-input.ts`、`master-input.test.ts`、`unit-input.ts`、`unit-input.test.ts`

**Interfaces:**
- Produces（`master-input.ts`）:
  - `MasterName = z.string().trim().min(1, "名称を入力してください")`
  - `SetSuspendedInput = z.object({ id: z.uuid(), version: z.number().int().min(1), isSuspended: z.boolean() })`
  - `ReorderInput = z.array(z.uuid()).min(1)`（重複は「並びに同じ行が 2 回あります」で拒む）
  - `matchesName(name: string, query: string): boolean`（query を前後削り、空なら true。大文字小文字と全角半角を `normalize("NFKC")` と `toLowerCase()` でそろえて部分一致）
- Produces（`unit-input.ts`）: `CreateUnitInput = z.object({ name: MasterName })`、`UpdateUnitInput = z.object({ id: z.uuid(), version: z.number().int().min(1), name: MasterName })`、型 `CreateUnitInput`・`UpdateUnitInput`（`z.infer`）

- [ ] **Step 1: 失敗するテストを書く**
  - `CreateUnitInput.parse({ name: "  kg  " })` → `{ name: "kg" }`
  - `CreateUnitInput.safeParse({ name: "   " })` の issue の message が `"名称を入力してください"`
  - `ReorderInput.safeParse([id1, id1]).success` が false、`ReorderInput.safeParse([]).success` が false
  - `matchesName("ｋｇ", "KG")` が true、`matchesName("袋", " ")` が true、`matchesName("本", "袋")` が false
- [ ] **Step 2: 失敗を見る** — `pnpm vitest run src/features/masters/rules`
- [ ] **Step 3: 実装する**
- [ ] **Step 4: 通るのを見る**
- [ ] **Step 5: `node scripts/verify.mjs`**

### Task 3: masters/server — 単位の読み書き

**Files:**
- Create: `src/features/masters/server/units.ts`、`units.int.test.ts`
- Modify: `src/features/masters/index.ts`

**Interfaces:**
- Consumes: Task 1 の `BusinessError(…, fieldErrors)`、Task 2 の入力の型
- Produces:
  - `type UnitListItem = { id: string; name: string; sortOrder: number; isSuspended: boolean }`
  - `type UnitDetail = { id: string; name: string; isSuspended: boolean; version: number }`
  - `listUnits(db: Db = getDb()): Promise<UnitListItem[]>`（並び順、同じなら名前の順。停止中も返す）
  - `getUnit(id: string, db: Db = getDb()): Promise<UnitDetail | null>`
  - `createUnit(userId: string, input: CreateUnitInput, db: Db = getDb()): Promise<{ id: string }>`
  - `updateUnit(userId: string, input: UpdateUnitInput, db: Db = getDb()): Promise<void>`（`bumpVersion(tx, units, id, version)` の後に name を更新）
  - `setUnitSuspended(userId: string, input: SetSuspendedInput, db: Db = getDb()): Promise<void>`
  - `reorderUnits(userId: string, ids: string[], db: Db = getDb()): Promise<void>`（ids の順に sort_order = 0,1,2…。version は触らない）
  - 名前の一意違反（制約 `units_name_key`、`uniqueViolationConstraint` で見分ける）は `new BusinessError("invalid_input", "同じ名前があります", { name: ["同じ名前があります"] })`
  - `index.ts` から上の関数と型を出す

- [ ] **Step 1: 失敗するテストを書く**（`withRollback`。名前は「テスト単位…」にして種まきの単位とぶつけない）
  - `test("作ると並び順は最大＋1で、一覧に出る")`
  - `test("前後の空白だけ違う同じ名前は「同じ名前があります」")` — `createUnit(u, CreateUnitInput.parse({ name: " テスト単位A " }))` の 2 回目が `BusinessError`、`fieldErrors.name` が `["同じ名前があります"]`
  - `test("古い version の更新と停止は conflict で、名前は変わらない")`
  - `test("停止すると isSuspended が true、再開で false、version が 1 ずつ上がる")`
  - `test("並べ替えは渡した順に 0 から振り直し、version を変えない")`
  - `test("getUnit は無い id で null")`
- [ ] **Step 2: 失敗を見る** — `pnpm vitest run src/features/masters/server/units.int.test.ts`
- [ ] **Step 3: 実装する**
- [ ] **Step 4: 通るのを見る**
- [ ] **Step 5: `node scripts/verify.mjs`**

### Task 4: 共通の画面部品と、設定のサブメニュー

**Files:**
- Run: `pnpm dlx shadcn@latest add dialog alert-dialog`（生成物。`--overwrite` は付けない。既存を上書きすると聞かれたら No）
- Create: `src/features/masters/components/master-split.tsx`（一覧と詳細の 2 列の枠。PC は横並び、狭い画面は縦）、`no-selection.tsx`（「選択されていません。」）、`master-list.tsx`、`suspend-button.tsx`、`confirm-dialog.tsx`
- Create: `src/components/edit-presence.tsx`（機能をまたぐ。作業中の確認）
- Modify: `src/app/layout.tsx`（sonner の `<Toaster />`）、`src/components/nav-main.tsx`（子メニュー）、`src/components/site-header.tsx`（子の名前を題に）、`src/app/(app)/nav-items.ts`、`e2e/item-categories.spec.ts`（「設定」→「区分」を押す）

**Interfaces:**
- Produces:
  - `NavItem = { href?: string; label: string; icon: NavIcon; children?: { href: string; label: string }[] }`。`NAV_ITEMS` の設定は `children: [{ href: "/settings/item-categories", label: "区分" }, { href: "/settings/units", label: "単位" }]`（WinUI 版の並び）。子を持つ項目は開閉でき、今のパスが子にあれば開いて選択中。題は子の label
  - `<MasterSplit list={ReactNode}>{children}</MasterSplit>`
  - `<MasterList items={{ id: string; name: string; isSuspended: boolean }[]} basePath: string; createButton: ReactNode; onReorder?: (ids: string[]) => Promise<ActionResult<void>> />` — 上に名前の検索（`matchesName`）、行は `${basePath}/${id}` へのリンクで今の行を選択中、停止中は「（停止）」。`onReorder` があり検索が空のときだけドラッグのつまみを出し、離したら見えている順の ids で呼ぶ。失敗したら toast でエラーの文言を出し、元の順に戻す
  - `<ConfirmDialog open title fact caption prompt confirmLabel cancelLabel destructive? onConfirm onCancel />`（WinUI 版の Fact／Caption／ConfirmPrompt の 3 段）
  - `<SuspendButton name isSuspended onToggle={() => Promise<ActionResult<void>>} />` — 停止は ConfirmDialog（Global Constraints の文言）を経て、再開は即。赤地に白文字
  - `<EditPresence target={{ targetType, targetId }} touch={(t) => Promise<{ editedByOthers: boolean }>} leave={(t) => Promise<void>} backHref: string />` — 表示時に touch、他の人がいれば作業中の確認（続行で閉じる、戻るで `backHref` へ）。60 秒ごとに touch、外れるときに leave

- [ ] **Step 1: shadcn の dialog・alert-dialog を入れる**（生成物はそのまま。lint が通らなければ最小限に直す。ADR 011）
- [ ] **Step 2: 部品とサブメニューを書く**
- [ ] **Step 3: e2e の区分の手順を「設定」を開いて「区分」を押す形に直す**
- [ ] **Step 4: `node scripts/verify.mjs`** と `pnpm test:e2e` が通る

### Task 5: 単位の画面と Server Action・E2E

**Files:**
- Create: `src/app/(app)/settings/units/layout.tsx`（`listUnits` → `MasterSplit` + `MasterList`。新規ボタンは `UnitCreateDialog`）、`page.tsx`（`NoSelection`）、`[id]/page.tsx`（`z.uuid()` でなければ `notFound()`、`getUnit` が null なら `notFound()`。`UnitDetailForm` と `EditPresence`（`targetType: "unit"`, `backHref: "/settings/units"`））、`actions.ts`
- Create: `src/app/(app)/presence-actions.ts`（`touchPresenceAction(target)`・`leavePresenceAction(target)`。`requireUser` → `PresenceTarget` で検証 → `touchPresence`／`leavePresence`。検証に通らなければ何もせず `{ editedByOthers: false }`）
- Create: `src/features/masters/components/unit-create-dialog.tsx`、`unit-detail-form.tsx`（`index.ts` から出す）
- Create: `e2e/units.spec.ts`

**Interfaces:**
- Consumes: Task 1〜4 のすべて
- Produces（`actions.ts`。すべて `requireUser` → `handleAction(スキーマ, input, …)` → ok なら `refresh()`）:
  - `createUnitAction(input: unknown): Promise<ActionResult<{ id: string }>>`（画面は ok なら `/settings/units/${id}` へ移る）
  - `updateUnitAction(input: unknown): Promise<ActionResult<void>>`（画面は ok なら toast「単位を保存しました。」）
  - `setUnitSuspendedAction(input: unknown): Promise<ActionResult<void>>`
  - `reorderUnitsAction(ids: unknown): Promise<ActionResult<void>>`
- 画面: 詳細の上に「詳細」と、停止中なら「利用停止中」（赤）、[保存]。欄は「名称」だけ（WinUI 版と同じ）。下に `SuspendButton`。`fieldErrors.name` は欄の下、それ以外のエラーは詳細の上

- [ ] **Step 1: 失敗する E2E を書く**（`e2e/units.spec.ts`。名前は `E2E単位-${Date.now()}` で毎回別にする）
  - `test("単位を作り、名前を直し、停止して再開できる")` — 設定 › 単位 → [新規] →「単位を追加」に名前 → 保存 → 一覧にあり選択中・URL が `/settings/units/<uuid>` → 名称を直して [保存] →「単位を保存しました。」→ [利用を停止する] →「利用停止」の確認で [停止する] → 一覧に「（停止）」と詳細に「利用停止中」→ [利用を再開する] で戻る
  - `test("同じ名前で作ると「同じ名前があります」")`
  - `test("絞り込み中は並べ替えのつまみが出ない")`
  - `test("おかしな id と無い id は 404")` — `/settings/units/abc` と `/settings/units/<ランダムな uuid>` で Next.js の 404 の文言が出る
- [ ] **Step 2: 失敗を見る** — `pnpm test:e2e e2e/units.spec.ts`
- [ ] **Step 3: 実装する**
- [ ] **Step 4: 通るのを見る** — `pnpm test:e2e`（全部）
- [ ] **Step 5: `node scripts/verify.mjs`** と、Playwright で画面を開いて目で確かめる（一覧・詳細・新規ダイアログ・停止の確認。作業中の確認は利用者単位で、E2E のユーザーは 1 人なので、手元の dev DB の `edit_presences` に別の user_id の行を 1 行入れて出るのを確かめ、その行を消す）
