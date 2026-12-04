// 責務: ログインの Server Action（入力の検証 → Supabase Auth でログイン）
"use server";

import { redirect } from "next/navigation";
import { z } from "zod";

import { createSupabaseServerClient } from "@/app/_auth/supabase-server";

const SignInInput = z.object({
  email: z.email(),
  password: z.string().min(1),
});

// 入力不正と認証の失敗を区別しない（どちらが違うかを教えない）
const SIGN_IN_FAILED = "メールアドレスかパスワードが違います";

export async function signIn(_prev: { error?: string }, formData: FormData): Promise<{ error?: string }> {
  const input = SignInInput.safeParse({ email: formData.get("email"), password: formData.get("password") });
  if (!input.success) return { error: SIGN_IN_FAILED };

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.signInWithPassword(input.data);
  if (error) return { error: SIGN_IN_FAILED };

  redirect("/");
}
