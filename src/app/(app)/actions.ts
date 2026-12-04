// 責務: ログアウトの Server Action
"use server";

import { redirect } from "next/navigation";

import { requireUser } from "@/app/_auth/require-user";
import { createSupabaseServerClient } from "@/app/_auth/supabase-server";

export async function signOut(): Promise<void> {
  await requireUser();
  const supabase = await createSupabaseServerClient();
  await supabase.auth.signOut();
  redirect("/login");
}
