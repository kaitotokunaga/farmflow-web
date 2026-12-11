// 責務: 収穫の主な流れ（サイドバーから新規 → 明細 2 つ（外税・内税）→ 保存で H- の番号 → 開き直す → 一覧の合計と品目：規格ごとの数量 → 区分で絞る → 詳細から戻っても条件が残る → 仕入一覧に出ない → 取引を削除、重量清算の明細の確定と取り消し）
import { expect, test, type Page } from "@playwright/test";

import { logIn, requireE2eUser } from "./log-in";

test.beforeAll(requireE2eUser);

const unique = (p: string) => `${p}-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
const DETAIL_URL = /\/harvests\/[0-9a-f-]{36}(\?.*)?$/;
const SHOT_DIR = process.env.HARVEST_SHOT_DIR ?? "test-results";

/** 収穫を行う区分と品目を作る（weight なら重量清算の区分）。どちらも E2E で始まる名前（後片付けが消す） */
async function seed(page: Page, weight = false) {
  const category = unique("E2E収穫区分");
  const item = unique("E2E収穫品目");

  await page.getByRole("link", { name: "区分", exact: true }).click();
  await expect(page).toHaveURL(/\/settings\/item-categories$/);
  await page.getByRole("button", { name: "新規" }).click();
  const cDialog = page.getByRole("dialog", { name: "区分を追加" });
  await cDialog.getByLabel("名称").fill(category);
  await cDialog.getByRole("button", { name: "保存" }).click();
  await expect(page).toHaveURL(/\/settings\/item-categories\/[0-9a-f-]{36}$/, { timeout: 30_000 });
  await page.getByRole("checkbox", { name: "自組織で収穫・生産を行う" }).check();
  if (weight) await page.getByLabel("金額計算方式").selectOption({ label: "重量清算" });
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

  return { category, item };
}

const line = (page: Page, n: number) => page.getByRole("group", { name: `明細 No.${String(n).padStart(2, "0")}` });
const total = (page: Page) => page.getByRole("region", { name: "合計" });

async function fillLine(page: Page, n: number, category: string, spec: string, quantity: string, price: string) {
  const card = line(page, n);
  await card.getByLabel("区分", { exact: true }).selectOption({ label: category });
  await card.getByLabel("品目", { exact: true }).selectOption({ label: spec });
  await card.getByLabel(/^数量/).fill(quantity);
  await card.getByLabel(/^原価単価/).fill(price);
}

test("新規 → 保存で H- の番号 → 開き直す → 一覧の合計と数量 → 区分で絞る → 条件が残る → 仕入一覧に出ない → 取引を削除", async ({
  page,
}) => {
  test.setTimeout(240_000);
  await logIn(page);
  const { category, item } = await seed(page);
  const spec = `${item}：規格1`;

  await page.goto("/"); // 作った区分をサイドバーに出すため読み直す
  await page.getByRole("link", { name: "収穫", exact: true }).click();
  await expect(page).toHaveURL(/\/harvests$/);
  await page.getByRole("link", { name: "新規" }).click();
  await expect(page).toHaveURL(/\/harvests\/new$/);

  await expect(page.getByLabel("収穫番号")).toHaveAttribute("placeholder", "保存後採番");
  await expect(page.getByLabel("仕入先")).toBeDisabled();
  // 合計が 0 の間は出さない（WinUI と同じ）
  await expect(total(page)).toHaveCount(0);
  const harvestDate = await page.getByLabel("収穫日").inputValue();
  await fillLine(page, 1, category, spec, "10", "100");
  await expect(line(page, 1).getByText("1,000", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "明細を追加" }).click();
  await fillLine(page, 2, category, spec, "5", "110");
  await line(page, 2).getByRole("button", { name: "内税", exact: true }).click();
  // 外税と内税が混在すると 1 行に「／」でつなぐ
  await expect(total(page)).toContainText("外税 1,000 円／内税 550 円");
  const memo = unique("E2E収穫メモ");
  await page.getByLabel("メモ", { exact: true }).first().fill(memo);

  await page.getByRole("button", { name: "保存", exact: true }).click();
  const confirm = page.getByRole("alertdialog", { name: "保存の確認" });
  await expect(confirm.getByText("この収穫を保存します。")).toBeVisible();
  await confirm.getByRole("button", { name: "保存する" }).click();
  await expect(page).toHaveURL(DETAIL_URL, { timeout: 30_000 });
  const number = page.getByLabel("収穫番号");
  await expect(number).toHaveValue(/^H-\d{6}-\d{3,}$/);
  const documentNumber = await number.inputValue();

  await page.reload();
  await expect(page.getByLabel("収穫番号")).toHaveValue(documentNumber);
  await expect(page.getByLabel("メモ", { exact: true }).first()).toHaveValue(memo);
  await expect(line(page, 1).getByLabel(/^数量/)).toHaveValue("10");
  await expect(line(page, 1).getByLabel(/^原価単価/)).toHaveValue("100");
  await expect(line(page, 2).getByLabel(/^数量/)).toHaveValue("5");
  await expect(line(page, 2).getByRole("button", { name: "内税", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.screenshot({ path: `${SHOT_DIR}/harvest-detail.png`, fullPage: true });

  // 一覧に出る（行の合計は外税・内税の 2 行）
  await page.goto("/harvests");
  const row = page.locator("tbody tr").filter({ hasText: documentNumber });
  await expect(row).toContainText(`${category} ${spec}`);
  // 日付は yyyy/MM/dd（ADR 014）
  await expect(row).toContainText(harvestDate.replaceAll("-", "/"));
  await expect(row).toContainText("外税 1,000 円");
  await expect(row).toContainText("内税 550 円");

  // 区分で絞る（区分を選ぶまで品目：規格は選べない）
  await page.getByRole("button", { name: "絞り込み" }).click();
  await expect(page.getByLabel("品目：規格", { exact: true })).toBeDisabled();
  await page.getByLabel("区分", { exact: true }).selectOption({ label: category });
  await expect(page.getByLabel("品目：規格", { exact: true })).toBeEnabled();
  await page.getByLabel("品目：規格", { exact: true }).selectOption({ label: spec });
  await page.getByRole("button", { name: "条件を適用" }).click();
  await expect(page).toHaveURL(/[?&]category=.*[?&]spec=/);
  const rows = page.locator("tbody tr");
  await expect(rows).toHaveCount(1);
  const summary = page.getByRole("status", { name: "合計" });
  await expect(summary).toHaveText("1 件 / 外税 1,000 円／内税 550 円");
  await expect(page.getByRole("list", { name: "品目：規格ごとの数量" })).toContainText(`${spec} 15`);
  await page.screenshot({ path: `${SHOT_DIR}/harvest-list.png`, fullPage: true });

  // 詳細から キャンセル → 一覧へ戻る でも条件が残る
  await rows
    .nth(0)
    .getByRole("link", { name: `${documentNumber} の詳細` })
    .click();
  await expect(page).toHaveURL(/\/harvests\/[0-9a-f-]{36}\?list=/);
  await page.getByRole("button", { name: "キャンセル" }).click();
  await expect(page.getByRole("button", { name: "編集を続ける" })).toBeVisible();
  await page.getByRole("button", { name: "一覧へ戻る" }).click();
  await expect(page).toHaveURL(/[?&]category=/);
  await expect(rows).toHaveCount(1);
  await expect(summary).toContainText("1 件 / ");

  // 同じ区分の仕入一覧には出ない
  await page.getByRole("link", { name: category, exact: true }).click();
  await expect(page).toHaveURL(/\/purchases\/[0-9a-f-]{36}$/);
  await expect(page.getByText("条件に合う仕入はありません")).toBeVisible();

  // 取引を削除 → 警告（約 3 秒）→ 一覧から消える
  await page.goBack();
  await expect(page).toHaveURL(/\/harvests\?/);
  await rows
    .nth(0)
    .getByRole("link", { name: `${documentNumber} の詳細` })
    .click();
  await page.getByRole("button", { name: "取引を削除" }).click();
  const del = page.getByRole("alertdialog", { name: "削除の確認" });
  await expect(del.getByText("この収穫を削除します。")).toBeVisible();
  await expect(del.getByRole("button", { name: "削除する" })).toBeEnabled({ timeout: 5000 });
  await del.getByRole("button", { name: "削除する" }).click();
  await expect(page).toHaveURL(/\/harvests\?/, { timeout: 30_000 });
  await expect(page.getByText("条件に合う収穫はありません")).toBeVisible();
  await expect(page.getByRole("link", { name: `${documentNumber} の詳細` })).toHaveCount(0);
});

test("重量清算の収穫: 保存 → 直している間は［確定］できない → 明細の［確定］で「確定済み」（数量は読むだけ・消せない）→ ［確定を取り消す］で戻る", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await logIn(page);
  const { category, item } = await seed(page, true);

  await page.goto("/harvests/new");
  // 保存するまで確定は出ない
  await fillLine(page, 1, category, `${item}：規格1`, "120", "0");
  await expect(line(page, 1).getByRole("button", { name: "確定", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await page.getByRole("alertdialog", { name: "保存の確認" }).getByRole("button", { name: "保存する" }).click();
  await expect(page).toHaveURL(DETAIL_URL, { timeout: 30_000 });

  const card = line(page, 1);
  // 画面が保存済みと違う間は確定できない（保存済みの値で確定し、読み直しで入力が消えるため）
  await card.getByLabel(/^数量/).fill("130");
  await expect(card.getByRole("button", { name: "確定", exact: true })).toBeDisabled();
  await expect(card).toContainText("保存してから確定してください。");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await page.getByRole("alertdialog", { name: "保存の確認" }).getByRole("button", { name: "保存する" }).click();
  await expect(card.getByRole("button", { name: "確定", exact: true })).toBeEnabled({ timeout: 30_000 });
  await expect(card).not.toContainText("保存してから確定してください。");
  await expect(card.getByLabel(/^数量/)).toHaveValue("130");
  await card.getByRole("button", { name: "確定", exact: true }).click();
  await expect(card).toContainText("確定済み", { timeout: 30_000 });
  await expect(card.getByLabel(/^数量/)).toBeDisabled();
  await expect(card.getByLabel("品目", { exact: true })).toBeDisabled();
  await expect(card.getByRole("button", { name: "削除" })).toHaveCount(0);
  // 単価は直せる
  await expect(card.getByLabel(/^原価単価/)).toBeEnabled();

  await card.getByRole("button", { name: "確定を取り消す" }).click();
  await expect(card.getByRole("button", { name: "確定", exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(card.getByLabel(/^数量/)).toBeEnabled();
});
