// 責務: リクエストごとに Supabase Auth のトークンを更新し、未ログインをログイン画面へ送る（設計書 §5.4・§5.9。Cookie の確認だけで軽く保つ）
import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

import { decideAuthRedirect } from "@/platform/auth/auth-redirect";
import { supabaseEnv } from "@/platform/auth/supabase-env";

export async function proxy(request: NextRequest) {
  const { url, publishableKey } = supabaseEnv();
  let response = NextResponse.next({ request });

  const supabase = createServerClient(url, publishableKey, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (cookiesToSet, headers) => {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
        Object.entries(headers).forEach(([key, value]) => response.headers.set(key, value));
      },
    },
  });

  const { data } = await supabase.auth.getClaims();
  const to = decideAuthRedirect({ pathname: request.nextUrl.pathname, isAuthenticated: Boolean(data?.claims?.sub) });
  if (!to) return response;

  // 送り先でも更新後のトークンを使えるよう、Cookie を写す
  const redirect = NextResponse.redirect(new URL(to, request.url));
  response.cookies.getAll().forEach((cookie) => redirect.cookies.set(cookie));
  return redirect;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)"],
};
