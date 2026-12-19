// 責務: ダンプのファイル名 farmflow-YYYYMMDD-HHmmss.dump（日本時間。設計 §3）
const pad = (n: number) => String(n).padStart(2, "0");

export function dumpFileName(now: Date): string {
  // core/date-only の todayJst と同じく、9 時間ずらして UTC の部品で読む
  const t = new Date(now.getTime() + 9 * 60 * 60 * 1000);
  const date = `${t.getUTCFullYear()}${pad(t.getUTCMonth() + 1)}${pad(t.getUTCDate())}`;
  const time = `${pad(t.getUTCHours())}${pad(t.getUTCMinutes())}${pad(t.getUTCSeconds())}`;
  return `farmflow-${date}-${time}.dump`;
}
