// 責務: 受注ボードの不足の表。開いている受注を規格ごとに足し、在庫の残りと比べる。設計 2026-12-20-sales-orders §4.3
import { Decimal, formatN1 } from "@/core/decimal";

/** 在庫の画面の数（formatN1）と同じ丸め。不足は見えている数どうしで引く（足し引きが画面で合い、「0.0 ⚠」が出ない） */
const shown = (x: Decimal) => Decimal.parse(x.formatMaxFraction(1));

/** 開いている受注 1 件 */
export type OrderDemand = {
  specId: string;
  label: string;
  unitName: string;
  tracksInventory: boolean;
  quantity: Decimal | null;
};

export type BoardRow = {
  specId: string;
  label: string;
  unitName: string;
  ordered: Decimal;
  /** 在庫管理 OFF は null。在庫の行が無ければ 0 */
  onHand: Decimal | null;
  /** 表示の丸めをした 受注残 − 今ある が 0 より大きいときだけ（その丸めた差） */
  shortage: Decimal | null;
};

/** 数量のある受注を規格ごとに足す。並びは不足のある行が先、あとは入力の順。数量 null は件数だけ */
export function buildOrderBoard(
  demands: readonly OrderDemand[],
  stock: ReadonlyMap<string, Decimal>,
): { rows: BoardRow[]; undecided: number } {
  const bySpec = new Map<string, BoardRow>();
  let undecided = 0;
  for (const o of demands) {
    if (o.quantity === null) {
      undecided++;
      continue;
    }
    const row = bySpec.get(o.specId);
    if (row) row.ordered = row.ordered.add(o.quantity);
    else
      bySpec.set(o.specId, {
        specId: o.specId,
        label: o.label,
        unitName: o.unitName,
        ordered: o.quantity,
        onHand: o.tracksInventory ? (stock.get(o.specId) ?? Decimal.ZERO) : null,
        shortage: null,
      });
  }
  const rows = [...bySpec.values()].map((r) => {
    const short = r.onHand === null ? null : shown(r.ordered).sub(shown(r.onHand));
    return { ...r, shortage: short !== null && short.sign() > 0 ? short : null };
  });
  // sort は安定なので、同じ組の中は入力の順のまま
  rows.sort((a, b) => Number(b.shortage !== null) - Number(a.shortage !== null));
  return { rows, undecided };
}

const amount = (x: Decimal | null, unitName: string) => (x === null ? "—" : `${formatN1(x)}${unitName}`);

export function boardRowText(row: BoardRow): { ordered: string; onHand: string; shortage: string } {
  return {
    ordered: amount(row.ordered, row.unitName),
    onHand: amount(row.onHand, row.unitName),
    shortage: amount(row.shortage, row.unitName),
  };
}
