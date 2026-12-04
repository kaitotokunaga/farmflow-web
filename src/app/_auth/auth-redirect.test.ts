// 責務: 未ログイン・ログイン済みの送り先の決め方を確かめる
import { describe, expect, test } from "vitest";

import { decideAuthRedirect } from "./auth-redirect";

describe("decideAuthRedirect", () => {
  test("未ログインはログイン画面へ送る", () => {
    expect(decideAuthRedirect({ pathname: "/", isAuthenticated: false })).toBe("/login");
    expect(decideAuthRedirect({ pathname: "/settings/item-categories", isAuthenticated: false })).toBe("/login");
  });

  test("未ログインでログイン画面はそのまま", () => {
    expect(decideAuthRedirect({ pathname: "/login", isAuthenticated: false })).toBeNull();
  });

  test("ログイン済みでログイン画面はホームへ送る", () => {
    expect(decideAuthRedirect({ pathname: "/login", isAuthenticated: true })).toBe("/");
  });

  test("ログイン済みはそのまま", () => {
    expect(decideAuthRedirect({ pathname: "/", isAuthenticated: true })).toBeNull();
  });
});
