// 責務: ESLint の設定（Next.js の推奨＋層の境界。AGENTS.md「層と置き場所」）
import fs from "node:fs";
import path from "node:path";
import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

/** `@/` と相対パス（`../` を 1〜6 段）の両方で name を指すパターン。name は glob 可 */
const ban = (name) => [`@/${name}`, `@/${name}/**`, ...DEPTHS.flatMap((p) => [p + name, p + name + "/**"])];
const DEPTHS = Array.from({ length: 6 }, (_, i) => "../".repeat(i + 1));

/** src 直下の層。許可リスト方式で、許した層以外は @/ でも相対パスでも import できない */
const LAYERS = [
  "core",
  "features",
  "platform",
  "app",
  "legacy-port",
  "components",
  "hooks",
  "lib",
  "testing",
  "migration",
];

const TESTS = "**/*.test.{ts,tsx}";

/**
 * 層の import を許可リストで縛る。patterns は (isTest) => { group, message }[]。
 * no-restricted-imports は複数 block が当たると上書きされるので、1 ファイルに 1 block だけが当たるよう files を分ける。
 * import type だけを許すパターン（allowTypeImports）のために @typescript-eslint 版を使う。型だけの import は
 * allowTypeImports のパターンに 1 つでも当たれば、ほかのパターンも見ずに通る（F12 の server からの型）。
 * テストファイルだけ @/testing を使えるので、本番用とテスト用の 2 block に分ける（.ts と .tsx を同じに扱う）。
 */
const layer = (files, patterns, extra = {}) => {
  const block = (isTest) => ({
    "no-restricted-imports": "off",
    "@typescript-eslint/no-restricted-imports": ["error", { patterns: patterns(isTest).filter((p) => p.group.length) }],
    ...extra,
  });
  const testFiles = files.map((f) =>
    f.endsWith("**") ? f.replace(/\*\*$/, "**/*.test.{ts,tsx}") : f.replace(/\.\{ts,tsx\}$/, ".test.{ts,tsx}"),
  );
  return [
    { files, ignores: [TESTS], rules: block(false) },
    { files: testFiles, rules: block(true) },
  ];
};

/**
 * 許可リスト。deep の下は丸ごと、exact はそのパスだけ。それ以外の層（@/ と相対パス）と external を禁じる。
 * 相対パスは層の名前（core・features・…）に出る `../` を、許したもの以外すべて止める。
 */
const confine = (name, { deep = [], exact = [], external = [] }) => {
  const label = [...deep, ...exact].join("・");
  return (isTest) => {
    const d = isTest ? [...deep, "testing"] : deep;
    // 親ディレクトリが除外されたままだと子を許可できないので、親も許可に入れる
    const allowed = (prefix) => {
      const paths = [...d.flatMap((a) => [a, a + "/**"]), ...exact];
      const parents = paths.flatMap((a) =>
        a
          .split("/")
          .slice(0, -1)
          .map((_, i, segs) => segs.slice(0, i + 1).join("/")),
      );
      return [...new Set([...parents, ...paths].map((a) => "!" + prefix + a))];
    };
    return [
      {
        group: [
          "@/**",
          ...allowed("@/"),
          ...DEPTHS.flatMap((p) => [...LAYERS.flatMap((l) => [p + l, p + l + "/**"]), ...allowed(p)]),
        ],
        message: `${name} が import できるのは ${label}${isTest ? "・testing" : ""} だけ。ほかの層は使わず、必要な処理は使える層へ置く（設計書 §5.1）`,
      },
      ...(external.length
        ? [
            {
              group: external,
              message: `${name} ではこのパッケージを使わない。呼び出し側から引数で受けるか、使える層に置く`,
            },
          ]
        : []),
    ];
  };
};

/** 同じ機能の別フォルダ（server・components など）への import を止める。直し方つき */
const forbidSibling = (f, names, message) => ({
  group: names.flatMap((n) => [
    `@/features/${f}/${n}`,
    `@/features/${f}/${n}/**`,
    ...DEPTHS.slice(0, 3).flatMap((p) => [p + n, p + n + "/**"]),
  ]),
  message,
});

/** 相対パスで機能の外へ出ない。深さ depth 段以上の ../ を止める（層をまたぐときは @/ を使う） */
const leaveFeature = (depth) => ({
  group: [DEPTHS[depth - 1] + "**"],
  message: "相対パスで機能の外へ出ない。ほかの層・機能は @/ から import する（機能は入口 @/features/<機能> だけ）",
});

const withExtra =
  (confineFn, ...more) =>
  (isTest) => [...confineFn(isTest), ...more];

// core・rules の純粋さ（C1）。今日は today、ID は newId を引数で受ける
const D1 = "core・rules は純粋関数のみ（C1）。";
const domainPurity = {
  "no-restricted-properties": [
    "error",
    { object: "Date", property: "now", message: D1 + "今日は today を引数で受ける" },
    { object: "Math", property: "random", message: D1 + "乱数を使わない。ID は newId を引数で受ける" },
    { object: "globalThis", property: "crypto", message: D1 + "ID は newId を引数で受ける" },
  ],
  "no-restricted-globals": ["error", { name: "crypto", message: D1 + "ID は newId を引数で受ける" }],
  "no-restricted-syntax": [
    "error",
    {
      selector: "NewExpression[callee.name='Date'][arguments.length=0]",
      message: D1 + "引数なしの new Date() は今日を取る。today を引数で受ける",
    },
    {
      selector: "CallExpression[callee.name='Date']",
      message: D1 + "new なしの Date() は今の時刻の文字列を返す。now／today を引数で受ける",
    },
  ],
};

