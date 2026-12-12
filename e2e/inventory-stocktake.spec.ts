// 責務: 棚卸の主な流れ（カードから棚卸 → 確認 → カードの数量と最終棚卸日 → ログの棚卸を修正 → 削除、閾値を変えて状態が変わる）
import { expect, test, type Page } from "@playwright/test";

import { logIn, requireE2eUser } from "./log-in";

test.beforeAll(requireE2eUser);

const unique = (p: string) => `${p}-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
const card = (page: Page, title: string) => page.getByRole("region", { name: title, exact: true });
const logDialog = (page: Page) => page.getByRole("dialog", { name: "在庫変化ログ" });
const todaySlash = () =>
  new Date().toLocaleDateString("ja-JP", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit" });

/** 在庫を扱う区分（既定は在庫 ON・規格 ON）・品目・仕入先を作り、10kg 仕入れる。どれも E2E で始まる名前（後片付けが消す） */
async function seedStock(page: Page) {
  const category = unique("E2E棚卸区分");
  const item = unique("E2E棚卸品目");
  const partner = unique("E2E棚卸仕入先");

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

  await page.goto("/"); // 作った区分をサイドバーに出すため読み直す
  await page.getByRole("link", { name: category, exact: true }).click();
  await expect(page).toHaveURL(/\/purchases\/[0-9a-f-]{36}$/);
  await page.getByRole("link", { name: "新規" }).click();
  await page.getByLabel("仕入先").selectOption({ label: partner });
  const l1 = page.getByRole("group", { name: "明細 No.01" });
  await l1.getByLabel("品目").selectOption({ label: `${item}：規格1` });
  await l1.getByLabel(/^数量/).fill("10");
  await l1.getByLabel("単価(円)").fill("80");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await page.getByRole("alertdialog", { name: "保存の確認" }).getByRole("button", { name: "保存する" }).click();
  await expect(page).toHaveURL(/\/purchases\/[0-9a-f-]{36}\/[0-9a-f-]{36}$/, { timeout: 30_000 });
  return { item };
}

test("棚卸: カードから記録 → ログから修正 → 削除、閾値を変えて状態が変わる", async ({ page }) => {
  test.setTimeout(240_000);
  await logIn(page);
  const { item } = await seedStock(page);

  await page.getByRole("link", { name: "在庫", exact: true }).click();
  await expect(page).toHaveURL(/\/inventory$/);
  await expect(page.getByRole("link", { name: "まとめて棚卸" })).toHaveAttribute("href", "/inventory/stocktake");
  const itemCard = card(page, item);
  const quantity = itemCard.locator("p").first();
  await expect(quantity).toHaveText(/^10\.0kg$/);
  await expect(itemCard.getByText("棚卸なし")).toBeVisible();

  // 記録
  await itemCard.getByRole("button", { name: "棚卸をする" }).click();
  const dialog = page.getByRole("dialog", { name: "棚卸をする" });
  await dialog.getByLabel("規格", { exact: true }).selectOption({ label: "規格1" });
  await expect(dialog.getByText("現在数量（棚卸前）: 10.0kg")).toBeVisible();
  await expect(dialog.getByLabel("棚卸後数量(kg)")).toHaveValue("10");
  await expect(dialog.getByPlaceholder("理由や補足を入力")).toBeVisible();
  await dialog.getByLabel("棚卸後数量(kg)").fill("12.5");
  await dialog.getByRole("button", { name: "記録", exact: true }).click();
  const confirm = page.getByRole("alertdialog", { name: "棚卸の記録" });
  await expect(confirm).toContainText("棚卸前：10.0kg");
  await expect(confirm).toContainText("棚卸後：12.5kg");
  await confirm.getByRole("button", { name: "記録する" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(quantity).toHaveText(/^12\.5kg$/);
  await expect(itemCard.getByText(`最終棚卸 ${todaySlash()}`)).toBeVisible();

  // ログの棚卸の摘要から修正
  await itemCard.getByRole("link").first().click();
  const log = logDialog(page);
  await log.getByRole("button", { name: "棚卸（10.0→12.5）" }).click();
  const edit = page.getByRole("dialog", { name: "棚卸を修正" });
  await expect(edit.getByText("規格: 規格1")).toBeVisible(); // 仕入先で分けない区分は仕入先を出さない
  await expect(edit.getByText(/仕入先:/)).toHaveCount(0);
  await expect(edit.getByText("棚卸前数量: 10.0kg")).toBeVisible();
  await edit.getByLabel("棚卸後数量(kg)").fill("11");
  await edit.getByRole("button", { name: "更新", exact: true }).click();
  const update = page.getByRole("alertdialog", { name: "棚卸の更新" });
  await expect(update).toContainText("棚卸後：11.0kg");
  await update.getByRole("button", { name: "更新する" }).click();
  await expect(edit).toHaveCount(0);
  await expect(log.getByRole("button", { name: "棚卸（10.0→11.0）" })).toBeVisible();

  // 削除で棚卸前に戻る
  await log.getByRole("button", { name: "棚卸（10.0→11.0）" }).click();
  await edit.getByRole("button", { name: "削除" }).click();
  const del = page.getByRole("alertdialog", { name: "棚卸の削除" });
  await expect(del).toContainText("この棚卸の記録を削除します。");
  await del.getByRole("button", { name: "削除する" }).click(); // 約 3 秒は押せない
  await expect(edit).toHaveCount(0);
  await expect(log.getByRole("button", { name: /^棚卸（/ })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(log).toHaveCount(0);
  await expect(quantity).toHaveText(/^10\.0kg$/);

  // 閾値
  await expect(itemCard.getByText("適正")).toBeVisible();
  await itemCard.getByRole("button", { name: "閾値を変更" }).click();
  const threshold = page.getByRole("dialog", { name: "閾値を変更" });
  await expect(threshold.getByText("上限を超えると在庫過多、下限未満で在庫小として表示します。")).toBeVisible();
  await threshold.getByLabel("上限（過多の目安）(kg)").fill("20");
  await threshold.getByRole("button", { name: "保存" }).click();
  await expect(threshold.getByText("上限・下限を入力してください。")).toBeVisible();
  await threshold.getByLabel("下限（在庫小の目安）(kg)").fill("15");
  await threshold.getByRole("button", { name: "保存" }).click();
  await expect(threshold).toHaveCount(0);
  await expect(itemCard.getByText("在庫小")).toBeVisible();
});
