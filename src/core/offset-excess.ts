// 責務: 仕入・販売の保存／削除の前に、相殺の超過の確認を出すかの判定（WinUI PurchaseDetailPage:1361-1383・1486-1491・1573-1583、SalesDetailPage:1184-1189、SBS HasExcessOffsets:248）。仕入・販売の画面が使う
export type OffsetGuard = { offsetTotal: number; clearingAmount: number; capacity: number };

/**
 * 保存後の清算額の見込み（今の清算額 − 保存済みの外税合計 + 消していない全明細の合計）より相殺の合計が大きいか。
 * WinUI と同じ非対称の近似（外す側は外税だけ、足す側は内税も入る。締めの税の端数は見ない）。相殺が 0 なら超えない
 */
export const wouldExceedOffsets = (i: {
  offsetTotal: number;
  clearingAmount: number;
  removedTaxExcluded: number;
  newLineTotal: number;
}): boolean => i.offsetTotal > 0 && i.offsetTotal > i.clearingAmount - i.removedTaxExcluded + i.newLineTotal;

/**
 * 超過の確認の文言にするか。いま既に相殺が相殺上限を超えているか、save（仕入の保存）があればその見込みで超えるか。
 * 削除は save を渡さない（WinUI は削除で見込みを見ない）。guard が null（相殺なし）なら出さない
 */
export const excessOffsetWarning = (
  guard: OffsetGuard | null,
  save?: { removedTaxExcluded: number; newLineTotal: number },
): boolean =>
  guard !== null &&
  (guard.offsetTotal > guard.capacity || (save !== undefined && wouldExceedOffsets({ ...guard, ...save })));
