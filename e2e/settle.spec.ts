// 責務: 精算（清算 4c。お金 › 精算）の主要フロー（請求の側: 相殺 + 入金、支払の側: 相殺 + 出金、何もしない: 額 0 で押せない、スマホの幅のカードと下の固定の欄）
import { expect, test, type Locator, type Page } from "@playwright/test";

import { logIn, requireE2eUser } from "./log-in";
import {
  createInvoice,
  createPurchase,
  createSales,
  createUnit,
  openSummary,
  readAmounts,
  saveUnit,
  seed,
  UUID,
  yen,
  type Seed,
} from "./settlement-helpers";

test.beforeAll(requireE2eUser);

const jst = (offsetDays = 0) =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo" }).format(Date.now() + offsetDays * 86_400_000);
const panel = (page: Page, partner: string) => page.getByRole("region", { name: partner });
const unitBox = (panel: Locator, number: string) => panel.getByRole("checkbox", { name: new RegExp(`^${number} `) });
const settleButton = (panel: Locator) => panel.getByRole("button", { name: "精算する", exact: true });
const confirmDialog = (page: Page) => page.getByRole("alertdialog", { name: "精算の確認" });
const nothing = "精算する内容がありません。";
const summaryRow = (sum: Locator, label: string) => sum.getByText(label, { exact: true }).locator("..");
const shot = async (target: Page | Locator, name: string) =>
  target.screenshot({ path: test.info().outputPath(`${name}.png`) });
/** 金額が 1 行に収まっている（2 行に折れていない） */
const oneLine = (l: Locator) =>
  l.evaluate((el) => el.getBoundingClientRect().height < parseFloat(getComputedStyle(el).lineHeight) * 1.5);

/** 精算の行に見える差額（「{番号} {日付}」と並ぶ「{差額} 円」）を数で読む */
async function money(panel: Locator, number: string) {
  const text = await panel.locator("label").filter({ hasText: number }).locator(".whitespace-nowrap").textContent();
  return Number(text!.replace(/[^\d-]/g, ""));
}

/** 発行日が昨日の請求（販売日も昨日） */
async function createOldInvoice(page: Page, s: Seed) {
  const yesterday = jst(-1);
  await createSales(page, s, { date: yesterday });
  const salesNumber = await page.getByLabel("販売番号").inputValue();
  const picker = await createUnit(page, "/invoices", s.customer, [salesNumber], { issueDate: yesterday });
  await picker.getByRole("button", { name: "反映" }).click();
  await saveUnit(page, "/invoices");
  await expect(page.getByLabel("発行日＊")).toHaveValue(yesterday);
  return {
    url: page.url(),
    number: await page.getByLabel("請求番号").inputValue(),
    target: (await readAmounts(page)).target,
  };
}

/** 得意先（仕入先を兼ねる）の仕入から支払を作る */
async function createPayment(page: Page, s: Seed, unitPrice: string) {
  const purchase = await createPurchase(page, s, s.customer, unitPrice);
  await createUnit(page, "/payments", s.customer, [purchase.number]);
  await page.getByRole("dialog", { name: "対象取引の選択" }).getByRole("button", { name: "反映" }).click();
  await saveUnit(page, "/payments");
  return { url: page.url(), number: await page.getByLabel("支払番号").inputValue() };
}

/** 請求だけの取引先の請求 */
async function createTodayInvoice(page: Page, s: Seed) {
  await createSales(page, s);
  return createInvoice(page, s.customer, await page.getByLabel("販売番号").inputValue());
}

/** ［精算する］→ 確認の行を確かめて確定 → トースト → 取引先が表から消える */
async function settleWith(page: Page, p: Locator, partner: string, rows: string[], done: string, shotName: string) {
  await settleButton(p).click();
  const dialog = confirmDialog(page);
  await expect(dialog.getByRole("listitem")).toHaveText(rows);
  await shot(page, shotName);
  await dialog.getByRole("button", { name: "精算する", exact: true }).click();
  await expect(page.getByText("精算完了").first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(done).first()).toBeVisible();
  await expect(page.getByRole("link", { name: partner })).toHaveCount(0, { timeout: 30_000 });
}

