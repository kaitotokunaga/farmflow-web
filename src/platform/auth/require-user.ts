// 責務: ログイン済みかを検証し、利用者の ID とメールアドレスを返す。Server Component と Server Action の 1 行目で呼ぶ（A4）
import "server-only";

import { redirect } from "next/navigation";

import { createSupabaseServerClient } from "./supabase-server";

export async function requireUser(): Promise<{ userId: string; email: string }> {
  const supabase = await createSupabaseServerClient();
  // getSession() は検証しないので使わない。getClaims() は JWT の署名を確かめる
  const { data } = await supabase.auth.getClaims();
  const userId = data?.claims?.sub;
  if (!userId) redirect("/login");
  return { userId, email: typeof data?.claims?.email === "string" ? data.claims.email : "" };
}
