// 責務: 設定 › 端数処理（支払・請求の 2 行、世代の追加と編集、同じ日の拒否、おかしな対象）
import { expect, test, type Page } from "@playwright/test";

import { logIn, requireE2eUser } from "./log-in";

test.beforeAll(requireE2eUser);

/** 世代は消せないので毎回ちがう未来日にする（開発用 DB に残っても適用中には影響しない） */
const futureDate = () => {
  const y = 2100 + Math.floor(Math.random() * 99);
  const m = 1 + Math.floor(Math.random() * 12);
  const d = 1 + Math.floor(Math.random() * 28);
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
};

async function openReceivable(page: Page) {
  await logIn(page);
  await page.getByRole("link", { name: "端数処理" }).click();
  // 切り替わる前に本文を引くと、ホームのやること（「請求の締め待ち」など）の行を押してしまう
  await expect(page).toHaveURL(/\/settings\/rounding$/);
  // ナビにも「支払」「請求」のリンクがあるので、本文の中で引く
  await expect(page.getByRole("main").getByRole("link", { name: /^支払/ })).toBeVisible();
  await page.getByRole("main").getByRole("link", { name: /^請求/ }).click();
  await expect(page).toHaveURL(/\/settings\/rounding\/receivable$/);
}

async function addRule(page: Page, from: string) {
  await page.getByRole("button", { name: "追加" }).click();
  const dialog = page.getByRole("dialog", { name: "端数処理の世代を追加" });
  await expect(dialog.getByLabel("方法")).toHaveValue("ceiling");
  await dialog.getByLabel("適用開始日").fill(from);
  await dialog.getByRole("button", { name: "保存" }).click();
  return dialog;
}

test("支払と請求の 2 行があり、世代を足して直せる", async ({ page }) => {
  await openReceivable(page);
  const from = futureDate();
  await expect(await addRule(page, from)).toBeHidden();
  const row = page.getByRole("listitem").filter({ hasText: `適用開始 ${from}` });
  await expect(row.getByText("予約")).toBeVisible();
  await row.getByRole("button", { name: "編集" }).click();
  const edit = page.getByRole("dialog", { name: "端数処理の世代を編集" });
  await edit.getByLabel("方法").selectOption("round_half_up");
  await edit.getByRole("button", { name: "保存" }).click();
  await expect(row.getByText("四捨五入")).toBeVisible();
});

test("同じ日の世代は足せない", async ({ page }) => {
  await openReceivable(page);
  const from = futureDate();
  await expect(await addRule(page, from)).toBeHidden();
  const dialog = await addRule(page, from);
  await expect(dialog.getByText("同じ対象・適用開始日の端数処理が既にあります。")).toBeVisible();
});

test("おかしな対象は 404", async ({ page }) => {
  await logIn(page);
  await page.waitForURL("**/");
  await page.goto("/settings/rounding/abc");
  await expect(page.getByText("This page could not be found.")).toBeVisible();
});
