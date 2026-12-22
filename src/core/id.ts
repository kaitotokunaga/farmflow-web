// 責務: 行の ID の入力検証（すべての機能で共通）
import { z } from "zod";

/**
 * 行の ID。z.guid()（形だけ見る）。種まき・旧データの WinUI 版の固定 ID は RFC の版・変種に合わず、z.uuid() が拒むため。
 * 小文字にそろえて返す: DB（Postgres の uuid）は小文字で返すので、比べる・並べる・重複を見る所で食い違わない
 */
export const Id = z.guid().toLowerCase();

/** 形が合わない（未選択の空文字を含む）ときに message を出す ID。Id と同じく小文字にそろえる */
export const requiredId = (message: string) => z.guid(message).toLowerCase();
