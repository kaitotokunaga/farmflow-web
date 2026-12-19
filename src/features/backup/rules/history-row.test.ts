import { describe, expect, it } from "vitest";

import { historyRow } from "./history-row";

const startedAt = new Date("2026-12-19T03:04:05Z");

describe("historyRow", () => {
  it("成功は 出力日時（日本時間）と 出力先＋ファイル名", () => {
    expect(
      historyRow({ startedAt, status: "succeeded", fileName: "farmflow-20261219-120405.dump", errorMessage: null }),
    ).toEqual({
      status: "成功",
      title: "出力日時 2026/12/19 12:04",
      subtitle: "出力先 farmflow-20261219-120405.dump",
    });
  });

  it("成功でファイル名が無ければ「出力先 」だけ", () => {
    expect(historyRow({ startedAt, status: "succeeded", fileName: null, errorMessage: null }).subtitle).toBe("出力先 ");
  });

  it("失敗はエラーの文", () => {
    expect(historyRow({ startedAt, status: "failed", fileName: null, errorMessage: "接続できません" })).toMatchObject({
      status: "失敗",
      subtitle: "接続できません",
    });
  });

  it("失敗でエラーの文が空白だけならファイル名", () => {
    expect(historyRow({ startedAt, status: "failed", fileName: "a.dump", errorMessage: "  " }).subtitle).toBe("a.dump");
  });

  it("失敗でどちらも無ければ「失敗」", () => {
    expect(historyRow({ startedAt, status: "failed", fileName: null, errorMessage: null }).subtitle).toBe("失敗");
  });
});
