// 責務: 単位の入力（作る・直す）の単体テスト
import { expect, it } from "vitest";

import { CreateUnitInput, UpdateUnitInput } from "./unit-input";

it("作るときは名前の前後を削る", () => expect(CreateUnitInput.parse({ name: "  kg  " })).toEqual({ name: "kg" }));

it("名前が空白だけなら「名称を入力してください」", () => {
  const r = CreateUnitInput.safeParse({ name: "   " });
  expect(!r.success && r.error.issues[0].message).toBe("名称を入力してください");
});

it("直すときは id と version も要る", () => {
  expect(UpdateUnitInput.safeParse({ name: "kg" }).success).toBe(false);
  expect(UpdateUnitInput.parse({ id: "11111111-1111-4111-8111-111111111111", version: 2, name: " 袋 " })).toEqual({
    id: "11111111-1111-4111-8111-111111111111",
    version: 2,
    name: "袋",
  });
});
