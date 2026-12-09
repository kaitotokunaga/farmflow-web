// 責務: 行の ID の入力検証（すべての機能で共通）
import { z } from "zod";

/** 行の ID。z.guid()（形だけ見る）。種まき・旧データの WinUI 版の固定 ID は RFC の版・変種に合わず、z.uuid() が拒むため */
export const Id = z.guid();

/** 形が合わない（未選択の空文字を含む）ときに message を出す ID */
export const requiredId = (message: string) => z.guid(message);
