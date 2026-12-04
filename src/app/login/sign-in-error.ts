// 責務: ログインの失敗を画面の文言に振り分ける（入れ直しで直るものと、直らないものを分ける）
export const SIGN_IN_FAILED = "メールアドレスかパスワードが違います";
const SIGN_IN_UNAVAILABLE = "ログインできませんでした。時間をおいてもう一度お試しください";

/** 間違いはどちらが違うかを言わない。障害や設定の誤りでパスワードを疑わせない（何度も入れ直してレート制限にかからないように） */
export function signInErrorMessage(error: { code?: string; status?: number }): string {
  return error.code === "invalid_credentials" ? SIGN_IN_FAILED : SIGN_IN_UNAVAILABLE;
}
