// 責務: 取引先の画面と入出金の修正・取消・返金の主要フロー（過入金の知らせの［取引先を開く］→ 取引先詳細のカード → 返金 → 関連の返金がある入金の修正 → 取消 → 請求は未決済に戻る → 取引先一覧の絞り込みと 3 行 → 詳細へ、スマホの幅の修正のダイアログ）。入口（返金の行・別の取引先の id・?entry= と ?refund= の重なり・取り消した id を URL で）
import { expect, test, type Page } from "@playwright/test";

import { logIn, requireE2eUser } from "./log-in";
import {
  createInvoice,
  createSales,
  openSummary,
  overpayNotice,
  readAmounts,
  registerCash,
  seed,
  UUID,
  yen,
} from "./settlement-helpers";

test.beforeAll(requireE2eUser);

/** 取引先詳細の販売のカードの 1 行（ラベルと額） */
const salesCardRow = (page: Page, label: string) =>
  page.getByRole("region", { name: "販売" }).getByText(label, { exact: true }).locator("..");
const logLink = (page: Page, name: string) => page.getByRole("link", { name, exact: true });

test("取引先: 過入金 →［取引先を開く］→ 返金 → 関連の返金がある入金の修正 → 取消で請求は未決済 → 一覧の絞り込みと 3 行 → 詳細", async ({
  page,
}) => {
  test.setTimeout(420_000);
  await logIn(page);
  const s = await seed(page);
  await createSales(page, s);
  const invoice = await createInvoice(page, s.customer, await page.getByLabel("販売番号").inputValue());
  const target = invoice.target;

  await test.step("請求額 + 1,000 を入金 → 知らせの［取引先を開く］→ 取引先詳細・販売のカードの未充当入金 1,000 円（赤）", async () => {
    await registerCash(page, target + 1000);
    const notice = overpayNotice(page);
    await expect(notice).toContainText("余り 1,000 円を未充当入金にしました。");
    await notice.getByRole("button", { name: "取引先を開く" }).click();
    await expect(page).toHaveURL(new RegExp(`/partners/${UUID}$`), { timeout: 30_000 });
    await expect(page.getByRole("heading", { name: s.customer })).toBeVisible();
    await expect(salesCardRow(page, "未充当入金").locator(".text-destructive")).toHaveText(yen(1000));
  });

  await test.step("［返金］→ 1,000 を 400 にして返金 → ログに返金 -400 円、未充当 600 円", async () => {
    await page.getByRole("region", { name: "販売" }).getByRole("link", { name: "返金" }).click();
    const dialog = page.getByRole("dialog", { name: "未充当入金の返金" });
    const amount = dialog.getByLabel("返金する金額（円）");
    await expect(amount).toHaveValue("1000");
    await amount.fill("400");
    await dialog.getByRole("button", { name: "返金", exact: true }).click();
    await expect(dialog).toHaveCount(0, { timeout: 30_000 });
    await expect(page).not.toHaveURL(/refund=/);
    await expect(page.getByRole("row").filter({ has: logLink(page, "返金") })).toContainText("-400 円");
    await expect(salesCardRow(page, "未充当入金")).toContainText(yen(600));
  });

  await test.step("入金の行 → 修正で請求額 + 600 → 問い: はいで［修正する］が消え、いいえですぐ押せる → 取消済の入金・返金と新しい入金", async () => {
    await logLink(page, "入金").click();
    await expect(page).toHaveURL(/entry=/);
    const edit = page.getByRole("dialog", { name: "入金の修正" });
    await edit.getByLabel("入金額（円）").fill(String(target + 600));
    await edit.getByRole("button", { name: "修正", exact: true }).click();
    const ask = page.getByRole("alertdialog", { name: "入金の修正" });
    await expect(ask).toContainText("この入金には、400円の返金記録があります。");
    await expect(ask.getByRole("button", { name: "修正する" })).toBeDisabled();
    await ask.getByRole("radio", { name: /はい、実際に返した/ }).check();
    await expect(ask.getByRole("button", { name: "修正する" })).toHaveCount(0);
    await ask.getByRole("radio", { name: /いいえ、返していない/ }).check();
    // 修正は取消と違い約 3 秒の待ちが無い
    await expect(ask.getByRole("button", { name: "修正する" })).toBeEnabled({ timeout: 1000 });
    await ask.getByRole("button", { name: "修正する" }).click();
    await expect(edit).toHaveCount(0, { timeout: 30_000 });
    await expect(page).not.toHaveURL(/entry=/);
    await expect(overpayNotice(page)).toHaveCount(0);
    await expect(logLink(page, "入金（取消済）")).toBeVisible();
    await expect(logLink(page, "返金（取消済）")).toBeVisible();
    await expect(logLink(page, "入金")).toBeVisible();
    await expect(salesCardRow(page, "未充当入金")).toContainText(yen(600));
  });

  await test.step("スマホの幅: ログはカード。入金の行を押すと修正のダイアログが画面いっぱいで［修正］が見えて押せる →［キャンセル］で閉じる", async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    const log = page.getByRole("list", { name: "ログ" });
    await expect(log.getByRole("listitem").first()).toBeVisible();
    await log.getByRole("link", { name: "入金", exact: true }).click();
    await expect(page).toHaveURL(/entry=/);
    const edit = page.getByRole("dialog", { name: "入金の修正" });
    await expect(edit).toBeVisible();
    // 開くときの拡大（zoom-in-95）が終わるのを待って測る
    await expect.poll(async () => (await edit.boundingBox())!.width).toBeGreaterThanOrEqual(389);
    await expect(edit.getByRole("button", { name: "修正", exact: true })).toBeInViewport();
    await expect(edit.getByRole("button", { name: "修正", exact: true })).toBeEnabled();
    await edit.getByRole("button", { name: "キャンセル" }).click();
    await expect(edit).toHaveCount(0);
    await expect(page).not.toHaveURL(/entry=/);
    await page.setViewportSize({ width: 1280, height: 720 });
  });

  await test.step("新しい入金を取り消す → 確認は約 3 秒後に押せる → 取消済の行は薄く、押すと入金の内容", async () => {
    await logLink(page, "入金").click();
    await page.getByRole("dialog", { name: "入金の修正" }).getByRole("button", { name: "この入金を取り消す" }).click();
    const confirm = page.getByRole("alertdialog", { name: "入金の取消" });
    await expect(confirm.getByRole("button", { name: "取り消す" })).toBeDisabled();
    await expect(confirm.getByRole("button", { name: "取り消す" })).toBeEnabled({ timeout: 10_000 });
    await confirm.getByRole("button", { name: "取り消す" }).click();
    await expect(confirm).toHaveCount(0, { timeout: 30_000 });
    await expect(page).not.toHaveURL(/entry=/);
    await expect(logLink(page, "入金")).toHaveCount(0);
    await expect(logLink(page, "入金（取消済）")).toHaveCount(2);
    await expect(
      page
        .getByRole("row")
        .filter({ has: logLink(page, "入金（取消済）") })
        .first(),
    ).toHaveClass(/opacity-45/);
    await expect(salesCardRow(page, "未充当入金")).toContainText(yen(0));
    await logLink(page, "入金（取消済）").first().click();
    const summaryDialog = page.getByRole("dialog", { name: "入金の内容" });
    await expect(summaryDialog).toBeVisible();
    await summaryDialog.getByRole("button", { name: "閉じる" }).click();
    await expect(summaryDialog).toHaveCount(0);
    await expect(page).not.toHaveURL(/entry=/);
  });

  await test.step("請求は未決済・要精算の帯なし・残額は請求額。取引先の未入金 = 請求額", async () => {
    await expect(salesCardRow(page, "未入金")).toContainText(yen(target));
    await page.goto(invoice.url);
    await expect.poll(async () => (await readAmounts(page)).remaining).toBe(target);
    await expect((await openSummary(page)).getByText("未決済", { exact: true })).toBeVisible();
    await expect(page.getByRole("alert").filter({ hasText: "要精算" })).toHaveCount(0);
  });

  await test.step("ナビの取引先 → キーワードで取引先名 → 行の 3 行 →［✎］で詳細", async () => {
    await page.locator('a[href="/partners"]').click();
    await expect(page).toHaveURL(/\/partners$/);
    await page.getByRole("button", { name: "絞り込み条件" }).click();
    await page.getByLabel("キーワード").fill(s.customer);
    await page.getByRole("button", { name: "条件を適用" }).click();
    await expect(page).toHaveURL(/\/partners\?.*q=/);
    const rows = page.getByRole("row").filter({ hasText: s.customer });
    await expect(rows).toHaveCount(1);
    const sales = rows.getByRole("cell").nth(2);
    await expect(sales).toContainText(`未算入外税 ${yen(0)}`);
    await expect(sales).toContainText(`未入金${yen(target)}`);
    await expect(sales).toContainText(`未充当入金${yen(0)}`);
    await rows.getByRole("link", { name: `${s.customer} の詳細` }).click();
    await expect(page).toHaveURL(new RegExp(`/partners/${UUID}$`), { timeout: 30_000 });
    await expect(page.getByRole("heading", { name: s.customer })).toBeVisible();
  });
});

