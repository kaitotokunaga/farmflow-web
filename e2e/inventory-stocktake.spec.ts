// 責務: 棚卸の主な流れ（カードから棚卸 → 確認 → カードの数量と最終棚卸日 → ログの棚卸を修正 → 削除、閾値を変えて状態が変わる）
import { expect, test, type Page } from "@playwright/test";

import { logIn, requireE2eUser } from "./log-in";

test.beforeAll(requireE2eUser);

const unique = (p: string) => `${p}-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
const card = (page: Page, title: string) => page.getByRole("region", { name: title, exact: true });
const logDialog = (page: Page) => page.getByRole("dialog", { name: "在庫変化ログ" });
const todaySlash = () =>
  new Date().toLocaleDateString("ja-JP", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit" });

/** 在庫を扱う区分（既定は在庫 ON・規格 ON）・品目・仕入先を作り、規格ごとに 10kg 仕入れる。どれも E2E で始まる名前（後片付けが消す） */
async function seedStock(page: Page, extraSpecs: string[] = []) {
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
  if (extraSpecs.length > 0) {
    for (const [i, spec] of extraSpecs.entries()) {
      await page.getByRole("button", { name: "規格を追加" }).click();
      await page
        .getByRole("group", { name: `規格カード ${i + 2}` })
        .getByLabel("規格名")
        .fill(spec);
    }
    await page.getByRole("button", { name: "保存", exact: true }).click();
    await expect(page.getByText("品目・規格を保存しました。").first()).toBeVisible();
  }

  await page.locator(`a[href="/settings/partners"]`).click();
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
  // 一覧の行のリンクも「仕入先」を名に含むので、新規の画面に移ってから選ぶ
  await expect(page).toHaveURL(/\/new$/);
  await page.getByLabel("仕入先").selectOption({ label: partner });
  for (const [i, spec] of ["規格1", ...extraSpecs].entries()) {
    if (i > 0) await page.getByRole("button", { name: "明細を追加" }).click();
    const line = page.getByRole("group", { name: `明細 No.${String(i + 1).padStart(2, "0")}` });
    await line.getByLabel("品目").selectOption({ label: `${item}：${spec}` });
    await line.getByLabel(/^数量/).fill("10");
    await line.getByLabel("単価(円)").fill("80");
  }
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

const bulkRow = (page: Page, item: string, label: string) =>
  page.getByRole("group", { name: `${item} ${label}`, exact: true });

/** 別の画面で 規格1 を棚卸する（入力中の画面から見ると棚卸前が変わる） */
async function recordElsewhere(page: Page, item: string, after: string) {
  const other = await page.context().newPage();
  await other.goto(`/inventory/stocktake?q=${encodeURIComponent(item)}`);
  await bulkRow(other, item, "規格1").getByLabel("棚卸後数量(kg)").fill(after);
  await other.getByRole("button", { name: "確認する" }).click();
  await other.getByRole("alertdialog", { name: "棚卸の記録" }).getByRole("button", { name: "記録する" }).click();
  await expect(other).toHaveURL(/\/inventory$/, { timeout: 30_000 });
  await other.close();
}

test("まとめて棚卸: 2 行を入れて記録し、空の行は記録しない", async ({ page }) => {
  test.setTimeout(240_000);
  await logIn(page);
  const { item } = await seedStock(page, ["E2E規格A", "E2E規格B"]);

  await page.goto(`/inventory/stocktake?q=${encodeURIComponent(item)}`);
  const row1 = bulkRow(page, item, "規格1");
  await expect(row1.getByText("現在 10.0kg")).toBeVisible();
  await expect(row1.getByText("棚卸なし")).toBeVisible();
  await expect(bulkRow(page, item, "E2E規格B")).toBeVisible();
  await row1.getByLabel("棚卸後数量(kg)").fill("9");
  await bulkRow(page, item, "E2E規格A").getByLabel("棚卸後数量(kg)").fill("4");

  // 入力の間に別の画面が 規格1 を 8 に棚卸する → 食い違いで何も記録せず、その行に印、入力は残る
  await recordElsewhere(page, item, "8");

  await page.getByRole("button", { name: "確認する" }).click();
  const confirm = page.getByRole("alertdialog", { name: "棚卸の記録" });
  await expect(confirm.getByRole("listitem")).toHaveCount(2);
  await expect(confirm).toContainText("規格1 10.0kg → 9.0kg");
  await expect(confirm).toContainText("E2E規格A 10.0kg → 4.0kg");
  await confirm.getByRole("button", { name: "記録する" }).click();
  await expect(row1.getByText("在庫が変わりました。棚卸前の数量を確かめて、もう一度記録してください。")).toBeVisible();
  await expect(row1.getByText("現在 8.0kg")).toBeVisible();
  await expect(row1.getByLabel("棚卸後数量(kg)")).toHaveValue("9");

  // 絞り込みで隠れた行の入力も残る。隠れた行が食い違えば、ページの上にその行の名前が出て、読み直した棚卸前で記録できる
  await page.getByLabel("キーワード").fill("E2E規格A");
  await page.getByRole("button", { name: "適用" }).click();
  await expect(row1).toHaveCount(0);
  await expect(bulkRow(page, item, "E2E規格A").getByLabel("棚卸後数量(kg)")).toHaveValue("4");
  await recordElsewhere(page, item, "7");
  await page.getByRole("button", { name: "確認する" }).click();
  await expect(confirm.getByRole("listitem")).toHaveCount(2);
  await expect(confirm).toContainText("規格1 8.0kg → 9.0kg");
  await confirm.getByRole("button", { name: "記録する" }).click();
  await expect(page.getByText(`絞り込みで隠れている行に誤りがあります：${item} 規格1`)).toBeVisible();
  await page.getByRole("button", { name: "確認する" }).click();
  await expect(confirm).toContainText("規格1 7.0kg → 9.0kg");
  await confirm.getByRole("button", { name: "記録する" }).click();

  await expect(page).toHaveURL(/\/inventory$/, { timeout: 30_000 });
  await expect(page.getByText("2 件の棚卸を記録しました。")).toBeVisible();
  await expect(card(page, item).locator("p").first()).toHaveText(/^23\.0kg$/);
});

test("まとめて棚卸: スマホの幅でも 1 行を入れて記録できる", async ({ page }) => {
  test.setTimeout(240_000);
  await logIn(page);
  const { item } = await seedStock(page, ["E2E規格A", "E2E規格B", "E2E規格C"]);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/inventory/stocktake?q=${encodeURIComponent(item)}`);
  const input = bulkRow(page, item, "規格1").getByLabel("棚卸後数量(kg)");
  await expect(input).toHaveAttribute("inputmode", "decimal");
  await input.fill("7.5");
  const button = page.getByRole("button", { name: "確認する" });
  // 行が画面より長くても、上へ戻した［確認する］は画面の下に見えている（規格1 は最後の行）
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(bulkRow(page, item, "規格1")).not.toBeInViewport();
  await expect(button).toBeInViewport();
  await button.click();
  const confirm = page.getByRole("alertdialog", { name: "棚卸の記録" });
  await expect(confirm).toContainText("規格1 10.0kg → 7.5kg");
  await confirm.getByRole("button", { name: "記録する" }).click();

  await expect(page).toHaveURL(/\/inventory$/, { timeout: 30_000 });
  await expect(page.getByText("1 件の棚卸を記録しました。")).toBeVisible();
  await expect(card(page, item).locator("p").first()).toHaveText(/^37\.5kg$/);
});
