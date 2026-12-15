// 責務: 請求／支払の主要フロー（仕入 2 件から支払を作る → 交付済 → 仕入を直すと再交付必要 → 削除で未算入に戻る、販売から請求を作る → 交付済 → 販売を直すと要精算の確認、スマホの幅の対象取引の選択、一覧の交付のメニュー、入金と未充当の充当・過入金、未確定の支払の出金の止め）
import { expect, test, type Page } from "@playwright/test";

import { logIn, requireE2eUser } from "./log-in";

test.beforeAll(requireE2eUser);

const unique = (p: string) => `${p}-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
const UUID = "[0-9a-f-]{36}";

const line = (page: Page, n: number) => page.getByRole("group", { name: `明細 No.${String(n).padStart(2, "0")}` });
const summary = (page: Page) => page.getByRole("region", { name: "サマリ" });

async function createPartner(page: Page, name: string, customer: boolean) {
  await page.getByRole("link", { name: "取引先", exact: true }).click();
  await expect(page).toHaveURL(/\/settings\/partners$/);
  await page.getByRole("button", { name: "新規" }).click();
  const dialog = page.getByRole("dialog", { name: "取引先を追加" });
  await dialog.getByLabel("名称").fill(name);
  await dialog.getByRole("button", { name: "保存" }).click();
  await expect(page).toHaveURL(new RegExp(`/settings/partners/${UUID}$`), { timeout: 30_000 });
  if (customer) {
    await page.getByRole("checkbox", { name: "得意先に使用する" }).click();
    await page.getByRole("button", { name: "保存", exact: true }).click();
    await expect(page.getByText("取引先を保存しました。").first()).toBeVisible();
  }
}

/** E2E の区分と、その区分の品目（規格は品目と一緒にできる「規格1」）を作る。weight なら区分を重量清算にする */
async function createCategoryAndItem(page: Page, { weight = false }: { weight?: boolean } = {}) {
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
async function seed(page: Page) {
  const supplier = unique("E2E清算仕入先");
  const customer = unique("E2E清算得意先");
  const c = await createCategoryAndItem(page);
  await createPartner(page, supplier, false);
  await createPartner(page, customer, true);
  return { ...c, supplier, customer };
}

type Seed = Awaited<ReturnType<typeof seed>>;

/** 標準税率・外税・数量 1 の仕入を作り、仕入番号と詳細の URL を返す。仕入先がインボイス未登録ならその場で登録する（未登録は非課税） */
async function createPurchase(
  page: Page,
  seeded: Seed,
  unitPrice: string,
  other: { category?: string; spec?: string; supplier?: string; gross?: string } = {},
) {
  const s = { ...seeded, ...other };
  await page.goto("/");
  await page.getByRole("link", { name: s.category, exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/purchases/${UUID}$`));
  await page.getByRole("link", { name: "新規" }).click();
  await expect(page).toHaveURL(/\/new$/);
  await page.getByLabel("仕入先").selectOption({ label: s.supplier });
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
  // gross は重量清算の区分の総重量だけを入れる（清算重量は空のまま = 未確定）
  if (s.gross) await card.getByLabel(/^総重量/).fill(s.gross);
  else await card.getByLabel(/^数量/).fill("1");
  await card.getByLabel("単価(円)").fill(unitPrice);
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await page.getByRole("alertdialog", { name: "保存の確認" }).getByRole("button", { name: "保存する" }).click();
  await expect(page).toHaveURL(new RegExp(`/purchases/${UUID}/${UUID}$`), { timeout: 30_000 });
  return { number: await page.getByLabel("仕入番号").inputValue(), url: page.url() };
}

