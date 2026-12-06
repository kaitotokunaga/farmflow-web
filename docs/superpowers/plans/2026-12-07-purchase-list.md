# 仕入一覧（伝票 2） Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 伝票 1 の最小の一覧を、絞り込み・明細ごと⇄取引ごと・絞り込み結果すべての合計・ページ送りを持つ仕入一覧に置き換える。

**Architecture:** 条件は URL の検索パラメータ。app のページが `parseListFilter` で検証し、機能の server が SQL で絞り込み・ページ送り・合計を出す。表示の文言（キャプション・合計の文・単価の表示）は `rules/purchase-list.ts` の純粋関数。

**Tech Stack:** Next.js 16 App Router（Server Component のページ + Client Component の絞り込み欄）、Drizzle + postgres.js、zod、shadcn（Table・Button・Input・Badge・Collapsible など）、`NativeSelect`、Vitest、Playwright。

**Spec:** `docs/superpowers/specs/2026-12-07-purchase-list-design.md`（業務仕様の正は `../FarmFlow/docs/specs/003-purchase.md` §3 の 2・4〜6、§3.3）

## Global Constraints

- 層は AGENTS.md の表のとおり。app は機能の `index.ts` だけを import。client の部品は `../rules/...` を直接 import（index は server-only を含む）
- 書く前に `docs/conventions/` の該当ファイル（core.md・features.md・app.md の A5 の色のトークン）を読む
- 見える文言（そのまま使う）: `未確定`、`単価未入力`、`清算重量確定済`、`清算重量未確定`、対象外のセルは `-`、`未算入`、`算入済`、`外税 N 円`／`内税 N 円`、`N 件 / …`、`（うち未確定 N 件）`、`条件に合う仕入はありません`、`条件をクリア`、`条件を適用`、`当月`・`先月`・`先々月`、`明細ごと`・`取引ごと`、`新規`
- 数量の書き方は WinUI `DocumentLineDetailDisplay`: 小数は最大 3 桁（`Decimal#formatMaxFraction(3)`）、標準 `{数量}{単位}`、重量清算 `総重量 {総重量}{単位}／清算重量 {清算重量}{単位}`（未確定は `清算重量 未確定`）、付帯は 0 を除き `（{名前} {数量}{単位}、…）`
- 品目の表示: 規格を使う区分で裏の規格でなければ `{品目}：{規格}`、それ以外は `{品目}`（WinUI `ItemSpecLabels`）
- 仕入先の 2 行目: 電話・郵便番号・住所のあるものを ` / ` でつなぐ
- 合計の数え方: 未確定（金額 NULL）の明細は 0 として金額に入れず、件数には入れる。外税・内税は足さない
- 1 ページ 50 件。並びは仕入日 降順 → 仕入番号 降順（明細ごとはさらに明細番号 昇順）
- 取り消した仕入（`voided_at`）・収穫（`kind <> 'purchase'`）は出さない
- 併用期間中なのでサーバー側のデータキャッシュを使わない
- 完了は `node scripts/verify.mjs`。画面は E2E と目視（スクリーンショット）

## Review Focus

