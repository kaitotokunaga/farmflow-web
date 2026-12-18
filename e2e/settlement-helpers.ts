// 責務: 清算の E2E の共通の手順（取引先・区分と品目・販売・仕入・請求の作成、入金の登録、サマリの読み取り）。settlements・partner-activity・offsets・settle のスペックが使う
import { expect, type Page } from "@playwright/test";

export const unique = (p: string) => `${p}-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
export const UUID = "[0-9a-f-]{36}";

export const line = (page: Page, n: number) =>
  page.getByRole("group", { name: `明細 No.${String(n).padStart(2, "0")}` });
export const summary = (page: Page) => page.getByRole("region", { name: "サマリ" });

export async function createPartner(page: Page, name: string, customer: boolean) {
  await page.locator(`a[href="/settings/partners"]`).click();
  await expect(page).toHaveURL(/\/settings\/partners$/);
  await page.getByRole("button", { name: "新規" }).click();
  const dialog = page.getByRole("dialog", { name: "取引先を追加" });
  await dialog.getByLabel("名称").fill(name);
  await dialog.getByRole("button", { name: "保存" }).click();
  await expect(page).toHaveURL(new RegExp(`/settings/partners/${UUID}$`), { timeout: 30_000 });
  if (customer) {
    const asCustomer = page.getByRole("checkbox", { name: "得意先に使用する" });
    // 切り替わりの一瞬、前の画面と新しい画面のフォームが並んで 2 つ見つかることがある
    await expect(asCustomer).toHaveCount(1);
    await asCustomer.click();
    await page.getByRole("button", { name: "保存", exact: true }).click();
    await expect(page.getByText("取引先を保存しました。").first()).toBeVisible();
  }
}

/** E2E の区分と、その区分の品目（規格は品目と一緒にできる「規格1」）を作る。weight なら区分を重量清算にする */
export async function createCategoryAndItem(page: Page, { weight = false }: { weight?: boolean } = {}) {
  const category = unique("E2E清算区分");
  const item = unique("E2E清算品目");

  await page.getByRole("link", { name: "区分", exact: true }).click();
  await expect(page).toHaveURL(/\/settings\/item-categories$/);
  await page.getByRole("button", { name: "新規" }).click();
  const cDialog = page.getByRole("dialog", { name: "区分を追加" });
  await cDialog.getByLabel("名称").fill(category);
  await cDialog.getByRole("button", { name: "保存" }).click();
  await expect(page).toHaveURL(new RegExp(`/settings/item-categories/${UUID}$`), { timeout: 30_000 });
  if (weight) {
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
  await expect(page).toHaveURL(new RegExp(`/settings/items/${UUID}`), { timeout: 30_000 });
  return { category, spec: `${item}：規格1` };
}

/** 標準の区分・品目・仕入先・得意先。どれも E2E で始まる名前（後片付けが消す） */
export async function seed(page: Page) {
  const supplier = unique("E2E清算仕入先");
  const customer = unique("E2E清算得意先");
  const c = await createCategoryAndItem(page);
  await createPartner(page, supplier, false);
  await createPartner(page, customer, true);
  return { ...c, supplier, customer };
}

export type Seed = Awaited<ReturnType<typeof seed>>;

/** 数量 1・単価 1,000 の販売を作り、詳細の URL を返す。販売日は既定で今日 */
export async function createSales(page: Page, s: Seed, { date }: { date?: string } = {}) {
  await page.goto("/sales/new");
  if (date) {
    await page.getByLabel("販売日").fill(date);
    await expect(page.getByLabel("販売日")).toHaveValue(date);
  }
  await page.getByLabel("得意先").selectOption({ label: s.customer });
  const card = line(page, 1);
  await card.getByLabel("区分", { exact: true }).selectOption({ label: s.category });
  await card.getByLabel("品目").selectOption({ label: s.spec });
  await card.getByLabel("仕入先").selectOption({ label: s.supplier });
  await card.getByLabel(/^数量/).fill("1");
  await card.getByLabel("単価(円)").fill("1000");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await page.getByRole("alertdialog", { name: "保存の確認" }).getByRole("button", { name: "保存する" }).click();
  await confirmShortage(page);
  await expect(page).toHaveURL(new RegExp(`/sales/${UUID}$`), { timeout: 30_000 });
  await expect(page.getByLabel("販売番号")).toHaveValue(/^S-\d{6}-\d{3}$/);
  return page.url();
}

/** 販売の保存のトーストまで待つ。在庫を持たないので在庫不足の確認が出たら通す（sales.spec の saveSales と同じ） */
export async function confirmShortage(page: Page) {
  const shortage = page.getByRole("alertdialog", { name: "在庫不足の確認" });
  const saved = page.getByText("販売を保存しました。").first();
  await expect(shortage.or(saved)).toBeVisible({ timeout: 30_000 });
  if (await shortage.isVisible()) await shortage.getByRole("button", { name: "保存する" }).click();
  await expect(saved).toBeVisible({ timeout: 30_000 });
}

/** 新規の画面で取引先と名称（発行日は渡せば）を入れ、［選択］で伝票を選ぶ。選択のダイアログを返す */
export async function createUnit(
  page: Page,
  base: "/invoices" | "/payments",
  partner: string,
  numbers: string[],
  { issueDate }: { issueDate?: string } = {},
) {
  await page.goto(`${base}/new`);
  if (issueDate) await page.getByLabel("発行日＊").fill(issueDate);
  await page.getByLabel(/^(得意先|仕入先)＊$/).selectOption({ label: partner });
  await page.getByLabel("名称＊").fill(unique("E2E清算"));
  await page.getByRole("button", { name: "選択", exact: true }).click();
  const picker = page.getByRole("dialog", { name: "対象取引の選択" });
  for (const n of numbers) await picker.getByRole("checkbox", { name: `${n} を選ぶ` }).click();
  return picker;
}

export async function saveUnit(page: Page, base: "/invoices" | "/payments") {
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await page
    .getByRole("alertdialog", { name: "保存の確認" })
    .getByRole("button", { name: "保存", exact: true })
    .click();
  await expect(page).toHaveURL(new RegExp(`${base}/${UUID}$`), { timeout: 30_000 });
}

/** サマリは開き直すたびに閉じているので開いてから見る */
export async function openSummary(page: Page) {
  await summary(page).getByRole("button", { name: "サマリを開く" }).click();
  return summary(page);
}

export const yen = (n: number) => `${n.toLocaleString("ja-JP")} 円`;
export const cashDialog = (page: Page, side: "入金" | "出金") => page.getByRole("dialog", { name: `${side}の登録` });
export const overpayNotice = (page: Page) => page.getByRole("alertdialog", { name: "未充当入金" });

/** サマリの閉じた形（請求額と残額）を数で読む。販売の税率は区分の既定で決まるので額を固定しない */
export async function readAmounts(page: Page) {
  const text =
    (await summary(page)
      .getByRole("button", { name: /^サマリを(開く|閉じる)$/ })
      .textContent()) ?? "";
  const num = (re: RegExp) => Number(text.match(re)![1].replace(/,/g, ""));
  return { target: num(/請求額\s*(-?[\d,]+)\s*円/), remaining: num(/残額\s*(-?[\d,]+)\s*円/) };
}

/** 得意先の販売の番号から請求を作って保存し、詳細の URL・番号・請求額を返す */
export async function createInvoice(page: Page, customer: string, salesNumber: string) {
  await createUnit(page, "/invoices", customer, [salesNumber]);
  await page.getByRole("dialog", { name: "対象取引の選択" }).getByRole("button", { name: "反映" }).click();
  await saveUnit(page, "/invoices");
  const number = await page.getByLabel("請求番号").inputValue();
  return { url: page.url(), number, target: (await readAmounts(page)).target };
}

/** 詳細の［入金を登録］→ 金額を入れて（省けば既定のまま）［登録］ */
export async function registerCash(page: Page, amount?: number) {
  await page.getByRole("button", { name: "入金を登録", exact: true }).click();
  const dialog = cashDialog(page, "入金");
  if (amount !== undefined) await dialog.getByLabel("入金額（円）").fill(String(amount));
  await dialog.getByRole("button", { name: "登録", exact: true }).click();
  await expect(dialog).toHaveCount(0, { timeout: 30_000 });
}

/**
 * 取引先（仕入先）から標準税率・外税・数量 1 の仕入を作り、番号を返す。インボイス未登録ならその場で登録する。
 * gross は重量清算の区分の総重量だけを入れる（清算重量は空のまま = 未確定）
 */
export async function createPurchase(
  page: Page,
  s: Seed,
  supplier: string,
  unitPrice: string,
  { gross }: { gross?: string } = {},
) {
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
  if (gross) await card.getByLabel(/^総重量/).fill(gross);
  else await card.getByLabel(/^数量/).fill("1");
  await card.getByLabel("単価(円)").fill(unitPrice);
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await page.getByRole("alertdialog", { name: "保存の確認" }).getByRole("button", { name: "保存する" }).click();
  await expect(page).toHaveURL(new RegExp(`/purchases/${UUID}/${UUID}$`), { timeout: 30_000 });
  return { number: await page.getByLabel("仕入番号").inputValue(), url: page.url() };
}