/** 数量 1・単価 1,000 の販売を作り、詳細の URL を返す。販売日は既定で今日 */
async function createSales(page: Page, s: Seed, { date }: { date?: string } = {}) {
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
async function confirmShortage(page: Page) {
  const shortage = page.getByRole("alertdialog", { name: "在庫不足の確認" });
  const saved = page.getByText("販売を保存しました。").first();
  await expect(shortage.or(saved)).toBeVisible({ timeout: 30_000 });
  if (await shortage.isVisible()) await shortage.getByRole("button", { name: "保存する" }).click();
  await expect(saved).toBeVisible({ timeout: 30_000 });
}

/** 新規の画面で取引先と名称を入れ、［選択］で伝票を選んで［反映］→ 保存 → 詳細の URL */
async function createUnit(page: Page, base: "/invoices" | "/payments", partner: string, numbers: string[]) {
  await page.goto(`${base}/new`);
  await page.getByLabel(/^(得意先|仕入先)＊$/).selectOption({ label: partner });
  await page.getByLabel("名称＊").fill(unique("E2E清算"));
  await page.getByRole("button", { name: "選択", exact: true }).click();
  const picker = page.getByRole("dialog", { name: "対象取引の選択" });
  for (const n of numbers) await picker.getByRole("checkbox", { name: `${n} を選ぶ` }).click();
  return picker;
}

async function saveUnit(page: Page, base: "/invoices" | "/payments") {
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await page
    .getByRole("alertdialog", { name: "保存の確認" })
    .getByRole("button", { name: "保存", exact: true })
    .click();
  await expect(page).toHaveURL(new RegExp(`${base}/${UUID}$`), { timeout: 30_000 });
}

/** 詳細の上の［交付済にする］→ 確認 → ボタンが［未交付に戻す］に替わる */
async function deliver(page: Page) {
  await page.getByRole("button", { name: "交付済にする" }).click();
  await page
    .getByRole("alertdialog", { name: "交付済にするの確認" })
    .getByRole("button", { name: "交付済にする" })
    .click();
  await expect(page.getByRole("button", { name: "未交付に戻す" })).toBeVisible({ timeout: 30_000 });
}

/** サマリは開き直すたびに閉じているので開いてから見る */
async function openSummary(page: Page) {
  await summary(page).getByRole("button", { name: "サマリを開く" }).click();
  return summary(page);
}

test("支払: 仕入 2 件から作る → 交付済 → 仕入を直しても要精算の確認は出ず、支払は再交付必要 → 削除で仕入は未算入", async ({
  page,
}) => {
  test.setTimeout(300_000);
  await logIn(page);
  const s = await seed(page);
  const p1 = await createPurchase(page, s, "1000");
  const p2 = await createPurchase(page, s, "2000");
  let unitNumber = "";
  let unitUrl = "";

  await test.step("新規 → ［選択］で 2 件 → 合計 外税 3,000 円 → ［反映］→ 保存で PAY- の番号、サマリは 3,000／300／3,300", async () => {
    const picker = await createUnit(page, "/payments", s.supplier, [p1.number, p2.number]);
    await expect(picker.getByText(/^合計\s+外税 3,000 円$/)).toBeVisible();
    await picker.getByRole("button", { name: "反映" }).click();
    await expect(picker).toHaveCount(0);
    await saveUnit(page, "/payments");
    await expect(page.getByLabel("支払番号")).toHaveValue(/^PAY-\d{6}-\d{3}$/);
    unitNumber = await page.getByLabel("支払番号").inputValue();
    unitUrl = page.url();
    const sum = await openSummary(page);
    await expect(sum.getByText("小計").locator("..")).toContainText("3,000 円");
    await expect(sum.getByText("消費税", { exact: true }).locator("..")).toContainText("300 円");
    await expect(sum.getByText("合計", { exact: true }).locator("..")).toContainText("3,300 円");
  });

  await test.step("［交付済にする］→ 確認 → バッジが交付済", async () => {
    await deliver(page);
    await expect((await openSummary(page)).getByText("交付済", { exact: true })).toBeVisible();
  });

  await test.step("一覧: 当月の条件に出て、交付のバッジのメニューで再交付必要は押せない", async () => {
    await page.goto(`/payments?q=${encodeURIComponent(unitNumber)}`);
    const row = page.getByRole("row").filter({ hasText: unitNumber });
    await expect(row).toBeVisible();
    await row.getByRole("button", { name: "交付: 交付済" }).click();
    await expect(page.getByRole("button", { name: "再交付必要" })).toBeDisabled();
    await page.keyboard.press("Escape");
  });

  await test.step("仕入の単価を直して保存: 要精算の確認は出ない（支払は交付を見ない）→ 支払は 3,850 円で再交付必要", async () => {
    await page.goto(p1.url);
    await line(page, 1).getByLabel("単価(円)").fill("1500");
    await page.getByRole("button", { name: "保存", exact: true }).click();
    const confirm = page.getByRole("alertdialog", { name: "保存の確認" });
    await expect(confirm).toBeVisible();
    await expect(page.getByRole("alertdialog", { name: "要精算の確認" })).toHaveCount(0);
    await confirm.getByRole("button", { name: "保存する" }).click();
    await expect(page.getByText("仕入を保存しました。").first()).toBeVisible({ timeout: 30_000 });

    await page.goto(unitUrl);
    const sum = await openSummary(page);
    await expect(sum.getByText("合計", { exact: true }).locator("..")).toContainText("3,850 円");
    await expect(sum.getByText("再交付必要", { exact: true })).toBeVisible();
  });

  await test.step("削除（約 3 秒待って）→ 一覧に出ない → 仕入は未算入", async () => {
    await page.getByRole("button", { name: "この支払を削除" }).click();
    const del = page.getByRole("alertdialog", { name: "削除の確認" });
    await expect(del.getByRole("button", { name: "削除する" })).toBeDisabled();
    await expect(del.getByRole("button", { name: "削除する" })).toBeEnabled({ timeout: 5000 });
    await del.getByRole("button", { name: "削除する" }).click();
    await expect(page).toHaveURL(/\/payments$/, { timeout: 30_000 });
    await page.goto(`/payments?q=${encodeURIComponent(unitNumber)}`);
    await expect(page.getByRole("row").filter({ hasText: unitNumber })).toHaveCount(0);
    await page.goto(p1.url);
    await expect(page.getByRole("region", { name: "合計" })).toContainText("未算入");
  });
});

test("請求: 販売から作る → 交付済 → 販売を直すと要精算の確認 → 請求は再交付必要", async ({ page }) => {
  test.setTimeout(300_000);
  await logIn(page);
  const s = await seed(page);
  const salesUrl = await createSales(page, s);
  const salesNumber = await page.getByLabel("販売番号").inputValue();

  await createUnit(page, "/invoices", s.customer, [salesNumber]);
  await page.getByRole("dialog", { name: "対象取引の選択" }).getByRole("button", { name: "反映" }).click();
  await saveUnit(page, "/invoices");
  await expect(page.getByLabel("請求番号")).toHaveValue(/^INV-\d{6}-\d{3}$/);
  const unitUrl = page.url();
  await deliver(page);

  await page.goto(salesUrl);
  await line(page, 1).getByLabel(/^数量/).fill("2");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await page.getByRole("alertdialog", { name: "要精算の確認" }).getByRole("button", { name: "続行して保存" }).click();
  await page.getByRole("alertdialog", { name: "保存の確認" }).getByRole("button", { name: "保存する" }).click();
  await confirmShortage(page);

  await page.goto(unitUrl);
  await expect((await openSummary(page)).getByText("再交付必要", { exact: true })).toBeVisible();
});

test("スマホの幅: 対象取引の選択は画面いっぱいで、伝票の明細は畳まれ、押すと開く。［反映］は見えて押せる", async ({
  page,
}) => {
  test.setTimeout(300_000);
  await logIn(page);
  const s = await seed(page);
  const p = await createPurchase(page, s, "1000");

  await page.setViewportSize({ width: 390, height: 844 });
  const picker = await createUnit(page, "/payments", s.supplier, []);
  await expect(picker.getByText(p.number)).toBeVisible();
  const box = (await picker.boundingBox())!;
  expect(box.x).toBe(0);
  expect(box.y).toBe(0);
  expect(box.width).toBe(390);
  expect(box.height).toBe(844);

  const card = picker.locator("div.rounded-lg").filter({ hasText: p.number });
  await expect(card.getByRole("table")).toBeHidden();
  await card.getByRole("button", { name: `${p.number} の明細を開く` }).click();
  await expect(card.getByRole("table")).toBeVisible();

  await card.getByRole("checkbox", { name: `${p.number} を選ぶ` }).click();
  const apply = picker.getByRole("button", { name: "反映" });
  await expect(apply).toBeInViewport();
  await expect(apply).toBeEnabled();
  await apply.click();
  await expect(picker).toHaveCount(0);
  await expect(page.getByRole("region", { name: "対象取引" })).toContainText(p.number);
});

/** 今日（JST）の yyyy-MM-dd。画面の今日・発行日と同じ日付 */
const todayJst = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Tokyo" });

/** 締め待ちの表で、その取引先たちの行のチェック（まとめのチェックは含まない） */
const pendingRows = (page: Page, partners: string[]) =>
  page.getByRole("checkbox", { name: new RegExp(`^(${partners.join("|")}) .+ を選ぶ$`) });

/** 締め待ちで自分の取引先だけを選ぶ（開発用 DB にはほかの spec の未算入も出るので、すべて解除してからまとめのチェックを入れる） */
async function selectOnly(page: Page, partner: string) {
  const group = page.getByRole("checkbox", { name: `${partner} をまとめて選ぶ` });
  await expect(group).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "すべて解除" }).click();
  await group.click();
}

