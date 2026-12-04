// 責務: OpenNext の設定。全ページ動的（ログイン必須）なので ISR 用のキャッシュは足さない（設計書 §5.9）
import { defineCloudflareConfig } from "@opennextjs/cloudflare";

export default defineCloudflareConfig({});