let features = [];
try {
  features = fs
    .readdirSync(path.join(import.meta.dirname, "src/features"), { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name);
} catch {
  // src/features がまだ無ければ機能なし
}

const pureExternal = [
  "next",
  "next/**",
  "drizzle-orm",
  "drizzle-orm/**",
  "postgres",
  "@supabase/**",
  "node:*",
  "crypto",
];
const dbExternal = ["drizzle-orm", "drizzle-orm/**", "postgres"];
const SESSION = "server は Next.js と画面に依存しない（F3）。セッションは呼び出し側から引数で受ける";

const layers = [
  layer(["src/core/**"], confine("core", { deep: ["core"], external: pureExternal }), domainPurity),
  layer(
    ["src/legacy-port/**"],
    confine("legacy-port", { deep: ["core", "legacy-port"], external: pureExternal }),
    domainPurity,
  ),
  layer(["src/platform/**"], confine("platform", { deep: ["core", "platform"] })),
  layer(["src/lib/**"], confine("lib", { deep: ["core", "lib"], external: dbExternal })),
  layer(["src/hooks/**"], confine("hooks", { deep: ["core", "lib", "hooks"], external: dbExternal })),
  layer(
    ["src/components/**"],
    confine("components", { deep: ["core", "lib", "hooks", "components"], external: dbExternal }),
  ),
  layer(
    ["src/app/**"],
    confine("app", {
      deep: [
        "core",
        "lib",
        "components",
        "platform/auth",
        "platform/action-result",
        "platform/errors",
        "platform/presence",
        "app",
      ],
      exact: ["features/*", "features/*/index"],
      external: dbExternal,
    }),
  ),
  // src/testing は何でも使えるが、移植元（legacy-port）と切替のコード（migration）には依存しない
  layer(["src/testing/**"], () => [
    { group: ban("legacy-port"), message: "testing は legacy-port に依存しない。src/core か features を使う" },
    { group: ban("migration"), message: "src/migration は切替だけのコード。ほかから import しない" },
  ]),
  // 切替だけのコード。legacy-port を import してよい唯一の場所（切替が済んだら丸ごと消す）
  layer(
    ["src/migration/**"],
    confine("migration", {
      deep: ["core", "platform", "legacy-port", "migration"],
      exact: [
        "features/*",
        "features/*/index",
        "features/*/server",
        "features/*/server/index",
        // 切替のコードは tsx で動くので server-only を含む入口を避ける。切替後に消す
        "features/settlements/rules/version-snapshot",
      ],
    }),
  ),
  ...features.flatMap((f) => {
    const own = `features/${f}`;
    const sub = leaveFeature(2); // rules/server/components の中から ../../ 以上
    const root = leaveFeature(1); // 機能直下のファイルから ../ 以上
    const other = { exact: ["features/*", "features/*/index"] };
    return [
      // rules・server・components 以外の置き場（features/f/sub/ など）は入口と同じ規則。あとの block が上書きする
      layer(
        [`src/features/${f}/**`],
        withExtra(confine("機能の入口", { deep: ["core", "lib", "platform", "components/ui", own], ...other }), sub),
      ),
      layer(
        [`src/features/${f}/rules/**`],
        withExtra(
          confine("rules", { deep: ["core", `${own}/rules`], external: pureExternal }),
          forbidSibling(
            f,
            ["server", "components"],
            "rules は純粋に保つ。server・components には依存せず、必要な値は引数で受ける",
          ),
          sub,
        ),
        domainPurity,
      ),
      layer(
        [`src/features/${f}/server/**`],
        withExtra(
          confine("server", {
            deep: ["core", "platform", own],
            ...other,
            external: ["next", "next/**", "@supabase/**"],
          }),
          { group: ["next", "next/**", "@supabase/**"], message: SESSION },
          { group: ban("platform/auth"), message: SESSION + "（platform/auth は使わない）" },
          forbidSibling(f, ["components"], "server は画面部品（components）に依存しない。共有する値は rules に置く"),
          sub,
        ),
      ),
      layer(
        [`src/features/${f}/components/**`],
        withExtra(
          confine("components", {
            deep: [
              "core",
              "lib",
              "components/ui",
              "components/form",
              "platform/action-result",
              "platform/errors",
              `${own}/rules`,
              `${own}/components`,
            ],
            exact: ["features/*", "features/*/index"],
            external: dbExternal,
          }),
          {
            ...forbidSibling(
              f,
              ["server"],
              "components は同じ機能の server から import type だけ（F12）。値と関数は Server Action 経由にする",
            ),
            allowTypeImports: true,
          },
          sub,
        ),
      ),
      // 機能の入口（index.ts など直下のファイル）。server と components を束ねる
      layer(
        [`src/features/${f}/*.{ts,tsx}`],
        withExtra(confine("機能の入口", { deep: ["core", "lib", "platform", "components/ui", own], ...other }), root),
      ),
    ];
  }),
].flat();

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // 使わない引数は持たない。位置の都合で受ける引数だけ _ を付ける（ADR 006・F-014）
  { rules: { "@typescript-eslint/no-unused-vars": ["warn", { argsIgnorePattern: "^_" }] } },
  ...layers,
  globalIgnores([
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    "cloudflare-env.d.ts",
    // Cloudflare（OpenNext / wrangler）のビルド出力
    ".open-next/**",
    ".wrangler/**",
    // harness のひな形（手で直さない）
    ".claude/hooks/**",
    "scripts/verify.mjs",
    ".superpowers/**",
  ]),
]);

export default eslintConfig;