/** ［自動作成］→ 確認の文言を見て［実行］→ 結果のトースト */
async function runAutoCreate(page: Page, title: string, fact: string, result: string, caption?: string) {
  await page.getByRole("button", { name: "自動作成", exact: true }).click();
  const confirm = page.getByRole("alertdialog", { name: title });
  await expect(confirm.getByText(fact)).toBeVisible();
  if (caption) await expect(confirm.getByText(caption)).toBeVisible();
  await confirm.getByRole("button", { name: "実行" }).click();
  await expect(page.getByText(result)).toBeVisible({ timeout: 30_000 });
}

test("締め待ち（支払）: 仕入先 2 つ・3 行から 1 つの仕入先のまとめだけ作る → その行が消える → 一覧に名称と番号 → 詳細に 2 区分の仕入", async ({
  page,
}) => {
  test.setTimeout(300_000);
  await logIn(page);
  const s = await seed(page);
  const a = s.supplier;
  const y = await createCategoryAndItem(page);
  const b = unique("E2E清算仕入先");
  await createPartner(page, b, false);
  const ax = await createPurchase(page, s, "1000");
  const ay = await createPurchase(page, s, "2000", y);
  await createPurchase(page, s, "3000", { supplier: b });

  await page.goto("/payments");
  await page.getByRole("link", { name: "自動作成", exact: true }).click();
  await expect(page).toHaveURL(/\/closing\?side=payable/);
  await expect(pendingRows(page, [a, b])).toHaveCount(3);
  await selectOnly(page, a);
  await expect(page.getByText("仕入先 1 件を選んでいます")).toBeVisible();
  await runAutoCreate(page, "支払の自動作成", "仕入先 1 件に支払を作成します。", "1 件の支払を作成しました。");
  await expect(pendingRows(page, [a])).toHaveCount(0);
  await expect(pendingRows(page, [b])).toHaveCount(1);

  await page.getByRole("button", { name: "支払一覧を開く" }).click();
  await expect(page).toHaveURL(/\/payments$/);
  await page.goto(`/payments?q=${encodeURIComponent(a)}`);
  const row = page.getByRole("row").filter({ hasText: `${a} ${Number(todayJst().slice(5, 7))}月分支払` });
  await expect(row).toHaveCount(1);
  const unitNumber = (await row.getByRole("cell").first().textContent()) ?? "";
  expect(unitNumber).toMatch(/^PAY-\d{6}-\d{3}$/);
  await row.getByRole("link", { name: `${unitNumber} を編集` }).click();
  const documents = page.getByRole("region", { name: "対象取引" });
  await expect(documents).toContainText(ax.number);
  await expect(documents).toContainText(ay.number);
});

