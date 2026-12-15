import { describe, expect, it } from "vitest";

import { overpayCopy } from "./overpay";

describe("overpayCopy", () => {
  it("入金", () => {
    expect(overpayCopy({ side: "receivable", partnerId: "p", amount: 2000, balance: 5000 })).toEqual({
      title: "未充当入金",
      fact: "入金が対象額より多いため、余り 2,000 円を未充当入金にしました。",
      detail: "今回の余り：2,000 円\n現在の未充当入金：5,000 円",
      caption: "未充当入金は、次回の請求への充当や返金に利用できます。",
      closeLabel: "閉じる",
    });
  });

  it("出金", () => {
    const c = overpayCopy({ side: "payable", partnerId: "p", amount: 100, balance: 100 });
    expect(c.title).toBe("未充当出金");
    expect(c.caption).toBe("未充当出金は、次回の支払への充当や返還に利用できます。");
  });
});
