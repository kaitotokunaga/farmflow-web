// 責務: 受注の主な流れ（ヘッダの［＋受注］で入力 → 受注ボードの一覧と不足の表 → 数量未定 → 販売にする → 済みは開けない → 直す → 削除 / スマホの幅で入力とボード / 同じ得意先の受注をまとめて販売にする / 停止された得意先の受注はまとめずに一覧へ戻す）
import { expect, test, type Page } from "@playwright/test";

import { logIn, requireE2eUser } from "./log-in";

test.beforeAll(requireE2eUser);

const unique = (p: string) => `${p}-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
const SHOT_DIR = process.env.ORDERS_SHOT_DIR ?? "test-results";
const PHONE = { width: 390, height: 844 };

/** 在庫管理を使う標準の区分（品目に「規格1」ができる）・品目・得意先。どれも E2E で始まる名前（後片付けが消す） */
async function seed(page: Page) {
  const category = unique("E2E受注区分");
  const item = unique("E2E受注品目");
  const customer = unique("E2E受注得意先");

  await page.getByRole("link", { name: "区分", exact: true }).click();
  await expect(page).toHaveURL(/\/settings\/item-categories$/);
  await page.getByRole("button", { name: "新規" }).click();
  const cDialog = page.getByRole("dialog", { name: "区分を追加" });
  await cDialog.getByLabel("名称").fill(category);
  await cDialog.getByRole("button", { name: "保存" }).click();
  await expect(page).toHaveURL(/\/settings\/item-categories\/[0-9a-f-]{36}$/, { timeout: 30_000 });
  await page.getByRole("checkbox", { name: "在庫管理を利用する" }).check();
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.getByText("区分を保存しました。").first()).toBeVisible();

  await page.getByRole("link", { name: "品目", exact: true }).click();
  await expect(page).toHaveURL(/\/settings\/items(\?|$)/);
  await page.getByRole("button", { name: "新規" }).click();
  const iDialog = page.getByRole("dialog", { name: "品目を追加" });
  await iDialog.getByLabel("名称").fill(item);
  await iDialog.getByLabel("区分").selectOption({ label: category });
  await iDialog.getByRole("button", { name: "保存" }).click();
  await expect(page).toHaveURL(/\/settings\/items\/[0-9a-f-]{36}/, { timeout: 30_000 });

  await addCustomer(page, customer);

  return { category, spec: `${item}：規格1`, customer };
}

/** 得意先の取引先を作る（E2E で始まる名前） */
async function addCustomer(page: Page, customer: string) {
  await page.locator(`a[href="/settings/partners"]`).click();
  await expect(page).toHaveURL(/\/settings\/partners$/);
  await page.getByRole("button", { name: "新規" }).click();
  const pDialog = page.getByRole("dialog", { name: "取引先を追加" });
  await pDialog.getByLabel("名称").fill(customer);
  await pDialog.getByRole("button", { name: "保存" }).click();
  await expect(page).toHaveURL(/\/settings\/partners\/[0-9a-f-]{36}$/, { timeout: 30_000 });
  await page.getByRole("checkbox", { name: "得意先に使用する" }).click();
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.getByText("取引先を保存しました。").first()).toBeVisible();
}

/** ヘッダの［＋受注］から受注を入れて保存し、受注ボードに戻る */
async function addOrder(
  page: Page,
  s: { category: string; spec: string; customer: string },
  o: { quantity: string; dueDate: string; memo: string },
) {
  await page.getByRole("link", { name: "＋受注" }).click();
  await expect(page).toHaveURL(/\/orders\/new$/);
  await page.getByLabel("得意先").selectOption({ label: s.customer });
  await page.getByLabel("区分").selectOption({ label: s.category });
  await page.getByLabel("品目：規格").selectOption({ label: s.spec });
  await page.getByLabel("数量").fill(o.quantity);
  await page.getByLabel("予定日").fill(o.dueDate);
  await page.getByLabel("メモ").fill(o.memo);
  await page.getByRole("button", { name: "保存" }).click();
  await expect(page).toHaveURL(/\/orders$/, { timeout: 30_000 });
}

const noHorizontalOverflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

/** 不足の表の「数量未定の受注 n 件」の n（出ていなければ 0） */
async function undecidedCount(page: Page) {
  const text = await page
    .getByText(/^数量未定の受注 \d+ 件$/)
    .textContent({ timeout: 2_000 })
    .catch(() => null);
  return text ? Number(/(\d+)/.exec(text)![1]) : 0;
}

test("受注: ［＋受注］で入力 → 一覧と不足の表 → 数量未定 → 販売にする → 済みは開けない → 直す → 削除", async ({
  page,
}) => {
  test.setTimeout(300_000);
  await logIn(page);
  const s = await seed(page);
  const memo1 = unique("E2E受注メモ1");
  const memo2 = unique("E2E受注メモ2");
  const list = page.getByRole("table", { name: "受注" });
  const completedMessage = page.getByText("この受注はもう販売になっています。");

  await test.step("1. 入れた受注が一覧に、その規格が不足の表に（在庫が無いので不足も同じ数と ⚠）", async () => {
    await page.goto("/");
    await addOrder(page, s, { quantity: "3", dueDate: "2099-12-30", memo: memo1 });
    const row = list.getByRole("row").filter({ hasText: memo1 });
    await expect(row).toContainText(s.customer);
    await expect(row).toContainText(s.spec);
    await expect(row).toContainText("2099/12/30");
    await expect(row.getByRole("cell").nth(4)).toHaveText(/^3/);
    const boardRow = page.getByRole("table", { name: "不足" }).getByRole("row").filter({ hasText: s.spec });
    await expect(boardRow.getByRole("cell").nth(1)).toHaveText(/^3\D/);
    await expect(boardRow.getByRole("cell").nth(2)).toHaveText(/^0\D/);
    await expect(boardRow.getByRole("cell").nth(3)).toHaveText(/^3\D.*⚠$/);
  });

  await test.step("6. サイドバーの「受注」に件数、ヘッダの名前は「受注」", async () => {
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("受注");
    await expect(page.getByRole("link", { name: /^受注\s*\d+$/ })).toBeVisible();
  });

  await test.step("2. 数量を空で保存 → 一覧に「数量未定」、表の下に「数量未定の受注 n 件」", async () => {
    const before = await undecidedCount(page);
    await addOrder(page, s, { quantity: "", dueDate: "2099-12-31", memo: memo2 });
    await expect(list.getByRole("row").filter({ hasText: memo2 })).toContainText("数量未定");
    await expect(page.getByText(`数量未定の受注 ${before + 1} 件`)).toBeVisible();
    await page.screenshot({ path: `${SHOT_DIR}/orders-board.png`, fullPage: true });
  });

  await test.step("3. ［販売にする］→ 販売の新規に中身 → 保存で一覧から消える → 同じ URL は受注ボードへ戻す", async () => {
    await list.getByRole("row").filter({ hasText: memo1 }).getByRole("link", { name: "販売にする" }).click();
    await expect(page).toHaveURL(/\/sales\/new\?order=[0-9a-f-]{36}$/);
    const orderUrl = page.url();
    await expect(page.getByLabel("得意先").locator("option:checked")).toHaveText(s.customer);
    const card = page.getByRole("group", { name: "明細 No.01" });
    await expect(card.getByLabel("品目").locator("option:checked")).toHaveText(s.spec);
    await expect(card.getByLabel(/^数量/)).toHaveValue("3");
    await card.getByLabel("単価(円)").fill("100");

    await page.getByRole("button", { name: "保存", exact: true }).click();
    await page.getByRole("alertdialog", { name: "保存の確認" }).getByRole("button", { name: "保存する" }).click();
    const shortage = page.getByRole("alertdialog", { name: "在庫不足の確認" });
    const saved = page.getByText("販売を保存しました。").first();
    await expect(shortage.or(saved)).toBeVisible({ timeout: 30_000 });
    if (await shortage.isVisible()) await shortage.getByRole("button", { name: "保存する" }).click();
    await expect(page).toHaveURL(/\/sales\/[0-9a-f-]{36}$/, { timeout: 30_000 });
    // 保存の後の読み直しで受注ボードへ戻されない（済みにした受注の画面を読み直さない）
    await expect(page.getByLabel("販売番号")).toHaveValue(/^S-\d{6}-\d{3}$/);
    await page.waitForLoadState("networkidle");
    expect(page.url()).toMatch(/\/sales\/[0-9a-f-]{36}$/);
    await expect(completedMessage).toHaveCount(0);

    await page.goto("/orders");
    await expect(list.getByRole("row").filter({ hasText: memo2 })).toBeVisible();
    await expect(list.getByRole("row").filter({ hasText: memo1 })).toHaveCount(0);
    await page.goto(orderUrl);
    await expect(page).toHaveURL(/\/orders\?completed=1$/);
    await expect(page.getByText("この受注はもう販売になっています。")).toBeVisible();
  });

  await test.step("4. 直しで数量を替える → 一覧の数が替わる → ［削除］で一覧から消える", async () => {
    await list.getByRole("row").filter({ hasText: memo2 }).getByRole("link", { name: "直す" }).click();
    await expect(page).toHaveURL(/\/orders\/[0-9a-f-]{36}$/);
    await expect(page.getByLabel("メモ")).toHaveValue(memo2);
    await page.getByLabel("数量").fill("5");
    await page.getByRole("button", { name: "保存" }).click();
    await expect(page).toHaveURL(/\/orders$/, { timeout: 30_000 });
    await expect(list.getByRole("row").filter({ hasText: memo2 }).getByRole("cell").nth(4)).toHaveText(/^5/);

    await list.getByRole("row").filter({ hasText: memo2 }).getByRole("link", { name: "直す" }).click();
    await expect(page).toHaveURL(/\/orders\/[0-9a-f-]{36}$/);
    await page.getByRole("button", { name: "削除" }).click();
    // 取り返しのつかない操作なので約 3 秒は押せない（押せるようになるまで click が待つ）
    await page.getByRole("alertdialog", { name: "削除の確認" }).getByRole("button", { name: "削除する" }).click();
    await expect(page).toHaveURL(/\/orders$/, { timeout: 30_000 });
    await expect(list.getByRole("row").filter({ hasText: memo2 })).toHaveCount(0);
    // 削除の後の読み直しで「もう販売になっています」に変わらない
    await page.waitForLoadState("networkidle");
    expect(page.url()).toMatch(/\/orders$/);
    await expect(completedMessage).toHaveCount(0);
  });
});

test("受注: スマホの幅で入力して、ボードは横にはみ出さず一覧はカード", async ({ page }) => {
  test.setTimeout(180_000);
  await logIn(page);
  const s = await seed(page);
  const memo = unique("E2E受注スマホ");

  await page.setViewportSize(PHONE);
  await page.goto("/");
  await page.getByRole("link", { name: "＋受注" }).click();
  await expect(page).toHaveURL(/\/orders\/new$/);
  expect(await noHorizontalOverflow(page)).toBe(true);
  await page.goto("/");
  await addOrder(page, s, { quantity: "2.5", dueDate: "2099-12-30", memo });

  const card = page.getByRole("list", { name: "受注" }).getByRole("listitem").filter({ hasText: memo });
  await expect(card).toContainText(s.customer);
  await expect(card).toContainText(s.spec);
  await expect(card).toContainText(/2\.5/);
  await expect(card.getByRole("link", { name: "販売にする" })).toBeVisible();
  await expect(page.getByRole("table", { name: "不足" }).getByRole("row").filter({ hasText: s.spec })).toContainText(
    "⚠",
  );
  expect(await noHorizontalOverflow(page)).toBe(true);
  await page.screenshot({ path: `${SHOT_DIR}/orders-board-390.png`, fullPage: true });

  // カードでも選べて、帯が出る
  await card.getByRole("checkbox").click();
  const band = page.getByRole("region", { name: "選んだ受注" });
  await expect(band).toContainText("1 件を選択中");
  await expect(band.getByRole("link", { name: "選んだ受注を販売にする" })).toBeVisible();
  expect(await noHorizontalOverflow(page)).toBe(true);
  await page.screenshot({ path: `${SHOT_DIR}/orders-board-390-selected.png`, fullPage: true });
});

test("受注: 同じ得意先の 2 件を選んで 1 件の販売にする。得意先が違えばまとめられない", async ({ page }) => {
  test.setTimeout(300_000);
  await logIn(page);
  const s = await seed(page);
  const other = unique("E2E受注得意先別");
  await addCustomer(page, other);
  const memoA = unique("E2Eまとめ1");
  const memoB = unique("E2Eまとめ2");
  const memoC = unique("E2Eまとめ別");
  await page.goto("/");
  await addOrder(page, s, { quantity: "3", dueDate: "2099-12-30", memo: memoA });
  await addOrder(page, s, { quantity: "2", dueDate: "2099-12-30", memo: memoB });
  await addOrder(page, { ...s, customer: other }, { quantity: "1", dueDate: "2099-12-30", memo: memoC });

  const list = page.getByRole("table", { name: "受注" });
  const row = (memo: string) => list.getByRole("row").filter({ hasText: memo });
  const band = page.getByRole("region", { name: "選んだ受注" });

  await test.step("得意先の違う 2 件はボタンが押せず、文言が出る", async () => {
    await row(memoA).getByRole("checkbox").click();
    await row(memoC).getByRole("checkbox").click();
    await expect(band).toContainText("2 件を選択中");
    await expect(band.getByText("同じ得意先の受注だけまとめられます。")).toBeVisible();
    const disabled = band.getByRole("button", { name: "選んだ受注を販売にする" });
    await expect(disabled).toBeDisabled();
    await expect(disabled).toHaveAccessibleDescription("同じ得意先の受注だけまとめられます。");
    await row(memoC).getByRole("checkbox").click();
  });

  await test.step("同じ得意先の 2 件 → 明細 2 行の販売 → 保存で一覧から 2 件とも消える", async () => {
    await row(memoB).getByRole("checkbox").click();
    await expect(band).toContainText("2 件を選択中");
    await expect(band.getByText("同じ得意先の受注だけまとめられます。")).toHaveCount(0);
    await band.getByRole("link", { name: "選んだ受注を販売にする" }).click();
    await expect(page).toHaveURL(/\/sales\/new\?order=[0-9a-f-]{36}&order=[0-9a-f-]{36}$/);
    await expect(page.getByLabel("得意先").locator("option:checked")).toHaveText(s.customer);
    const cards = [page.getByRole("group", { name: "明細 No.01" }), page.getByRole("group", { name: "明細 No.02" })];
    for (const [i, quantity] of ["3", "2"].entries()) {
      await expect(cards[i].getByLabel("品目").locator("option:checked")).toHaveText(s.spec);
      await expect(cards[i].getByLabel(/^数量/)).toHaveValue(quantity);
      await cards[i].getByLabel("単価(円)").fill("100");
    }
    await expect(page.getByRole("group", { name: "明細 No.03" })).toHaveCount(0);

    await page.getByRole("button", { name: "保存", exact: true }).click();
    await page.getByRole("alertdialog", { name: "保存の確認" }).getByRole("button", { name: "保存する" }).click();
    const shortage = page.getByRole("alertdialog", { name: "在庫不足の確認" });
    const saved = page.getByText("販売を保存しました。").first();
    await expect(shortage.or(saved)).toBeVisible({ timeout: 30_000 });
    if (await shortage.isVisible()) await shortage.getByRole("button", { name: "保存する" }).click();
    await expect(page).toHaveURL(/\/sales\/[0-9a-f-]{36}$/, { timeout: 30_000 });
    await expect(page.getByLabel("販売番号")).toHaveValue(/^S-\d{6}-\d{3}$/);

    await page.goto("/orders");
    await expect(row(memoC)).toBeVisible();
    await expect(row(memoA)).toHaveCount(0);
    await expect(row(memoB)).toHaveCount(0);
  });
});

test("受注: 得意先が停止された受注を 2 件まとめようとすると、受注の一覧へ戻して知らせる", async ({ page }) => {
  test.setTimeout(300_000);
  await logIn(page);
  const s = await seed(page);
  const customerUrl = page.url(); // seed は得意先の画面で終わる
  const memoA = unique("E2E停止まとめ1");
  const memoB = unique("E2E停止まとめ2");
  await page.goto("/");
  await addOrder(page, s, { quantity: "3", dueDate: "2099-12-30", memo: memoA });
  await addOrder(page, s, { quantity: "2", dueDate: "2099-12-30", memo: memoB });

  await page.goto(customerUrl);
  await page.getByRole("button", { name: "利用を停止する" }).click();
  const confirm = page.getByRole("alertdialog", { name: "利用停止" });
  await confirm.getByRole("button", { name: "停止する" }).click();
  await expect(page.getByText("利用停止中")).toBeVisible();

  await page.goto("/orders");
  const list = page.getByRole("table", { name: "受注" });
  await list.getByRole("row").filter({ hasText: memoA }).getByRole("checkbox").click();
  await list.getByRole("row").filter({ hasText: memoB }).getByRole("checkbox").click();
  const band = page.getByRole("region", { name: "選んだ受注" });
  await expect(band).toContainText("2 件を選択中");
  await band.getByRole("link", { name: "選んだ受注を販売にする" }).click();
  await expect(page).toHaveURL(/\/orders\?stopped=1$/, { timeout: 30_000 });
  await expect(
    page.getByText("停止された得意先の受注は、まとめて販売にできません。1 件ずつ販売にしてください。"),
  ).toBeVisible();
  // 受注は残る（済みにしない）
  await expect(list.getByRole("row").filter({ hasText: memoA })).toBeVisible();
  await expect(list.getByRole("row").filter({ hasText: memoB })).toBeVisible();
});
