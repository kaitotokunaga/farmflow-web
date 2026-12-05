# マスタ 5: 取引先 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 設定に「取引先」を作る。仕入先・得意先の 2 つの旗（両方 OFF は不可）、連絡先（郵便番号・住所・電話）、メモ、インボイス（適格請求書発行事業者・登録番号・適用開始日）、利用停止。

**Architecture:** 入力の規則と登録番号の規則は `src/features/masters/rules/partner-input.ts`・`rules/invoice-registration.ts`（純粋。登録番号はマスタ 6 の組織情報でも使う）。読み書きは `server/partners.ts`。画面は `src/app/(app)/settings/partners/`（単位と同じ形。並べ替えは無い）。

**Tech Stack:** マスタ 1〜4 と同じ。

**Spec:** `docs/superpowers/specs/2026-12-05-masters-settings-design.md`。業務仕様は `../FarmFlow/docs/requirements/functional/masters.md` の「取引先」。画面の振る舞いは WinUI 版 `../FarmFlow/Views/SettingsPage.xaml.cs` の `#region Partner`（1396〜1529 行）・`SplitPostal`/`JoinPostal`/`SplitPhone`/`JoinPhone`（3191〜3242 行）・一覧（497〜506 行）、`Views/SettingsPage.xaml` の 766〜910 行、`Helpers/MasterCreateDialog.cs` の `PartnerAsync`、`Helpers/DisplayLabels.cs` の `PartnerRoles`。登録番号の規則は `src/legacy-port/services/invoice-registration.ts`

## Global Constraints

- マスタ 1〜4 の Global Constraints（責務コメント、書き込みは `runInTransaction`、`refreshOnOk`、停止の赤地白文字、警告ダイアログの約 3 秒、処理中の覆い、ID は `MasterId`、文言は WinUI 版と同じ）。コミットはタスクごと、プッシュはしない
- 一覧: 自社（`is_system_company`）は出さない（組織情報で扱う。マスタ 6）。並びは作成の新しい順、同じなら名前。並べ替えは無い（`partners` に並び順が無い。WinUI 版と同じ）。名前の検索はある
- 自社の行は、詳細・保存・停止のどれも受け付けない（サーバーで拒む）
- 仕入先・得意先は両方 ON 可、両方 OFF は不可（画面とサーバーの両方）
- 郵便番号は「3 桁」「4 桁」の 2 つの欄、電話は 3 つの欄（数字だけ）。保存の形は `123-4567`・`0985-12-3456`。全部空なら null。読み込みは WinUI 版 `SplitPostal`/`SplitPhone` と同じ分け方（ハイフンが 3 つ以上ならそれで分ける。無ければ数字 10 桁以上で 3-4-残り…は WinUI 版の実装どおり）
- インボイス: OFF なら登録番号・適用開始日は null で保存。ON なら登録番号（`T` + 数字 13 桁）と適用開始日が必須。**WinUI 版は ON で登録番号が空でも保存できたが、DB の CHECK（ADR 009 のスキーマ）が必須にしているので、空も「登録番号は数字13桁で入力してください。」で止める**（提案者の判断）
- 作業中の確認は `targetType: "partner"`

| 場所 | 文言 |
|---|---|
| サイドバー | 「取引先」（`/settings/partners`）。並びは 取引先・区分・品目・単位・消費税・端数処理（WinUI 版の設定の順。組織情報はマスタ 6 で先頭に足す） |
| 一覧の行の下 | 「仕入先/得意先」「仕入先」「得意先」（WinUI 版 `PartnerRoles`）。停止中は題に「（停止）」 |
| 新規 | 題「取引先を追加」、欄「名称」、チェック「仕入先に使用する」（既定 ON）「得意先に使用する」（既定 OFF） |
| 詳細（この順） | 「名称」→ チェック「仕入先に使用する」「得意先に使用する」→「郵便番号」（〒 [3 桁] - [4 桁]）→「住所」→「電話番号」（[5 桁まで] - [4 桁まで] - [4 桁まで]）→「メモ」→ チェック「適格請求書発行事業者」（WinUI 版はトグル。shadcn の Switch を入れていないのでチェックにした）→（ON のとき）「登録番号」（T [数字13桁]。プレースホルダ「数字13桁」）・「適用開始日」→ [利用を停止する]。上に「詳細」「利用停止中」[保存] |
| 誤り | 「名称を入力してください」「仕入先・得意先のどちらか一方以上をオンにしてください。」「郵便番号は3桁-4桁で入力してください。」「電話番号は数値-数値-数値で入力してください。」「登録番号は数字13桁で入力してください。」「適用開始日を入力してください。その日から適格事業者として扱います。」 |
| 保存の通知 | 「取引先を保存しました。」 |

## Review Focus

1. 両方 OFF を画面を通さず送る → サーバーで拒む（Task 1・2）
2. インボイス ON で登録番号が空・12 桁・英字 → 拒む。OFF にしたら番号と日付は null で保存（Task 1・2）
3. 郵便番号の片方だけ・電話の 1 欄だけ → 拒む。全部空 → null（Task 1）
4. 自社の id で保存・停止を呼ぶ → 拒む（Task 2）
5. 保存済みの `0985123456`（ハイフンなし）や `123-4567` を開いたときの分け方が WinUI 版と同じ（Task 1）

---

### Task 1: 規則 — 登録番号・連絡先・入力

**Files:**
- Create: `src/features/masters/rules/invoice-registration.ts`（+ `.test.ts`）、`rules/partner-input.ts`（+ `.test.ts`）
- Delete: `src/legacy-port/services/invoice-registration.ts`・`.test.ts`（期待値を移したあと。他から import されていないか確かめる。`feature-rules` スキルの手順と台帳の更新）

