// 責務: 請求書・支払明細書の帳票（印刷 A）の主要フロー（詳細のボタンから新しいタブで帳票 → <title>・文言・金額・表の見た目 →
//       印刷の媒体で帯が消え PDF は 1 ページ、明細の多い請求は 2 ページ以上で各ページに表の見出しとページ番号、
//       請求の id で支払明細書は 404、未保存の変更では押せない、
//       清算重量未確定の支払は知らせだけで帳票を開かず、URL を直接開いても帳票でなく同じ文言、スマホの幅でも紙は縮まない）
//       と、印刷内容調整（印刷 B。マージ → 帳票の明細が 1 行 → 解除で戻る、規格表示を切ると帳票に規格が出ない、支払には無い）
import { inflateSync } from "node:zlib";

import { expect, test, type Page } from "@playwright/test";

import { logIn, requireE2eUser } from "./log-in";
import {
  confirmShortage,
  createCategoryAndItem,
  createInvoice,
  createPurchase,
  createSales,
  createUnit,
  line,
  saveUnit,
  seed,
  type Seed,
} from "./settlement-helpers";

test.beforeAll(requireE2eUser);

const printYen = (n: number) => `¥${n.toLocaleString("ja-JP")}`;
const toolbar = (page: Page) => page.getByRole("toolbar", { name: "帳票の操作" });

/** PDF のページ数（依存を足さずに読む。/Type /Pages の /Count、読めなければ /Type /Page の数） */
function pdfPages(pdf: Buffer) {
  const s = pdf.toString("latin1");
  const count = s.match(/\/Type\s*\/Pages\b[^>]*?\/Count\s+(\d+)/)?.[1];
  return count ? Number(count) : (s.match(/\/Type\s*\/Page\b(?!s)/g) ?? []).length;
}

/** PDF の各ページの内容（/Kids の順に /Contents の stream を展開）。Chromium の PDF の形（object stream を使わない）に頼る */
function pdfPageContents(pdf: Buffer) {
  const s = pdf.toString("latin1");
  const obj = (id: string) => {
    const start = s.search(new RegExp(`\\b${id} 0 obj\\b`));
    return { start, text: s.slice(start, s.indexOf("endobj", start)) };
  };
  const kids = [...s.match(/\/Type \/Pages\b[^]*?\/Kids \[([^\]]*)\]/)![1].matchAll(/(\d+) 0 R/g)].map((m) => m[1]);
  return kids.map((kid) => {
    const contents = obj(obj(kid).text.match(/\/Contents (\d+) 0 R/)![1]);
    const head = contents.text.match(/^[^]*?>>\s*stream\r?\n/)![0];
    const start = contents.start + head.length;
    return inflateSync(pdf.subarray(start, start + Number(head.match(/\/Length (\d+)/)![1]))).toString("latin1");
  });
}
const textRuns = (content: string) => (content.match(/\bBT\b/g) ?? []).length;

/** 印刷の媒体にして、紙の高さを測り終えてから PDF にする（測る前だとページ番号の差し込みが決まっていない） */
async function printPdf(page: Page) {
  await expect(toolbar(page)).toHaveAttribute("data-measured", "");
  await page.emulateMedia({ media: "print" });
  return page.pdf({ preferCSSPageSize: true });
}

/** 得意先に n 行の販売を作り、販売番号を返す（数量 1・単価 1,000） */
async function createLongSales(page: Page, s: Seed, n: number) {
  await page.goto("/sales/new");
  await page.getByLabel("得意先").selectOption({ label: s.customer });
  for (let i = 1; i <= n; i++) {
    if (i > 1) await page.getByRole("button", { name: "＋ 明細を追加" }).click();
    const card = line(page, i);
    await card.getByLabel("区分", { exact: true }).selectOption({ label: s.category });
    await card.getByLabel("品目").selectOption({ label: s.spec });
    await card.getByLabel("仕入先").selectOption({ label: s.supplier });
    await card.getByLabel(/^数量/).fill("1");
    await card.getByLabel("単価(円)").fill("1000");
  }
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await page.getByRole("alertdialog", { name: "保存の確認" }).getByRole("button", { name: "保存する" }).click();
  await confirmShortage(page);
  return page.getByLabel("販売番号").inputValue();
}

