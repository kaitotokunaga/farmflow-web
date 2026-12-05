// 責務: 設定 › 消費税の主な流れ（税率区分を作る → 世代を足す・直す・取り消す）と、税率0%・種まきの扱い
import { expect, test, type Page } from "@playwright/test";

import { logIn, requireE2eUser } from "./log-in";

test.beforeAll(requireE2eUser);

async function openTax(page: Page) {
  await logIn(page);
  await page.getByRole("link", { name: "消費税" }).click();
  await expect(page).toHaveURL(/\/settings\/tax-categories$/);
}

async function createCategory(page: Page, name: string, zeroRate = false) {
  await page.getByRole("button", { name: "新規" }).click();
  const dialog = page.getByRole("dialog", { name: "税率区分を追加" });
  await dialog.getByLabel("名称").fill(name);
  if (zeroRate) await dialog.getByText("税率0%（消費税率の歴代なし）").click();
  await dialog.getByRole("button", { name: "保存" }).click();
  await expect(page).toHaveURL(/\/settings\/tax-categories\/[0-9a-f-]{36}$/);
}

async function addRate(page: Page, percent: string, from: string) {
  await page.getByRole("button", { name: "追加" }).click();
  const dialog = page.getByRole("dialog", { name: "消費税率の世代を追加" });
  await dialog.getByLabel("税率（％）").fill(percent);
  await dialog.getByLabel("適用開始日").fill(from);
  await dialog.getByRole("button", { name: "保存" }).click();
  await expect(dialog).toBeHidden();
  // 保存の後の読み直しが終わるまで待つ（詳細は version ごとに作り直すため）
  await expect(page.getByRole("listitem").filter({ hasText: `適用開始 ${from}` })).toBeVisible();
}

const history = (page: Page) => page.getByRole("list").filter({ hasText: "適用開始" });

test("税率区分を作り、世代を足し、直し、取り消せる", async ({ page }) => {
  await openTax(page);
  const name = `E2E税-${Date.now()}`;
  await createCategory(page, name);
  await expect(page.getByText("適用中の税率なし").last()).toBeVisible();

  await addRate(page, "10", "2020-01-01");
  await expect(page.getByText("10%（2020-01-01〜）").last()).toBeVisible();
  await addRate(page, "12", "2099-01-01");

  const future = history(page).getByRole("listitem").filter({ hasText: "2099-01-01" });
  await expect(future.getByText("予約")).toBeVisible();
  await future.getByRole("button", { name: "編集" }).click();
  const edit = page.getByRole("dialog", { name: "消費税率の世代を編集" });
  await edit.getByLabel("税率（％）").fill("13");
  await edit.getByRole("button", { name: "保存" }).click();
  await expect(history(page).getByRole("listitem").filter({ hasText: "2099-01-01" }).getByText("13%")).toBeVisible();

  await history(page)
    .getByRole("listitem")
    .filter({ hasText: "2099-01-01" })
    .getByRole("button", { name: "取り消し" })
    .click();
  const cancel = page.getByRole("alertdialog", { name: "世代を取り消し" });
  await expect(cancel.getByText(`「${name}」の 13%（2099-01-01〜）を取り消します。`, { exact: false })).toBeVisible();
  await cancel.getByLabel("税率区分名").fill(name);
  await cancel.getByLabel("パーセンテージ").fill("12");
  await cancel.getByRole("button", { name: "取り消す" }).click();
  await expect(cancel.getByText("税率区分名とパーセンテージが一致しません。")).toBeVisible();
  await cancel.getByLabel("パーセンテージ").fill("13");
  await cancel.getByRole("button", { name: "取り消す" }).click();
  await expect(cancel).toBeHidden();
  await expect(history(page).getByRole("listitem")).toHaveCount(1);
  await expect(history(page).getByRole("button", { name: "取り消し" })).toHaveCount(0);
});

test("税率0%の区分には適用履歴の追加が無い", async ({ page }) => {
  await openTax(page);
  await createCategory(page, `E2E税0-${Date.now()}`, true);
  await expect(page.getByText("税率0%", { exact: true }).last()).toBeVisible();
  await expect(page.getByRole("button", { name: "追加" })).toHaveCount(0);
});

test("種まきの区分は税率0%のチェックを変えられない", async ({ page }) => {
  await openTax(page);
  await page.getByRole("link", { name: /^軽減税率/ }).click();
  await expect(page.getByRole("checkbox")).toBeDisabled();
});
