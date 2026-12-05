// 責務: 組織の印鑑・ロゴ画像に関する共通ルール（サイズ・形式判定・Storage パス）。WinUI 版 SealImageRules（FarmFlow.Domain/Services/SealImageRules.cs）
import { SealKind } from "../enums/domain-enums";

/** 印字サイズの既定値（mm）。 */
export const DEFAULT_SIZE_MM = 20;
/** 印字サイズの下限（mm）。 */
export const MIN_SIZE_MM = 10;
/** 印字サイズの上限（mm）。 */
export const MAX_SIZE_MM = 40;
/** アップロード可能な最大バイト数（2MB）。 */
export const MAX_FILE_BYTES = 2 * 1024 * 1024;

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG_SIGNATURE = [0xff, 0xd8, 0xff];

const startsWith = (content: Uint8Array, sig: number[]): boolean =>
  content.length >= sig.length && sig.every((b, i) => content[i] === b);

/** 未設定や範囲外を既定値・境界へ丸める。 */
export function normalizeSizeMm(sizeMm: number | null): number {
  if (sizeMm === null || Number.isNaN(sizeMm)) return DEFAULT_SIZE_MM;
  return Math.min(Math.max(sizeMm, MIN_SIZE_MM), MAX_SIZE_MM);
}

export const isPng = (content: Uint8Array): boolean => startsWith(content, PNG_SIGNATURE);

export const isJpeg = (content: Uint8Array): boolean => startsWith(content, JPEG_SIGNATURE);

/** 組織ロゴとして許容する画像か（PNG または JPEG）。 */
export const isLogoImage = (content: Uint8Array): boolean => isPng(content) || isJpeg(content);

// C# の {companyId:N}（ハイフンなしの小文字 32 桁）
const n = (companyId: string): string => companyId.replaceAll("-", "").toLowerCase();

/** Storage 上のオブジェクトパス。会社ごとに区切り、変更時は同一パスへ上書きする。 */
export function buildObjectPath(companyId: string, kind: SealKind = SealKind.Round): string {
  return kind === SealKind.Square ? `seal/${n(companyId)}-square.png` : `seal/${n(companyId)}.png`;
}

/** 組織ロゴの Storage パス。形式に応じた拡張子。 */
export const buildLogoObjectPath = (companyId: string, content: Uint8Array): string =>
  isJpeg(content) ? `logo/${n(companyId)}.jpg` : `logo/${n(companyId)}.png`;

/** 組織ロゴアップロード時の Content-Type。 */
export const logoContentType = (content: Uint8Array): string => (isJpeg(content) ? "image/jpeg" : "image/png");
