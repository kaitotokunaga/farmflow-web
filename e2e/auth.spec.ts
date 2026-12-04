// 責務: ログイン・ログアウト・未ログインの追い返し（設計書 §5.4）
import { expect, test, type Page } from "@playwright/test";

const email = process.env.E2E_EMAIL ?? "";
const password = process.env.E2E_PASSWORD ?? "";

async function logIn(page: Page, pw = password) {
  await page.goto("/login");
  await page.getByLabel("メールアドレス").fill(email);
  await page.getByLabel("パスワード").fill(pw);
  await page.getByRole("button", { name: "ログイン" }).click();
}

test.beforeAll(() => {
  if (!email || !password) throw new Error("E2E_EMAIL と E2E_PASSWORD を設定する（開発用 Supabase のテストユーザー）");
});

test("未ログインで / を開くと /login に送られる", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/login$/);
});

test("間違ったパスワードで「メールアドレスかパスワードが違います」が出る", async ({ page }) => {
  await logIn(page, `${password}-wrong`);
  await expect(page.getByRole("alert")).toHaveText("メールアドレスかパスワードが違います");
  await expect(page).toHaveURL(/\/login$/);
});

test("正しくログインすると / が開き、リロードしてもログインのまま", async ({ page }) => {
  await logIn(page);
  await expect(page.getByRole("button", { name: "ログアウト" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "ログアウト" })).toBeVisible();
});

test("ログアウトすると /login に戻り、/ を開くと /login に送られる", async ({ page }) => {
  await logIn(page);
  await page.getByRole("button", { name: "ログアウト" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto("/");
  await expect(page).toHaveURL(/\/login$/);
});
