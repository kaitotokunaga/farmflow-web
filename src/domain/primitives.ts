// 責務: domain が使う小さな共通型。Web 版のみ（設計書 §5.3・§5.4）
/** 新しい行の ID を作る生成器。domain は乱数を使わず、呼び出し側（server は crypto.randomUUID、テストは固定値）が渡す */
export type NewId = () => string;

/** C# の DateOnly。"YYYY-MM-DD"（文字列のまま大小比較できる） */
export type DateOnly = string;