1. キーワードに `%`・`_`・`\` が入っても文字どおりの部分一致になる（Task 2 のテスト）
2. 区分の混ざった仕入は明細ごとでも全明細が出て、明細ごとと取引ごとの合計の金額が一致する（Task 2）
3. 清算重量が未確定の取引: 件数に入り、確定の明細の金額は入り、「（うち未確定 N 件）」が付く（Task 1・2）
4. 合計は全ページ分（51 件以上でも 1 ページ目の分だけにならない）（Task 2）
5. URL の不正な値（日付でない・uuid でない仕入先・page=0・未知の view）は既定に戻り、落ちない。開始 > 終了は入れ替わる（Task 1）

---

### Task 1: 一覧の規則（条件・キャプション・合計の文）

**Files:**
- Create: `src/features/purchases/rules/purchase-list.ts`
- Test: `src/features/purchases/rules/purchase-list.test.ts`
- Modify: `docs/superpowers/plans/2026-12-04-domain-port-test-ledger.md`（`feature-rules` スキルの手順。移した期待値を書く）

**Interfaces:**
- Produces:
  ```ts
  export type ListView = "lines" | "documents";
  export type SettledFilter = "unsettled" | "settled";
  export type PurchaseListFilter = {
    view: ListView;            // 既定 "lines"
    from: DateOnly; to: DateOnly; // 既定は当月 1 日〜末日
    partnerId: string | null;  // uuid のみ
    weight: WeightStatus | null;
    settled: SettledFilter | null;
    unpriced: boolean;         // 既定 false
    q: string;                 // trim。最大 100 文字（超えたら切る）。既定 ""
    page: number;              // 1 以上の整数。既定 1
  };
  export function defaultListFilter(today: DateOnly): PurchaseListFilter;
  export function parseListFilter(query: Record<string, string | string[] | undefined>, today: DateOnly): PurchaseListFilter;
  export function toListQuery(filter: PurchaseListFilter, today: DateOnly): string; // 既定と同じ値は省く。"" もありうる。先頭に ? を付けない
  export function periodPreset(today: DateOnly, monthsBack: 0 | 1 | 2): { from: DateOnly; to: DateOnly };
  export function isFiltered(filter: PurchaseListFilter, today: DateOnly): boolean; // view・page 以外が既定と違う
  export function itemSpecLabel(itemName: string, specName: string | null): string; // specName は「出さない規格」なら null（server が決める）
  export function lineCaption(line: {
    pricingMode: PricingMode; unitName: string;
    grossQuantity: Decimal | null; quantity: Decimal | null;
    auxiliaries: readonly { name: string; unitName: string; quantity: Decimal }[];
  }): string;
  export function partnerDetail(p: { phone: string | null; postalCode: string | null; address: string | null }): string;
  export function unitPriceLabel(unitPrice: Decimal): string; // 0 → "単価未入力"、それ以外 `${formatMaxFraction(4)} 円`
  export type ListSummary = { count: number; taxExcluded: number; taxIncluded: number; unconfirmedCount: number };
  export function summaryText(s: ListSummary): string;
  ```
- URL パラメータ名: `view`・`from`・`to`・`partner`・`weight`（confirmed|not_applicable|unconfirmed）・`settled`（unsettled|settled）・`unpriced`（"1"）・`q`・`page`

- [ ] **Step 1: `feature-rules` スキルを読み、legacy-port の期待値を確かめる**

  `src/legacy-port/formatting/document-line-detail-display.test.ts` の仕入の 4 つ（`FormatPurchaseLine_puts_quantity_on_caption`・`_appends_auxiliary_on_caption`・`_weight_settlement_caption_has_gross_and_settlement`・`_weight_unconfirmed_uses_unconfirmed_label`）と、`src/legacy-port/services/document-totals-display.test.ts` の `Format_*` 4 つ（`／` でつなぐ形）を移す。販売・収穫の分は残す（legacy のファイルは消さない）。WinUI `Helpers/DisplayLabels.cs` の `ForCountAmountSummary` が合計の文の正。

- [ ] **Step 2: 失敗するテストを書く**（`purchase-list.test.ts`）

  ```ts
  const d = Decimal.parse;
  const TODAY = "2026-12-07" as DateOnly;
  // lineCaption（legacy から）
  expect(lineCaption({ pricingMode: "standard", unitName: "kg", grossQuantity: null, quantity: d("10"), auxiliaries: [] })).toBe("10kg");
  expect(lineCaption({ ...std, quantity: d("10.5") })).toBe("10.5kg");
  expect(lineCaption({ ...std, quantity: d("10"), auxiliaries: [aux("パレット","12","枚"), aux("箱","80","個"), aux("空","0","個")] })).toBe("10kg（パレット 12枚、箱 80個）");
  expect(lineCaption({ pricingMode: "weight_settlement", unitName: "kg", grossQuantity: d("40"), quantity: d("38"), auxiliaries: [aux("パレット","12","枚")] })).toBe("総重量 40kg／清算重量 38kg（パレット 12枚）");
  expect(lineCaption({ ...weight, grossQuantity: d("40"), quantity: null })).toBe("総重量 40kg／清算重量 未確定");
  expect(lineCaption({ ...std, quantity: d("1.23456") })).toBe("1.235kg");
  // itemSpecLabel・partnerDetail・unitPriceLabel
  expect(itemSpecLabel("紅はるか", "2L")).toBe("紅はるか：2L");
  expect(itemSpecLabel("紅はるか", null)).toBe("紅はるか");
  expect(partnerDetail({ phone: "090", postalCode: null, address: "東京" })).toBe("090 / 東京");
  expect(partnerDetail({ phone: null, postalCode: null, address: null })).toBe("");
  expect(unitPriceLabel(d("0"))).toBe("単価未入力");
  expect(unitPriceLabel(d("120.50"))).toBe("120.5 円");
  // summaryText（legacy の Format_* を含む）
  expect(summaryText({ count: 2, taxExcluded: 1234, taxIncluded: 0, unconfirmedCount: 0 })).toBe("2 件 / 外税 1,234 円");
  expect(summaryText({ count: 1, taxExcluded: 0, taxIncluded: 5678, unconfirmedCount: 0 })).toBe("1 件 / 内税 5,678 円");
  expect(summaryText({ count: 3, taxExcluded: 1000, taxIncluded: 2000, unconfirmedCount: 1 })).toBe("3 件 / 外税 1,000 円／内税 2,000 円（うち未確定 1 件）");
  expect(summaryText({ count: 0, taxExcluded: 0, taxIncluded: 0, unconfirmedCount: 0 })).toBe("0 件 / 外税 0 円");
  // parseListFilter（Review Focus 5）
  expect(parseListFilter({}, TODAY)).toEqual(defaultListFilter(TODAY));
  expect(defaultListFilter(TODAY)).toMatchObject({ view: "lines", from: "2026-12-01", to: "2026-12-31", page: 1, unpriced: false, q: "" });
  expect(parseListFilter({ from: "2026-13-01", to: "x", partner: "abc", weight: "?", settled: "?", page: "0", view: "?" }, TODAY)).toEqual(defaultListFilter(TODAY));
  expect(parseListFilter({ from: "2026-11-30", to: "2026-11-01" }, TODAY)).toMatchObject({ from: "2026-11-01", to: "2026-11-30" });
  expect(parseListFilter({ q: ["a", "b"] }, TODAY).q).toBe("a"); // 配列は最初の値
  expect(parseListFilter({ q: "  x  " }, TODAY).q).toBe("x");
  // toListQuery と往復
  expect(toListQuery(defaultListFilter(TODAY), TODAY)).toBe("");
  const f = { ...defaultListFilter(TODAY), view: "documents", partnerId: "11111111-1111-4111-8111-111111111111", weight: "unconfirmed", settled: "unsettled", unpriced: true, q: "P-2026", page: 2 } as const;
  expect(parseListFilter(Object.fromEntries(new URLSearchParams(toListQuery(f, TODAY))), TODAY)).toEqual(f);
  // periodPreset・isFiltered
  expect(periodPreset(TODAY, 2)).toEqual({ from: "2026-10-01", to: "2026-10-31" });
  expect(periodPreset("2026-03-15" as DateOnly, 1)).toEqual({ from: "2026-02-01", to: "2026-02-28" });
  expect(isFiltered({ ...defaultListFilter(TODAY), view: "documents", page: 3 }, TODAY)).toBe(false);
  expect(isFiltered({ ...defaultListFilter(TODAY), q: "x" }, TODAY)).toBe(true);
  ```

- [ ] **Step 3: 失敗を確かめる** — `pnpm test:unit src/features/purchases/rules/purchase-list.test.ts` → FAIL（モジュールが無い）

- [ ] **Step 4: 実装する** — `parseListFilter` は zod（日付は `^\d{4}-\d{2}-\d{2}$` かつ実在日、`z.guid()`）。項目ごとに不正なら既定。`summaryText` の金額部分は既存の `totalLines({ taxExcluded, taxIncluded, unconfirmed: false }).join("／")`。

- [ ] **Step 5: 通す** — `pnpm test:unit src/features/purchases/rules/purchase-list.test.ts` → PASS

- [ ] **Step 6: 台帳を更新して、コミット**

  ```bash
  git add src/features/purchases/rules/purchase-list.ts src/features/purchases/rules/purchase-list.test.ts docs/superpowers/plans/2026-12-04-domain-port-test-ledger.md
  git commit -m "feat: 仕入一覧の規則（条件・キャプション・合計の文）"
  ```

### Task 2: 一覧の読み出し（絞り込み・ページ送り・合計）

**Files:**
- Create: `src/features/purchases/server/purchase-list.ts`
- Test: `src/features/purchases/server/purchase-list.int.test.ts`
- Modify: `src/features/purchases/server/purchase-forms.ts`（`listPurchases`・`PurchaseListRow`・`PAGE_SIZE` を消す）、`src/features/purchases/server/purchase-forms.int.test.ts`（`describe("listPurchases")` を新しいテストへ移して消す）、`src/features/purchases/index.ts`

**Interfaces:**
- Consumes: Task 1 の `PurchaseListFilter`・`ListSummary`・`itemSpecLabel`・`lineCaption`・`partnerDetail`・`unitPriceLabel`、既存の `documentTotals`・`totalLines`・`weightStatus`・`formatLineAmount`
- Produces:
  ```ts
  export type PurchaseDocumentRow = {
    id: string; documentNumber: string; purchaseDate: string; deliveryDate: string | null;
    partnerName: string | null; partnerDetail: string;
    details: { title: string; caption: string }[]; // 明細番号順
    totalLines: string[]; weightStatus: WeightStatus; settled: boolean;
  };
  export type PurchaseLineRow = {
    id: string; documentId: string; documentNumber: string; purchaseDate: string;
    partnerName: string | null; itemLabel: string; caption: string;
    unitPrice: string;      // unitPriceLabel の結果
    amount: string;         // formatLineAmount の結果
    weightStatus: WeightStatus; settled: boolean;
  };
  export type ListPage<R> = { rows: R[]; hasNext: boolean; summary: ListSummary };
  export function listPurchaseDocuments(categoryId: string, filter: PurchaseListFilter, db?: Db): Promise<ListPage<PurchaseDocumentRow>>;
  export function listPurchaseLines(categoryId: string, filter: PurchaseListFilter, db?: Db): Promise<ListPage<PurchaseLineRow>>;
  export function listPurchaseSuppliers(db?: Db): Promise<{ id: string; name: string }[]>; // is_supplier かつ自社でない。停止も含む。名前順
  ```
- `index.ts` は `listPurchases` を消し、上の 3 つと `parseListFilter`・`defaultListFilter` を出す（`PurchaseList` は Task 3 で差し替え）

範囲と条件（SQL。全件を読んでから絞らない）:
- 取引の範囲: `kind='purchase'`・`voided_at IS NULL`・仕入日が `from`〜`to`（両端含む）・その区分の明細を持つ（今の `exists(hasCategoryLine)`）
- `partner` → `purchase_documents.partner_id`。`settled` → `settlement_unit_id` が NULL／NOT NULL。`q` → 仕入番号・仕入先名・取引のメモの `ILIKE`（`%`・`_`・`\` をエスケープ）
- 取引ごと: `weight` は取引の重量ステータス（重量清算の区分の明細があるか・清算数量 NULL の重量清算の明細があるか）、`unpriced` は単価 0 の明細を持つ取引
- 明細ごと: 範囲に入った取引の**全明細**（他区分の明細も）。`weight` はその明細の重量ステータス（標準は not_applicable）、`unpriced` は単価 0 の明細
- 合計は SQL の集計で全ページ分: 取引ごとの `count` は取引数・`unconfirmedCount` は未確定の明細を持つ取引の数。明細ごとはどちらも明細の数。金額は両方とも「条件に入った明細のうち金額 NOT NULL」を税区分で足す（取引ごとは条件に入った取引の全明細）
- 品目の表示: 規格を使う区分（`item_categories.uses_specs`）で `specs.is_base = false` のときだけ規格名を渡す。単位は `units.name`。付帯は `purchase_line_auxiliaries` の名前・単位の写し

- [ ] **Step 1: 失敗するテストを書く**（`withRollback` と `src/testing/purchase-fixtures.ts`。仕入日は他のテストとぶつからない 2090 年代）

  - `区分の混ざった仕入は両方の区分に出て、明細ごとでは他区分の明細も出る。収穫・取消・期間外は出ない`（今の `listPurchases` の 1 つ目を移す。行の値: `details`・`partnerDetail`・`totalLines`・`deliveryDate`）
  - `明細ごとの行の値: 品目：規格・キャプション・単価未入力・外税/内税の金額・重量ステータス・算入`
  - `取引ごとと明細ごとで合計の金額が一致し、未確定は件数に入って金額に入らない`（重量清算の未確定 1 明細 + 確定の標準 1 明細の取引。取引ごと `{count:1, unconfirmedCount:1}`、明細ごと `{count:2, unconfirmedCount:1}`、`taxExcluded` は同じ）
  - `51 件で 2 ページになり、合計は 51 件分`（今の `1 ページ 50 件` を移す。`hasNext`・`summary.count === 51`）
  - `仕入先・算入・重量（取引ごとは取引、明細ごとは明細）・単価未入力で絞る`
  - `キーワードは仕入番号・仕入先名・メモの部分一致で、% と _ は文字として扱う`（メモ `100%_x` は `q="0%_"` で当たり、`q="%"` で他の取引に当たらない）
  - `listPurchaseSuppliers は仕入先だけを名前順に、停止も含めて返す`

- [ ] **Step 2: 失敗を確かめる** — `pnpm test:integration src/features/purchases/server/purchase-list.int.test.ts` → FAIL

- [ ] **Step 3: 実装する** — 取引の条件は 1 つの関数で組み、ページの行・合計・明細の読み出しで使い回す。明細・付帯はページに出る取引／明細の分だけ `inArray` で読む（今の `listPurchases` と同じ形）

- [ ] **Step 4: 通す** — 上のテストと `pnpm test:integration src/features/purchases` → PASS。`pnpm exec tsc --noEmit` で app 側の `listPurchases` の参照切れだけが残ることを確かめる（Task 3 で直す。コミット前に `src/app/(app)/purchases/[categoryId]/page.tsx` を新しい関数で最小に書き換え、型を通す）

- [ ] **Step 5: コミット**

  ```bash
  git add src/features/purchases src/app
  git commit -m "feat: 仕入一覧の読み出し（絞り込み・ページ送り・合計）"
  ```

### Task 3: 一覧の画面と E2E

**Files:**
- Modify: `src/app/(app)/purchases/[categoryId]/page.tsx`、`src/features/purchases/components/purchase-list.tsx`（書き直し）、`src/features/purchases/index.ts`
- Create: `src/features/purchases/components/purchase-list-filter.tsx`（client）
- Modify: `e2e/purchases.spec.ts`（一覧の検証を足す）

**Interfaces:**
- Consumes: Task 1・2 のすべて
- ページ: `requireUser` → 区分の確認（今のまま）→ `parseListFilter(await searchParams, todayJst(new Date()))` → `filter.view` で `listPurchaseDocuments` か `listPurchaseLines` → `listPurchaseSuppliers` と並べて読む → `<PurchaseList categoryId today filter suppliers page={ListPage} />`
- 詳細への鉛筆のリンクは今の一覧の URL の検索パラメータを持たない（`/purchases/{categoryId}/{documentId}`）。詳細から一覧へ戻るのはブラウザの戻る／詳細の既存の戻り先で、条件は URL に残る

画面（SPEC-003 §3 の 5・6 と設計 §4）:
- 上: タイトル行に [明細ごと | 取引ごと] の切り替え（リンク。条件は保ち page は 1）と [新規]
- 絞り込み欄（`Collapsible`、既定は閉じる）: 期間の開始・終了（`Input type="date"`）、当月・先月・先々月（押すとその期間で即適用）、仕入先（`NativeSelect`。先頭 `すべて`）、重量ステータス・算入ステータス（`NativeSelect`。先頭 `すべて`）、単価未入力（checkbox）、キーワード、[条件をクリア]（既定に戻して適用）・[条件を適用]（`router.push("?" + toListQuery({...入力, page: 1}))`）。閉じていても `isFiltered` なら何で絞っているかを短く出す
- 表: 明細ごとは 仕入日｜仕入先｜品目・規格（2 行目にキャプション）｜単価｜金額｜状態｜操作、取引ごとは 仕入番号｜仕入日｜納品日｜仕入先（2 行目 `partnerDetail`）｜詳細（`details` を 1 行目タイトル・2 行目小さく薄いキャプションで縦に）｜合計｜重量ステータス｜算入ステータス｜操作。重量ステータスと算入ステータスはバッジ（色は A5 のトークン）。`not_applicable` は `-`。見出しは固定（`sticky`）。行はホバーで背景
- 表の下: `summaryText(page.summary)`。0 件の表の中は `条件に合う仕入はありません`。ページ送りは [前のページ]・[次のページ]（条件を保つ）

- [ ] **Step 1: E2E を先に書く**（`e2e/purchases.spec.ts` の `seed`・`openNew`・`saveDocument` を使う）

  `test("一覧: 明細ごと⇄取引ごと・キーワードで絞る・合計・詳細から戻ると条件が残る", ...)`:
  - 同じ区分で標準の仕入を 2 つ保存（メモの片方に一意の語）
  - 一覧で 2 明細が見え、表の下に `2 件 / 外税` を含む
  - 絞り込みを開いてキーワードに一意の語 → [条件を適用] → URL に `q=` が入り 1 件、合計 `1 件 / `
  - [取引ごと] → 仕入番号の列が見え、URL に `view=documents` と `q=` の両方
  - 鉛筆 → 詳細 → `page.goBack()` → 同じ 1 件のまま
  - スクリーンショットを `SHOT_DIR` に（明細ごと・取引ごと）

- [ ] **Step 2: 画面を作る** — 上の Interfaces と画面の項のとおり。既存の 2 つの E2E（伝票 1）の一覧での確かめ方が変わるなら合わせて直す

- [ ] **Step 3: 確かめる**
  - `node scripts/verify.mjs` → すべて PASS
  - `pnpm test:e2e e2e/purchases.spec.ts`（preview に向ける。起動の仕方は今までの E2E と同じ）→ PASS
  - スクリーンショットを読んで、表の 2 行目・バッジ・合計・絞り込み欄の崩れがないことを見る

- [ ] **Step 4: コミット**

  ```bash
  git add src/app src/features/purchases e2e/purchases.spec.ts
  git commit -m "feat: 仕入一覧の画面（絞り込み・明細ごと⇄取引ごと・合計）と E2E"
  ```
