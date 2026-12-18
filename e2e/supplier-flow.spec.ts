// 責務: 仕入先ごとの流れ（仕入一覧の未確定の行から開く → 左に仕入・右に販売と合計 → 総重量・付帯数量の一部と紐づけを振り分け → その行で清算重量・単価を入れて確定 → 詳細と一致）
import { expect, test, type Page } from "@playwright/test";
import postgres from "postgres";

import { logIn, requireE2eUser } from "./log-in";

test.beforeAll(requireE2eUser);

const unique = (p: string) => `${p}-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
const SHOT_DIR = process.env.PURCHASE_SHOT_DIR ?? "test-results";

/** 重量清算・在庫を仕入先で分ける区分と、品目・仕入先・得意先。どれも E2E で始まる名前（後片付けが消す） */
async function seed(page: Page) {
  const category = unique("E2E流れ区分");
  const item = unique("E2E流れ品目");
  const partner = unique("E2E流れ仕入先");
  const customer = unique("E2E流れ得意先");

  await page.getByRole("link", { name: "区分", exact: true }).click();
  await expect(page).toHaveURL(/\/settings\/item-categories$/);
  await page.getByRole("button", { name: "新規" }).click();
  const cDialog = page.getByRole("dialog", { name: "区分を追加" });
  await cDialog.getByLabel("名称").fill(category);
  await cDialog.getByRole("button", { name: "保存" }).click();
  await expect(page).toHaveURL(/\/settings\/item-categories\/[0-9a-f-]{36}$/, { timeout: 30_000 });
  await page.getByLabel("金額計算方式").selectOption({ label: "重量清算" });
  await page.getByRole("checkbox", { name: "在庫管理を利用する" }).check();
  await page.getByRole("checkbox", { name: "在庫を仕入先で分ける" }).check();
  // 付帯数量（「新しい付帯」・kg）を 1 つ
  await page.getByRole("checkbox", { name: "付帯数量を利用する" }).check();
  const aux = page.getByRole("region", { name: "付帯数量区分" });
  await aux.getByRole("button", { name: "追加" }).click();
  await aux.getByLabel("単位").selectOption({ label: "kg" });
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.getByText("区分を保存しました。").first()).toBeVisible();

  await page.getByRole("link", { name: "品目", exact: true }).click();
  await expect(page).toHaveURL(/\/settings\/items(\?|$)/);
  await page.getByRole("button", { name: "新規" }).click();
  const iDialog = page.getByRole("dialog", { name: "品目を追加" });
  await iDialog.getByLabel("名称").fill(item);
  await iDialog.getByLabel("区分").selectOption({ label: category });
  await iDialog.getByRole("button", { name: "保存" }).click();
  await expect(page).toHaveURL(/\/settings\/items\/[0-9a-f-]{36}/, { timeout: 30_000 });

  for (const name of [partner, customer]) {
    await page.locator(`a[href="/settings/partners"]`).click();
    await expect(page).toHaveURL(/\/settings\/partners$/);
    await page.getByRole("button", { name: "新規" }).click();
    const pDialog = page.getByRole("dialog", { name: "取引先を追加" });
    await pDialog.getByLabel("名称").fill(name);
    await pDialog.getByRole("button", { name: "保存" }).click();
    await expect(page).toHaveURL(/\/settings\/partners\/[0-9a-f-]{36}$/, { timeout: 30_000 });
  }
  return { category, item, partner, customer };
}

/** 販売は SQL で入れ、仕入の明細に 30kg 紐づける（後片付けが E2E の得意先・品目の販売を消す） */
async function insertSale(o: { item: string; partner: string; customer: string; date: string; purchase: string }) {
  const url = process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE!;
  // 後片付けと同じく、手元の旧データ（postgres）でない DB にだけ書く
  const { hostname, pathname } = new URL(url);
  if (!["localhost", "127.0.0.1"].includes(hostname) || pathname === "/postgres")
    throw new Error("手元の開発用 DB ではない");
  const sql = postgres(url, { max: 1 });
  try {
    await sql`with d as (
        insert into sales_documents (document_number, sales_date, customer_id, rounding_method)
        values (${unique("E2E-S")}, ${o.date}, (select id from partners where name = ${o.customer}), 'floor') returning id),
      l as (insert into sales_lines (document_id, line_no, spec_id, source_partner_id, quantity, unit_price, unit_price_tax_mode, tax_category_id, line_amount)
      select d.id, 1, s.id, (select id from partners where name = ${o.partner}), 30, 120, 'exclusive', c.default_tax_category_id, 3600
      from d, specs s join items i on i.id = s.item_id join item_categories c on c.id = i.category_id
      where i.name = ${o.item} limit 1 returning id)
      insert into sales_line_allocations (sales_line_id, purchase_line_id, quantity, sort_order)
      select l.id, pl.id, 30, 0 from l, purchase_lines pl join purchase_documents pd on pd.id = pl.document_id
      where pd.document_number = ${o.purchase}`;
  } finally {
    await sql.end();
  }
}

const line = (page: Page, n: number) => page.getByRole("group", { name: `明細 No.${String(n).padStart(2, "0")}` });

test("仕入先ごとの流れ: 一覧の未確定から開く → 左に仕入・右に販売 → その行で確定 → 詳細と同じ", async ({ page }) => {
  test.setTimeout(240_000);
  await logIn(page);
  const { category, item, partner, customer } = await seed(page);

  // 清算重量が未確定の仕入を先月に 1 件（一覧のリンクが当月でなく仕入日の月で開くことを見る）
  await page.goto("/");
  await page.getByRole("link", { name: category, exact: true }).click();
  await expect(page).toHaveURL(/\/purchases\/[0-9a-f-]{36}$/);
  const listUrl = page.url();
  await page.getByRole("link", { name: "新規" }).click();
  // 一覧の行のリンクも「仕入先」を名に含むので、新規の画面に移ってから選ぶ
  await expect(page).toHaveURL(/\/new$/);
  await page.getByLabel("仕入先").selectOption({ label: partner });
  await line(page, 1)
    .getByLabel("品目")
    .selectOption({ label: `${item}：規格1` });
  await line(page, 1)
    .getByLabel(/^総重量/)
    .fill("50");
  await line(page, 1).getByLabel("単価(円)").fill("10");
  await line(page, 1).getByLabel("新しい付帯(kg)").fill("10");
  const [y, m] = (await page.getByLabel("仕入日").inputValue()).split("-").map(Number);
  const prevFrom = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 10);
  const prevTo = new Date(Date.UTC(y, m - 1, 0)).toISOString().slice(0, 10);
  const purchaseDate = `${prevFrom.slice(0, 8)}15`;
  await page.getByLabel("仕入日").fill(purchaseDate);
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await page.getByRole("alertdialog", { name: "保存の確認" }).getByRole("button", { name: "保存する" }).click();
  await expect(page).toHaveURL(/\/purchases\/[0-9a-f-]{36}\/[0-9a-f-]{36}$/, { timeout: 30_000 });
  const detailUrl = page.url();
  const documentNumber = await page.getByLabel("仕入番号").inputValue();
  await insertSale({ item, partner, customer, date: purchaseDate, purchase: documentNumber });

  const purchases = page.getByRole("region", { name: "仕入", exact: true });
  const sales = page.getByRole("region", { name: "販売", exact: true });
  const row = purchases.locator("tbody tr").filter({ hasText: documentNumber });

  await test.step("仕入一覧（明細ごと）の未確定の行のリンクから開くと、その仕入先・品目・仕入日の月で絞り込まれている", async () => {
    await page.goto(`${listUrl}?from=${prevFrom}&to=${prevTo}`);
    await page.getByRole("link", { name: `${documentNumber} を仕入先ごとの流れで開く` }).click();
    await expect(page).toHaveURL(/\/purchases\/flow\?partner=[0-9a-f-]{36}&item=[0-9a-f-]{36}/);
    await expect(page.getByLabel("仕入先").locator("option:checked")).toHaveText(partner);
    await expect(page).toHaveURL(new RegExp(`from=${prevFrom}&to=${prevTo}$`));
    await expect(page.getByLabel("品目").locator("option:checked")).toHaveText(item);
    await expect(row).toContainText("未確定");
  });

  await test.step("仕入先と品目を選ぶ → 左に仕入（未確定の行は「未確定」）、右に販売と合計が出る", async () => {
    // 選ばないと案内だけ
    await page.goto("/purchases/flow");
    await expect(page.getByText("仕入先と品目を選んでください")).toBeVisible();
    await page.getByLabel("仕入先").selectOption({ label: partner });
    await page.getByLabel("品目").selectOption({ label: item });
    // 仕入は先月なので、期間の［先月］で今の選択のまま表示する
    await page.getByRole("button", { name: "先月" }).click();
    await expect(page).toHaveURL(new RegExp(`partner=.*&item=.*&from=${prevFrom}`));

    await expect(row).toContainText(purchaseDate.replaceAll("-", "/"));
    await expect(row).toContainText("未確定");
    await expect(purchases.getByRole("status", { name: "仕入の合計" })).toContainText("未確定 1 件");
    const saleRow = sales.locator("tbody tr").filter({ hasText: customer });
    await expect(saleRow).toContainText("30");
    await expect(saleRow).toContainText("120");
    await expect(sales.getByRole("status", { name: "販売の合計" })).toContainText("数量 30");

    await page.screenshot({ path: `${SHOT_DIR}/supplier-flow-1280.png`, fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: `${SHOT_DIR}/supplier-flow-390.png`, fullPage: true });
    // 横にはみ出さない（表の横スクロールは表の枠の中）
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await page.setViewportSize({ width: 1280, height: 720 });
  });

  await test.step("未確定の行で［振り分け］→ 総重量 20・清算重量 19・単価 10・付帯 4・紐づけを新しい明細へ → 元の行は 30 で未確定、その下に 20 の清算重量の入った行。合計の総重量は 50 のまま", async () => {
    await row.getByRole("button", { name: "振り分け" }).click();
    const form = purchases.locator("tbody tr").filter({ has: page.getByLabel("振り分ける総重量") });
    // 全部は振り分けられない
    await form.getByLabel("振り分ける総重量").fill("50");
    await form.getByLabel("振り分けの清算重量").fill("19");
    await form.getByLabel("振り分けの単価").fill("10");
    // 付帯は元（10）より多くは分けられない
    await purchases.getByLabel("振り分ける新しい付帯(kg)").fill("11");
    const allocation = purchases.getByLabel(/^販売 .* 30kg の紐づけ$/);
    await expect(allocation.locator("option:checked")).toHaveText("元に残す");
    await allocation.selectOption({ label: "新しい明細へ移す" });
    await form.getByRole("button", { name: "保存" }).click();
    await expect(form).toContainText("元の総重量より小さい値を入れてください。");
    await expect(purchases).toContainText("元の付帯数量より小さい値を入れてください。");
    await purchases.getByLabel("振り分ける新しい付帯(kg)").fill("4");
    await page.screenshot({ path: `${SHOT_DIR}/supplier-flow-split.png`, fullPage: true });
    await form.getByLabel("振り分ける総重量").fill("20");
    await form.getByRole("button", { name: "保存" }).click();
    await expect(row).toHaveCount(2, { timeout: 30_000 });
    await expect(row.first()).toContainText("30");
    await expect(row.first()).toContainText("未確定");
    await expect(row.nth(1)).toContainText("20");
    await expect(row.nth(1)).toContainText("190");
    // 紐づけは新しい明細へ移った
    await expect(row.first().getByRole("button", { name: "30kg" })).toHaveCount(0);
    await expect(row.nth(1).getByRole("button", { name: "30kg" })).toBeVisible();
    await expect(purchases.getByRole("status", { name: "仕入の合計" })).toContainText("総重量 50");
    await expect(purchases.getByRole("status", { name: "仕入の合計" })).toContainText("未確定 1 件");
  });

  await test.step("未確定の行で［入力］→ 清算重量・単価 → ［保存］→ 行が確定し金額が出る。仕入の詳細を開くと同じ清算重量・金額", async () => {
    const first = row.first();
    await first.getByRole("button", { name: "入力" }).click();
    await first.getByLabel("清算重量").fill("40");
    await first.getByLabel("単価").fill("12");
    await first.getByRole("button", { name: "保存" }).click();
    await expect(first.getByRole("button", { name: "入力" })).toBeVisible({ timeout: 30_000 });
    await expect(first).not.toContainText("未確定");
    await expect(first).toContainText("480");
    // 清算重量が入ると［確定］が出る（確定と取り消しは sales.spec で見る）
    await expect(first.getByRole("button", { name: "確定", exact: true })).toBeVisible();
    await expect(purchases.getByRole("status", { name: "仕入の合計" })).toContainText("未確定 0 件");

    await page.goto(detailUrl);
    await expect(line(page, 1).getByLabel(/^清算重量/)).toHaveValue("40");
    await expect(line(page, 1).getByLabel("単価(円)")).toHaveValue("12");
    await expect(line(page, 2).getByLabel(/^総重量/)).toHaveValue("20");
    await expect(line(page, 2).getByLabel(/^清算重量/)).toHaveValue("19");
    await expect(line(page, 1).getByLabel("新しい付帯(kg)")).toHaveValue("6");
    await expect(line(page, 2).getByLabel("新しい付帯(kg)")).toHaveValue("4");
    await expect(page.getByRole("region", { name: "合計" })).toContainText("外税 670 円");
  });
});
