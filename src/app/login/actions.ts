// 責務: ログインの Server Action（入力の検証 → Supabase Auth でログイン）
"use server";

import { redirect } from "next/navigation";
import { z } from "zod";

import { createSupabaseServerClient } from "@/platform/auth/supabase-server";

import { SIGN_IN_FAILED, signInErrorMessage } from "./sign-in-error";

const SignInInput = z.object({
  email: z.email(),
  password: z.string().min(1),
});

export async function signIn(_prev: { error?: string }, formData: FormData): Promise<{ error?: string }> {
  const input = SignInInput.safeParse({ email: formData.get("email"), password: formData.get("password") });
  if (!input.success) {
    console.warn("signIn invalid input", { fields: input.error.issues.map((issue) => issue.path.join(".")) });
    return { error: SIGN_IN_FAILED };
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.signInWithPassword(input.data);
  if (error) {
    // 画面には出さず、原因はサーバーのログで追う（メールアドレスは残さない）
    console.warn("signIn failed", { code: error.code, status: error.status });
    return { error: signInErrorMessage(error) };
  }

  redirect("/");
}
