// 責務: 繰越（清算 4b）の主要フロー（古い請求 A の残りを新しい請求 B の帯から取り込む → 繰越情報とサマリ → A は決済済み → B を削除で A に要精算 → 取引先のログ、スマホの幅の帯とダイアログ）と、締め待ちの自動作成での取り込み（チェックのオン・オフ）
import { expect, test, type Locator, type Page } from "@playwright/test";

import { logIn, requireE2eUser } from "./log-in";
import {
  createInvoice,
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
const card = (page: Page) => page.getByRole("region", { name: "繰越情報" });
const band = (page: Page) => page.getByRole("status").filter({ hasText: "繰越の取込" });
const bandButton = (page: Page) => band(page).getByRole("button", { name: "繰越を取り込む" });
const importDialog = (page: Page) => page.getByRole("dialog", { name: "繰越の取込" });
const summaryRow = (sum: Locator, label: string) => sum.getByText(label, { exact: true }).locator("..");
const shot = async (target: Page | Locator, name: string) =>
  target.screenshot({ path: test.info().outputPath(`${name}.png`) });

/** 発行日が昨日の請求（販売日も昨日）。詳細の URL・番号・名称・請求額を返す */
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
    name: await page.getByLabel("名称＊").inputValue(),
    target: (await readAmounts(page)).target,
  };
}

/** 取引先詳細（/partners/<id>）を開く */
async function openPartner(page: Page, partner: string) {
  await page.goto("/settings/partners");
  await page.getByRole("link", { name: partner }).first().click();
  await expect(page).toHaveURL(new RegExp(`/settings/partners/${UUID}$`), { timeout: 30_000 });
  await page.goto(`/partners/${page.url().split("/").pop()}`);
}