async function expectSettled(page: Page, url: string) {
  await page.goto(url);
  const sum = await openSummary(page);
  await expect(sum.getByText("決済済み", { exact: true })).toBeVisible();
  return sum;
}

test("請求の側: 請求 2 件と支払 1 件を相殺 + 入金 → 取引先が表から消える → 詳細は決済済み → 取引先のログ", async ({
  page,
}) => {
  test.setTimeout(480_000);
  await logIn(page);
  const s = await seed(page);
  const a = await createOldInvoice(page, s);
  const b = await createTodayInvoice(page, s);
  const pay = await createPayment(page, s, "300");
  const p = panel(page, s.customer);
  const row = page.getByRole("row").filter({ has: page.getByRole("link", { name: s.customer, exact: true }) });
  let [aAmt, bAmt, pAmt] = [0, 0, 0];

  await test.step("表の行を押すと 1 回で開き、戻る 1 回で表に戻る", async () => {
    await page.goto("/settle");
    await expect(page.getByRole("heading", { name: "精算", level: 2 })).toBeVisible();
    await row.click();
    await expect(page).toHaveURL(new RegExp(`/settle\\?partner=${UUID}$`));
    await expect(page.getByRole("heading", { name: s.customer, level: 3 })).toBeVisible();
    await expect(row).toHaveAttribute("data-state", "selected");
    await page.goBack();
    await expect(page).toHaveURL(/\/settle$/);
    await expect(p).toHaveCount(0);
    await row.click();
    await expect(p).toBeVisible();
  });

  await test.step("3 件チェック済み・表のもらう／払う／差引・見込みの行・入金の欄は残り", async () => {
    [aAmt, bAmt, pAmt] = [await money(p, a.number), await money(p, b.number), await money(p, pay.number)];
    expect(aAmt).toBe(a.target);
    expect(bAmt).toBe(b.target);
    expect(pAmt).toBeGreaterThan(0);
    expect(pAmt).toBeLessThan(aAmt);
    for (const n of [a.number, b.number, pay.number]) await expect(unitBox(p, n)).toBeChecked();
    await expect(row).toContainText(yen(aAmt + bAmt));
    await expect(row).toContainText(yen(pAmt));
    await expect(row).toContainText(yen(aAmt + bAmt - pAmt));
    await expect(p.getByText(`相殺 ${yen(pAmt)} → 残り ${yen(aAmt + bAmt - pAmt)}（受取）`)).toBeVisible();
    await expect(p.getByRole("textbox", { name: "入金" })).toHaveValue(String(aAmt + bAmt - pAmt));
    await expect(p.getByRole("textbox", { name: "出金" })).toHaveCount(0);
    await expect(p.getByLabel("日付")).toHaveValue(jst());
    await shot(page, "settle-receivable-pc");
  });

  await test.step("チェックを外す・付けると見込みの行と欄の名前・既定の額が変わる", async () => {
    await unitBox(p, pay.number).click();
    await expect(p.getByText(`相殺 ${yen(0)} → 残り ${yen(aAmt + bAmt)}（受取）`)).toBeVisible();
    await expect(p.getByRole("textbox", { name: "入金" })).toHaveValue(String(aAmt + bAmt));
    await unitBox(p, pay.number).click();
    await unitBox(p, a.number).click();
    await unitBox(p, b.number).click();
    await expect(p.getByText(`相殺 ${yen(0)} → 残り ${yen(pAmt)}（支払）`)).toBeVisible();
    await expect(p.getByRole("textbox", { name: "出金" })).toHaveValue(String(pAmt));
    await expect(p.getByRole("textbox", { name: "入金" })).toHaveCount(0);
    await unitBox(p, a.number).click();
    await unitBox(p, b.number).click();
    await expect(p.getByRole("textbox", { name: "入金" })).toHaveValue(String(aAmt + bAmt - pAmt));
  });

  await test.step("額を 0 にしても相殺があるので押せ、確認は相殺の行だけ →［キャンセル］", async () => {
    await p.getByRole("textbox", { name: "入金" }).fill("0");
    await expect(settleButton(p)).toBeEnabled();
    await expect(p.getByText(nothing)).toHaveCount(0);
    await settleButton(p).click();
    const dialog = confirmDialog(page);
    await expect(dialog.getByRole("listitem")).toHaveText([`${a.number} × ${pay.number}  ${yen(pAmt)}`]);
    await dialog.getByRole("button", { name: "キャンセル" }).click();
    await expect(dialog).toHaveCount(0);
    await p.getByRole("textbox", { name: "入金" }).fill(String(aAmt + bAmt - pAmt));
  });

  await test.step("［精算する］→ 確認の行（相殺と入金）→ 精算完了 → 取引先が表から消える", async () => {
    await settleWith(
      page,
      p,
      s.customer,
      [
        `${a.number} × ${pay.number}  ${yen(pAmt)}`,
        `${a.number} に入金 ${yen(aAmt - pAmt)}`,
        `${b.number} に入金 ${yen(bAmt)}`,
      ],
      `相殺 1 件（${yen(pAmt)}）、入金 ${yen(aAmt + bAmt - pAmt)}。`,
      "settle-confirm-receivable",
    );
  });

  await test.step("請求 2 件と支払は決済済み、古い請求の相殺額、支払の相殺情報", async () => {
    await expect(summaryRow(await expectSettled(page, a.url), "相殺額")).toContainText(yen(pAmt));
    await expectSettled(page, b.url);
    await expectSettled(page, pay.url);
    await expect(page.getByRole("region", { name: "相殺情報" })).toContainText(a.number);
  });

  await test.step("取引先のログに「相殺」と「入金」", async () => {
    await page.goto("/settings/partners");
    await page.getByRole("link", { name: s.customer }).first().click();
    await expect(page).toHaveURL(new RegExp(`/settings/partners/${UUID}$`), { timeout: 30_000 });
    await page.goto(`/partners/${page.url().split("/").pop()}`);
    const rows = page.getByRole("table").getByRole("row");
    for (const title of ["相殺", "入金"])
      await expect(rows.filter({ has: page.getByRole("cell", { name: title, exact: true }) }).first()).toBeVisible();
  });
});

