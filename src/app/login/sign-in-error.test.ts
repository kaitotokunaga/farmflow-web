// 責務: ログインの失敗を画面の文言に振り分ける規則を確かめる
import { expect, test } from "vitest";

import { signInErrorMessage } from "./sign-in-error";

test("メールアドレスかパスワードの間違いは、どちらが違うかを言わない", () => {
  expect(signInErrorMessage({ code: "invalid_credentials", status: 400 })).toBe("メールアドレスかパスワードが違います");
});

test("Supabase Auth の障害や設定の誤りは、入れ直しを促さない", () => {
  const retryLater = "ログインできませんでした。時間をおいてもう一度お試しください";
  expect(signInErrorMessage({ code: undefined, status: 500 })).toBe(retryLater);
  expect(signInErrorMessage({ code: undefined, status: 0 })).toBe(retryLater);
  expect(signInErrorMessage({ code: undefined, status: 404 })).toBe(retryLater);
});
