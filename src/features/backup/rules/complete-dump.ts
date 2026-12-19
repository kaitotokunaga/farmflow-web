// 責務: 受け切ったダンプが完全か。途中で失敗したダンプは閉じていない JSON で終わる（設計 §4）
export function isCompleteDump(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}
