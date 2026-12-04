// 責務: drizzle-kit pull の出力から schema.ts・relations.ts 以外（SQL とスナップショット）を消す（ADR 001 / F-006）
import { readdirSync, rmSync } from "node:fs";

const dir = "src/db";
rmSync(`${dir}/meta`, { recursive: true, force: true });
for (const name of readdirSync(dir)) {
  if (name.endsWith(".sql")) rmSync(`${dir}/${name}`);
}
