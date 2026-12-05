// 責務: 設定 › 単位の主な流れ（作る → 直す → 停止 → 再開）と、端の扱い（重複・絞り込み中・おかしな id）
import { expect, test, type Page } from "@playwright/test";

import { logIn, requireE2eUser } from "./log-in";

test.beforeAll(requireE2eUser);

const uniqueName = () => `E2E単位-${Date.now()}-${Math.floor(Math.random() * 1000)}`;

async function openUnits(page: Page) {
  await logIn(page);
  await page.getByRole("link", { name: "単位" }).click();
  await expect(page).toHaveURL(/\/settings\/units$/);
}

async function createUnit(page: Page, name: string) {
  await page.getByRole("button", { name: "新規" }).click();
  const dialog = page.getByRole("dialog", { name: "単位を追加" });
  await dialog.getByLabel("名称").fill(name);
  await dialog.getByRole("button", { name: "保存" }).click();
}

test("単位を作り、名前を直し、停止して再開できる", async ({ page }) => {
  await openUnits(page);
  await expect(page.getByText("選択されていません。")).toBeVisible();
  const name = uniqueName();
  await createUnit(page, name);

  await expect(page).toHaveURL(/\/settings\/units\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("link", { name, exact: true })).toHaveAttribute("aria-current", "page");

  const renamed = `${name}-改`;
  await page.getByLabel("名称").fill(renamed);
  await page.getByRole("button", { name: "保存" }).click();
  await expect(page.getByText("単位を保存しました。")).toBeVisible();
  await expect(page.getByRole("link", { name: renamed, exact: true })).toBeVisible();

  await page.getByRole("button", { name: "利用を停止する" }).click();
  const confirm = page.getByRole("alertdialog", { name: "利用停止" });
  await expect(confirm.getByText(`「${renamed}」の利用を停止します。`)).toBeVisible();
  // 警告ダイアログは開いて約 3 秒は確定を押せない（誤操作防止）
  await expect(confirm.getByRole("button", { name: "停止する" })).toBeDisabled();
  await expect(confirm.getByRole("button", { name: "停止する" })).toBeEnabled({ timeout: 5000 });
  await confirm.getByRole("button", { name: "停止する" }).click();
  await expect(page.getByRole("link", { name: `${renamed}（停止）` })).toBeVisible();
  await expect(page.getByText("利用停止中")).toBeVisible();

  await page.getByRole("button", { name: "利用を再開する" }).click();
  await expect(page.getByRole("link", { name: renamed, exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "利用を停止する" })).toBeVisible();
});

test("同じ名前で作ると「同じ名前があります」", async ({ page }) => {
  await openUnits(page);
  const name = uniqueName();
  await createUnit(page, name);
  await expect(page).toHaveURL(/\/settings\/units\/[0-9a-f-]{36}$/);
  await createUnit(page, ` ${name} `);
  await expect(page.getByRole("dialog", { name: "単位を追加" }).getByText("同じ名前があります")).toBeVisible();
});

test("絞り込み中は並べ替えのつまみが出ない", async ({ page }) => {
  await openUnits(page);
  await expect(page.getByRole("button", { name: /を並べ替える$/ }).first()).toBeVisible();
  await page.getByLabel("名前で絞り込み").fill("k");
  await expect(page.getByRole("button", { name: /を並べ替える$/ })).toHaveCount(0);
});

test("種まきの単位（WinUI 版の固定 ID）も開ける", async ({ page }) => {
  await openUnits(page);
  await page.getByRole("link", { name: "kg", exact: true }).click();
  await expect(page).toHaveURL(/\/settings\/units\/11111111-1111-1111-1111-111111111101$/);
  await expect(page.getByLabel("名称")).toHaveValue("kg");
});

test("おかしな id と無い id は 404", async ({ page }) => {
  await logIn(page);
  await page.waitForURL("**/");
  for (const id of ["abc", crypto.randomUUID()]) {
    await page.goto(`/settings/units/${id}`);
    await expect(page.getByText("This page could not be found.")).toBeVisible();
  }
});