test("繰越: B の帯から A を取り込む → 繰越情報とサマリ → A は決済済み → B を削除で A に要精算 → 取引先のログ（スマホの幅で取り込む）", async ({
  page,
}) => {
  test.setTimeout(420_000);
  await logIn(page);
  const s = await seed(page);

  await test.step("新規の画面の繰越情報は見出しだけ（「登録はありません」は出ない）", async () => {
    await page.goto("/invoices/new");
    await expect(card(page).getByRole("heading", { name: "繰越情報" })).toBeVisible();
    await expect(card(page).getByText("登録はありません")).toHaveCount(0);
  });

  const a = await createOldInvoice(page, s);
  await test.step("保存済みで繰越 0 件の A は「登録はありません」・帯なし", async () => {
    await expect(card(page).getByText("登録はありません")).toBeVisible();
    await expect(band(page)).toHaveCount(0);
  });

  await createSales(page, s);
  const b = await createInvoice(page, s.customer, await page.getByLabel("販売番号").inputValue());
  const bName = await page.getByLabel("名称＊").inputValue();

  await test.step("B の帯の本文と［繰越を取り込む］。直しかけ（名称を変える）の間は押せず注記、戻すと押せる", async () => {
    await expect(band(page)).toContainText(
      `同取引先に繰り越せる未入金が 1 件（合計 ${yen(a.target)}）あります。全部取り込むと元の要精算が解消されます。`,
    );
    await expect(bandButton(page)).toBeEnabled();
    await page.getByLabel("名称＊").fill(`${bName}-直し`);
    await expect(bandButton(page)).toBeDisabled();
    await expect(band(page).getByText("保存してから繰越を取り込めます")).toBeVisible();
    await page.getByLabel("名称＊").fill(bName);
    await expect(bandButton(page)).toBeEnabled();
    await expect(band(page).getByText("保存してから繰越を取り込めます")).toHaveCount(0);
    await shot(page, "carryover-band-pc");
  });

  await test.step("ダイアログ: A の行（番号と名称）は既定でチェック。全部外して［取り込む］→「未選択」でダイアログは開いたまま", async () => {
    await bandButton(page).click();
    const dialog = importDialog(page);
    const row = dialog.getByRole("checkbox", { name: new RegExp(a.number) });
    await expect(dialog.getByText(`${a.number}  ${a.name}（未入金 ${yen(a.target)}）`)).toBeVisible();
    await expect(row).toBeChecked();
    await shot(page, "carryover-dialog-pc");
    await row.click();
    await expect(row).not.toBeChecked();
    await dialog.getByRole("button", { name: "取り込む", exact: true }).click();
    await expect(page.getByText("未選択", { exact: true })).toBeVisible();
    await expect(page.getByText("取り込む元を選んでください。")).toBeVisible();
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "キャンセル" }).click();
    await expect(dialog).toHaveCount(0);
  });

  await test.step("スマホの幅（390）: 帯のボタンが見えて押せる → ダイアログは画面いっぱいで［取り込む］が見えて押せる →「繰越完了」", async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(bandButton(page)).toBeInViewport({ ratio: 1 });
    await shot(page, "carryover-band-390");
    await bandButton(page).click();
    const dialog = importDialog(page);
    // 開くときの拡大のアニメーションが終わってから測る
    await expect.poll(async () => (await dialog.boundingBox())?.width ?? 0).toBeGreaterThanOrEqual(389);
    const confirm = dialog.getByRole("button", { name: "取り込む", exact: true });
    await expect(confirm).toBeInViewport({ ratio: 1 });
    await shot(page, "carryover-dialog-390");
    await confirm.click();
    await expect(dialog).toHaveCount(0, { timeout: 30_000 });
    await expect(page.getByText("繰越完了", { exact: true })).toBeVisible();
    await expect(page.getByText("1 件を取り込みました。")).toBeVisible();
    await page.setViewportSize({ width: 1280, height: 720 });
  });

  await test.step("B: 帯が消え、繰越情報に 受入 · 未入金・元: A の番号 A の名称、サマリに「A の番号 からの繰越額」", async () => {
    await expect(band(page)).toHaveCount(0);
    await expect(card(page)).toContainText(`${jst().replaceAll("-", "/")}  受入 · 未入金  ${yen(a.target)}`);
    await expect(card(page)).toContainText(`元: ${a.number}  ${a.name}`);
    await expect.poll(async () => (await readAmounts(page)).target).toBe(b.target + a.target);
    await expect(summaryRow(await openSummary(page), `${a.number} からの繰越額`)).toContainText(yen(a.target));
    await shot(page, "carryover-card-pc");
  });

  await test.step("A: 決済済み・サマリに「B の番号 への繰越額」・帯なし・繰越情報は 送出 · 先: B", async () => {
    await page.goto(a.url);
    await expect(band(page)).toHaveCount(0);
    await expect(card(page)).toContainText(`送出 · 未入金  ${yen(a.target)}`);
    await expect(card(page)).toContainText(`先: ${b.number}  ${bName}`);
    const sum = await openSummary(page);
    await expect(sum.getByText("決済済み", { exact: true })).toBeVisible();
    await expect(summaryRow(sum, `${b.number} への繰越額`)).toContainText(yen(a.target));
  });

  await test.step("取引先のログに「繰越」（番号は B、額は繰越額）", async () => {
    await openPartner(page, s.customer);
    const row = page
      .getByRole("table")
      .getByRole("row")
      .filter({ has: page.getByRole("cell", { name: "繰越", exact: true }) });
    await expect(row).toHaveCount(1);
    await expect(row.getByRole("link", { name: b.number })).toHaveAttribute("href", new URL(b.url).pathname);
    await expect(row).toContainText(yen(a.target));
  });

  await test.step("B を削除 → A に要精算の帯 → ログは「繰越（取消済）」", async () => {
    await page.goto(b.url);
    await page.getByRole("button", { name: "この請求を削除" }).click();
    const del = page.getByRole("alertdialog", { name: "削除の確認" });
    await expect(del.getByRole("button", { name: "削除する" })).toBeEnabled({ timeout: 5000 });
    await del.getByRole("button", { name: "削除する" }).click();
    await expect(page).toHaveURL(/\/invoices$/, { timeout: 30_000 });
    await page.goto(a.url);
    await expect(page.getByRole("alert").filter({ hasText: "要精算" })).toBeVisible();

    await openPartner(page, s.customer);
    const rows = page.getByRole("table").getByRole("row");
    await expect(rows.filter({ has: page.getByRole("cell", { name: "繰越", exact: true }) })).toHaveCount(0);
    const cancelled = rows.filter({ has: page.getByRole("cell", { name: "繰越（取消済）", exact: true }) });
    await expect(cancelled).toHaveCount(1);
    await expect(cancelled).toContainText(yen(a.target));
  });
});

