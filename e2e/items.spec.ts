// 責務: 設定 › 品目の主な流れ（区分の絞り込み → 作る → 規格のカード → 閾値の誤り → 規格を使わない区分 → 停止と再開）
import { expect, test, type Page } from "@playwright/test";

import { logIn, requireE2eUser } from "./log-in";

test.beforeAll(requireE2eUser);

const unique = (p: string) => `${p}-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
const SCREENSHOT = process.env.ITEM_DETAIL_SHOT ?? "test-results/item-detail.png";
const DETAIL_URL = /\/settings\/items\/[0-9a-f-]{36}/;

async function createCategory(page: Page, name: string) {
  await page.getByRole("link", { name: "区分", exact: true }).click();
  await page.getByRole("button", { name: "新規" }).click();
  const dialog = page.getByRole("dialog", { name: "区分を追加" });
  await dialog.getByLabel("名称").fill(name);
  await dialog.getByRole("button", { name: "保存" }).click();
  await expect(page).toHaveURL(/\/settings\/item-categories\/[0-9a-f-]{36}$/, { timeout: 30_000 });
}

async function createItem(page: Page, name: string, category?: string) {
  await page.getByRole("button", { name: "新規" }).click();
  const dialog = page.getByRole("dialog", { name: "品目を追加" });
  await dialog.getByLabel("名称").fill(name);
  if (category) await dialog.getByLabel("区分").selectOption({ label: category });
  await dialog.getByRole("button", { name: "保存" }).click();
  await expect(page).toHaveURL(DETAIL_URL, { timeout: 30_000 });
}

test("区分で絞り込む → 作る → 規格のカード → 閾値の誤り → 停止と再開", async ({ page }) => {
  test.setTimeout(120_000);
  await logIn(page);
  const category = unique("E2E区分");
  await createCategory(page, category);
  await page.getByRole("link", { name: "品目", exact: true }).click();
  await expect(page).toHaveURL(/\/settings\/items$/);

  const filter = page.getByRole("combobox", { name: "区分で絞り込み" });
  await expect(filter).toBeVisible();
  const firstValue = await filter.locator("option").first().getAttribute("value");
  await expect(filter).toHaveValue(firstValue!);
  await filter.selectOption({ label: category });
  await expect(page).toHaveURL(/\?category=/);

  const name = unique("E2E品目");
  await createItem(page, name);
  await expect(page.getByRole("combobox", { name: "区分で絞り込み" }).locator("option:checked")).toHaveText(category);
  await expect(page.getByRole("link", { name })).toBeVisible();

  // 規格を使う・在庫を扱う区分: 「規格1」のカードと在庫閾値
  const card1 = page.getByRole("group", { name: "規格カード 1" });
  await expect(card1.getByLabel("規格名")).toHaveValue("規格1");
  await expect(page.getByRole("region", { name: "在庫閾値" })).toBeVisible();

  await page.getByRole("button", { name: "規格を追加" }).click();
  const card2 = page.getByRole("group", { name: "規格カード 2" });
  await expect(card2.getByLabel("規格名")).toHaveValue("新しい規格");
  await card2.getByLabel("規格名").fill("E2E規格B");
  await card2.getByLabel("規定販売単価").fill("120");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.getByText("品目・規格を保存しました。").first()).toBeVisible();
  await expect(page.getByRole("button", { name: /のカードを消す$/ })).toHaveCount(0);
  await page.screenshot({ path: SCREENSHOT, fullPage: true });

  // 閾値の上限だけ
  await page.getByRole("region", { name: "在庫閾値" }).getByLabel("上限").fill("10");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.getByText("上限と下限を両方入力してください。")).toBeVisible();

  // 区分のコンボを切り替えると一覧が変わる
  const other = await filter
    .locator("option")
    .evaluateAll((os, cur) => (os as HTMLOptionElement[]).find((o) => o.textContent !== cur)?.value ?? "", category);
  await filter.selectOption(other);
  await expect(page).toHaveURL(/\/settings\/items\?category=/);
  await expect(page.getByRole("link", { name })).toHaveCount(0);
  await filter.selectOption({ label: category });
  await page.getByRole("link", { name }).click();

  // 停止して再開
  await page.getByRole("button", { name: "利用を停止する" }).click();
  const stop = page.getByRole("alertdialog", { name: "利用停止" });
  await expect(stop.getByRole("button", { name: "停止する" })).toBeEnabled({ timeout: 5000 });
  await stop.getByRole("button", { name: "停止する" }).click();
  await expect(page.getByText("利用停止中")).toBeVisible();
  await page.getByRole("button", { name: "利用を再開する" }).click();
  await expect(page.getByRole("button", { name: "利用を停止する" })).toBeVisible();
});

test("規格を使わない区分（諸経費）の品目は単価だけ", async ({ page }) => {
  test.setTimeout(90_000);
  await logIn(page);
  await page.getByRole("link", { name: "品目", exact: true }).click();
  const name = unique("E2E品目");
  await createItem(page, name, "諸経費");
  await expect(page.getByRole("region", { name: "単価" }).getByLabel("規定仕入単価")).toBeVisible();
  await expect(page.getByRole("region", { name: "規格", exact: true })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "在庫閾値" })).toHaveCount(0);
});
