// 責務: ログインの有無と開いたパスから、送り先を決める（proxy.ts から使う）
const PUBLIC_PATHS = ["/login"];

/** 送り先のパスを返す。送らないなら null。元のページへ戻す next パラメータは持たない（開いたリダイレクトを作らないため） */
export function decideAuthRedirect(input: { pathname: string; isAuthenticated: boolean }): string | null {
  const isPublic = PUBLIC_PATHS.includes(input.pathname);
  if (!input.isAuthenticated) return isPublic ? null : "/login";
  return isPublic ? "/" : null;
}
