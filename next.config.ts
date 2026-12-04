// 責務: Next.js の設定（Cache Components は OpenNext で警告が出るため有効にしない。設計書 §5.9）
import { initOpenNextCloudflareForDev } from "@opennextjs/cloudflare";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;

// next dev から Cloudflare の binding（HYPERDRIVE など）を使えるようにする。ビルドでは呼ばない（手元の DB を要求するため）
if (process.env.NODE_ENV === "development") initOpenNextCloudflareForDev();
