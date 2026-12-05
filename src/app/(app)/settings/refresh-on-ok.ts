// 責務: 設定の Server Action の共通の後処理。通ったら今の画面（一覧と詳細）を読み直す（データのキャッシュは使わない。AGENTS.md）
import { refresh } from "next/cache";

import type { ActionResult } from "@/platform/action-result";

export function refreshOnOk<T>(r: ActionResult<T>): ActionResult<T> {
  if (r.ok) refresh();
  return r;
}
