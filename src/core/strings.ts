// 責務: 文字列の判定。Web 版のみ（C# の string.IsNullOrWhiteSpace の代わり）
// 型ガード: false のとき string に絞る（真の側の型は「空」と見なして使わない）
export const isNullOrWhiteSpace = (s: string | null | undefined): s is null | undefined | "" =>
  s == null || s.trim() === "";
