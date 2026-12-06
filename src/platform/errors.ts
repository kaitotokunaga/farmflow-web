// 責務: 業務上のエラー（入力不正・競合・ルール違反）の型と、フォームの誤りの形（全体の文言と欄ごと）。server と画面の両方から使う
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

export const NOT_FOUND_MESSAGE = "その行は見つかりません。開き直してください";
/** 開いた後に消えた・別の親の行を指した。世代など「行」でないものは文言を渡す */
export const notFound = (message = NOT_FOUND_MESSAGE) => new BusinessError("rule_violation", message);

export const INVALID_INPUT_MESSAGE = "入力を確かめてください";

export type FormErrors = { message?: string; fields: Record<string, string[] | undefined> };
export const NO_FORM_ERRORS: FormErrors = { fields: {} };

/** 欄に出る誤りと重なる全体の文言（決まり文句・欄と同じ文言）は出さない。欄に付かない誤り（競合・必須の 1 文など）は全体に出す */
export function toFormErrors(error: { message: string; fieldErrors?: Record<string, string[]> }): FormErrors {
  const fields = error.fieldErrors ?? {};
  const onFields = Object.values(fields).flat();
  const hidden = onFields.length > 0 && (error.message === INVALID_INPUT_MESSAGE || onFields.includes(error.message));
  return hidden ? { fields } : { message: error.message, fields };
}
