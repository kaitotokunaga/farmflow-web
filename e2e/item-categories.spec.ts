// 責務: 設定 › 区分の主な流れ（作る → 旗と依存 → 加算区分・付帯数量区分 → 過去の名前 → 停止／再開）と、種まきの区分
import { expect, test, type Page } from "@playwright/test";

import { logIn, requireE2eUser } from "./log-in";

test.beforeAll(requireE2eUser);

const uniqueName = () => `E2E区分-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
const NAME = "#item-category-name";

async function openCategories(page: Page) {
  await logIn(page);
  await page.getByRole("link", { name: "区分", exact: true }).click();
  await expect(page).toHaveURL(/\/settings\/item-categories$/);
}

async function createCategory(page: Page, name: string) {
  await page.getByRole("button", { name: "新規" }).click();
  const dialog = page.getByRole("dialog", { name: "区分を追加" });
  await dialog.getByLabel("名称").fill(name);
  await dialog.getByRole("button", { name: "保存" }).click();
  await expect(page).toHaveURL(/\/settings\/item-categories\/[0-9a-f-]{36}$/);
}

const save = async (page: Page) => {
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.getByText("区分を保存しました。").first()).toBeVisible();
};

test("作る → 既定 → 調整項目 → 加算・付帯 → 過去の名前 → 停止と再開", async ({ page }) => {
  test.setTimeout(90_000); // 長い 1 本の流れ（警告ダイアログの待ちを含む）
  await openCategories(page);
  const name = uniqueName();
  await createCategory(page, name);

  await expect(page.getByRole("checkbox", { name: "在庫管理を利用する" })).toBeChecked();
  await expect(page.getByRole("checkbox", { name: "規格を利用する" })).toBeChecked();
  await expect(page.getByLabel("既定税率区分")).toHaveValue("12121212-1212-1212-1212-121212121202");
  await expect(page.getByRole("main").getByRole("link", { name: name, exact: false })).toContainText(
    "在庫 / 規格 / 標準",
  );

  // 在庫 OFF → 仕入先・入庫厳密が消える。標準では入庫厳密は押せない
  await expect(page.getByRole("checkbox", { name: "入庫重量を厳密に管理する" })).toBeDisabled();
  await page.getByRole("checkbox", { name: "在庫管理を利用する" }).click();
  await expect(page.getByRole("checkbox", { name: "在庫を仕入先で分ける" })).toHaveCount(0);
  await expect(page.getByRole("checkbox", { name: "入庫重量を厳密に管理する" })).toHaveCount(0);
  await page.getByRole("checkbox", { name: "在庫管理を利用する" }).click();

  // 調整項目 ON（確認 → オンにする）
  await page.getByRole("checkbox", { name: "調整項目として利用する" }).click();
  const confirm = page.getByRole("alertdialog", { name: "調整項目として利用する" });
  await expect(confirm.getByText("この区分を、請求／支払の調整項目として使います。")).toBeVisible();
  await confirm.getByRole("button", { name: "オンにする" }).click();
  await expect(page.getByLabel("金額計算方式")).toBeDisabled();
  await expect(page.getByRole("checkbox", { name: "在庫管理を利用する" })).toBeDisabled();
  await expect(page.getByRole("checkbox", { name: "規格を利用する" })).toBeDisabled();
  await save(page);
  await expect(page.getByRole("main").getByRole("link", { name: name, exact: false })).toContainText("調整 / 標準");

  // 調整を OFF → 加算
  await page.getByRole("checkbox", { name: "調整項目として利用する" }).click();
  await page.getByRole("checkbox", { name: "加算を利用する" }).click();
  const surcharges = page.getByRole("region", { name: "加算区分" });
  await surcharges.getByRole("button", { name: "追加" }).click();
  await expect(surcharges.getByLabel("名称")).toHaveValue("新しい加算");
  await surcharges.getByLabel("名称").fill("E2E加算");
  await surcharges.getByLabel("加算単価（円）").fill("50");
  await save(page);
  // 保存後に読み直されて、行が保存済み（消すボタンが無い）になるのを待つ
  await expect(surcharges.getByRole("button", { name: /の行を消す$/ })).toHaveCount(0);

  // 名前を変えて保存 → 過去の取引の名前 → 今後だけ
  await page.getByRole("region", { name: "加算区分" }).getByLabel("名称").fill("E2E加算改");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  const past = page.getByRole("alertdialog", { name: "過去の取引の名前" });
  await expect(past.getByText("金額・数量は変わりません。")).toBeVisible();
  await expect(past.getByRole("button", { name: "過去も更新する" })).toBeVisible();
  // 保存（Server Action）の応答を待ってから読み直す。途中で読み直すと古い版の画面になり、次の保存がぶつかる
  const saved = page.waitForResponse(
    (r) => r.request().method() === "POST" && /\/settings\/item-categories\//.test(r.url()),
  );
  await past.getByRole("button", { name: "今後だけ" }).click();
  await saved;
  // 前の保存の通知が残っていて待てないので、読み直して保存を確かめる
  await expect(async () => {
    await page.reload();
    await expect(page.getByRole("region", { name: "加算区分" }).getByLabel("名称")).toHaveValue("E2E加算改", {
      timeout: 1000,
    });
  }).toPass();

  // 付帯数量
  await page.getByRole("checkbox", { name: "付帯数量を利用する" }).click();
  const aux = page.getByRole("region", { name: "付帯数量区分" });
  await aux.getByRole("button", { name: "追加" }).click();
  await expect(aux.getByLabel("名称")).toHaveValue("新しい付帯");
  await aux.getByLabel("単位").selectOption({ label: "kg" });
  await save(page);
  await expect(aux.getByRole("button", { name: /の行を消す$/ })).toHaveCount(0);
  await page.screenshot({ path: "test-results/item-category-detail.png", fullPage: true });

  // 停止して再開
  await page.getByRole("button", { name: "利用を停止する" }).click();
  const stop = page.getByRole("alertdialog", { name: "利用停止" });
  await expect(stop.getByRole("button", { name: "停止する" })).toBeEnabled();
  await stop.getByRole("button", { name: "停止する" }).click();
  await expect(page.getByText("利用停止中")).toBeVisible();
  await page.getByRole("button", { name: "利用を再開する" }).click();
  await expect(page.getByRole("button", { name: "利用を停止する" })).toBeVisible();
});

test("重量清算のときだけ入庫重量の厳密を押せる", async ({ page }) => {
  await openCategories(page);
  await createCategory(page, uniqueName());
  await expect(page.getByRole("checkbox", { name: "入庫重量を厳密に管理する" })).toBeDisabled();
  await page.getByLabel("金額計算方式").selectOption({ label: "重量清算" });
  await expect(page.getByRole("checkbox", { name: "入庫重量を厳密に管理する" })).toBeEnabled();
});

test("種まきの区分（諸経費）も開ける", async ({ page }) => {
  await openCategories(page);
  await page.getByRole("main").getByRole("link", { name: "諸経費" }).first().click();
  await expect(page).toHaveURL(/\/settings\/item-categories\/[0-9a-f-]{36}$/);
  await expect(page.locator(NAME)).toHaveValue("諸経費");
});
