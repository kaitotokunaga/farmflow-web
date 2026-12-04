// 責務: 文字列の判定。Web 版のみ（C# の string.IsNullOrWhiteSpace の代わり）
export const isNullOrWhiteSpace = (s: string | null | undefined): boolean => s == null || s.trim() === "";
