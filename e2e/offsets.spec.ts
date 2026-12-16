// 責務: 相殺（清算 4a）の主要フロー（請求の詳細で支払を選んで相殺 → サマリ → 直しかけの止め → 保存 → メモだけの更新 → 取消 → スマホの幅の選択とカード → 取引先のログ）と入金繰越額（未充当を後の日付で充当 → 詳細のサマリと一覧）
import { expect, test, type Locator, type Page } from "@playwright/test";

import { logIn, requireE2eUser } from "./log-in";
import {
  createInvoice,
  createSales,
  createUnit,
  line,
  openSummary,
  overpayNotice,
  readAmounts,
  registerCash,
  saveUnit,
  seed,
  summary,
  UUID,
  yen,
  type Seed,
} from "./settlement-helpers";

test.beforeAll(requireE2eUser);

const card = (page: Page) => page.getByRole("region", { name: "相殺情報" });
const selectButton = (page: Page) => card(page).getByRole("button", { name: "相殺を選択" });
const offsetDialog = (page: Page) => page.getByRole("dialog", { name: "相殺の選択" });
const summaryRow = (sum: Locator, label: string) => sum.getByText(label, { exact: true }).locator("..");
const shot = async (target: Page | Locator, name: string) =>
  target.screenshot({ path: test.info().outputPath(`${name}.png`) });

