// 責務: 設定 › 組織情報の主な流れ（開く → 必須 → 保存して開き直す → インボイス）。開発用 DB の 1 件を書き換えるので最後に元へ戻す
import { expect, test, type Page } from "@playwright/test";

import { logIn, requireE2eUser } from "./log-in";

test.describe.configure({ mode: "serial" });
test.beforeAll(requireE2eUser);

const FIELDS = [
  ["組織名", "name"],
  ["住所", "address"],
  ["代表氏名", "rep"],
  ["銀行名", "bank"],
  ["支店名", "branch"],
  ["口座番号", "number"],
  ["口座名義", "holder"],
] as const;
const field = (page: Page, label: string) => page.getByLabel(label, { exact: true });

async function openCompany(page: Page) {
  await logIn(page);
  await page.getByRole("link", { name: "組織情報" }).click();
  await expect(page).toHaveURL(/\/settings\/company$/);
  await expect(field(page, "組織名")).toBeVisible();
}

async function fillAll(page: Page, v: Record<string, string>) {
  for (const [label, key] of FIELDS) await field(page, label).fill(v[key] ?? "");
  await field(page, "郵便番号").fill(v.pl);
  await field(page, "郵便番号（下4桁）").fill(v.pr);
  await field(page, "電話番号").fill(v.p1);
  await field(page, "電話番号（2つ目）").fill(v.p2);
  await field(page, "電話番号（3つ目）").fill(v.p3);
  await field(page, "口座種別").selectOption(v.type);
}

async function readAll(page: Page) {
  const v: Record<string, string> = {};
  for (const [label, key] of FIELDS) v[key] = await field(page, label).inputValue();
  v.pl = await field(page, "郵便番号").inputValue();
  v.pr = await field(page, "郵便番号（下4桁）").inputValue();
  v.p1 = await field(page, "電話番号").inputValue();
  v.p2 = await field(page, "電話番号（2つ目）").inputValue();
  v.p3 = await field(page, "電話番号（3つ目）").inputValue();
  v.type = await field(page, "口座種別").inputValue();
  return v;
}

test("組織情報を必須で止め、保存して開き直すと欄が分かれて戻り、インボイスを出し分け、元へ戻す", async ({ page }) => {
  await openCompany(page);
  const original = await readAll(page);
  const hadInvoice = await page.getByRole("checkbox", { name: "適格請求書発行事業者" }).isChecked();
  const hadRow = original.name !== "";
  try {
    // 欄の順
    const order = await page.locator("form").locator("label, h2, h3").allTextContents();
    expect(order.filter((t) => t.trim()).slice(0, 6)).toEqual([
      "組織情報",
      "組織名",
      "郵便番号",
      "住所",
      "電話番号",
      "代表氏名",
    ]);
    await expect(page.getByRole("heading", { name: "振込先情報（請求書に印字）" })).toBeVisible();

    // 必須
    await field(page, "組織名").fill("");
    await page.getByRole("button", { name: "保存" }).click();
    await expect(page.getByText("組織名、郵便番号、住所、電話番号、代表氏名は必須です。")).toBeVisible();

    // 保存して開き直す
    const mine = {
      name: `E2E組織-${Date.now()}`,
      address: "宮崎市テスト1-2-3",
      rep: "試験 太郎",
      bank: "テスト銀行",
      branch: "本店",
      number: "1234567",
      holder: "カ）テスト",
      pl: "880",
      pr: "0001",
      p1: "0985",
      p2: "12",
      p3: "3456",
      type: "当座",
    };
    await fillAll(page, mine);
    await page.getByRole("button", { name: "保存" }).click();
    await expect(page.getByText("組織情報を保存しました。")).toBeVisible();
    await page.reload();
    expect(await readAll(page)).toEqual(mine);

    // インボイス
    // 始まりの状態（前の実行や手で入れた値）に頼らず、OFF にしてから見る
    const invoice = page.getByRole("checkbox", { name: "適格請求書発行事業者" });
    if (await invoice.isChecked()) await invoice.click();
    await expect(page.getByLabel("登録番号")).toHaveCount(0);
    await invoice.click();
    await expect(page.getByLabel("登録番号")).toBeVisible();
    await expect(page.getByLabel("適用開始日")).toBeVisible();
    await page.getByLabel("登録番号").fill("123456789012");
    await page.getByLabel("適用開始日").fill("2023-10-01");
    await page.getByRole("button", { name: "保存" }).click();
    await expect(page.getByText("登録番号は数字13桁で入力してください。")).toBeVisible();
    await page.getByLabel("登録番号").fill("1234567890123");
    await page.getByRole("button", { name: "保存" }).click();
    await expect(page.getByText("組織情報を保存しました。")).toBeVisible();
    await page.screenshot({
      path: "C:/Users/Tokunaga/AppData/Local/Temp/claude/s/628065157350/scratchpad/company-form.png",
      fullPage: true,
    });
  } finally {
    // 元の値へ戻す（行が無かった DB では必須を満たせないので、そのまま）
    if (hadRow) {
      await page.goto("/settings/company");
      const box = page.getByRole("checkbox", { name: "適格請求書発行事業者" });
      if ((await box.isChecked()) !== hadInvoice) await box.click();
      await fillAll(page, original);
      await page.getByRole("button", { name: "保存" }).click();
      await expect(page.getByText("組織情報を保存しました。")).toBeVisible();
    }
  }
});