test("支払の側: 請求 1 件 < 支払 1 件を相殺 + 出金 → 両方決済済み・出金情報に 1 行", async ({ page }) => {
  test.setTimeout(420_000);
  await logIn(page);
  const s = await seed(page);
  const r = await createTodayInvoice(page, s);
  const pay = await createPayment(page, s, "2000");
  const p = panel(page, s.customer);

  await page.goto("/settle");
  await page
    .getByRole("row")
    .filter({ has: page.getByRole("link", { name: s.customer, exact: true }) })
    .click();
  await expect(p).toBeVisible();
  const [rAmt, pAmt] = [await money(p, r.number), await money(p, pay.number)];
  expect(pAmt).toBeGreaterThan(rAmt);
  await expect(p.getByText(`相殺 ${yen(rAmt)} → 残り ${yen(pAmt - rAmt)}（支払）`)).toBeVisible();
  await expect(p.getByRole("textbox", { name: "出金" })).toHaveValue(String(pAmt - rAmt));
  await expect(p.getByRole("textbox", { name: "入金" })).toHaveCount(0);

  await settleWith(
    page,
    p,
    s.customer,
    [`${r.number} × ${pay.number}  ${yen(rAmt)}`, `${pay.number} に出金 ${yen(pAmt - rAmt)}`],
    `相殺 1 件（${yen(rAmt)}）、出金 ${yen(pAmt - rAmt)}。`,
    "settle-confirm-payable",
  );
  await expectSettled(page, r.url);
  await expectSettled(page, pay.url);
  await expect(page.getByRole("region", { name: "出金情報" }).getByRole("listitem")).toHaveCount(1);
});

