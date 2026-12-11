// 責務: 販売の入力と仕入の紐づけ（仕入 2 つ → 販売で 300／200kg を紐づけ → 開き直しても残り、候補の残りが減る → 紐づけないで保存して後から紐づける → 出荷 → 仕入の詳細のリンクから販売の明細へ → 紐づいた仕入の明細は消せない → 確定で候補から消え、紐づけは読むだけ）
import { expect, test, type Page } from "@playwright/test";

import { logIn, requireE2eUser } from "./log-in";

test.beforeAll(requireE2eUser);

const unique = (p: string) => `${p}-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
const SHOT_DIR = process.env.SALES_SHOT_DIR ?? "test-results";

const line = (page: Page, n: number) => page.getByRole("group", { name: `明細 No.${String(n).padStart(2, "0")}` });

async function createPartner(page: Page, name: string, customer: boolean) {
  await page.getByRole("link", { name: "取引先", exact: true }).click();
  await expect(page).toHaveURL(/\/settings\/partners$/);
  await page.getByRole("button", { name: "新規" }).click();
  const dialog = page.getByRole("dialog", { name: "取引先を追加" });
  await dialog.getByLabel("名称").fill(name);
  await dialog.getByRole("button", { name: "保存" }).click();
  await expect(page).toHaveURL(/\/settings\/partners\/[0-9a-f-]{36}$/, { timeout: 30_000 });
  if (customer) {
    await page.getByRole("checkbox", { name: "得意先に使用する" }).click();
    await page.getByRole("button", { name: "保存", exact: true }).click();
    await expect(page.getByText("取引先を保存しました。").first()).toBeVisible();
  }
}

/** 重量清算・在庫を仕入先で分ける区分と、品目・仕入先 2 つ・得意先。どれも E2E で始まる名前（後片付けが消す） */
async function seed(page: Page) {
  const category = unique("E2E販売区分");
  const item = unique("E2E販売品目");
  const supplierA = unique("E2E販売仕入先A");
  const supplierB = unique("E2E販売仕入先B");
  const customer = unique("E2E販売得意先");

  await page.getByRole("link", { name: "区分", exact: true }).click();
  await expect(page).toHaveURL(/\/settings\/item-categories$/);
  await page.getByRole("button", { name: "新規" }).click();
  const cDialog = page.getByRole("dialog", { name: "区分を追加" });
  await cDialog.getByLabel("名称").fill(category);
  await cDialog.getByRole("button", { name: "保存" }).click();
  await expect(page).toHaveURL(/\/settings\/item-categories\/[0-9a-f-]{36}$/, { timeout: 30_000 });
  await page.getByLabel("金額計算方式").selectOption({ label: "重量清算" });
  await page.getByRole("checkbox", { name: "在庫管理を利用する" }).check();
  await page.getByRole("checkbox", { name: "在庫を仕入先で分ける" }).check();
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

  await createPartner(page, supplierA, false);
  await createPartner(page, supplierB, false);
  await createPartner(page, customer, true);
  return { category, item, spec: `${item}：規格1`, supplierA, supplierB, customer };
}

/** 仕入を画面で作る。総重量ごとに明細を足し、仕入番号と詳細の URL を返す */
async function createPurchase(page: Page, o: { category: string; spec: string; partner: string; grosses: string[] }) {
  await page.goto("/");
  await page.getByRole("link", { name: o.category, exact: true }).click();
  await expect(page).toHaveURL(/\/purchases\/[0-9a-f-]{36}$/);
  await page.getByRole("link", { name: "新規" }).click();
  // 一覧の行のリンクも「仕入先」を名に含むので、新規の画面に移ってから選ぶ
  await expect(page).toHaveURL(/\/new$/);
  await page.getByLabel("仕入先").selectOption({ label: o.partner });
  for (const [i, gross] of o.grosses.entries()) {
    if (i > 0) await page.getByRole("button", { name: "＋ 明細を追加" }).click();
    await line(page, i + 1)
      .getByLabel("品目")
      .selectOption({ label: o.spec });
    await line(page, i + 1)
      .getByLabel(/^総重量/)
      .fill(gross);
    await line(page, i + 1)
      .getByLabel("単価(円)")
      .fill("10");
  }
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await page.getByRole("alertdialog", { name: "保存の確認" }).getByRole("button", { name: "保存する" }).click();
  await expect(page).toHaveURL(/\/purchases\/[0-9a-f-]{36}\/[0-9a-f-]{36}$/, { timeout: 30_000 });
  return { number: await page.getByLabel("仕入番号").inputValue(), url: page.url() };
}

/** 販売の明細の区分・品目・重量・単価 */
async function fillSalesLine(page: Page, n: number, o: { category: string; spec: string; quantity: string }) {
  const card = line(page, n);
  await card.getByLabel("区分", { exact: true }).selectOption({ label: o.category });
  await card.getByLabel("品目").selectOption({ label: o.spec });
  await card.getByLabel(/^重量/).fill(o.quantity);
  await card.getByLabel("単価(円)").fill("100");
}

/** ［＋ 仕入を選ぶ］から仕入先名で絞り込み、その仕入番号で残りがその重量の行を選ぶ（候補は仕入の明細ごと） */
async function pickPurchase(page: Page, n: number, filter: string, number: string, rest: string) {
  await line(page, n).getByRole("button", { name: "仕入を選ぶ" }).click();
  await page.getByPlaceholder("仕入先・仕入番号で絞り込む").fill(filter);
  await page
    .getByRole("option")
    .filter({ hasText: number })
    .filter({ hasText: `残 ${rest}kg` })
    .click();
}

/** 保存の確認 → 在庫不足の確認が出たらそれも通す → 詳細の URL */
async function saveSales(page: Page) {
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await page.getByRole("alertdialog", { name: "保存の確認" }).getByRole("button", { name: "保存する" }).click();
  // 保存できたか（トースト）、在庫不足の確認が出るまで待つ。編集は URL が変わらないので URL では待てない
  const shortage = page.getByRole("alertdialog", { name: "在庫不足の確認" });
  const saved = page.getByText("販売を保存しました。").first();
  await expect(shortage.or(saved)).toBeVisible({ timeout: 30_000 });
  if (await shortage.isVisible()) {
    await shortage.getByRole("button", { name: "保存する" }).click();
    await expect(saved).toBeVisible({ timeout: 30_000 });
  }
  await expect(page).toHaveURL(/\/sales\/[0-9a-f-]{36}$/, { timeout: 30_000 });
  await expect(page.getByLabel("販売番号")).toHaveValue(/^S-\d{6}-\d{3}$/);
}

test("販売: 仕入 2 つに 300／200kg を紐づけて保存 → 後から紐づけ → 出荷 → 仕入の詳細から販売の明細へ → 紐づいた仕入の明細は消せない", async ({
  page,
}) => {
  test.setTimeout(300_000);
  await logIn(page);
  const s = await seed(page);
  // A は 2 明細（1 つ目を紐づけ、2 つ目は紐づけない。紐づいた明細だけ消せないのを見る）
  const a = await createPurchase(page, {
    category: s.category,
    spec: s.spec,
    partner: s.supplierA,
    grosses: ["400", "10"],
  });
  const b = await createPurchase(page, { category: s.category, spec: s.spec, partner: s.supplierB, grosses: ["300"] });
  const allocation = line(page, 1).getByRole("group", { name: "仕入の紐づけ" });
  const status = allocation.getByRole("status", { name: "紐づけの合計" });
  let salesNumber = "";
  let salesUrl = "";

  await test.step("(a) 新規で重量 500、仕入 2 つを選んで 300／200 → 保存で S- の番号、開き直しても紐づけが残る", async () => {
    await page.getByRole("link", { name: "販売", exact: true }).click();
    await expect(page).toHaveURL(/\/sales$/);
    await page.getByRole("link", { name: "新規" }).click();
    await expect(page).toHaveURL(/\/sales\/new$/);
    await page.getByLabel("得意先").selectOption({ label: s.customer });
    await fillSalesLine(page, 1, { category: s.category, spec: s.spec, quantity: "500" });

    // 選んでいないまま保存すると、紐づけの区画に文言
    await page.getByRole("button", { name: "保存", exact: true }).click();
    await expect(allocation).toContainText("仕入を選ぶか、［紐づけない］にしてください。");

    // A を選ぶと、少ない方（残り 400）が入り、その欄にフォーカスが移る
    await pickPurchase(page, 1, s.supplierA, a.number, "400");
    const kgA = allocation.getByLabel(`${a.number} の紐づける重量`);
    await expect(kgA).toHaveValue("400");
    await expect(kgA).toBeFocused();
    await kgA.fill("300");
    // B を選ぶと、足りない分（200）が入る
    await pickPurchase(page, 1, s.supplierB, b.number, "300");
    const kgB = allocation.getByLabel(`${b.number} の紐づける重量`);
    await expect(kgB).toHaveValue("200");
    await expect(status).toHaveText(/紐づけ 500 \/ 500kg/);

    // ずれは赤の状態で出し、保存で欄の文言になる
    await kgB.fill("150");
    await expect(status).toHaveText(/紐づけ 450 \/ 500kg/);
    await page.getByRole("button", { name: "保存", exact: true }).click();
    await expect(allocation).toContainText("紐づけた重量の合計（450kg）を明細の重量（500kg）と同じにしてください。");
    await allocation.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${SHOT_DIR}/sales-allocation.png`, fullPage: true });
    await kgB.fill("200");

    await saveSales(page);
    salesNumber = await page.getByLabel("販売番号").inputValue();
    salesUrl = page.url();
    await page.reload();
    await expect(allocation.getByLabel(`${a.number} の紐づける重量`)).toHaveValue("300");
    await expect(allocation.getByLabel(`${b.number} の紐づける重量`)).toHaveValue("200");
    await expect(status).toHaveText(/紐づけ 500 \/ 500kg/);
    // A の残り 400 − 300 = 100
    // 残りの列（仕入先・仕入日・仕入番号・総重量・残り の 5 つ目）だけを見る
    await expect(allocation.locator("tr").filter({ hasText: a.number }).locator("td").nth(4)).toHaveText("100");
  });

  await test.step("(b) 別の販売: 候補の A は残り 100 → 紐づけないで保存 → 開き直して紐づけるに変えて保存", async () => {
    await page.goto("/sales/new");
    await page.getByLabel("得意先").selectOption({ label: s.customer });
    await fillSalesLine(page, 1, { category: s.category, spec: s.spec, quantity: "50" });
    await line(page, 1).getByRole("button", { name: "仕入を選ぶ" }).click();
    await page.getByPlaceholder("仕入先・仕入番号で絞り込む").fill(s.supplierA);
    await expect(page.getByRole("option").filter({ hasText: a.number }).filter({ hasText: "残 100kg" })).toBeVisible();
    await page.keyboard.press("Escape");

    await allocation.getByRole("button", { name: "紐づけない", exact: true }).click();
    await allocation.getByLabel("仕入先").selectOption({ label: s.supplierA });
    await saveSales(page);
    await page.reload();
    await expect(allocation.getByLabel("仕入先")).toHaveValue(/[0-9a-f-]{36}/);

    await allocation.getByRole("button", { name: "紐づける", exact: true }).click();
    await pickPurchase(page, 1, s.supplierA, a.number, "100");
    await expect(allocation.getByLabel(`${a.number} の紐づける重量`)).toHaveValue("50");
    await saveSales(page);
    await page.reload();
    await expect(allocation.getByLabel(`${a.number} の紐づける重量`)).toHaveValue("50");
  });

  await test.step("(c) 出荷を完了 → バッジが出荷済", async () => {
    await page.goto(salesUrl);
    await page.getByRole("button", { name: "出荷を完了" }).click();
    await expect(page.getByRole("button", { name: "出荷を取消" })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole("region", { name: "合計" })).toContainText("出荷済");
  });

  await test.step("(d) 仕入の詳細に販売のリンク → 押すとその販売の明細へ飛び、紐づけの区画が目立つ", async () => {
    await page.goto(a.url);
    const link = line(page, 1).getByRole("link", { name: new RegExp(`販売 ${salesNumber}`) });
    await expect(link).toContainText("300kg");
    await link.click();
    await expect(page).toHaveURL(new RegExp(`/sales/[0-9a-f-]{36}\\?line=[0-9a-f-]{36}$`), { timeout: 30_000 });
    await expect(page.getByLabel("販売番号")).toHaveValue(salesNumber);
    await expect(allocation).toHaveClass(/ring-2/);
  });

  await test.step("(e) 紐づいた仕入の明細を消して保存 → 拒まれ、販売へのリンクが出る", async () => {
    await page.goto(a.url);
    await line(page, 1).getByRole("button", { name: "削除" }).click();
    await page.getByRole("button", { name: "保存", exact: true }).click();
    await page.getByRole("alertdialog", { name: "保存の確認" }).getByRole("button", { name: "保存する" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "消せません" })).toContainText(`販売 ${salesNumber}`, {
      timeout: 30_000,
    });
    await expect(page.getByRole("link", { name: new RegExp(`販売 ${salesNumber}`) }).first()).toBeVisible();
    await expect(page).toHaveURL(a.url);
  });
});

