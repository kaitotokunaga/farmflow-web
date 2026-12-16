// 責務: 仕入・販売の保存／削除の前に、相殺の超過の確認を出すかの近似（WinUI PurchaseDetailPage.WouldExceedOffsetsAfterSave:1573-1583）。仕入・販売の画面が使う
/**
 * 保存後の清算額の見込み（今の清算額 − 外した外税 + 足した外税）より相殺の合計が大きいか。
 * 内税・締めの税の端数は見ない（WinUI と同じ近似。実際の再充当は保存のときサーバーがする）
 */
export const wouldExceedOffsets = (i: {
  offsetTotal: number;
  clearingAmount: number;
  removedTaxExcluded: number;
  addedTaxExcluded: number;
}): boolean => i.offsetTotal > i.clearingAmount - i.removedTaxExcluded + i.addedTaxExcluded;