test("何もしない: 請求だけの取引先で額を 0 にすると［精算する］が押せず理由が出る", async ({ page }) => {
  test.setTimeout(300_000);
  await logIn(page);
  const s = await seed(page);
  const r = await createTodayInvoice(page, s);
  const p = panel(page, s.customer);

  await page.goto("/settle");
  await page
    .getByRole("row")
    .filter({ has: page.getByRole("link", { name: s.customer, exact: true }) })
    .click();
  await expect(p.getByText(`相殺 ${yen(0)} → 残り ${yen(r.target)}（受取）`)).toBeVisible();
  await expect(settleButton(p)).toBeEnabled();
  await p.getByRole("textbox", { name: "入金" }).fill("0");
  await expect(settleButton(p)).toBeDisabled();
  await expect(p.getByText(nothing)).toBeVisible();
  await expect(settleButton(p)).toHaveAccessibleDescription(nothing);
  // チェックを外すと側が無くなり、額の欄も消える
  await unitBox(p, r.number).click();
  await expect(p.getByRole("textbox", { name: "入金" })).toHaveCount(0);
  await expect(settleButton(p)).toBeDisabled();
  await expect(p.getByText(nothing)).toBeVisible();
});

test("スマホの幅: 取引先のカード → 開く → 全部の行のチェックに届く・下の固定の欄と［精算する］が見えて押せる → 精算できる", async ({
  page,
}) => {
  test.setTimeout(480_000);
  await logIn(page);
  const s = await seed(page);
  const a = await createOldInvoice(page, s);
  const b = await createTodayInvoice(page, s);
  const pay = await createPayment(page, s, "300");
  const p = panel(page, s.customer);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/settle");
  const card = page.getByRole("list", { name: "取引先" }).getByRole("link").filter({ hasText: s.customer });
  await expect(card).toBeVisible();
  await card.click();
  await expect(page).toHaveURL(new RegExp(`/settle\\?partner=${UUID}$`));
  await expect(card).toHaveAttribute("aria-current", "true");
  await expect(p).toBeVisible();

  // 下の固定の欄が画面の半分を超えて行を隠さない
  const sticky = (await p.locator(".sticky").boundingBox())!;
  expect(sticky.height).toBeLessThan(844 / 2);
  // どの行のチェックも、スクロールすれば固定の欄に隠れずに押せる（隠れていれば click が止まる）
  for (const n of [a.number, b.number, pay.number]) {
    await unitBox(p, n).click();
    await expect(unitBox(p, n)).not.toBeChecked();
    await unitBox(p, n).click();
    await expect(unitBox(p, n)).toBeChecked();
  }
  // 横にはみ出さず、行の金額は行の枠の中に 1 行で収まる
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(
    true,
  );
  for (const li of await p.getByRole("listitem").all()) {
    const m = li.locator("label .whitespace-nowrap");
    const [mb, lb] = [(await m.boundingBox())!, (await li.boundingBox())!];
    expect(mb.x + mb.width).toBeLessThanOrEqual(lb.x + lb.width);
    expect(await oneLine(m)).toBe(true);
  }
  expect(await oneLine(card.locator(".whitespace-nowrap"))).toBe(true);
  await expect(settleButton(p)).toBeInViewport({ ratio: 1 });
  await shot(page, "settle-390");

  const [aAmt, bAmt, pAmt] = [await money(p, a.number), await money(p, b.number), await money(p, pay.number)];
  await settleWith(
    page,
    p,
    s.customer,
    [
      `${a.number} × ${pay.number}  ${yen(pAmt)}`,
      `${a.number} に入金 ${yen(aAmt - pAmt)}`,
      `${b.number} に入金 ${yen(bAmt)}`,
    ],
    `相殺 1 件（${yen(pAmt)}）、入金 ${yen(aAmt + bAmt - pAmt)}。`,
    "settle-confirm-390",
  );
});