/** 取引先（仕入先）から標準税率・外税・数量 1 の仕入を作り、番号を返す。インボイス未登録ならその場で登録する */
async function createPurchase(page: Page, s: Seed, supplier: string, unitPrice: string) {
  await page.goto("/");
  await page.getByRole("link", { name: s.category, exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/purchases/${UUID}$`));
  await page.getByRole("link", { name: "新規" }).click();
  await expect(page).toHaveURL(/\/new$/);
  await page.getByLabel("仕入先").selectOption({ label: supplier });
  const card = line(page, 1);
  await card.getByLabel("品目").selectOption({ label: s.spec });
  const unregistered = page.getByText("この仕入先はインボイス未登録です。");
  if (await unregistered.isVisible()) {
    await page.getByRole("button", { name: "インボイス登録を確認" }).click();
    const invoice = page.getByRole("dialog", { name: "インボイス登録を確認" });
    await invoice.getByLabel("登録番号").fill("1234567890123");
    await invoice.getByLabel("適用開始日").fill("2023-10-01");
    await invoice.getByRole("button", { name: "保存" }).click();
    await expect(unregistered).toHaveCount(0);
  }
  await card.getByLabel("税率").selectOption({ label: "標準税率（10%）" });
  await card.getByLabel(/^数量/).fill("1");
  await card.getByLabel("単価(円)").fill(unitPrice);
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await page.getByRole("alertdialog", { name: "保存の確認" }).getByRole("button", { name: "保存する" }).click();
  await expect(page).toHaveURL(new RegExp(`/purchases/${UUID}/${UUID}$`), { timeout: 30_000 });
  return { number: await page.getByLabel("仕入番号").inputValue(), url: page.url() };
}

/** 選択のダイアログで相手の行にチェックを付け、その行の「いま相殺に回せる額」を返す */
async function pick(dialog: Locator, number: string) {
  const label = dialog.locator("label").filter({ hasText: number });
  const room = Number(
    ((await label.textContent()) ?? "").match(/いま相殺に回せる額 ([\d,]+) 円/)![1].replace(/,/g, ""),
  );
  await dialog.getByRole("checkbox", { name: new RegExp(number) }).click();
  return room;
}

/** 詳細の［保存］→ 要精算の確認（相殺があるので出る）→ 続行して保存 → トースト */
async function saveWithOffset(page: Page) {
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await page.getByRole("alertdialog", { name: "要精算の確認" }).getByRole("button", { name: "続行して保存" }).click();
  await expect(page.getByText("請求を保存しました。").first()).toBeVisible({ timeout: 30_000 });
}

test("相殺: 請求の詳細で支払を選んで登録 → サマリ → 直しかけは選べない → 保存 → メモだけ更新 → 取消 → スマホの幅で登録 → 取引先のログ", async ({
  page,
}) => {
  test.setTimeout(420_000);
  await logIn(page);
  const s = await seed(page);
  // 得意先は仕入先も兼ねる（新規の取引先は仕入先に使用する）。同じ取引先の請求 R と支払 P を作る
  const salesUrl = await createSales(page, s);
  const r = await createInvoice(page, s.customer, await page.getByLabel("販売番号").inputValue());
  const purchase = await createPurchase(page, s, s.customer, "300");
  await createUnit(page, "/payments", s.customer, [purchase.number]);
  await page.getByRole("dialog", { name: "対象取引の選択" }).getByRole("button", { name: "反映" }).click();
  await saveUnit(page, "/payments");
  const p = await page.getByLabel("支払番号").inputValue();
  let amount = 0;

  await test.step("R の［選択］→ P を選んで［登録］→ カードに P の番号と額、サマリの相殺額と残額", async () => {
    await page.goto(r.url);
    await expect(card(page).getByText("登録はありません")).toBeVisible();
    await selectButton(page).click();
    const dialog = offsetDialog(page);
    const room = await pick(dialog, p);
    expect(room).toBeGreaterThan(0);
    amount = Math.min(room, r.target);
    await expect(dialog.getByText(`相殺額合計：${yen(amount)}`)).toBeVisible();
    await shot(page, "offset-dialog-pc");
    await dialog.getByRole("button", { name: "登録", exact: true }).click();
    await expect(dialog).toHaveCount(0, { timeout: 30_000 });
    await expect(card(page).getByRole("button", { name: new RegExp(p) })).toContainText(`相殺額 ${yen(amount)}`);
    await expect.poll(async () => (await readAmounts(page)).remaining).toBe(r.target - amount);
    await expect(summaryRow(await openSummary(page), "相殺額")).toContainText(yen(amount));
  });

  await test.step("開くと相殺内容の 4 行・メモ「—」・［取り消す］・相手の詳細へのリンク", async () => {
    await card(page)
      .getByRole("button", { name: new RegExp(p) })
      .click();
    await expect(card(page).getByText("相殺内容")).toBeVisible();
    await expect(card(page).getByText("相手の支払対象額（相殺前）")).toBeVisible();
    await expect(card(page).getByText("相殺後の請求対象額")).toBeVisible();
    await expect(card(page).getByRole("link", { name: "相手の詳細を開く" })).toBeVisible();
    // 浮かぶサマリを開いたままだとカードの右が隠れるので閉じてから撮る
    await summary(page).getByRole("button", { name: "サマリを閉じる" }).click();
    await shot(card(page), "offset-card-pc");
  });

  await test.step("仕入・販売の確認の文言: 相殺が超えない保存は要精算、単価を下げる保存は相殺の超過。まだ超えていない削除は要精算の補足のまま（WinUI は削除で見込みを見ない。どれも書かずに戻る）", async () => {
    await page.goto(purchase.url);
    await page.getByRole("button", { name: "保存", exact: true }).click();
    const reset = page.getByRole("alertdialog", { name: "要精算の確認" });
    await expect(reset).toContainText("交付済み、または出金や相殺がある支払の内容を変えます。");
    await reset.getByRole("button", { name: "キャンセル" }).click();
    await line(page, 1).getByLabel("単価(円)").fill("100");
    await page.getByRole("button", { name: "保存", exact: true }).click();
    await expect(reset).toContainText("相殺に回している額が、いま相殺できる額を超えています。");
    await expect(reset).toContainText("超えた分の相殺は自動で減り、相殺の相手も合わせて再計算されます。");
    await reset.getByRole("button", { name: "キャンセル" }).click();
    await page.getByRole("button", { name: "取引を削除" }).click();
    const del = page.getByRole("alertdialog", { name: "削除の確認" });
    await expect(del).toContainText("一覧に表示されなくなります。相殺額は必要に応じて自動で調整されます。出金のあとで");
    await expect(del).not.toContainText("超えた分の相殺");
    await del.getByRole("button", { name: "戻る" }).click();
    await page.goto(salesUrl);
    await page.getByRole("button", { name: "取引を削除" }).click();
    await expect(del).toContainText(
      "紐づけた仕入の残りに戻ります。相殺額は必要に応じて自動で調整されます。入金のあとで",
    );
    await expect(del).not.toContainText("超えた分の相殺");
    await del.getByRole("button", { name: "戻る" }).click();
    await page.goto(r.url);
  });

  await test.step("直しかけ（名称を変える）の間は［選択］と［取り消す］が押せず注記 → 保存すると押せる。相殺は残る", async () => {
    await card(page)
      .getByRole("button", { name: new RegExp(p) })
      .click();
    await page.getByLabel("名称＊").fill(`${s.customer}-直し`);
    await expect(selectButton(page)).toBeDisabled();
    await expect(card(page).getByRole("button", { name: "取り消す" })).toBeDisabled();
    await expect(card(page).getByText("保存してから相殺を変えられます")).toBeVisible();
    await saveWithOffset(page);
    await expect(selectButton(page)).toBeEnabled({ timeout: 30_000 });
    await expect(card(page).getByText("保存してから相殺を変えられます")).toHaveCount(0);
    await expect(card(page).getByRole("button", { name: new RegExp(p) })).toContainText(`相殺額 ${yen(amount)}`);
  });

  await test.step("メモだけ変えて［更新］→ ダイアログが閉じ、カードのメモが変わる", async () => {
    await selectButton(page).click();
    const dialog = offsetDialog(page);
    await expect(dialog.getByRole("checkbox", { name: new RegExp(p) })).toBeChecked();
    await dialog.getByLabel("メモ（全相殺共通）").fill("E2E相殺メモ");
    await dialog.getByRole("button", { name: "更新", exact: true }).click();
    await expect(dialog).toHaveCount(0, { timeout: 30_000 });
    const row = card(page).getByRole("button", { name: new RegExp(p) });
    if ((await row.getAttribute("aria-expanded")) !== "true") await row.click();
    await expect(card(page).getByText("E2E相殺メモ")).toBeVisible();
  });

  await test.step("［取り消す］→ 相殺の取消 → 相殺額 0 円・登録はありません", async () => {
    await card(page).getByRole("button", { name: "取り消す" }).click();
    const confirm = page.getByRole("alertdialog", { name: "相殺の取消" });
    await expect(confirm).toContainText("請求と支払の相殺が無くなります。入金や出金の記録はそのままです。");
    await confirm.getByRole("button", { name: "取り消す" }).click();
    await expect(card(page).getByText("登録はありません")).toBeVisible({ timeout: 30_000 });
    await expect.poll(async () => (await readAmounts(page)).remaining).toBe(r.target);
    await expect(summaryRow(await openSummary(page), "相殺額")).toHaveText(/相殺額\s*0 円$/);
  });

  await test.step("スマホの幅: 選択のダイアログは画面いっぱいで［登録］が見えて押せる。カードの行は 番号 名前 / 額 の 2 行", async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await selectButton(page).click();
    const dialog = offsetDialog(page);
    await pick(dialog, p);
    const box = (await dialog.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(389);
    expect(box.height).toBeGreaterThanOrEqual(843);
    const register = dialog.getByRole("button", { name: "登録", exact: true });
    await expect(register).toBeInViewport();
    await shot(page, "offset-dialog-390");
    await register.click();
    await expect(dialog).toHaveCount(0, { timeout: 30_000 });
    const row = card(page).getByRole("button", { name: new RegExp(p) });
    await expect(row).toContainText(`相殺額 ${yen(amount)}`);
    const head = (await row.getByText(new RegExp(`^${p}`)).boundingBox())!;
    const money = (await row.getByText(`相殺額 ${yen(amount)}`).boundingBox())!;
    expect(money.y).toBeGreaterThanOrEqual(head.y + head.height - 1);
    await row.click();
    await shot(card(page), "offset-card-390");
    await page.setViewportSize({ width: 1280, height: 720 });
  });

  await test.step("取引先のログに「相殺」と「相殺（取消済）」（番号は R、額は相殺額）", async () => {
    await page.goto("/settings/partners");
    await page.getByRole("link", { name: s.customer }).first().click();
    await expect(page).toHaveURL(new RegExp(`/settings/partners/${UUID}$`), { timeout: 30_000 });
    await page.goto(`/partners/${page.url().split("/").pop()}`);
    const rows = page.getByRole("table").getByRole("row");
    for (const title of ["相殺", "相殺（取消済）"]) {
      const row = rows.filter({ has: page.getByRole("cell", { name: title, exact: true }) });
      await expect(row).toHaveCount(1);
      await expect(row.getByRole("link", { name: r.number })).toHaveAttribute("href", new URL(r.url).pathname);
      await expect(row).toContainText(yen(amount));
    }
  });
});

test("入金繰越額: 過入金の未充当を別の請求へ翌日の日付で充当 → 詳細のサマリに入金繰越額、請求額と一覧の金額は対象額 − 繰越額", async ({
  page,
}) => {
  test.setTimeout(300_000);
  await logIn(page);
  const s = await seed(page);
  const numbers: string[] = [];
  for (let i = 0; i < 2; i++) {
    await createSales(page, s);
    numbers.push(await page.getByLabel("販売番号").inputValue());
  }
  const a = await createInvoice(page, s.customer, numbers[0]);
  await registerCash(page, a.target + 1000);
  await overpayNotice(page).getByRole("button", { name: "閉じる" }).click();
  const b = await createInvoice(page, s.customer, numbers[1]);
  const carried = Math.min(1000, b.target);
  const tomorrow = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo" }).format(Date.now() + 86_400_000);

  await test.step("B の帯の［充当する］→ 充当日を翌日 →［充当する］", async () => {
    await page
      .getByRole("status")
      .filter({ hasText: "未充当入金の充当" })
      .getByRole("button", { name: "充当する" })
      .click();
    const dialog = page.getByRole("dialog", { name: "未充当入金の充当" });
    await dialog.getByLabel(/^充当日/).fill(tomorrow);
    await dialog.getByRole("button", { name: "充当する" }).click();
    await expect(dialog).toHaveCount(0, { timeout: 30_000 });
  });

  await test.step("サマリ: 入金繰越額 - X 円、請求額は対象額 − X、残額は対象額 − X", async () => {
    await expect.poll(async () => (await readAmounts(page)).target).toBe(b.target - carried);
    expect((await readAmounts(page)).remaining).toBe(b.target - carried);
    const sum = await openSummary(page);
    await expect(summaryRow(sum, "入金繰越額")).toContainText(`- ${yen(carried)}`);
    await expect(summaryRow(sum, "入金額")).toHaveText(/入金額\s*0 円$/);
  });

  await test.step("一覧の金額も対象額 − X", async () => {
    await page.goto(`/invoices?q=${encodeURIComponent(b.number)}`);
    const row = page.getByRole("row").filter({ hasText: b.number });
    await expect(
      row.getByRole("cell", { name: (b.target - carried).toLocaleString("ja-JP"), exact: true }),
    ).toBeVisible();
  });
});
