# マスタ 6: 組織情報 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 設定に「組織情報」を作る（1 件だけの表）。組織名・郵便番号・住所・電話・代表氏名・インボイス・振込先。保存したら自社取引先（システム）へ組織名・郵便番号・住所・電話を同じトランザクションで写す。印影（丸印・角印）とロゴの画像は最終段階（設計 §6 の 6）なので今回は作らず、それらの列には触らない。

**Architecture:** 入力は `src/features/masters/rules/company-input.ts`（郵便番号・電話・登録番号は `rules/partner-input.ts`・`rules/invoice-registration.ts` を使う）。読み書きは `server/company-profile.ts`。画面は `src/app/(app)/settings/company/page.tsx`（一覧なし。2・3 列をまたいで 1 枚のフォーム）。

**Tech Stack:** マスタ 1〜5 と同じ。

**Spec:** `docs/superpowers/specs/2026-12-05-masters-settings-design.md`（§4.4 の組織情報、§6 の 6）。業務仕様は `../FarmFlow/docs/requirements/functional/masters.md` の「組織情報」。画面の振る舞いは WinUI 版 `../FarmFlow/Views/SettingsPage.xaml.cs` の `#region Company`（890〜1005 行）と 3276〜3282 行（口座種別）、同期は `FarmFlow.Infrastructure/Mock/MockDataStore.cs` の `SyncSystemCompanyPartner`（493〜517 行）

## Global Constraints

- マスタ 1〜5 の Global Constraints（責務コメント、書き込みは `runInTransaction`、`refreshOnOk`、処理中の覆い、文言は WinUI 版と同じ）。コミットはタスクごと、プッシュはしない
- 組織情報の行は 1 件（`company_profile.singleton = true`）。まだ無ければ、画面は空の値と `version: 0` で出し、保存で作る。あれば `bumpVersion` で止める。`version: 0` で保存したのに既に行があれば競合
- 同期（WinUI 版 `SyncSystemCompanyPartner` と同じ）: 自社取引先（`is_system_company`）の 名前（組織名。空なら「自社」）・郵便番号・住所・電話を写し、`is_supplier = true`・`is_suspended = false` にする。行が無ければ ID `00000000-0000-0000-0000-000000000001` で作る。取引先の `version` も上げる
- 必須: 組織名・郵便番号（3 桁-4 桁）・住所・電話（3 欄）・代表氏名。どれか欠ける・形が違うなら 1 つの文言「組織名、郵便番号、住所、電話番号、代表氏名は必須です。」（WinUI 版と同じ。欄ごとではなく上に出す）
- インボイス: 取引先と同じ。ON なら登録番号（数字 13 桁）と適用開始日が必須、OFF なら null。**WinUI 版は ON で番号が空でも保存できたが、取引先に合わせて空も「登録番号は数字13桁で入力してください。」で止める**（提案者の判断）
- 振込先: 銀行名・支店名・口座番号・口座名義は任意（空は null）。口座種別は「未設定」（null）・「普通」・「当座」
- 印影・ロゴの列（`round_seal_*`・`square_seal_*`・`logo_path`）は読み書きしない
- 作業中の確認は `targetType: "company"`、対象 ID は `company_profile.id`（行が無いときは出さない）

| 場所 | 文言 |
|---|---|
| サイドバー | 「組織情報」（`/settings/company`）。設定の先頭（組織情報・取引先・区分・品目・単位・消費税・端数処理） |
| 画面（この順） | 見出し「組織情報」と [保存]、「組織名」→「郵便番号」（〒 [3 桁] - [4 桁]）→「住所」→「電話番号」（[5 桁まで] - [4 桁まで] - [4 桁まで]）→「代表氏名」→ チェック「適格請求書発行事業者」→（ON のとき）「登録番号」（T [数字13桁]。プレースホルダ「数字13桁」）・「適用開始日」→ 見出し「振込先情報（請求書に印字）」と「銀行名」「支店名」「口座種別」「口座番号」「口座名義」 |
| 誤り | 「組織名、郵便番号、住所、電話番号、代表氏名は必須です。」「登録番号は数字13桁で入力してください。」「適用開始日を入力してください。その日から適格事業者として扱います。」 |
| 保存の通知 | 「組織情報を保存しました。」 |

## Review Focus

