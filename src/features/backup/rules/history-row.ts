// 責務: 履歴の 1 行の見せ方（設計 §6。WinUI と同じ文言）
const pad = (n: number) => String(n).padStart(2, "0");

export function historyRow(h: {
  startedAt: Date;
  status: "succeeded" | "failed";
  fileName: string | null;
  errorMessage: string | null;
}): { status: "成功" | "失敗"; title: string; subtitle: string } {
  // dump-file-name と同じく、9 時間ずらして UTC の部品で読む
  const t = new Date(h.startedAt.getTime() + 9 * 60 * 60 * 1000);
  const title = `出力日時 ${t.getUTCFullYear()}/${pad(t.getUTCMonth() + 1)}/${pad(t.getUTCDate())} ${pad(t.getUTCHours())}:${pad(t.getUTCMinutes())}`;
  if (h.status === "succeeded") return { status: "成功", title, subtitle: `出力先 ${h.fileName ?? ""}` };
  return { status: "失敗", title, subtitle: h.errorMessage?.trim() || h.fileName?.trim() || "失敗" };
}
