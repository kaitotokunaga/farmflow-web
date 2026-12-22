// 責務: ホーム（やること）の主要フロー（販売 1 件 → 「請求の締め待ち」の行 → 押すと締め待ちにその得意先、スマホの幅でも見えて押せる、開く時間の記録）
// 開発用 DB にはほかの spec のデータもあるので、件数の値ではなく行の存在と遷移で確かめる
import { expect, test, type Page } from "@playwright/test";

import { logIn, requireE2eUser } from "./log-in";
import { createSales, seed } from "./settlement-helpers";

test.beforeAll(requireE2eUser);

const todoRow = (page: Page, title: string) =>
  page.getByRole("list", { name: "やること" }).getByRole("link").filter({ hasText: title });
const pendingRow = (page: Page, partner: string) =>
  // 幅の広い画面は「{取引先} … を選ぶ」、スマホの幅はカードの「{取引先}」
  page.getByRole("checkbox", { name: new RegExp(`^${partner}`) }).first();
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) });

test("販売 1 件 → ホームに「請求の締め待ち」→ 押すと締め待ちにその得意先 → スマホの幅でも見えて押せる", async ({
  page,
}) => {
  test.setTimeout(300_000);
  await logIn(page);
  const s = await seed(page);
  await createSales(page, s);

  const started = Date.now();
  await page.goto("/");
  const row = todoRow(page, "請求の締め待ち");
  await expect(row).toBeVisible({ timeout: 30_000 });
  console.log(`ホームを開く時間: ${Date.now() - started} ms`);
  await expect(page.getByRole("heading", { name: "やること" })).toBeVisible();
  await expect(row).toContainText(/\d+ 件/);
  await shot(page, "home");

  await row.click();
  await expect(page).toHaveURL(/\/closing\?side=receivable&from=2000-01-01&to=\d{4}-\d{2}-\d{2}$/);
  await expect(pendingRow(page, s.customer)).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(row).toBeVisible({ timeout: 30_000 });
  // 1 列で横にはみ出さない
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(
    true,
  );
  await shot(page, "home-390");
  await row.click();
  await expect(page).toHaveURL(/\/closing\?side=receivable/);
  await expect(pendingRow(page, s.customer)).toBeVisible();
});

// 今月の流れ: 販売の図の今日の累計（「数字で見る」の表。端の値は万円に丸めるので、円の表で増えたことを見る）
const flowShot = (page: Page, name: string) =>
  page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "今月の流れ" }) })
    .screenshot({ path: test.info().outputPath(`${name}.png`) });
const todayDay = () => Number(new Date(Date.now() + 9 * 3600_000).toISOString().slice(8, 10));
async function salesToday(page: Page): Promise<number> {
  const card = page.getByRole("region", { name: "販売" });
  await expect(card).toBeVisible({ timeout: 30_000 });
  if ((await card.locator("details").count()) === 0) return 0; // まだありません
  const cell = card
    .locator("tbody tr")
    .nth(todayDay() - 1)
    .locator("td")
    .nth(1);
  return Number((await cell.textContent())!.replace(/[^\d-]/g, ""));
}

test("今月の流れ: 仕入と販売の図 → 販売 1 件で販売の累計が増える → 明暗・スマホの幅で見る", async ({ page }) => {
  test.setTimeout(300_000);
  // 販売の前後で JST の日が替わると、見る行（今日）がずれる。0 時の前の 5 分（時間切れの長さ）は流さない（F-072）
  const jstMinutes = Math.floor((Date.now() + 9 * 3600_000) / 60_000) % (24 * 60);
  test.skip(jstMinutes >= 24 * 60 - 5, "JST の 0 時をまたぐため");
  await logIn(page);
  const s = await seed(page);
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "今月の流れ" })).toBeVisible();
  const before = await salesToday(page);

  await createSales(page, s);
  await page.goto("/");
  await expect(page.getByRole("region", { name: "仕入" })).toBeVisible({ timeout: 30_000 });
  expect(await salesToday(page)).toBe(before + 1000);
  const chart = page
    .getByRole("region", { name: "販売" })
    .getByRole("img", { name: /^販売 今月 .+、先月の同じ日まで / });
  await expect(chart).toBeVisible();
  await expect(
    page.getByRole("region", { name: "販売" }).getByRole("link", { name: "販売", exact: true }),
  ).toHaveAttribute("href", "/sales");

  // ツールチップ（図の上にマウスを乗せる）
  const box = (await chart.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.3, box.y + box.height / 2);
  await expect(chart).toContainText(/\d+\/\d+ まで/);

  const flow = page.getByRole("heading", { name: "今月の流れ" });
  await flow.scrollIntoViewIfNeeded();
  await page.mouse.move(0, 0);
  await flowShot(page, "flow-light-pc");
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await flowShot(page, "flow-dark-pc");

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const purchase = page.getByRole("region", { name: "仕入" });
  const sales = page.getByRole("region", { name: "販売" });
  await expect(sales).toBeVisible({ timeout: 30_000 });
  // 縦に積まれ、横にはみ出さない
  const [pb, sb] = [(await purchase.boundingBox())!, (await sales.boundingBox())!];
  expect(sb.y).toBeGreaterThanOrEqual(pb.y + pb.height);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(
    true,
  );
  await page.getByRole("heading", { name: "今月の流れ" }).scrollIntoViewIfNeeded();
  await flowShot(page, "flow-light-390");
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await flowShot(page, "flow-dark-390");
});
