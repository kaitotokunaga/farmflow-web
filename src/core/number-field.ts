// 責務: 画面の数値の欄（文字列）を Action に送る数にする。空欄・数でないものは NaN にして、検証の文言で止める
/** 空欄を 0 にしない（黙って 0 で保存されるのを防ぐ） */
export const numberFromField = (text: string): number => (text.trim() === "" ? NaN : Number(text));
