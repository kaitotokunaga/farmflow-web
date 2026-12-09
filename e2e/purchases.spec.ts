// 責務: 仕入の主な流れ（区分のメニューから新規 → 保存で番号 → 開き直す → インボイス未登録は非課税 → 重量清算の未確定と確定 → 取引を削除）
import { expect, test, type Page } from "@playwright/test";

import { logIn, requireE2eUser } from "./log-in";

test.beforeAll(requireE2eUser);

const unique = (p: string) => `${p}-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
const DETAIL_URL = /\/purchases\/[0-9a-f-]{36}\/[0-9a-f-]{36}$/;
const SHOT_DIR = process.env.PURCHASE_SHOT_DIR ?? "test-results";

/** 区分（標準または重量清算）・品目・仕入先を作る。どれも E2E で始まる名前（後片付けが消す） */
async function seed(page: Page, pricing: "標準" | "重量清算") {
  const category = unique("E2E仕入区分");
  const item = unique("E2E仕入品目");
  const partner = unique("E2E仕入先");

  await page.getByRole("link", { name: "区分", exact: true }).click();
  await expect(page).toHaveURL(/\/settings\/item-categories$/);
  await page.getByRole("button", { name: "新規" }).click();
  const cDialog = page.getByRole("dialog", { name: "区分を追加" });
  await cDialog.getByLabel("名称").fill(category);
  await cDialog.getByRole("button", { name: "保存" }).click();
  await expect(page).toHaveURL(/\/settings\/item-categories\/[0-9a-f-]{36}$/, { timeout: 30_000 });
  if (pricing === "重量清算") {
    await page.getByLabel("金額計算方式").selectOption({ label: "重量清算" });
    await page.getByRole("button", { name: "保存", exact: true }).click();
    await expect(page.getByText("区分を保存しました。").first()).toBeVisible();
  }

  await page.getByRole("link", { name: "品目", exact: true }).click();
  await expect(page).toHaveURL(/\/settings\/items(\?|$)/);
  await page.getByRole("button", { name: "新規" }).click();
  const iDialog = page.getByRole("dialog", { name: "品目を追加" });
  await iDialog.getByLabel("名称").fill(item);
  await iDialog.getByLabel("区分").selectOption({ label: category });
  await iDialog.getByRole("button", { name: "保存" }).click();
  await expect(page).toHaveURL(/\/settings\/items\/[0-9a-f-]{36}/, { timeout: 30_000 });

  await page.getByRole("link", { name: "取引先", exact: true }).click();
  await expect(page).toHaveURL(/\/settings\/partners$/);
  await page.getByRole("button", { name: "新規" }).click();
  const pDialog = page.getByRole("dialog", { name: "取引先を追加" });
  await pDialog.getByLabel("名称").fill(partner);
  await pDialog.getByRole("button", { name: "保存" }).click();
  await expect(page).toHaveURL(/\/settings\/partners\/[0-9a-f-]{36}$/, { timeout: 30_000 });

  return { category, item, partner };
}

/** サイドバーの 仕入 › 区分 から一覧を開き、新規へ */
async function openNew(page: Page, category: string) {
  await page.goto("/"); // 作った区分をサイドバーに出すため読み直す
  await page.getByRole("link", { name: category, exact: true }).click();
  await expect(page).toHaveURL(/\/purchases\/[0-9a-f-]{36}$/);
  await page.getByRole("link", { name: "新規" }).click();
  await expect(page).toHaveURL(/\/purchases\/[0-9a-f-]{36}\/new$/);
}

async function saveDocument(page: Page) {
  await page.getByRole("button", { name: "保存", exact: true }).click();
  const confirm = page.getByRole("alertdialog", { name: "保存の確認" });
  await expect(confirm.getByText("この仕入取引を保存します。")).toBeVisible();
  await confirm.getByRole("button", { name: "保存する" }).click();
  await expect(page).toHaveURL(DETAIL_URL, { timeout: 30_000 });
}

const line = (page: Page, n: number) => page.getByRole("group", { name: `明細 No.${String(n).padStart(2, "0")}` });
const total = (page: Page) => page.getByRole("region", { name: "合計" });

test("標準: 新規 → インボイス未登録は非課税 → 登録で区分の既定 → 保存で番号 → 開き直す → 取引を削除", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await logIn(page);
  const { category, item, partner } = await seed(page, "標準");
  await openNew(page, category);

  await expect(page.getByLabel("仕入番号")).toHaveAttribute("placeholder", "保存後採番");
  await page.getByLabel("仕入先").selectOption({ label: partner });
  const card = line(page, 1);
  await card.getByLabel("品目").selectOption({ label: `${item}：規格1` });
  // インボイス未登録の仕入先は非課税
  await expect(page.getByText("この仕入先はインボイス未登録です。")).toBeVisible();
  await expect(card.getByLabel("税率").locator("option:checked")).toHaveText("非課税（0%）");

  // その場で登録すると、区分の既定（新しい区分は軽減税率）に入れ直す
  await page.getByRole("button", { name: "インボイス登録を確認" }).click();
  const invoice = page.getByRole("dialog", { name: "インボイス登録を確認" });
  await invoice.getByLabel("登録番号").fill("1234567890123");
  await invoice.getByLabel("適用開始日").fill("2023-10-01");
  await invoice.getByRole("button", { name: "保存" }).click();
  await expect(page.getByText("この仕入先はインボイス未登録です。")).toHaveCount(0);
  await expect(card.getByLabel("税率").locator("option:checked")).toHaveText("軽減税率（8%）");

  await card.getByLabel(/^数量/).fill("12.5");
  await card.getByLabel("単価(円)").fill("80");
  await expect(card.getByText("外税 1,000 円")).toBeVisible();
  await expect(total(page)).toContainText("外税 1,000 円");

  // 明細を足して消すとグレーになり、復元できる。消したまま保存すると残らない
  await page.getByRole("button", { name: "明細を追加" }).click();
  await line(page, 2).getByRole("button", { name: "削除" }).click();
  await expect(line(page, 2).getByRole("button", { name: "復元" })).toBeVisible();
  await page.screenshot({ path: `${SHOT_DIR}/purchase-standard.png`, fullPage: true });

  await saveDocument(page);
  const number = page.getByLabel("仕入番号");
  await expect(number).toHaveValue(/^P-\d{6}-\d{3,}$/);
  const documentNumber = await number.inputValue();

  await page.reload();
  await expect(page.getByLabel("仕入番号")).toHaveValue(documentNumber);
  await expect(page.getByLabel("仕入先").locator("option:checked")).toHaveText(partner);
  await expect(line(page, 1).getByLabel(/^数量/)).toHaveValue("12.5");
  await expect(line(page, 1).getByLabel("単価(円)")).toHaveValue("80");
  await expect(line(page, 2)).toHaveCount(0);

  // 取引を削除 → 警告（約 3 秒）→ 一覧から消える
  await page.getByRole("button", { name: "取引を削除" }).click();
  const del = page.getByRole("alertdialog", { name: "削除の確認" });
  await expect(del.getByText("この仕入取引を削除します。")).toBeVisible();
  // 削除は取り返せないので、開いて約 3 秒は確定を押せない（誤操作防止）
  await expect(del.getByRole("button", { name: "削除する" })).toBeDisabled();
  await expect(del.getByRole("button", { name: "削除する" })).toBeEnabled({ timeout: 5000 });
  await del.getByRole("button", { name: "削除する" }).click();
  await expect(page).toHaveURL(/\/purchases\/[0-9a-f-]{36}$/, { timeout: 30_000 });
  await expect(page.getByRole("link", { name: `${documentNumber} の詳細` })).toHaveCount(0);
});

test("重量清算: 清算重量が 0（空と同じ）なら合計は未確定 → 入れて保存すると金額が出る", async ({ page }) => {
  test.setTimeout(180_000);
  await logIn(page);
  const { category, item, partner } = await seed(page, "重量清算");
  await openNew(page, category);

  await page.getByLabel("仕入先").selectOption({ label: partner });
  const card = line(page, 1);
  await card.getByLabel("品目").selectOption({ label: `${item}：規格1` });
  await card.getByLabel(/^総重量/).fill("50");
  await card.getByLabel("単価(円)").fill("10");
  // 0 は WinUI と同じく未確定（空と同じ）。保存でき、清算重量は空で戻る
  await card.getByLabel(/^清算重量/).fill("0");
  await expect(card.getByText("未確定")).toBeVisible();
  await saveDocument(page);
  await expect(line(page, 1).getByLabel(/^清算重量/)).toHaveValue("");

  await expect(line(page, 1).getByText("未確定")).toBeVisible();
  await expect(total(page)).toContainText("未確定");
  await expect(total(page)).toContainText("清算重量未確定");
  await page.screenshot({ path: `${SHOT_DIR}/purchase-weight-unconfirmed.png`, fullPage: true });

  await line(page, 1)
    .getByLabel(/^清算重量/)
    .fill("40");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  // 合計は画面がその場で出すので、保存（Server Action）の応答を待ってから読み直す
  const saved = page.waitForResponse((r) => r.request().method() === "POST" && DETAIL_URL.test(r.url()));
  await page.getByRole("alertdialog", { name: "保存の確認" }).getByRole("button", { name: "保存する" }).click();
  await saved;
  await expect(total(page)).toContainText("外税 400 円");
  // 在席の通知（同じ URL への POST）でも saved は解けるので、保存が読めるまで読み直す
  await expect(async () => {
    await page.reload();
    await expect(line(page, 1).getByLabel(/^清算重量/)).toHaveValue("40", { timeout: 1000 });
  }).toPass();
  await expect(total(page)).toContainText("外税 400 円");
  await expect(total(page)).not.toContainText("未確定");
});

test("一覧: 明細ごと⇄取引ごと・キーワードで絞る・合計・詳細から戻ると条件が残る", async ({ page }) => {
  test.setTimeout(240_000);
  await logIn(page);
  const { category, item, partner } = await seed(page, "重量清算");
  const memo = unique("E2E一覧メモ");
  const spec = `${item}：規格1`;

  await openNew(page, category);
  const listUrl = page.url().replace(/\/new$/, "");
  const fillLine = async (n: number, gross: string, settled: string) => {
    await line(page, n).getByLabel("品目").selectOption({ label: spec });
    await line(page, n)
      .getByLabel(/^総重量/)
      .fill(gross);
    await line(page, n)
      .getByLabel(/^清算重量/)
      .fill(settled);
    await line(page, n).getByLabel("単価(円)").fill("10");
  };
  // A: メモに一意の語・確定
  await page.getByLabel("仕入先").selectOption({ label: partner });
  await fillLine(1, "50", "40");
  await page.getByRole("region", { name: "取引" }).getByLabel("メモ", { exact: true }).fill(memo);
  await saveDocument(page);
  // B: 納品日あり・外税と内税の 2 行の合計
  await page.goto(`${listUrl}/new`);
  await page.getByLabel("仕入先").selectOption({ label: partner });
  const purchaseDate = await page.getByLabel("仕入日").inputValue();
  await page.getByLabel("納品日").fill(purchaseDate);
  await fillLine(1, "50", "40");
  await page.getByRole("button", { name: "明細を追加" }).click();
  await fillLine(2, "20", "20");
  await line(page, 2).getByRole("button", { name: "内税", exact: true }).click();
  await saveDocument(page);
  // C: 清算重量が未確定
  await page.goto(`${listUrl}/new`);
  await page.getByLabel("仕入先").selectOption({ label: partner });
  await fillLine(1, "50", "");
  await saveDocument(page);

  await page.goto(listUrl);
  const rows = page.locator("tbody tr");
  const pencil = (n: number) => rows.nth(n).getByRole("link", { name: /の詳細$/ });
  await expect(rows).toHaveCount(4);
  const summary = page.getByRole("status", { name: "合計" });
  await expect(summary).toContainText("4 件 / 外税");
  await expect(summary).toContainText("（うち未確定 1 件）");
  // 日付は yyyy/MM/dd（ADR 014）
  const slashDate = purchaseDate.replaceAll("-", "/");
  await expect(rows.nth(0)).toContainText(slashDate);
  await expect(page.getByRole("columnheader", { name: "数量" })).toBeVisible();
  await expect(pencil(0)).toBeInViewport();
  await page.screenshot({ path: `${SHOT_DIR}/purchase-list-lines.png`, fullPage: true });

  await page.getByRole("link", { name: "取引ごと" }).click();
  await expect(page).toHaveURL(/view=documents/);
  await expect(rows).toHaveCount(3);
  await expect(page.getByText("清算重量未確定")).toBeVisible();
  await expect(rows.filter({ hasText: `${slashDate}${slashDate}` })).toHaveCount(1);
  await expect(pencil(0)).toBeInViewport();
  await page.screenshot({ path: `${SHOT_DIR}/purchase-list-documents.png`, fullPage: true });
  await page.getByRole("link", { name: "明細ごと" }).click();
  await expect(rows).toHaveCount(4);

  // 既定の URL のままでも、条件をクリアは未適用の入力を戻す
  await page.getByRole("button", { name: "絞り込み" }).click();
  await page.getByLabel("キーワード").fill("未適用");
  await page.getByRole("button", { name: "条件をクリア" }).click();
  await expect(page.getByLabel("キーワード")).toHaveValue("");

  await page.getByLabel("キーワード").fill(memo);
  await page.getByRole("button", { name: "条件を適用" }).click();
  await expect(page).toHaveURL(/[?&]q=/);
  await expect(rows).toHaveCount(1);
  await expect(summary).toContainText("1 件 / ");

  await page.getByRole("link", { name: "取引ごと" }).click();
  await expect(page).toHaveURL(/view=documents/);
  await expect(page).toHaveURL(/[?&]q=/);
  await expect(page.getByRole("columnheader", { name: "仕入番号" })).toBeVisible();
  await expect(rows).toHaveCount(1);

  // 画面の キャンセル → 一覧へ戻る でも条件が残る
  await pencil(0).click();
  await expect(page).toHaveURL(/\/purchases\/[0-9a-f-]{36}\/[0-9a-f-]{36}\?list=/);
  await page.getByRole("button", { name: "キャンセル" }).click();
  await expect(page.getByRole("button", { name: "編集を続ける" })).toBeVisible();
  await page.getByRole("button", { name: "一覧へ戻る" }).click();
  await expect(page).toHaveURL(/view=documents/);
  await expect(page).toHaveURL(/[?&]q=/);
  await expect(rows).toHaveCount(1);
  await expect(summary).toContainText("1 件 / ");
  // ブラウザの戻るでも残る
  await pencil(0).click();
  await expect(page).toHaveURL(/\?list=/);
  await page.goBack();
  await expect(page).toHaveURL(/view=documents/);
  await expect(rows).toHaveCount(1);
});