1. 組織情報の行が無い DB で開いて保存 → 行ができ、自社取引先も写る（Task 1）
2. 自社取引先の行が無い DB で保存 → 固定 ID で作られる（Task 1）
3. 組織名を空にはできない（必須）ので、同期の「自社」は行が無い時の既定だけ。それでも空を送られたらサーバーで拒む（Task 1）
4. 印影・ロゴの列が保存で消えない（Task 1）
5. 2 つの画面で同時に保存 → 後の方が競合（Task 1）

---

### Task 1: 規則とサーバー — 組織情報の入力・読み書き・自社取引先への同期

**Files:**
- Create: `src/features/masters/rules/company-input.ts`（+ `.test.ts`）、`src/features/masters/server/company-profile.ts`（+ `.int.test.ts`）
- Modify: `src/features/masters/index.ts`
- お手本: `rules/partner-input.ts`（画面の欄のまま受けて保存の形へ `transform`）、`server/partners.ts`

**Interfaces:**
- Produces（`company-input.ts`）: `BANK_ACCOUNT_TYPES = ["普通", "当座"] as const`、`COMPANY_REQUIRED_MESSAGE`、`UpdateCompanyInput`（受ける形 `{ version, organizationName, postalLeft, postalRight, address, phone1, phone2, phone3, representativeName, hasInvoiceRegistration, invoiceDigits, invoiceEffectiveFrom, bankName, bankBranchName, bankAccountType（"" か BANK_ACCOUNT_TYPES）, bankAccountNumber, bankAccountHolder }` → 保存の形 `{ version, organizationName, postalCode, address, phone, representativeName, hasInvoiceRegistration, invoiceRegistrationNumber, invoiceEffectiveFrom, bankName, bankBranchName, bankAccountType, bankAccountNumber, bankAccountHolder }`）。必須の誤りは path `[]`（全体）に 1 つだけ
- Produces（`company-profile.ts`）: `getCompanyProfile(db?) → CompanyProfileData`（無ければ空の値・`id: null`・`version: 0`）、`updateCompanyProfile(userId, UpdateCompanyInput, db?) → void`（1 トランザクションで組織情報の作成／更新と自社取引先の同期）

- [ ] **Step 1: 失敗するテストを書く**
  - 入力: 必須のどれかが空・郵便番号 2 桁 → 必須の文言 1 つ。インボイス ON で番号が空・日付が空 → それぞれの文言。OFF なら番号と日付は null。振込先の空は null、口座種別 "" は null
  - サーバー（`withRollback`。テスト DB の組織情報・自社取引先の有無に頼らないよう、テストの初めに消すか作る）: 行が無い → 保存で作られ `version` 1。ある → 更新で `version` が上がる。古い `version` → 競合。自社取引先に名前・郵便番号・住所・電話が写り、停止中だったら再開される。自社取引先が無ければ固定 ID で作られる。印影・ロゴの列に入れておいた値が保存の後も残る
- [ ] **Step 2: 失敗を見る** — `pnpm vitest run src/features/masters/rules` と `pnpm test:integration`
- [ ] **Step 3: 実装する**（`.set()` には列を明示して入れる）。`index.ts` に公開する
- [ ] **Step 4: 通るのを見る**
- [ ] **Step 5: コミット**

### Task 2: 画面 — 組織情報のフォーム・E2E

**Files:**
- Create: `src/app/(app)/settings/company/{page.tsx,actions.ts}`、`src/features/masters/components/company-form.tsx`、`e2e/company.spec.ts`
- Modify: `src/app/(app)/nav-items.ts`、`src/features/masters/index.ts`
- お手本: `components/partner-detail.tsx`（郵便番号・電話・インボイスの欄）、`settings/partners/[id]/page.tsx`

**Interfaces:**
- Consumes: Task 1
- Produces: Action `updateCompanyProfileAction`

- [ ] **Step 1: 失敗する E2E を書く**（開発用 DB の組織情報を書き換えるので、テストの最後に元の値へ戻して保存する）
  - サイドバーの「組織情報」で開く。欄が上の順に並ぶ
  - 組織名を空にして保存 →「組織名、郵便番号、住所、電話番号、代表氏名は必須です。」
  - 全部入れて保存 →「組織情報を保存しました。」、開き直すと欄が分かれて戻る
  - 「適格請求書発行事業者」を ON → 登録番号と適用開始日が出る
- [ ] **Step 2: 失敗を見る** — `pnpm test:e2e`
- [ ] **Step 3: 実装する**
- [ ] **Step 4: 通るのを見る**。E2E のスクリーンショットで画面を確かめる
- [ ] **Step 5: `node scripts/verify.mjs` を通してコミット**