/** 区分の「帳票印刷時に規格を印字する」を入にする（規格を利用する区分の既定は切） */
async function printSpecOn(page: Page, category: string) {
  await page.goto("/settings/item-categories");
  await page.getByRole("main").getByRole("link", { name: category }).click();
  await expect(page).toHaveURL(/\/settings\/item-categories\/[0-9a-f-]{36}$/);
  await page.getByRole("checkbox", { name: "帳票印刷時に規格を印字する" }).click();
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.getByText("区分を保存しました。").first()).toBeVisible();
}

/** 1・2 行目は外税で数量 2・3、3 行目は内税で数量 1（どれも単価 1,000・同じ品目）の販売を作り、販売番号を返す */
async function createMergeSales(page: Page, s: Seed) {
  await page.goto("/sales/new");
  await page.getByLabel("得意先").selectOption({ label: s.customer });
  for (const [i, quantity] of ["2", "3", "1"].entries()) {
    if (i > 0) await page.getByRole("button", { name: "＋ 明細を追加" }).click();
    const card = line(page, i + 1);
    await card.getByLabel("区分", { exact: true }).selectOption({ label: s.category });
    await card.getByLabel("品目").selectOption({ label: s.spec });
    await card.getByLabel("仕入先").selectOption({ label: s.supplier });
    await card.getByLabel(/^数量/).fill(quantity);
    await card.getByLabel("単価(円)").fill("1000");
    if (i === 2) await card.getByRole("button", { name: "内税", exact: true }).click();
  }
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await page.getByRole("alertdialog", { name: "保存の確認" }).getByRole("button", { name: "保存する" }).click();
  await confirmShortage(page);
  return page.getByLabel("販売番号").inputValue();
}

test("印刷内容調整: 2 件未満の警告 → 合わない行はチェックできない → マージで帳票の明細が 1 行・数量は合計 → 解除で戻る → 規格表示を切ると帳票に規格が出ない", async ({
  page,
}) => {
  test.setTimeout(420_000);
  await logIn(page);
  const s = await seed(page);
  await printSpecOn(page, s.category);
  const n = await createMergeSales(page, s);
  const invoice = await createInvoice(page, s.customer, n);
  const dialog = page.getByRole("dialog", { name: "印刷内容調整" });
  const printRows = page.locator("table.ps-items tbody tr");
  const open = async () => {
    await page.goto(invoice.url);
    await page.getByRole("button", { name: "印刷内容調整" }).click();
    await expect(dialog).toBeVisible();
  };
  const done = async () => {
    await dialog.getByRole("button", { name: "完了" }).click();
    await expect(dialog).toHaveCount(0, { timeout: 30_000 });
  };

  await open();
  await expect(dialog).toContainText("この表が請求書／支払明細書の明細です。");
  await test.step("1 行だけで［選択した行をマージ］は 2 件以上の警告。内税の行はチェックできなくなる", async () => {
    await dialog.getByRole("checkbox", { name: `${n} の 1 行目を選ぶ` }).click();
    await expect(dialog.getByRole("checkbox", { name: `${n} の 3 行目を選ぶ` })).toHaveCount(0);
    await dialog.getByRole("button", { name: "選択した行をマージ" }).click();
    await expect(dialog.getByRole("alert")).toHaveText("マージするには明細を2件以上選んでください。");
  });

  await test.step("2 行でマージ → マージ行と内訳 2 行 →［完了］→ 帳票の明細は 2 行（マージ行は数量 5）", async () => {
    await dialog.getByRole("checkbox", { name: `${n} の 2 行目を選ぶ` }).click();
    await expect(dialog.getByRole("alert")).toHaveCount(0);
    await dialog.getByRole("button", { name: "選択した行をマージ" }).click();
    await expect(dialog.getByRole("button", { name: "マージ 1 を解除" })).toBeVisible();
    await expect(dialog.getByText("└", { exact: true })).toHaveCount(2);
    await expect(dialog.getByRole("checkbox", { name: `${n} の 3 行目を選ぶ` })).toBeVisible();
    await done();
    await page.goto(`${invoice.url}/print`);
    await expect(printRows).toHaveCount(2);
    await expect(page.locator("td.ps-c-quantity").getByText("5", { exact: true })).toHaveCount(1);
  });

  await test.step("［解除］→［完了］→ 帳票の明細は 3 行に戻る", async () => {
    await open();
    await dialog.getByRole("button", { name: "マージ 1 を解除" }).click();
    await done();
    await page.goto(`${invoice.url}/print`);
    await expect(printRows).toHaveCount(3);
  });

  await test.step("1 行目の規格表示を切 →［完了］→ 帳票で規格が出るのは 2 行", async () => {
    await expect(page.locator("td.ps-c-name").filter({ hasText: "：規格1" })).toHaveCount(3);
    await open();
    const spec = dialog.getByRole("switch", { name: `${n} の 1 行目の規格表示` });
    await expect(spec).toBeChecked();
    await spec.click();
    await done();
    await page.goto(`${invoice.url}/print`);
    await expect(page.locator("td.ps-c-name").filter({ hasText: "：規格1" })).toHaveCount(2);
  });
});