/** 締め待ち（請求側・今月）で自分の得意先だけ選び、［自動作成］→ 確認のチェックを見て（off なら外して）［実行］→ トーストの題 */
async function autoCreate(page: Page, customer: string, importCarryovers: boolean) {
  await page.goto("/closing");
  const group = page.getByRole("checkbox", { name: `${customer} をまとめて選ぶ` });
  await expect(group).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "すべて解除" }).click();
  await group.click();
  await page.getByRole("button", { name: "自動作成", exact: true }).click();
  const confirm = page.getByRole("alertdialog", { name: "請求の自動作成" });
  const check = confirm.getByRole("checkbox", { name: "未解消の差額を繰越として取り込む（既定オン）" });
  await expect(check).toBeChecked();
  if (!importCarryovers) await check.click();
  await shot(page, `auto-create-confirm-${importCarryovers ? "on" : "off"}`);
  await confirm.getByRole("button", { name: "実行" }).click();
  const title = page.locator("[data-sonner-toast] [data-title]").filter({ hasText: "1 件の請求を作成しました。" });
  await expect(title).toBeVisible({ timeout: 30_000 });
  return title;
}

/** 一覧から自動作成した請求（名称「得意先 M月分請求」で、番号が A でないもの）を開く */
async function openCreated(page: Page, customer: string, exclude: string[]) {
  await page.goto(`/invoices?q=${encodeURIComponent(customer)}`);
  const rows = page.getByRole("row").filter({ hasText: `${customer} ${Number(jst().slice(5, 7))}月分請求` });
  await expect(rows.first()).toBeVisible({ timeout: 30_000 });
  for (const row of await rows.all()) {
    const number = (await row.getByRole("cell").first().textContent()) ?? "";
    if (exclude.includes(number)) continue;
    await row.getByRole("link", { name: `${number} を編集` }).click();
    await expect(page).toHaveURL(new RegExp(`/invoices/${UUID}(\\?|$)`), { timeout: 30_000 });
    return number;
  }
  throw new Error("自動作成した請求が一覧に無い");
}

test("自動作成: チェックを外すと取り込まない → もう一度、チェックはオンのまま →「繰越取込 1 件。」が改行して出て、作った請求に A の繰越", async ({
  page,
}) => {
  test.setTimeout(420_000);
  await logIn(page);
  const s = await seed(page);
  const a = await createOldInvoice(page, s);

  let first = "";
  await test.step("チェックを外して［実行］→ トーストに「繰越取込」は出ず、作った請求に繰越は無い", async () => {
    await createSales(page, s);
    const title = await autoCreate(page, s.customer, false);
    expect(await title.evaluate((e) => (e as HTMLElement).innerText)).toBe("1 件の請求を作成しました。");
    await expect(page.getByText(/繰越取込/)).toHaveCount(0);
    first = await openCreated(page, s.customer, [a.number]);
    await expect(card(page).getByText("登録はありません")).toBeVisible();
  });

  await test.step("チェックはオンのまま［実行］→ トーストの題は 2 行（「繰越取込 1 件。」が改行して出る）", async () => {
    await createSales(page, s);
    const title = await autoCreate(page, s.customer, true);
    expect(await title.evaluate((e) => (e as HTMLElement).innerText)).toBe(
      "1 件の請求を作成しました。\n繰越取込 1 件。",
    );
    await shot(page, "auto-create-toast");
  });

  await test.step("作った請求の繰越情報に 受入・元: A、A は決済済み", async () => {
    await openCreated(page, s.customer, [a.number, first]);
    await expect(card(page)).toContainText(`受入 · 未入金  ${yen(a.target)}`);
    await expect(card(page)).toContainText(`元: ${a.number}  ${a.name}`);
    await page.goto(a.url);
    await expect((await openSummary(page)).getByText("決済済み", { exact: true })).toBeVisible();
  });
});