/** 紐づけないで（仕入先だけ選んで）販売を 1 つ作り、販売番号を返す */
async function createSales(
  page: Page,
  o: { category: string; spec: string; customer: string; supplier: string; memo: string },
) {
  await page.goto("/sales/new");
  await page.getByLabel("得意先").selectOption({ label: o.customer });
  await page.locator("#sales-memo").fill(o.memo);
  await fillSalesLine(page, 1, { category: o.category, spec: o.spec, quantity: "10" });
  const allocation = line(page, 1).getByRole("group", { name: "仕入の紐づけ" });
  await allocation.getByRole("button", { name: "紐づけない", exact: true }).click();
  await allocation.getByLabel("仕入先").selectOption({ label: o.supplier });
  await saveSales(page);
  return page.getByLabel("販売番号").inputValue();
}

test("販売一覧: キーワードで絞る → 取引ごとに切り替えても条件が残る → 出荷のバッジで出荷済 → 未出荷で絞ると出ない", async ({
  page,
}) => {
  test.setTimeout(300_000);
  await logIn(page);
  const s = await seed(page);
  const word = unique("E2E一覧語");
  const target = await createSales(page, { ...s, supplier: s.supplierA, memo: word });
  const other = await createSales(page, { ...s, supplier: s.supplierA, memo: unique("E2E一覧他") });

  await page.goto("/sales");
  await page.getByRole("button", { name: "絞り込み" }).click();
  await page.getByLabel("キーワード").fill(word);
  await page.getByRole("button", { name: "条件を適用" }).click();
  await expect(page).toHaveURL(/q=/);
  await expect(page.getByRole("status", { name: "合計" })).toHaveText(/^1 件 \/ 外税/);
  await expect(page.getByRole("table").getByRole("row")).toHaveCount(2); // 見出し + 1 明細

  await page.getByRole("link", { name: "取引ごと" }).click();
  await expect(page).toHaveURL(/view=documents/);
  await expect(page).toHaveURL(/q=/);
  await expect(page.getByRole("row").filter({ hasText: target })).toBeVisible();
  await page.getByRole("link", { name: "明細ごと" }).click();
  await expect(page).not.toHaveURL(/view=/);

  await page.getByRole("button", { name: "出荷: 未出荷" }).click();
  await page.getByRole("button", { name: "出荷済" }).click();
  await expect(page.getByRole("button", { name: "出荷: 出荷済" })).toBeVisible({ timeout: 30_000 });
  await page.screenshot({ path: `${SHOT_DIR}/sales-list.png`, fullPage: true });

  // 明細ごとの鉛筆は明細の ID と条件を渡し、強調が消えたあとも条件が残る
  const linesUrl = page.url();
  await page
    .getByRole("table")
    .getByRole("link", { name: /の詳細$/ })
    .first()
    .click();
  await expect(page).toHaveURL(/[/]sales[/][0-9a-f-]{36}[?]line=[0-9a-f-]{36}&list=/);
  await expect(page).toHaveURL(/[/]sales[/][0-9a-f-]{36}[?]list=[^&]+$/, { timeout: 15_000 });
  await page.goto(linesUrl);

  // 取引ごとで詳細を開き、キャンセルで戻ると条件（q と view）が残る
  await page.getByRole("link", { name: "取引ごと" }).click();
  await expect(page).toHaveURL(/view=documents/);
  await page
    .getByRole("table")
    .getByRole("link", { name: /の詳細$/ })
    .click();
  await expect(page).toHaveURL(/[/]sales[/][0-9a-f-]{36}[?]list=/);
  await expect(page.getByRole("region", { name: "合計" })).toContainText("出荷済");
  await page.getByRole("button", { name: "キャンセル", exact: true }).click();
  await page.getByRole("alertdialog", { name: "キャンセルの確認" }).getByRole("button", { name: "一覧へ戻る" }).click();
  await expect(page).toHaveURL(/[/]sales[?](?=.*view=documents)(?=.*q=)/);
  await expect(page.getByRole("button", { name: "出荷: 出荷済" })).toBeVisible();

  // 未出荷で絞ると、出荷済にした販売は出ず、もう 1 つは出る
  await page.goto(`/sales?view=documents&shipping=pending`);
  await page.getByRole("button", { name: "絞り込み" }).click();
  await page.getByLabel("得意先").selectOption({ label: s.customer });
  await page.getByRole("button", { name: "条件を適用" }).click();
  await expect(page.getByRole("row").filter({ hasText: other })).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: target })).toHaveCount(0);
});