test("締め待ち（請求）: ナビから請求側 → ［先月］→ 先月の販売の得意先で作る → 名称の月は先月、番号の月は今月", async ({
  page,
}) => {
  test.setTimeout(300_000);
  await logIn(page);
  const s = await seed(page);
  const today = todayJst();
  const [y, m] = today.split("-").map(Number);
  const lastMonth = new Date(Date.UTC(y, m - 2, 15)).toISOString().slice(0, 10);
  await createSales(page, s, { date: lastMonth });

  await page.getByRole("link", { name: "締め待ち", exact: true }).click();
  await expect(page).toHaveURL(/\/closing$/);
  await expect(page.getByRole("link", { name: "請求側" })).toHaveAttribute("aria-current", "page");
  await page.getByRole("button", { name: "先月", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`from=${lastMonth.slice(0, 8)}01`));
  await selectOnly(page, s.customer);
  await runAutoCreate(page, "請求の自動作成", "得意先 1 件に請求を作成します。", "1 件の請求を作成しました。");

  await page.goto(`/invoices?q=${encodeURIComponent(s.customer)}`);
  const row = page.getByRole("row").filter({ hasText: `${s.customer} ${Number(lastMonth.slice(5, 7))}月分請求` });
  await expect(row).toHaveCount(1);
  await expect(row.getByRole("cell").first()).toHaveText(
    new RegExp(`^INV-${today.slice(0, 4)}${today.slice(5, 7)}-\\d{3}$`),
  );
});

