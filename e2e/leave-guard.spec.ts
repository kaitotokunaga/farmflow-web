// 責務: 直しかけのまま画面を離れるときの確認（F-050）。変えずに移る → 変えて止まる →［編集を続ける］で値が残る →［離れる］で移る → 保存の後は出ない → 読み直しは beforeunload
import { expect, test, type Page } from "@playwright/test";

import { logIn, requireE2eUser } from "./log-in";
import { confirmShortage, createSales, seed, unique } from "./settlement-helpers";

test.beforeAll(requireE2eUser);

const salesLink = (page: Page) => page.getByRole("link", { name: "販売", exact: true });
const leaveDialog = (page: Page) => page.getByRole("alertdialog", { name: "離脱の確認" });

test("離れる確認: 変えずに移る → 変えて止まる → 続ける → 離れる → 保存の後は出ない → 読み直しで beforeunload", async ({
  page,
}) => {
  await logIn(page);
  await expect(page).toHaveURL("/");

  await test.step("何も変えずにサイドバーを押す → 確認なしで移る", async () => {
    await page.goto("/sales/new");
    await expect(page.locator("#sales-memo")).toBeVisible();
    await salesLink(page).click();
    await expect(page).toHaveURL(/\/sales$/);
    await expect(leaveDialog(page)).toHaveCount(0);
  });

  const memo = unique("E2E離脱");
  await test.step("1 か所変えて押す → 確認 →［編集を続ける］で値が残る →［離れる］で移る", async () => {
    await page.goto("/sales/new");
    await page.locator("#sales-memo").fill(memo);
    await salesLink(page).click();
    await expect(leaveDialog(page)).toContainText("入力内容は保存されません。");
    await expect(leaveDialog(page)).toContainText("この画面を離れますか？");
    await leaveDialog(page).getByRole("button", { name: "編集を続ける" }).click();
    await expect(leaveDialog(page)).toHaveCount(0);
    await expect(page).toHaveURL(/\/sales\/new$/);
    await expect(page.locator("#sales-memo")).toHaveValue(memo);

    await salesLink(page).click();
    await leaveDialog(page).getByRole("button", { name: "離れる" }).click();
    await expect(page).toHaveURL(/\/sales$/);
  });

  await test.step("読み直し: 直しかけなら beforeunload（とどまると値が残る・離れると消える）", async () => {
    await page.goto("/sales/new");
    await page.locator("#sales-memo").fill(memo);
    const asked = page.waitForEvent("dialog");
    const reload = page.reload().catch(() => {});
    const stay = await asked;
    expect(stay.type()).toBe("beforeunload");
    await stay.dismiss();
    await expect(page.locator("#sales-memo")).toHaveValue(memo);

    page.once("dialog", (d) => d.accept());
    await page.reload();
    await reload;
    await expect(page.locator("#sales-memo")).toHaveValue("");
  });

  await test.step("変えて保存 → 確認なしで移る", async () => {
    const s = await seed(page);
    await createSales(page, s);
    // 新規の保存のトーストが消えてから押す（残っていると今の保存を待たずに進む）
    await expect(page.getByText("販売を保存しました。")).toHaveCount(0, { timeout: 10_000 });
    await page.locator("#sales-memo").fill(memo);
    await page.getByRole("button", { name: "保存", exact: true }).click();
    await page.getByRole("alertdialog", { name: "保存の確認" }).getByRole("button", { name: "保存する" }).click();
    await confirmShortage(page);
    await salesLink(page).click();
    await expect(page).toHaveURL(/\/sales$/);
    await expect(leaveDialog(page)).toHaveCount(0);
  });
});