/** 新しい販売で［＋ 仕入を選ぶ］を開き、その仕入が候補に出るか（確定した明細は出ない） */
async function expectCandidate(page: Page, s: Awaited<ReturnType<typeof seed>>, number: string, shown: boolean) {
  await page.goto("/sales/new");
  await fillSalesLine(page, 1, { category: s.category, spec: s.spec, quantity: "10" });
  await line(page, 1).getByRole("button", { name: "仕入を選ぶ" }).click();
  await page.getByPlaceholder("仕入先・仕入番号で絞り込む").fill(s.supplierA);
  if (shown) await expect(page.getByRole("option").filter({ hasText: number })).toBeVisible({ timeout: 30_000 });
  else await expect(page.getByText("選べる仕入はありません")).toBeVisible({ timeout: 30_000 });
  await page.keyboard.press("Escape");
}

test("確定: 仕入先ごとの流れに紐づいた kg と差 → 清算重量を入れても候補に出る → ［確定］で候補から消え、販売の紐づけは読むだけ → 取り消すと戻る", async ({
  page,
}) => {
  test.setTimeout(300_000);
  await logIn(page);
  const s = await seed(page);
  const a = await createPurchase(page, { category: s.category, spec: s.spec, partner: s.supplierA, grosses: ["500"] });
  const allocation = line(page, 1).getByRole("group", { name: "仕入の紐づけ" });
  const purchases = page.getByRole("region", { name: "仕入", exact: true });
  const row = purchases.locator("tbody tr").filter({ hasText: a.number });

  await page.goto("/sales/new");
  await page.getByLabel("得意先").selectOption({ label: s.customer });
  await fillSalesLine(page, 1, { category: s.category, spec: s.spec, quantity: "300" });
  await pickPurchase(page, 1, s.supplierA, a.number, "500");
  await expect(allocation.getByLabel(`${a.number} の紐づける重量`)).toHaveValue("300");
  await saveSales(page);
  const salesUrl = page.url();

  let flowUrl = "";
  await test.step("仕入先ごとの流れの行に、紐づいた 300kg と差 200 → 清算重量 480 を入れても候補に出る", async () => {
    await page.goto("/purchases/flow");
    await page.getByLabel("仕入先").selectOption({ label: s.supplierA });
    await page.getByLabel("品目").selectOption({ label: s.item });
    await page.getByRole("button", { name: "表示", exact: true }).click();
    await expect(page).toHaveURL(/partner=[0-9a-f-]{36}&item=[0-9a-f-]{36}/);
    flowUrl = page.url();
    await expect(row.getByRole("button", { name: /^300kg/ })).toBeVisible();
    // 仕入日・仕入番号・規格・総重量・紐づいた kg・差 の 6 つ目
    await expect(row.locator("td").nth(5)).toHaveText("200");
    // 清算重量が無いと確定できない
    await expect(row.getByRole("button", { name: "確定", exact: true })).toHaveCount(0);

    await row.getByRole("button", { name: "入力" }).click();
    await row.getByLabel("清算重量").fill("480");
    await row.getByRole("button", { name: "保存" }).click();
    await expect(row.getByRole("button", { name: "入力" })).toBeVisible({ timeout: 30_000 });
    await expect(row).toContainText("480");
    await expectCandidate(page, s, a.number, true);
  });

  await test.step("［確定］→ 確定済み（入力は出ない）→ 販売の候補に出ない", async () => {
    await page.goto(flowUrl);
    await row.getByRole("button", { name: "確定", exact: true }).click();
    await expect(row).toContainText("確定済み", { timeout: 30_000 });
    await expect(row.getByRole("button", { name: "入力" })).toHaveCount(0);
    await page.screenshot({ path: `${SHOT_DIR}/supplier-flow-fix.png`, fullPage: true });
    await expectCandidate(page, s, a.number, false);
  });

  await test.step("販売の詳細: 確定した明細への紐づけ行は読むだけで「確定済み」", async () => {
    await page.goto(salesUrl);
    const allocRow = allocation.locator("tr").filter({ hasText: a.number });
    await expect(allocRow).toContainText("確定済み");
    await expect(allocRow).toContainText("300");
    await expect(allocation.getByLabel(`${a.number} の紐づける重量`)).toHaveCount(0);
    await expect(allocation.getByRole("button", { name: `${a.number} を外す` })).toHaveCount(0);
    // 区分・品目と明細の削除も変えられない
    await expect(line(page, 1).getByLabel("区分", { exact: true })).toBeDisabled();
    await expect(line(page, 1).getByLabel("品目", { exact: true })).toBeDisabled();
    await expect(line(page, 1).getByRole("button", { name: "削除", exact: true })).toHaveCount(0);
  });

  await test.step("［確定を取り消す］→ ［確定］に戻り、販売の候補にも戻る", async () => {
    await page.goto(flowUrl);
    await row.getByRole("button", { name: "確定を取り消す" }).click();
    await expect(row.getByRole("button", { name: "確定", exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(row).not.toContainText("確定済み");
    await expectCandidate(page, s, a.number, true);
  });
});