test("締め待ち（支払）: 単価 0 の仕入を含むと確認に単価未入力の件数が出て、続けて作れる", async ({ page }) => {
  test.setTimeout(300_000);
  await logIn(page);
  const s = await seed(page);
  await createPurchase(page, s, "0");

  await page.goto("/closing?side=payable");
  await selectOnly(page, s.supplier);
  await runAutoCreate(
    page,
    "支払の自動作成",
    "仕入先 1 件に支払を作成します。",
    "1 件の支払を作成しました。",
    "単価未入力が 1 件あります",
  );
  await expect(pendingRows(page, [s.supplier])).toHaveCount(0);
});

test("締め待ち スマホの幅: 取引先のカードで出て、下に固定の［自動作成］が見えて押せる", async ({ page }) => {
  test.setTimeout(300_000);
  await logIn(page);
  const s = await seed(page);
  await createPurchase(page, s, "1000");

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/closing?side=payable");
  const cards = page.getByRole("list", { name: "仕入先" });
  await expect(cards).toBeVisible();
  await expect(page.getByRole("table")).toBeHidden();
  const card = cards.getByRole("listitem").filter({ hasText: s.supplier });
  await page.getByRole("button", { name: "すべて解除" }).click();
  await card.getByRole("checkbox").first().click();
  await expect(page.getByText("仕入先 1 件を選んでいます")).toBeVisible();

  const run = page.getByRole("button", { name: "自動作成", exact: true });
  await expect(run).toBeInViewport();
  await expect(run).toBeEnabled();
  await run.click();
  const confirm = page.getByRole("alertdialog", { name: "支払の自動作成" });
  await expect(confirm.getByText("仕入先 1 件に支払を作成します。")).toBeVisible();
  await confirm.getByRole("button", { name: "キャンセル" }).click();
  await expect(confirm).toHaveCount(0);
});

