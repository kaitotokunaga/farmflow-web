// 責務: 在庫画面の主な流れ（メニューから開く → 品目単位のカード → 品目×規格 → 絞り込み → カードから変化ログ → 伝票へ、確定した収穫はログで 0 と「確定済み」、内訳の行から仕入先・規格で絞ったログ）
import { expect, test, type Page } from "@playwright/test";

import { logIn, requireE2eUser } from "./log-in";

test.beforeAll(requireE2eUser);

const unique = (p: string) => `${p}-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
const SHOT_DIR = process.env.INVENTORY_SHOT_DIR ?? "test-results";

/** 在庫を扱う区分（新しい区分の既定は在庫 ON・規格 ON）と品目を作る。harvest なら収穫・重量清算、split なら在庫を仕入先で分ける。どれも E2E で始まる名前（後片付けが消す） */
async function seed(page: Page, { harvest = false, split = false } = {}) {
  const category = unique("E2E在庫区分");
  const item = unique("E2E在庫品目");

  await page.getByRole("link", { name: "区分", exact: true }).click();
  await expect(page).toHaveURL(/\/settings\/item-categories$/);
  await page.getByRole("button", { name: "新規" }).click();
  const cDialog = page.getByRole("dialog", { name: "区分を追加" });
  await cDialog.getByLabel("名称").fill(category);
  await cDialog.getByRole("button", { name: "保存" }).click();
  await expect(page).toHaveURL(/\/settings\/item-categories\/[0-9a-f-]{36}$/, { timeout: 30_000 });
  await expect(page.getByRole("checkbox", { name: "在庫管理を利用する" })).toBeChecked();
  if (harvest || split) {
    if (harvest) {
      await page.getByRole("checkbox", { name: "自組織で収穫・生産を行う" }).check();
      await page.getByLabel("金額計算方式").selectOption({ label: "重量清算" });
    }
    if (split) await page.getByRole("checkbox", { name: "在庫を仕入先で分ける" }).check();
    await page.getByRole("button", { name: "保存", exact: true }).click();
    await expect(page.getByText("区分を保存しました。").first()).toBeVisible();
  }

  await page.getByRole("link", { name: "品目", exact: true }).click();
  await expect(page).toHaveURL(/\/settings\/items(\?|$)/);
  await page.getByRole("button", { name: "新規" }).click();
  const iDialog = page.getByRole("dialog", { name: "品目を追加" });
  await iDialog.getByLabel("名称").fill(item);
  await iDialog.getByLabel("区分").selectOption({ label: category });
  await iDialog.getByRole("button", { name: "保存" }).click();
  await expect(page).toHaveURL(/\/settings\/items\/[0-9a-f-]{36}/, { timeout: 30_000 });

  return { category, item };
}

async function seedPartner(page: Page) {
  const partner = unique("E2E在庫仕入先");
  await page.locator(`a[href="/settings/partners"]`).click();
  await expect(page).toHaveURL(/\/settings\/partners$/);
  await page.getByRole("button", { name: "新規" }).click();
  const pDialog = page.getByRole("dialog", { name: "取引先を追加" });
  await pDialog.getByLabel("名称").fill(partner);
  await pDialog.getByRole("button", { name: "保存" }).click();
  await expect(page).toHaveURL(/\/settings\/partners\/[0-9a-f-]{36}$/, { timeout: 30_000 });
  return partner;
}

const line = (page: Page, n: number) => page.getByRole("group", { name: `明細 No.${String(n).padStart(2, "0")}` });
const card = (page: Page, title: string) => page.getByRole("region", { name: title, exact: true });
const logDialog = (page: Page) => page.getByRole("dialog", { name: "在庫変化ログ" });

test("在庫: 開く → 品目単位のカード → 品目×規格に切り替え → 絞り込み → カードからログ → 伝票へ", async ({ page }) => {
  test.setTimeout(240_000);
  await logIn(page);
  const { category, item } = await seed(page);
  const partner = await seedPartner(page);

  // 仕入を 1 件（10）
  await page.goto("/"); // 作った区分をサイドバーに出すため読み直す
  await page.getByRole("link", { name: category, exact: true }).click();
  await expect(page).toHaveURL(/\/purchases\/[0-9a-f-]{36}$/);
  await page.getByRole("link", { name: "新規" }).click();
  // 一覧の行のリンクも「仕入先」を名に含むので、新規の画面に移ってから選ぶ
  await expect(page).toHaveURL(/\/new$/);
  await page.getByLabel("仕入先").selectOption({ label: partner });
  await line(page, 1)
    .getByLabel("品目")
    .selectOption({ label: `${item}：規格1` });
  await line(page, 1).getByLabel(/^数量/).fill("10");
  await line(page, 1).getByLabel("単価(円)").fill("80");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await page.getByRole("alertdialog", { name: "保存の確認" }).getByRole("button", { name: "保存する" }).click();
  await expect(page).toHaveURL(/\/purchases\/[0-9a-f-]{36}\/[0-9a-f-]{36}$/, { timeout: 30_000 });
  const documentNumber = await page.getByLabel("仕入番号").inputValue();
  const detailUrl = page.url();

  // メニュー「在庫」（販売の下）で素の /inventory
  await page.getByRole("link", { name: "在庫", exact: true }).click();
  await expect(page).toHaveURL(/\/inventory$/);
  const itemCard = card(page, item);
  await expect(itemCard.locator("p").first()).toHaveText(/^10\.0kg$/); // カードの数量行（小数 1 桁）
  await expect(itemCard.getByText("適正")).toBeVisible();
  // 品目単位の内訳は規格（仕入先で分けない区分）
  await expect(itemCard.getByRole("list", { name: `${item} の内訳` })).toContainText("規格1");

  // 品目×規格
  await page.getByRole("link", { name: "品目×規格" }).click();
  await expect(page).toHaveURL(/[?&]mode=spec/);
  await expect(card(page, `${item}　規格1`)).toBeVisible();

  // 絞り込み（区分を選ぶまで品目は選べない）→ 適用でそのカードだけ
  await page.getByRole("button", { name: "絞り込み" }).click();
  await expect(page.getByLabel("品目", { exact: true })).toBeDisabled();
  await page.getByLabel("区分", { exact: true }).selectOption({ label: category });
  await page.getByLabel("品目", { exact: true }).selectOption({ label: item });
  await expect(page.getByLabel("規格", { exact: true })).toBeEnabled();
  await page.getByRole("button", { name: "適用", exact: true }).click();
  await expect(page).toHaveURL(/[?&]category=.*[?&]item=/);
  await expect(page.getByText("2 件の条件を適用中")).toBeVisible();
  const specCard = card(page, `${item}　規格1`);
  await expect(specCard).toBeVisible();
  await page.screenshot({ path: `${SHOT_DIR}/inventory-1280.png`, fullPage: true });

  // カードからログ。仕入の行の摘要から仕入の詳細へ
  await specCard.getByRole("link").first().click();
  const dialog = logDialog(page);
  await expect(dialog).toBeVisible();
  await expect(page).toHaveURL(/[?&]log=1/);
  const row = dialog.locator("tbody tr").filter({ hasText: documentNumber });
  await expect(row).toContainText("仕入");
  await expect(row.locator("td").nth(2)).toHaveText("—"); // 仕入先で分けない区分は仕入先を出さない
  await expect(row.locator("td").nth(3)).toHaveText("—"); // 得意先は販売だけ
  await expect(row.locator("td").nth(7)).toHaveText("—"); // メモが空なら —
  await expect(row.locator("td").nth(5)).toHaveText(/^\+10\D*$/);
  await dialog.evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished))); // 開く動きが終わってから撮る
  await page.screenshot({ path: `${SHOT_DIR}/inventory-log-1280.png` });

  // 種別で絞ると仕入の行は消える
  await dialog.getByRole("link", { name: "販売", exact: true }).click();
  await expect(page).toHaveURL(/[?&]logKind=sales/);
  await expect(dialog.getByText("条件に合う動きはありません")).toBeVisible();
  await dialog.getByRole("link", { name: "すべて", exact: true }).click();
  await expect(row).toBeVisible();

  // 閉じると log* が消え、条件は残る
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(page).not.toHaveURL(/[?&]log=/);
  await expect(page).toHaveURL(/[?&]item=/);

  // スマホ幅
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: `${SHOT_DIR}/inventory-390.png`, fullPage: true });
  await specCard.getByRole("link").first().click();
  await expect(row).toBeVisible();
  await dialog.evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished))); // 開く動きが終わってから撮る
  await page.screenshot({ path: `${SHOT_DIR}/inventory-log-390.png` });
  await page.setViewportSize({ width: 1280, height: 720 });

  await row.getByRole("link", { name: documentNumber }).click();
  await expect(page).toHaveURL(detailUrl);
  await expect(page.getByLabel("仕入番号")).toHaveValue(documentNumber);
});

test("在庫: 確定した収穫はログで 0 と「確定済み」", async ({ page }) => {
  test.setTimeout(180_000);
  await logIn(page);
  const { category, item } = await seed(page, { harvest: true });

  // 重量清算の収穫を保存して確定する（確定は保存済みの値で行う）
  await page.goto("/harvests/new");
  const l1 = line(page, 1);
  await l1.getByLabel("区分", { exact: true }).selectOption({ label: category });
  await l1.getByLabel("品目", { exact: true }).selectOption({ label: `${item}：規格1` });
  await l1.getByLabel(/^数量/).fill("120");
  await l1.getByLabel(/^原価単価/).fill("0");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await page.getByRole("alertdialog", { name: "保存の確認" }).getByRole("button", { name: "保存する" }).click();
  await expect(page).toHaveURL(/\/harvests\/[0-9a-f-]{36}(\?.*)?$/, { timeout: 30_000 });
  const documentNumber = await page.getByLabel("収穫番号").inputValue();
  await l1.getByRole("button", { name: "確定", exact: true }).click();
  await expect(l1).toContainText("確定済み");

  await page.getByRole("link", { name: "在庫", exact: true }).click();
  await expect(page).toHaveURL(/\/inventory$/);
  await card(page, item).getByRole("link").first().click();
  const row = logDialog(page).locator("tbody tr").filter({ hasText: documentNumber });
  await expect(row).toContainText("収穫");
  await expect(row).toContainText("確定済み");
  await expect(row.locator("td").nth(5)).toHaveText(/^0\D*$/);
});

test("在庫: 品目単位の内訳の行から、その仕入先・規格で絞ったログが開く", async ({ page }) => {
  test.setTimeout(180_000);
  await logIn(page);
  const { category, item } = await seed(page, { split: true });
  const partner = await seedPartner(page);

  await page.goto("/");
  await page.getByRole("link", { name: category, exact: true }).click();
  await expect(page).toHaveURL(/\/purchases\/[0-9a-f-]{36}$/);
  await page.getByRole("link", { name: "新規" }).click();
  // 一覧の行のリンクも「仕入先」を名に含むので、新規の画面に移ってから選ぶ
  await expect(page).toHaveURL(/\/new$/);
  await page.getByLabel("仕入先").selectOption({ label: partner });
  await line(page, 1)
    .getByLabel("品目")
    .selectOption({ label: `${item}：規格1` });
  await line(page, 1).getByLabel(/^数量/).fill("10");
  await line(page, 1).getByLabel("単価(円)").fill("80");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await page.getByRole("alertdialog", { name: "保存の確認" }).getByRole("button", { name: "保存する" }).click();
  await expect(page).toHaveURL(/\/purchases\/[0-9a-f-]{36}\/[0-9a-f-]{36}$/, { timeout: 30_000 });
  const documentNumber = await page.getByLabel("仕入番号").inputValue();

  await page.getByRole("link", { name: "在庫", exact: true }).click();
  await expect(page).toHaveURL(/\/inventory$/);
  const breakdown = card(page, item).getByRole("list", { name: `${item} の内訳` });
  await breakdown.getByRole("link", { name: new RegExp(`^${partner}：規格1`) }).click();
  await expect(page).toHaveURL(/[?&]log=1/);
  await expect(page).toHaveURL(/[?&]logSupplier=[0-9a-f-]{36}/);
  await expect(page).toHaveURL(/[?&]logSpec=[0-9a-f-]{36}/);
  const dialog = logDialog(page);
  await expect(dialog.locator("tbody tr").filter({ hasText: documentNumber })).toContainText(partner);
  await expect(dialog.getByRole("meter", { name: `${item} 全体に対する割合` })).toHaveAttribute("aria-valuenow", "100");
});
