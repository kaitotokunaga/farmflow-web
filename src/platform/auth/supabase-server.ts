// 責務: Server Component・Server Action から使う Supabase Auth のクライアント（Cookie でセッションを持つ）
import "server-only";

import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";

import { supabaseEnv } from "./supabase-env";

export async function createSupabaseServerClient() {
  // cookies() を先に呼ぶ（ページを動的にし、ビルド時の事前描画で環境変数を読まない）
  const cookieStore = await cookies();
  const { url, publishableKey } = supabaseEnv();
  return createServerClient(url, publishableKey, {
    cookies: {
      getAll: () => cookieStore.getAll(),
      setAll: (cookiesToSet) => {
        try {
          cookiesToSet.forEach(({ name, value, options }) => cookieStore.set(name, value, options));
        } catch {
          // Server Component からは Cookie を書けない。トークンの更新は proxy.ts が受け持つ
        }
      },
    },
  });
}