const yen = (n: number) => `${n.toLocaleString("ja-JP")} 円`;
const cashDialog = (page: Page, side: "入金" | "出金") => page.getByRole("dialog", { name: `${side}の登録` });
const overpayNotice = (page: Page) => page.getByRole("alertdialog", { name: "未充当入金" });

/** サマリの閉じた形（請求額と残額）を数で読む。販売の税率は区分の既定で決まるので額を固定しない */
async function readAmounts(page: Page) {
  const text =
    (await summary(page)
      .getByRole("button", { name: /^サマリを(開く|閉じる)$/ })
      .textContent()) ?? "";
  const num = (re: RegExp) => Number(text.match(re)![1].replace(/,/g, ""));
  return { target: num(/請求額\s*(-?[\d,]+)\s*円/), remaining: num(/残額\s*(-?[\d,]+)\s*円/) };
}

/** 得意先の販売の番号から請求を作って保存し、詳細の URL・番号・請求額を返す */
async function createInvoice(page: Page, customer: string, salesNumber: string) {
  await createUnit(page, "/invoices", customer, [salesNumber]);
  await page.getByRole("dialog", { name: "対象取引の選択" }).getByRole("button", { name: "反映" }).click();
  await saveUnit(page, "/invoices");
  const number = await page.getByLabel("請求番号").inputValue();
  return { url: page.url(), number, target: (await readAmounts(page)).target };
}

/** 詳細の［入金を登録］→ 金額を入れて（省けば既定のまま）［登録］ */
async function registerCash(page: Page, amount?: number) {
  await page.getByRole("button", { name: "入金を登録", exact: true }).click();
  const dialog = cashDialog(page, "入金");
  if (amount !== undefined) await dialog.getByLabel("入金額（円）").fill(String(amount));
  await dialog.getByRole("button", { name: "登録", exact: true }).click();
  await expect(dialog).toHaveCount(0, { timeout: 30_000 });
}

