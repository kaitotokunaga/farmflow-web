// 責務: 文字列の判定。Web 版のみ（C# の string.IsNullOrWhiteSpace の代わり）
// 型ガード: false のとき string に絞る（真の側の型は「空」と見なして使わない）
export const isNullOrWhiteSpace = (s: string | null | undefined): s is null | undefined | "" =>
  s == null || s.trim() === "";
/** C# の string.CompareOrdinal（UTF-16 コード単位の順）。sort の比較に渡す */
export const compareOrdinal = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