**Interfaces:**
- Produces（`invoice-registration.ts`）: legacy と同じ意味の `isValidDigits(digits)`・`fromDigits(digits) → "T…" | null`・`digitsOnly(number) → string`（`isValidNumber`・`normalize` は使う所があれば移す）
- Produces（`partner-input.ts`）:
  - `splitPostal(value: string | null): [string, string]`、`joinPostal(left, right): string | null`、`splitPhone(value): [string, string, string]`、`joinPhone(a, b, c): string | null`（WinUI 版と同じ結果）
  - `CreatePartnerInput { name, isSupplier, isCustomer }`（両方 OFF は「仕入先・得意先のどちらか一方以上をオンにしてください。」）
  - `UpdatePartnerInput`: 画面の欄のまま受ける `{ id, version, name, isSupplier, isCustomer, postalLeft, postalRight, address, phone1, phone2, phone3, memo, hasInvoiceRegistration, invoiceDigits, invoiceEffectiveFrom（"" か YYYY-MM-DD） }` を、保存の形 `{ id, version, name, isSupplier, isCustomer, postalCode, address, phone, memo, hasInvoiceRegistration, invoiceRegistrationNumber, invoiceEffectiveFrom }` に `transform` する（空の文字列は null）。誤りは上の表の文言で、欄に付ける（郵便番号は `postalRight`、電話は `phone3`、登録番号は `invoiceDigits`、日付は `invoiceEffectiveFrom`、旗は `isCustomer`）

- [ ] **Step 1: 失敗するテストを書く**（legacy `invoice-registration.test.ts` の期待値を移す）
  - `joinPostal("123","4567")` → `"123-4567"`、`("12","4567")`・`("123","")` → null。`splitPostal("1234567")` → `["123","4567"]`
  - `joinPhone("0985","12","3456")` → `"0985-12-3456"`、1 欄でも空・数字以外 → null。`splitPhone` は WinUI 版の 3191〜3232 行の分け方（ハイフンあり、10 桁・11 桁の数字だけ、など）を写したケース
  - 入力: 両方 OFF・郵便番号の片方だけ・電話の 1 欄だけ・インボイス ON で番号が空／12 桁／英字・日付が空 → それぞれの文言。インボイス OFF なら番号と日付は null に
- [ ] **Step 2: 失敗を見る** — `pnpm vitest run src/features/masters/rules`
- [ ] **Step 3: 実装する**
- [ ] **Step 4: 通るのを見る**。legacy の 2 ファイルを消し、台帳を更新する
- [ ] **Step 5: コミット**

### Task 2: サーバー — 取引先の読み書き

**Files:**
- Create: `src/features/masters/server/partners.ts`（+ `.int.test.ts`）
- Modify: `src/features/masters/index.ts`
- お手本: `server/units.ts`

**Interfaces:**
- Consumes: Task 1
- Produces: `listPartners(db?) → PartnerListItem[]`（`id, name, isSupplier, isCustomer, isSuspended`。自社を除く。作成の新しい順・名前）、`getPartner(id, db?) → PartnerDetailData | null`（自社なら null）、`createPartner(userId, CreatePartnerInput, db?) → { id }`、`updatePartner(userId, UpdatePartnerInput, db?)`、`setPartnerSuspended(userId, SetSuspendedInput, db?)`（自社は `BusinessError("rule_violation", "その行は見つかりません。開き直してください")`）

- [ ] **Step 1: 失敗するテストを書く**（`withRollback`）: 作成（既定の旗）、一覧に自社が出ない・新しい順、保存で連絡先とインボイスが保存の形になる、インボイス OFF で null、古い `version` → 競合、自社の id で更新・停止 → 拒む、停止と再開
- [ ] **Step 2: 失敗を見る** — `pnpm test:integration`
- [ ] **Step 3: 実装する**（`.set()` には列を明示して入れる。`id`・`version` を広げて入れない）。`index.ts` に公開する
- [ ] **Step 4: 通るのを見る**
- [ ] **Step 5: コミット**

### Task 3: 画面 — 一覧・新規・詳細・E2E

**Files:**
- Create: `src/app/(app)/settings/partners/{layout.tsx,page.tsx,actions.ts,[id]/page.tsx}`、`src/features/masters/components/{partner-create-dialog.tsx,partner-detail.tsx}`、`e2e/partners.spec.ts`
- Modify: `src/app/(app)/nav-items.ts`、`src/features/masters/index.ts`
- お手本: `settings/units/*`、`components/unit-detail-form.tsx`・`unit-create-dialog.tsx`・`master-list.tsx`（`onReorder` なし）

**Interfaces:**
- Consumes: Task 2
- Produces: Actions `createPartnerAction`・`updatePartnerAction`・`setPartnerSuspendedAction`

- [ ] **Step 1: 失敗する E2E を書く**（名前は `E2E取引先-…`）
  - 作る → 詳細が開く。一覧の行の下が「仕入先」
  - 得意先も ON、郵便番号・住所・電話を入れて保存 →「取引先を保存しました。」、行の下が「仕入先/得意先」、開き直すと欄が分かれて戻る
  - 両方 OFF で保存 →「仕入先・得意先のどちらか一方以上をオンにしてください。」
  - 「適格請求書発行事業者」を ON → 登録番号と適用開始日の欄が出る。番号 12 桁で保存 →「登録番号は数字13桁で入力してください。」。13 桁と日付で保存できる
  - 停止して再開できる
- [ ] **Step 2: 失敗を見る** — `pnpm test:e2e`
- [ ] **Step 3: 実装する**
- [ ] **Step 4: 通るのを見る**。Playwright（E2E のスクリーンショット）で画面を確かめる
- [ ] **Step 5: `node scripts/verify.mjs` を通してコミット**