test("入金: 一部の入金 → 一覧から残りを入金 → 直しかけのバッジ → 販売の増額で要精算 → 精算 → 過入金は未充当 → 別の請求へ充当 → 削除で未充当に戻る", async ({
  page,
}) => {
  test.setTimeout(420_000);
  await logIn(page);
  const s = await seed(page);
  const salesNumbers: string[] = [];
  const salesUrls: string[] = [];
  for (let i = 0; i < 3; i++) {
    salesUrls.push(await createSales(page, s));
    salesNumbers.push(await page.getByLabel("販売番号").inputValue());
  }
  const a = await createInvoice(page, s.customer, salesNumbers[0]);

  await test.step("請求 A: 1 円を入金 → 読み直さずに残額・入金額・未決済・入金情報の 1 行", async () => {
    await registerCash(page, 1);
    await expect.poll(async () => (await readAmounts(page)).remaining).toBe(a.target - 1);
    const sum = await openSummary(page);
    await expect(sum.getByText("入金額").locator("..")).toContainText("1 円");
    await expect(sum.getByText("未決済", { exact: true })).toBeVisible();
    await expect(page.getByRole("region", { name: "入金情報" }).getByRole("listitem")).toHaveCount(1);
  });

  await test.step("一覧の行の［入金を登録］→ 既定（= 残額）のまま登録 → 行は決済済み", async () => {
    await page.goto(`/invoices?q=${encodeURIComponent(a.number)}`);
    const row = page.getByRole("row").filter({ hasText: a.number });
    await row.getByRole("button", { name: `${a.number} の入金を登録` }).click();
    const dialog = cashDialog(page, "入金");
    await expect(dialog.getByLabel("入金額（円）")).toHaveValue(String(a.target - 1));
    await dialog.getByRole("button", { name: "登録", exact: true }).click();
    await expect(dialog).toHaveCount(0, { timeout: 30_000 });
    await expect(overpayNotice(page)).toHaveCount(0);
    await expect(row.getByText("決済済み", { exact: true })).toBeVisible();
  });

  await test.step("直しかけ: 決済済みの A に販売を足して［反映］すると、保存しなくてもバッジが未決済", async () => {
    await page.goto(a.url);
    await expect((await openSummary(page)).getByText("決済済み", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "選択", exact: true }).click();
    const picker = page.getByRole("dialog", { name: "対象取引の選択" });
    await picker.getByRole("checkbox", { name: `${salesNumbers[2]} を選ぶ` }).click();
    await picker.getByRole("button", { name: "反映" }).click();
    await expect(summary(page).getByText("未決済", { exact: true })).toBeVisible();
  });

  await test.step("A の販売を 2,000 円に増額して保存 → A に要精算の帯 →［精算する］の既定は差額 → 登録で決済済み・帯が消える", async () => {
    await page.goto(salesUrls[0]);
    await line(page, 1).getByLabel("単価(円)").fill("2000");
    await page.getByRole("button", { name: "保存", exact: true }).click();
    await page.getByRole("alertdialog", { name: "要精算の確認" }).getByRole("button", { name: "続行して保存" }).click();
    await page.getByRole("alertdialog", { name: "保存の確認" }).getByRole("button", { name: "保存する" }).click();
    await confirmShortage(page);
    await expect(overpayNotice(page)).toHaveCount(0);

    await page.goto(a.url);
    const { target } = await readAmounts(page);
    const diff = target - a.target;
    expect(diff).toBeGreaterThan(0);
    const band = page.getByRole("alert").filter({ hasText: "要精算" });
    await expect(band).toContainText(`入金済のあとに金額が更新され、追加で受け取る差額が ${yen(diff)}あります。`);
    await band.getByRole("button", { name: "精算する" }).click();
    const dialog = cashDialog(page, "入金");
    await expect(dialog.getByLabel("入金額（円）")).toHaveValue(String(diff));
    await dialog.getByRole("button", { name: "登録", exact: true }).click();
    await expect(dialog).toHaveCount(0, { timeout: 30_000 });
    await expect(band).toHaveCount(0);
    await expect((await openSummary(page)).getByText("決済済み", { exact: true })).toBeVisible();
  });

  const b = await createInvoice(page, s.customer, salesNumbers[1]);
  await test.step("請求 B: 最初の入金で残額 + 1,000 → 過入金の知らせ →［閉じる］→ 決済済み・未充当入金 1,000 円", async () => {
    await registerCash(page, b.target + 1000);
    const notice = overpayNotice(page);
    await expect(notice).toContainText("入金が対象額より多いため、余り 1,000 円を未充当入金にしました。");
    await notice.getByRole("button", { name: "閉じる" }).click();
    await expect(notice).toHaveCount(0);
    await expect((await openSummary(page)).getByText("決済済み", { exact: true })).toBeVisible();
    await expect(page.getByRole("region", { name: "入金情報" }).getByText("未充当入金").locator("..")).toContainText(
      "1,000 円",
    );
  });

  const c = await createInvoice(page, s.customer, salesNumbers[2]);
  await test.step("請求 C: 青の帯 →［充当する］→ 確認 →［充当する］→ 残額は請求額 − 1,000", async () => {
    const band = page.getByRole("status").filter({ hasText: "未充当入金の充当" });
    await expect(band).toContainText("未充当入金が 1,000 円あります。");
    await band.getByRole("button", { name: "充当する" }).click();
    const dialog = page.getByRole("dialog", { name: "未充当入金の充当" });
    await dialog.getByRole("button", { name: "充当する" }).click();
    await expect(dialog).toHaveCount(0, { timeout: 30_000 });
    await expect.poll(async () => (await readAmounts(page)).remaining).toBe(Math.max(0, c.target - 1000));
    if (c.target <= 1000) await expect((await openSummary(page)).getByText("決済済み", { exact: true })).toBeVisible();
  });

  await test.step("C を削除 → 知らせは出ず一覧へ → B の未充当入金は 1,000 円に戻る", async () => {
    await page.getByRole("button", { name: "この請求を削除" }).click();
    const del = page.getByRole("alertdialog", { name: "削除の確認" });
    await expect(del.getByRole("button", { name: "削除する" })).toBeEnabled({ timeout: 5000 });
    await del.getByRole("button", { name: "削除する" }).click();
    await expect(page).toHaveURL(/\/invoices$/, { timeout: 30_000 });
    await expect(overpayNotice(page)).toHaveCount(0);
    await page.goto(b.url);
    await expect(page.getByRole("region", { name: "入金情報" }).getByText("未充当入金").locator("..")).toContainText(
      "1,000 円",
    );
  });
});

