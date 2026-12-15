// 責務: 過入金・過出金の知らせの型と文言（WinUI Overpay と同じ）。settlements・仕入・販売の画面が使う
import { formatYen as yen } from "./decimal";

/** partnerId は［取引先を開く］の行き先 */
export type Overpay = { side: "receivable" | "payable"; partnerId: string; amount: number; balance: number };

export function overpayCopy(o: Overpay) {
  const cash = o.side === "receivable" ? "入金" : "出金";
  return {
    title: `未充当${cash}`,
    fact: `${cash}が対象額より多いため、余り ${yen(o.amount)}を未充当${cash}にしました。`,
    detail: `今回の余り：${yen(o.amount)}\n現在の未充当${cash}：${yen(o.balance)}`,
    caption:
      o.side === "receivable"
        ? "未充当入金は、次回の請求への充当や返金に利用できます。"
        : "未充当出金は、次回の支払への充当や返還に利用できます。",
    closeLabel: "閉じる" as const,
    openPartnerLabel: "取引先を開く" as const,
  };
}

/** ［取引先を開く］の行き先 */
export const partnerDetailHref = (partnerId: string): string => `/partners/${partnerId}`;
