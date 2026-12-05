// 責務: 設定 › 取引先の主な流れ（作る → 連絡先 → 役割 → インボイス → 停止 → 再開）
import { expect, test, type Page } from "@playwright/test";

import { logIn, requireE2eUser } from "./log-in";

test.beforeAll(requireE2eUser);

const uniqueName = () => `E2E取引先-${Date.now()}-${Math.floor(Math.random() * 1000)}`;

async function openPartners(page: Page) {
  await logIn(page);
  await page.getByRole("link", { name: "取引先" }).click();
  await expect(page).toHaveURL(/\/settings\/partners$/);
}

async function createPartner(page: Page, name: string) {
  await page.getByRole("button", { name: "新規" }).click();
  const dialog = page.getByRole("dialog", { name: "取引先を追加" });
  await dialog.getByLabel("名称").fill(name);
  await dialog.getByRole("button", { name: "保存" }).click();
  await expect(page).toHaveURL(/\/settings\/partners\/[0-9a-f-]{36}$/, { timeout: 15000 });
}

test("取引先を作り、役割・連絡先・インボイスを保存し、停止して再開できる", async ({ page }) => {
  await openPartners(page);
  const name = uniqueName();
  await createPartner(page, name);
  const row = page.getByRole("link", { name }).first();
  await expect(row).toContainText("仕入先");
  await expect(row).not.toContainText("得意先");

  // 両方 OFF
  await page.getByRole("checkbox", { name: "仕入先に使用する" }).click();
  await page.getByRole("button", { name: "保存" }).click();
  await expect(page.getByText("仕入先・得意先のどちらか一方以上をオンにしてください。")).toBeVisible();

  // 両方 ON + 連絡先
  await page.getByRole("checkbox", { name: "仕入先に使用する" }).click();
  await page.getByRole("checkbox", { name: "得意先に使用する" }).click();
  await page.getByLabel("郵便番号", { exact: true }).fill("880");
  await page.getByLabel("郵便番号（下4桁）").fill("0001");
  await page.getByLabel("住所").fill("宮崎市テスト1-2-3");
  await page.getByLabel("電話番号", { exact: true }).fill("0985");
  await page.getByLabel("電話番号（2つ目）").fill("12");
  await page.getByLabel("電話番号（3つ目）").fill("3456");
  await page.getByRole("button", { name: "保存" }).click();
  await expect(page.getByText("取引先を保存しました。")).toBeVisible();
  await expect(page.getByRole("link", { name }).first()).toContainText("仕入先/得意先");

  await page.reload();
  await expect(page.getByLabel("郵便番号", { exact: true })).toHaveValue("880");
  await expect(page.getByLabel("郵便番号（下4桁）")).toHaveValue("0001");
  await expect(page.getByLabel("電話番号（2つ目）")).toHaveValue("12");
  await expect(page.getByLabel("電話番号（3つ目）")).toHaveValue("3456");

  // インボイス
  await expect(page.getByLabel("登録番号")).toHaveCount(0);
  await page.getByRole("checkbox", { name: "適格請求書発行事業者" }).click();
  await page.getByLabel("登録番号").fill("123456789012");
  await page.getByLabel("適用開始日").fill("2023-10-01");
  await page.getByRole("button", { name: "保存" }).click();
  await expect(page.getByText("登録番号は数字13桁で入力してください。")).toBeVisible();
  await page.getByLabel("登録番号").fill("1234567890123");
  await page.getByRole("button", { name: "保存" }).click();
  await expect(page.getByText("取引先を保存しました。")).toBeVisible();
  await page.screenshot({
    path: "C:/Users/Tokunaga/AppData/Local/Temp/claude/s/628065157350/scratchpad/partner-detail.png",
    fullPage: true,
  });

  await page.getByRole("button", { name: "利用を停止する" }).click();
  const confirm = page.getByRole("alertdialog", { name: "利用停止" });
  await expect(confirm.getByRole("button", { name: "停止する" })).toBeEnabled({ timeout: 5000 });
  await confirm.getByRole("button", { name: "停止する" }).click();
  await expect(page.getByRole("link", { name: `${name}（停止）` })).toBeVisible();
  await page.getByRole("button", { name: "利用を再開する" }).click();
  await expect(page.getByRole("link", { name }).first()).not.toContainText("（停止）");
});

test("適用開始日が空だと止まる", async ({ page }) => {
  await openPartners(page);
  await createPartner(page, uniqueName());
  await page.getByRole("checkbox", { name: "適格請求書発行事業者" }).click();
  await page.getByLabel("登録番号").fill("1234567890123");
  await page.getByRole("button", { name: "保存" }).click();
  await expect(page.getByText("適用開始日を入力してください。その日から適格事業者として扱います。")).toBeVisible();
});
