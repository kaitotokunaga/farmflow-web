// 責務: スマホの［＋仕入］の主な流れ（規格未定で下書き → 下書きの一覧 → 仕上げる → 仕入ができ一覧から消える / 全部そろえて仕入として保存）
import { expect, test, type Page } from "@playwright/test";

import { logIn, requireE2eUser } from "./log-in";

test.beforeAll(requireE2eUser);

const unique = (p: string) => `${p}-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
const DETAIL_URL = /\/purchases\/[0-9a-f-]{36}\/[0-9a-f-]{36}$/;
const SHOT_DIR = process.env.QUICK_SHOT_DIR ?? "test-results";
const PHONE = { width: 390, height: 844 };

/** 標準の区分（規格を使う。品目に「規格1」ができる）・品目・仕入先を作る。どれも E2E で始まる名前（後片付けが消す） */
async function seed(page: Page) {
  const category = unique("E2Eクイック区分");
  const item = unique("E2Eクイック品目");
  const partner = unique("E2Eクイック仕入先");

  await page.getByRole("link", { name: "区分", exact: true }).click();
  await expect(page).toHaveURL(/\/settings\/item-categories$/);
  await page.getByRole("button", { name: "新規" }).click();
  const cDialog = page.getByRole("dialog", { name: "区分を追加" });
  await cDialog.getByLabel("名称").fill(category);
  await cDialog.getByRole("button", { name: "保存" }).click();
  await expect(page).toHaveURL(/\/settings\/item-categories\/[0-9a-f-]{36}$/, { timeout: 30_000 });

  await page.getByRole("link", { name: "品目", exact: true }).click();
  await expect(page).toHaveURL(/\/settings\/items(\?|$)/);
  await page.getByRole("button", { name: "新規" }).click();
  const iDialog = page.getByRole("dialog", { name: "品目を追加" });
  await iDialog.getByLabel("名称").fill(item);
  await iDialog.getByLabel("区分").selectOption({ label: category });
  await iDialog.getByRole("button", { name: "保存" }).click();
  await expect(page).toHaveURL(/\/settings\/items\/[0-9a-f-]{36}/, { timeout: 30_000 });

  await page.getByRole("link", { name: "取引先", exact: true }).click();
  await expect(page).toHaveURL(/\/settings\/partners$/);
  await page.getByRole("button", { name: "新規" }).click();
  const pDialog = page.getByRole("dialog", { name: "取引先を追加" });
  await pDialog.getByLabel("名称").fill(partner);
  await pDialog.getByRole("button", { name: "保存" }).click();
  await expect(page).toHaveURL(/\/settings\/partners\/[0-9a-f-]{36}$/, { timeout: 30_000 });

  return { category, item, partner };
}

/** スマホの幅でヘッダの［＋仕入］からクイック仕入を開き、区分を選ぶ */
async function openQuick(page: Page, category: string) {
  await page.setViewportSize(PHONE);
  await page.goto("/");
  await page.getByRole("link", { name: "＋仕入" }).click();
  await expect(page).toHaveURL(/\/purchases\/quick$/);
  await page.getByLabel("区分").selectOption({ label: category });
  await expect(page).toHaveURL(/\/purchases\/quick\?category=[0-9a-f-]{36}$/);
}

test("規格未定で下書き → 下書きの一覧 → 仕上げる → 規格を選んで保存 → 一覧から消える", async ({ page }) => {
  test.setTimeout(180_000);
  await logIn(page);
  const { category, item, partner } = await seed(page);
  await openQuick(page, category);

  await page.getByLabel("仕入先").selectOption({ label: partner });
  await page.getByLabel("品目：規格").selectOption({ label: `${item} 規格未定` });
  await page.getByLabel(/^数量/).fill("3");
  // 規格が未定なので仕入にはできない
  await expect(page.getByRole("button", { name: "仕入として保存" })).toBeDisabled();
  await page.screenshot({ path: `${SHOT_DIR}/quick-purchase.png`, fullPage: true });

  await page.getByRole("button", { name: "下書きとして保存" }).click();
  await expect(page).toHaveURL(/\/purchases\/drafts$/, { timeout: 30_000 });
  const row = page.getByRole("listitem").filter({ hasText: partner });
  await expect(row).toContainText(category);
  await expect(row).toContainText(`${item} 規格未定`);
  await expect(row).toContainText("3");
  await page.screenshot({ path: `${SHOT_DIR}/purchase-drafts.png`, fullPage: true });

  // 仕上げる: 仕入の新規に中身が入っている
  await row.getByRole("link", { name: "仕上げる" }).click();
  await expect(page).toHaveURL(/\/purchases\/[0-9a-f-]{36}\/new\?draft=[0-9a-f-]{36}$/);
  const finishUrl = page.url();
  await expect(page.getByLabel("仕入先").locator("option:checked")).toHaveText(partner);
  const card = page.getByRole("group", { name: "明細 No.01" });
  await expect(card.getByLabel(/^数量/)).toHaveValue("3");
  await card.getByLabel("品目").selectOption({ label: `${item}：規格1` });
  await card.getByLabel("単価(円)").fill("100");

  await page.getByRole("button", { name: "保存", exact: true }).click();
  await page.getByRole("alertdialog", { name: "保存の確認" }).getByRole("button", { name: "保存する" }).click();
  await expect(page).toHaveURL(DETAIL_URL, { timeout: 30_000 });
  await expect(page.getByLabel("仕入番号")).toHaveValue(/^P-\d{6}-\d{3,}$/);

  await page.goto("/purchases/drafts");
  await expect(page.getByRole("listitem").filter({ hasText: partner })).toHaveCount(0);

  // 仕上げ済み・無い下書きを開くと一覧へ戻して止める（設計 §4.3）
  await page.goto(finishUrl);
  await expect(page).toHaveURL(/\/purchases\/drafts\?completed=1$/);
  await expect(page.getByText("この下書きはもう仕上げられています。")).toBeVisible();
  await page.goto("/purchases/drafts/00000000-0000-4000-8000-000000000000/quick");
  await expect(page).toHaveURL(/\/purchases\/drafts\?completed=1$/);
  await expect(page.getByText("この下書きはもう仕上げられています。")).toBeVisible();
});

test("［＋仕入］で全部そろえて仕入として保存 → 仕入の詳細が番号付きで開く", async ({ page }) => {
  test.setTimeout(180_000);
  await logIn(page);
  const { category, item, partner } = await seed(page);
  await openQuick(page, category);

  await page.getByLabel("仕入先").selectOption({ label: partner });
  await page.getByLabel("品目：規格").selectOption({ label: `${item}：規格1` });
  await page.getByLabel(/^数量/).fill("2");
  await page.getByLabel("単価(円)").fill("50");
  const save = page.getByRole("button", { name: "仕入として保存" });
  await expect(save).toBeEnabled();
  await save.click();
  await expect(page).toHaveURL(DETAIL_URL, { timeout: 30_000 });
  await expect(page.getByLabel("仕入番号")).toHaveValue(/^P-\d{6}-\d{3,}$/);
  await expect(page.getByRole("group", { name: "明細 No.01" }).getByLabel(/^数量/)).toHaveValue("2");
});
