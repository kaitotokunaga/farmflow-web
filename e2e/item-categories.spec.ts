// 責務: ログイン後、設定から区分の一覧が見える（DB を Hyperdrive の手元接続で読む）
import { expect, test } from "@playwright/test";

import { logIn, requireE2eUser } from "./log-in";

test.beforeAll(requireE2eUser);

test("ログインして設定を開くと区分の表が出る", async ({ page }) => {
  await logIn(page);
  await page.getByRole("link", { name: "設定" }).click();

  await expect(page.getByRole("columnheader", { name: "区分" })).toBeVisible();
  expect(await page.getByRole("row").count()).toBeGreaterThan(1);
});
