// 責務: 業務上のエラー（入力不正・競合・ルール違反）の型。server と画面の両方から使う
export type ErrorCode = "invalid_input" | "conflict" | "rule_violation";

export class BusinessError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    /** 欄ごとの誤り（名前の重複など、検証の後で分かるもの） */
    readonly fieldErrors?: Record<string, string[]>,
  ) {
    super(message);
    this.name = "BusinessError";
  }
}

export const CONFLICT_MESSAGE = "他の人（または WinUI 版）が先に保存しました。開き直してください";
export const conflict = () => new BusinessError("conflict", CONFLICT_MESSAGE);