test("出金: 清算重量が未確定の支払は一覧の［出金を登録］が止まる（説明は改行で出る）。スマホの幅で一覧の［入金を登録］の登録のダイアログが押せる", async ({
  page,
}) => {
  test.setTimeout(300_000);
  await logIn(page);
  const s = await seed(page);
  const w = await createCategoryAndItem(page, { weight: true });
  const p = await createPurchase(page, s, "100", { ...w, gross: "10" });

  await test.step("未確定の仕入の支払 → 一覧の［出金を登録］で「清算重量未確定」のトースト・ダイアログは開かない → 出金情報は空", async () => {
    await createUnit(page, "/payments", s.supplier, [p.number]);
    await page.getByRole("dialog", { name: "対象取引の選択" }).getByRole("button", { name: "反映" }).click();
    await saveUnit(page, "/payments");
    const number = await page.getByLabel("支払番号").inputValue();
    const url = page.url();
    await page.goto(`/payments?q=${encodeURIComponent(number)}`);
    await page
      .getByRole("row")
      .filter({ hasText: number })
      .getByRole("button", { name: `${number} の出金を登録` })
      .click();
    const toast = page.locator("[data-sonner-toast]").filter({ hasText: "清算重量未確定" });
    await expect(toast).toContainText("所属の仕入に清算重量未確定の明細があるため、出金できません。");
    // 事実と補足の間の改行が改行として見える
    await expect(toast.locator("[data-description]")).toHaveCSS("white-space", "pre-line");
    expect(await toast.locator("[data-description]").evaluate((e) => (e as HTMLElement).innerText)).toContain("\n");
    await expect(cashDialog(page, "出金")).toHaveCount(0);
    await page.goto(url);
    await expect(page.getByRole("region", { name: "出金情報" })).toContainText("登録はありません");
  });

  await test.step("幅 390: 未決済の請求の一覧の行の［入金を登録］→ ダイアログは画面いっぱい・［登録］は見えて押せる →［キャンセル］で閉じる", async () => {
    await createSales(page, s);
    const { number } = await createInvoice(page, s.customer, await page.getByLabel("販売番号").inputValue());
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/invoices?q=${encodeURIComponent(number)}`);
    const button = page
      .getByRole("row")
      .filter({ hasText: number })
      .getByRole("button", { name: `${number} の入金を登録` });
    await expect(button).toBeInViewport();
    await button.click();
    const dialog = cashDialog(page, "入金");
    // 開くときの拡大のアニメーションが終わってから測る
    await expect
      .poll(async () => {
        const box = await dialog.boundingBox();
        return box && [box.x, box.y, box.width];
      })
      .toEqual([0, 0, 390]);
    const register = dialog.getByRole("button", { name: "登録", exact: true });
    await expect(register).toBeInViewport();
    await expect(register).toBeEnabled();
    await dialog.getByRole("button", { name: "キャンセル" }).click();
    await expect(dialog).toHaveCount(0);
  });
});
