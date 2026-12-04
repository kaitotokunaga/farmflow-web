// 責務: E2E の共通のログイン手順（E2E_EMAIL・E2E_PASSWORD は .env.local。開発用 Supabase のテストユーザー）
import type { Page } from "@playwright/test";

export const e2eEmail = process.env.E2E_EMAIL ?? "";
export const e2ePassword = process.env.E2E_PASSWORD ?? "";

export function requireE2eUser() {
  if (!e2eEmail || !e2ePassword)
    throw new Error("E2E_EMAIL と E2E_PASSWORD を設定する（開発用 Supabase のテストユーザー）");
}

export async function logIn(page: Page, password = e2ePassword) {
  await page.goto("/login");
  await page.getByLabel("メールアドレス").fill(e2eEmail);
  await page.getByLabel("パスワード").fill(password);
  await page.getByRole("button", { name: "ログイン" }).click();
}