test("請求書: ［請求書を印刷］で新しいタブに帳票 → 題・宛名・金額・<title>・表の見た目 → 印刷では帯が消えて 1 ページ・ページ番号なし → 未保存の変更では押せない", async ({
  page,
  context,
}) => {
  test.setTimeout(300_000);
  await logIn(page);
  const s = await seed(page);
  await createSales(page, s);
  const invoice = await createInvoice(page, s.customer, await page.getByLabel("販売番号").inputValue());

  const [sheet] = await Promise.all([
    context.waitForEvent("page"),
    page.getByRole("link", { name: "請求書を印刷" }).click(),
  ]);
  await expect(sheet).toHaveURL(new RegExp(`/invoices/[0-9a-f-]{36}/print$`));
  await expect(sheet.getByRole("heading", { name: "請求書", level: 1 })).toBeVisible();
  await expect(sheet.getByText(`${s.customer} 様`, { exact: true })).toBeVisible();
  const amount = sheet.locator(".ps-amount");
  await expect(amount.getByText("ご請求金額（税込）")).toBeVisible();
  await expect(amount.getByText(printYen(invoice.target), { exact: true })).toBeVisible();
  await expect(sheet).toHaveTitle(`${s.customer}_${invoice.number}`);

  await test.step("表の見出しの地は #AB5D7B、金額の値は右寄せ", async () => {
    const table = sheet.locator("table.ps-items");
    await expect(table.getByRole("columnheader", { name: "金額（税抜）" })).toHaveCSS(
      "background-color",
      "rgb(171, 93, 123)",
    );
    await expect(table.locator("td.ps-c-amount").first()).toHaveCSS("text-align", "right");
  });

  await test.step("印刷の媒体: 帯が見えず、ページ番号は差し込まず、PDF は 1 ページ", async () => {
    const pdf = await printPdf(sheet);
    await expect(toolbar(sheet)).toBeHidden();
    await expect(sheet.locator("style[data-page-number]")).toHaveCount(0);
    expect(pdfPages(pdf)).toBe(1);
  });

  await test.step("幅 390: 紙は縮まず（A4 の幅）、横にスクロールできる", async () => {
    await sheet.emulateMedia({ media: "screen" });
    await sheet.setViewportSize({ width: 390, height: 844 });
    const paper = (await sheet.locator(".print-sheet").boundingBox())!;
    expect(Math.round(paper.width)).toBe(794);
    expect(await sheet.evaluate(() => document.documentElement.scrollWidth)).toBeGreaterThan(390);
    await sheet.close();
  });

  await test.step("名称を直すと押せず「保存してから印刷できます」", async () => {
    await page.getByLabel("名称＊").fill(`${await page.getByLabel("名称＊").inputValue()}x`);
    const button = page.getByRole("button", { name: "請求書を印刷" });
    await expect(button).toBeDisabled();
    await expect(button).toHaveAccessibleDescription("保存してから印刷できます");
    const adjust = page.getByRole("button", { name: "印刷内容調整" });
    await expect(adjust).toBeDisabled();
    await expect(adjust).toHaveAccessibleDescription("保存してから印刷内容調整できます");
  });
});