test("取引先詳細の入口（Review Focus 3・5）: 返金の行は修正のダイアログ、別の取引先の入金 id は開かない、?entry= と ?refund= は重ねない、取り消した入金は URL で開いても内容だけ", async ({
  page,
}) => {
  test.setTimeout(420_000);
  await logIn(page);
  const s = await seed(page);
  await page.goto("/settings/partners");
  await page.getByRole("link", { name: s.supplier }).first().click();
  await expect(page).toHaveURL(new RegExp(`/settings/partners/${UUID}$`), { timeout: 30_000 });
  const supplierId = page.url().split("/").pop()!;
  await createSales(page, s);
  const invoice = await createInvoice(page, s.customer, await page.getByLabel("販売番号").inputValue());
  await registerCash(page, invoice.target + 1000);
  await overpayNotice(page).getByRole("button", { name: "取引先を開く" }).click();
  await expect(page).toHaveURL(new RegExp(`/partners/${UUID}$`), { timeout: 30_000 });
  const partnerUrl = page.url();

  await page.getByRole("region", { name: "販売" }).getByRole("link", { name: "返金" }).click();
  const refundDialog = page.getByRole("dialog", { name: "未充当入金の返金" });
  await refundDialog.getByLabel("返金する金額（円）").fill("400");
  await refundDialog.getByRole("button", { name: "返金", exact: true }).click();
  await expect(refundDialog).toHaveCount(0, { timeout: 30_000 });
  await expect(page).not.toHaveURL(/refund=/);

  await test.step("返金の行（負）を押すと修正のダイアログ（額は -400）。正の額への修正は止まる（F-061 (1)）", async () => {
    // カードの［返金］と同じ名前なので、ログの表の中から引く
    await page.getByRole("table").getByRole("link", { name: "返金", exact: true }).click();
    await expect(page).toHaveURL(/entry=/);
    const edit = page.getByRole("dialog", { name: "入金の修正" });
    await expect(edit.getByLabel("入金額（円）")).toHaveValue("-400");
    await expect(edit.getByRole("button", { name: "この入金を取り消す" })).toBeVisible();
    await edit.getByLabel("入金額（円）").fill("400");
    await edit.getByRole("button", { name: "修正", exact: true }).click();
    await expect(page.getByText("返金は入金に変えられません。取り消してから登録し直してください。")).toBeVisible({
      timeout: 30_000,
    });
    await expect(edit).toBeVisible();
    await edit.getByRole("button", { name: "キャンセル" }).click();
    await expect(page).not.toHaveURL(/entry=/);
  });

  let entryId = "";
  await test.step("入金の id を別の取引先（仕入先）の詳細の ?entry= に入れても何も開かない", async () => {
    await logLink(page, "入金").click();
    await expect(page).toHaveURL(/entry=/);
    entryId = new URL(page.url()).searchParams.get("entry")!;
    await page.goto(`/partners/${supplierId}?entry=${entryId}`);
    await expect(page.getByRole("heading", { name: s.supplier })).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  await test.step("?entry= と ?refund= を両方入れると入金の修正だけが出て、返金のダイアログは出ない", async () => {
    await page.goto(`${partnerUrl}?entry=${entryId}&refund=receivable`);
    await expect(page.getByRole("dialog", { name: "入金の修正" })).toBeVisible();
    await expect(page.getByRole("dialog", { name: "未充当入金の返金" })).toHaveCount(0);
  });

  await test.step("入金を取り消す（返金は返していない）→ その id を URL で直接開くと内容だけ（修正・取消のボタンが無い）", async () => {
    await page.goto(`${partnerUrl}?entry=${entryId}`);
    await page.getByRole("dialog", { name: "入金の修正" }).getByRole("button", { name: "この入金を取り消す" }).click();
    const ask = page.getByRole("alertdialog", { name: "入金の取消" });
    await ask.getByRole("radio", { name: /いいえ、返していない/ }).check();
    await expect(ask.getByRole("button", { name: "取り消す" })).toBeEnabled({ timeout: 10_000 });
    await ask.getByRole("button", { name: "取り消す" }).click();
    await expect(ask).toHaveCount(0, { timeout: 30_000 });
    await expect(page).not.toHaveURL(/entry=/);

    await page.goto(`${partnerUrl}?entry=${entryId}`);
    const summaryDialog = page.getByRole("dialog", { name: "入金の内容" });
    await expect(summaryDialog).toBeVisible();
    await expect(summaryDialog.getByRole("button", { name: "修正", exact: true })).toHaveCount(0);
    await expect(summaryDialog.getByRole("button", { name: "この入金を取り消す" })).toHaveCount(0);
    await expect(page.getByRole("dialog", { name: "入金の修正" })).toHaveCount(0);
  });
});
