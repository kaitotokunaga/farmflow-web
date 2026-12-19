// 責務: ログイン済みかを検証し、利用者の ID とメールアドレスを返す。Server Component と Server Action の 1 行目で呼ぶ（A4）
import "server-only";

import { redirect } from "next/navigation";

import { createSupabaseServerClient } from "./supabase-server";

/** 未ログインなら null（送らない）。ファイルを返す Route Handler など、ログイン画面へ送ると困るところで使う */
export async function findUser(): Promise<{ userId: string; email: string } | null> {
  const supabase = await createSupabaseServerClient();
  // getSession() は検証しないので使わない。getClaims() は JWT の署名を確かめる
  const { data } = await supabase.auth.getClaims();
  const userId = data?.claims?.sub;
  if (!userId) return null;
  return { userId, email: typeof data?.claims?.email === "string" ? data.claims.email : "" };
}

export async function requireUser(): Promise<{ userId: string; email: string }> {
  const user = await findUser();
  if (!user) redirect("/login");
  return user;
}
