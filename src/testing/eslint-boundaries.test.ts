// 責務: eslint.config.mjs の層の境界（import 禁止・domain の純粋さ）が効いていることを実際に lint して確かめる
import path from "node:path";

import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

const root = process.cwd();
const eslint = new ESLint({ cwd: root });

const restricted = [
  "no-restricted-imports",
  "@typescript-eslint/no-restricted-imports",
  "no-restricted-properties",
  "no-restricted-syntax",
  "no-restricted-globals",
];

async function violates(file: string, code: string) {
  const [result] = await eslint.lintText(code, { filePath: path.join(root, file) });
  return result.messages.some((m) => m.severity === 2 && restricted.includes(m.ruleId ?? ""));
}

const imp = (from: string) => `import { a } from "${from}";\n`;
const impType = (from: string) => `import type { A } from "${from}";\n`;

const cases: [string, string, string, boolean][] = [
  ["core が platform を alias で import", "src/core/x.ts", imp("@/platform/db/client"), true],
  ["core が platform を相対で import", "src/core/x.ts", imp("../platform/db/client"), true],
  ["core が features を相対で import", "src/core/x.ts", imp("../../features/masters"), true],
  ["core が node:fs を import", "src/core/x.ts", imp("node:fs"), true],
  ["core の Date.now()", "src/core/x.ts", "const t = Date.now();\n", true],
  [
    "rules が同じ機能の server を相対で import",
    "src/features/masters/rules/x.ts",
    imp("../server/item-categories"),
    true,
  ],
  ["rules が core を import", "src/features/masters/rules/x.ts", imp("@/core/decimal"), false],
  ["server が別の機能の中身を import", "src/features/masters/server/x.ts", imp("@/features/sales/server/y"), true],
  ["server が別の機能の入口を import", "src/features/masters/server/x.ts", imp("@/features/sales"), false],
  ["server が legacy-port を import", "src/features/masters/server/x.ts", imp("@/legacy-port/decimal"), true],
  [
    "server が core を import",
    "src/features/masters/server/x.ts",
    `import { Decimal } from "@/core/decimal";\n`,
    false,
  ],
  ["server が testing を import", "src/features/masters/server/x.ts", imp("@/testing/with-rollback"), true],
  [
    "server のテストが testing を import",
    "src/features/masters/server/x.int.test.ts",
    imp("@/testing/with-rollback"),
    false,
  ],
  ["components が db を import", "src/features/masters/components/x.tsx", imp("@/platform/db/client"), true],
  ["components が同じ機能の server を相対で import", "src/features/masters/components/x.tsx", imp("../server/y"), true],
  // F12: 同じ機能の server からは import type だけ許す
  [
    "components が同じ機能の server から import type",
    "src/features/masters/components/x.tsx",
    impType("../server/y"),
    false,
  ],
  [
    "components が同じ機能の server から alias で import type",
    "src/features/masters/components/x.tsx",
    impType("@/features/masters/server/y"),
    false,
  ],
  [
    "components が同じ機能の server を alias で import",
    "src/features/masters/components/x.tsx",
    imp("@/features/masters/server/y"),
    true,
  ],
  [
    "components が別の機能の server から import type",
    "src/features/masters/components/x.tsx",
    impType("@/features/purchases/server/y"),
    true,
  ],
  ["components が db から import type", "src/features/masters/components/x.tsx", impType("@/platform/db/client"), true],
  [
    "components が platform/action-result を import（型）",
    "src/features/masters/components/x.tsx",
    imp("@/platform/action-result"),
    false,
  ],
  ["components が platform/errors を import", "src/features/masters/components/x.tsx", imp("@/platform/errors"), false],
  ["components が platform/tx を import", "src/features/masters/components/x.tsx", imp("@/platform/tx/x"), true],
  [
    "server が platform/auth を alias で import",
    "src/features/masters/server/x.ts",
    imp("@/platform/auth/require-user"),
    true,
  ],
  [
    "server が platform/auth を相対で import",
    "src/features/masters/server/x.ts",
    imp("../../../platform/auth/x"),
    true,
  ],
  ["server が platform/tx を import", "src/features/masters/server/x.ts", imp("@/platform/tx/x"), false],
  ["app が db を import", "src/app/x.tsx", imp("@/platform/db/client"), true],
  ["app が機能の server を import", "src/app/x.tsx", imp("@/features/masters/server/y"), true],
  ["app が機能の入口を import", "src/app/x.tsx", imp("@/features/masters"), false],
  ["lib が drizzle-orm を import", "src/lib/x.ts", imp("drizzle-orm"), true],
  ["platform が features を import", "src/platform/db/x.ts", imp("@/features/masters"), true],
  ["legacy-port が platform を import", "src/legacy-port/x.ts", imp("@/platform/db/client"), true],
  ["legacy-port が core を import", "src/legacy-port/x.ts", imp("@/core/decimal"), false],
  // 修正ラウンド 1: 許可リスト方式の穴と誤検知
  ["server が @/components を import（穴1）", "src/features/masters/server/x.ts", imp("@/components/ui/button"), true],
  [
    "server が相対で同じ機能の components を import（穴1）",
    "src/features/masters/server/x.ts",
    imp("../components/y"),
    true,
  ],
  ["components が @/app を import（穴2）", "src/features/masters/components/x.tsx", imp("@/app/foo"), true],
  [
    "components が platform/auth を import（穴2）",
    "src/features/masters/components/x.tsx",
    imp("@/platform/auth/require-user"),
    true,
  ],
  [
    "components が別の機能の server を import（穴2）",
    "src/features/masters/components/x.tsx",
    imp("@/features/sales/server/y"),
    true,
  ],
  ["components が別の機能の入口を import", "src/features/masters/components/x.tsx", imp("@/features/sales"), false],
  ["components が @/lib を import", "src/features/masters/components/x.tsx", imp("@/lib/utils"), false],
  [
    "components が components/ui を import",
    "src/features/masters/components/x.tsx",
    imp("@/components/ui/button"),
    false,
  ],
  [
    "components が同じ機能の rules を import",
    "src/features/masters/components/x.tsx",
    imp("@/features/masters/rules/y"),
    false,
  ],
  ["app が platform/auth を import", "src/app/x.tsx", imp("@/platform/auth/require-user"), false],
  ["app が platform/action-result を import", "src/app/x.tsx", imp("@/platform/action-result"), false],
  ["app が platform/errors を import", "src/app/x.tsx", imp("@/platform/errors"), false],
  ["app が platform/tx を import（穴3）", "src/app/x.tsx", imp("@/platform/tx/run"), true],
  ["app が @/lib を import", "src/app/x.tsx", imp("@/lib/utils"), false],
  ["app が枠の部品 @/components を import", "src/app/x.tsx", imp("@/components/app-sidebar"), false],
  ["app が platform/presence を import", "src/app/x.tsx", imp("@/platform/presence/presence"), false],
  ["app が @/hooks を import", "src/app/x.tsx", imp("@/hooks/use-mobile"), true],
  ["components が @/hooks を import", "src/components/x.tsx", imp("@/hooks/use-mobile"), false],
  ["components が platform を import", "src/components/x.tsx", imp("@/platform/auth/require-user"), true],
  ["hooks が components を import", "src/hooks/x.ts", imp("@/components/ui/button"), true],
  ["app が components/ui を import", "src/app/x.tsx", imp("@/components/ui/button"), false],
  ["platform が @/components を import（穴4）", "src/platform/auth/x.ts", imp("@/components/ui/button"), true],
  ["platform が @/lib を import（穴4）", "src/platform/auth/x.ts", imp("@/lib/utils"), true],
  [
    "機能の入口が自分の server を import（穴5）",
    "src/features/masters/index.ts",
    imp("./server/item-categories"),
    false,
  ],
  [
    "機能の入口が自分の server を alias で import",
    "src/features/masters/index.ts",
    imp("@/features/masters/server/x"),
    false,
  ],
  ["機能の入口が app を import（穴5）", "src/features/masters/index.ts", imp("@/app/x"), true],
  [
    "機能の入口が別の機能の中身を import（穴5）",
    "src/features/masters/index.ts",
    imp("@/features/sales/server/y"),
    true,
  ],
  ["機能の入口が別の機能の入口を import", "src/features/masters/index.ts", imp("@/features/sales"), false],
  ["testing が legacy-port を import（穴6）", "src/testing/x.ts", imp("@/legacy-port/decimal"), true],
  ["testing が core を import", "src/testing/x.ts", imp("@/core/decimal"), false],
  [
    "rules が相対で core を import（相対で機能の外へ出る）",
    "src/features/masters/rules/x.ts",
    imp("../../../core/decimal"),
    true,
  ],
  [
    "server が相対で core を import（相対で機能の外へ出る）",
    "src/features/masters/server/x.ts",
    imp("../../../core/decimal"),
    true,
  ],
  ["server が core を alias で import", "src/features/masters/server/x.ts", imp("@/core/decimal"), false],
  [
    "server が相対で別の機能の中身を import（B）",
    "src/features/masters/server/x.ts",
    imp("../../sales/server/q"),
    true,
  ],
  ["server が同じ機能の rules を相対で import", "src/features/masters/server/x.ts", imp("../rules/y"), false],
  ["機能直下が相対で外へ出る（B）", "src/features/masters/index.ts", imp("../sales/server/q"), true],
  ["機能直下が自分の server を相対で import", "src/features/masters/index.ts", imp("./server/y"), false],
  ["機能のその他フォルダが app を import（A）", "src/features/masters/sub/x.ts", imp("@/app/x"), true],
  [
    "機能のその他フォルダが別の機能の中身を import（A）",
    "src/features/masters/sub/x.ts",
    imp("@/features/sales/server/y"),
    true,
  ],
  ["機能のその他フォルダが core を import", "src/features/masters/sub/x.ts", imp("@/core/decimal"), false],
  [
    "機能のその他フォルダが相対で外へ出る（A）",
    "src/features/masters/sub/x.ts",
    imp("../../../platform/db/client"),
    true,
  ],
  [
    "tsx のテストが testing を import（8）",
    "src/features/masters/components/x.test.tsx",
    imp("@/testing/with-rollback"),
    false,
  ],
  [
    "tsx の本番ファイルが testing を import（8）",
    "src/features/masters/components/x.tsx",
    imp("@/testing/with-rollback"),
    true,
  ],
  ["app の tsx テストが testing を import（8）", "src/app/x.test.tsx", imp("@/testing/with-rollback"), false],
  // 切替だけのコード（src/migration）
  ["migration が legacy-port を import", "src/migration/x.ts", imp("@/legacy-port/services/x"), false],
  ["platform が migration を import", "src/platform/db/x.ts", imp("@/migration/precheck"), true],
];

// ESLint の初回の読み込みは数秒かかり、既定の 5 秒で時々落ちる
describe("ESLint の層の境界", { timeout: 60_000 }, () => {
  it.each(cases)("%s", async (_name, file, code, bad) => {
    expect(await violates(file, code)).toBe(bad);
  });
});