test("明細の多い請求: PDF は 2 ページ以上で、各ページに表の見出しとページ番号", async ({ page }) => {
  test.setTimeout(420_000);
  await logIn(page);
  const s = await seed(page);
  const salesNumber = await createLongSales(page, s, 40);
  const invoice = await createInvoice(page, s.customer, salesNumber);

  await page.goto(`${invoice.url}/print`);
  await expect(page.locator("table.ps-items tbody tr")).toHaveCount(40);
  const pdf = await printPdf(page);
  await expect(page.locator("style[data-page-number]")).toHaveCount(1);
  expect(pdfPages(pdf)).toBeGreaterThanOrEqual(2);

  await test.step("どのページにも表の見出し（地の #AB5D7B）が描かれ、ページ番号は各ページに文字として足される", async () => {
    const withNumber = pdfPageContents(pdf);
    // 見出しの地の塗り（Chromium の PDF は rg を小数 4 桁で書く）。2 ページ目は明細の行だけなので、ここに出るのは繰り返した見出し
    for (const c of withNumber) expect(c).toMatch(/\.6706 \.3647 \.4824 rg/);
    await page.evaluate(() => document.querySelector("style[data-page-number]")?.remove());
    const without = pdfPageContents(await page.pdf({ preferCSSPageSize: true }));
    expect(without).toHaveLength(withNumber.length);
    withNumber.forEach((c, i) => expect(textRuns(c)).toBeGreaterThan(textRuns(without[i])));
  });
});

test("請求の id で支払明細書の帳票を開くと 404（帳票は出さない）", async ({ page }) => {
  test.setTimeout(300_000);
  await logIn(page);
  const s = await seed(page);
  await createSales(page, s);
  const invoice = await createInvoice(page, s.customer, await page.getByLabel("販売番号").inputValue());
  const id = invoice.url.match(/[0-9a-f-]{36}/)![0];

  const res = await page.goto(`/payments/${id}/print`);
  expect(res?.status()).toBe(404);
  await expect(page.locator(".print-sheet")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "支払明細書" })).toHaveCount(0);
});

test("清算重量未確定の支払: ［支払明細書を印刷］は知らせだけで帳票を開かず、URL を直接開いても帳票でなく同じ文言", async ({
  page,
  context,
}) => {
  test.setTimeout(300_000);
  await logIn(page);
  const s = await seed(page);
  const w = await createCategoryAndItem(page, { weight: true });
  const p = await createPurchase(page, { ...s, ...w }, s.supplier, "100", { gross: "10" });
  await createUnit(page, "/payments", s.supplier, [p.number]);
  await page.getByRole("dialog", { name: "対象取引の選択" }).getByRole("button", { name: "反映" }).click();
  await saveUnit(page, "/payments");
  // 印刷内容調整は請求だけ
  await expect(page.getByRole("button", { name: "印刷内容調整" })).toHaveCount(0);

  await page.getByRole("button", { name: "支払明細書を印刷" }).click();
  const notice = page.getByRole("alertdialog", { name: "清算重量未確定" });
  await expect(notice).toContainText("所属の仕入に清算重量未確定の明細があるため、印刷できません。");
  await expect(notice).toContainText("仕入詳細で清算重量を入力し、重量を確定してから印刷してください。");
  await notice.getByRole("button", { name: "閉じる" }).click();
  await expect(notice).toHaveCount(0);
  expect(context.pages()).toHaveLength(1);

  await page.goto(`${page.url()}/print`);
  await expect(page.getByText("所属の仕入に清算重量未確定の明細があるため、印刷できません。")).toBeVisible();
  await expect(page.locator(".print-sheet")).toHaveCount(0);
  await expect(toolbar(page)).toHaveCount(0);
});
