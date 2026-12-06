// 責務: 設定 › 単価（サイドバーから開く → 改定日を足す・同じ日の拒否 → セルを保存 → 薄い前の値段 → 保存前は改定を足せない → 品目の詳細のリンク）
import { expect, test, type Page } from "@playwright/test";

import { logIn, requireE2eUser } from "./log-in";

test.beforeAll(requireE2eUser);

const unique = (p: string) => `${p}-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
/** 改定は消さないので 2099 年以降（後片付けで消す）。同じ年の中の月日をランダムに */
const futureDate = (year: number) => {
  const m = 1 + Math.floor(Math.random() * 12);
  const d = 1 + Math.floor(Math.random() * 28);
  return `${year}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
};

async function addRevision(page: Page, from: string) {
  await page.getByRole("button", { name: "改定日を追加" }).click();
  const dialog = page.getByRole("dialog", { name: "改定日を追加" });
  await dialog.getByLabel("改定日").fill(from);
  await dialog.getByRole("button", { name: "保存" }).click();
  return dialog;
}

test("単価表: 改定日を足し、セルを保存し、後ろの列に前の値段が薄く出る", async ({ page }) => {
  test.setTimeout(180_000);
  await logIn(page);

  // 作った品目の区分で絞る（品目の詳細の単価表へのリンクから）
  await page.getByRole("link", { name: "区分", exact: true }).click();
  await page.getByRole("button", { name: "新規" }).click();
  const category = unique("E2E区分");
  let dialog = page.getByRole("dialog", { name: "区分を追加" });
  await dialog.getByLabel("名称").fill(category);
  await dialog.getByRole("button", { name: "保存" }).click();
  await expect(page).toHaveURL(/\/settings\/item-categories\/[0-9a-f-]{36}$/, { timeout: 30_000 });
  await page.getByRole("link", { name: "品目", exact: true }).click();
  await page.getByRole("combobox", { name: "区分で絞り込み" }).selectOption({ label: category });
  await page.getByRole("button", { name: "新規" }).click();
  const item = unique("E2E品目");
  dialog = page.getByRole("dialog", { name: "品目を追加" });
  await dialog.getByLabel("名称").fill(item);
  await dialog.getByLabel("区分").selectOption({ label: category });
  await dialog.getByRole("button", { name: "保存" }).click();
  await expect(page).toHaveURL(/\/settings\/items\/[0-9a-f-]{36}/, { timeout: 30_000 });

  // 詳細に単価の欄は無く、単価表へのリンクがある
  await expect(page.getByLabel(/単価/)).toHaveCount(0);
  await page.getByRole("link", { name: "単価は単価表で直します" }).click();
  await expect(page).toHaveURL(/\/settings\/prices\?category=[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { name: "単価" })).toBeVisible();

  // サイドバーの「単価」でも開ける
  await page.getByRole("link", { name: "単価", exact: true }).click();
  await expect(page).toHaveURL(/\/settings\/prices$/);
  await page.getByRole("combobox", { name: "区分で絞り込み" }).selectOption({ label: category });

  // 絞り込みの読み込みが終わってから操作する（途中だと表が作り直されて入力が消える）
  await expect(page).toHaveURL(/\/settings\/prices\?category=/);
  await expect(page.getByRole("rowheader", { name: item })).toBeVisible();

  // 改定日を足す。同じ日付は拒否
  const first = futureDate(2099);
  const second = futureDate(2100);
  await expect(await addRevision(page, first)).toBeHidden();
  await expect(page.getByRole("columnheader", { name: new RegExp(first) })).toBeVisible();
  await expect(await addRevision(page, first)).toBeVisible();
  await expect(page.getByRole("dialog").getByText("同じ日付の改定があります。")).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();
  await expect(await addRevision(page, second)).toBeHidden();
  await expect(page.getByRole("columnheader", { name: new RegExp(second) })).toBeVisible();

  // セルを変えると、改定の追加は押せない。保存すると残る
  const row = `${item} 規格1`;
  const add = page.getByRole("button", { name: "改定日を追加" });
  await page.getByLabel(`${row} 仕入 ${first}`, { exact: true }).fill("300");
  await expect(add).toBeDisabled();
  await expect(page.getByText("先に単価を保存してください")).toBeVisible();
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.getByText("単価を保存しました。").first()).toBeVisible();
  await expect(add).toBeEnabled();

  await page.reload();
  await expect(page.getByLabel(`${row} 仕入 ${first}`, { exact: true })).toHaveValue("300");
  const later = page.getByLabel(`${row} 仕入 ${second}`, { exact: true });
  await expect(later).toHaveValue("");
  await expect(later).toHaveAttribute("placeholder", "300");
  await expect(page.getByLabel(`${row} 販売 ${first}`, { exact: true })).toHaveAttribute("placeholder", "");

  // 列のメニュー: 一番古い列は消せない。直す → 見出しが変わる。消す → 列が消える
  const menu = (d: string) => page.getByRole("button", { name: `${d} の改定のメニュー` });
  // 閉じたメニューが閉じる動きの間 DOM に残ることがあるので、項目は開いたメニューの中で探す
  const menuItem = (d: string, name: string) =>
    page.getByRole("menu", { name: `${d} の改定のメニュー` }).getByRole("menuitem", { name });
  await page.getByRole("columnheader").nth(2).getByRole("button").click();
  await expect(page.getByRole("menuitem", { name: "消す" })).toHaveAttribute("aria-disabled", "true");
  await page.keyboard.press("Escape");

  const moved = futureDate(2101);
  await menu(second).click();
  await menuItem(second, "直す").click();
  dialog = page.getByRole("dialog", { name: "改定日を直す" });
  await dialog.getByLabel("改定日").fill(moved);
  await dialog.getByLabel("メモ").fill("E2Eメモ");
  await dialog.getByRole("button", { name: "保存" }).click();
  const header = page.getByRole("columnheader", { name: new RegExp(moved) });
  await expect(header).toContainText("E2Eメモ");
  await expect(page.getByRole("columnheader", { name: new RegExp(second) })).toHaveCount(0);

  await menu(moved).click();
  await menuItem(moved, "消す").click();
  const confirm = page.getByRole("alertdialog");
  await expect(confirm.getByText("この改定と、その日の単価をすべて消します。")).toBeVisible();
  await confirm.getByRole("button", { name: "消す" }).click({ timeout: 10_000 });
  await expect(page.getByRole("columnheader", { name: new RegExp(moved) })).toHaveCount(0);
});
