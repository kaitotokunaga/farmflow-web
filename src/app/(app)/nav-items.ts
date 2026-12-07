// 責務: サイドバーのメニューの項目。P2 設計 §5.1 の画面の地図の順に、画面ができるたびに足す
import type { NavItem } from "@/components/nav-main";

const HOME: NavItem = { href: "/", label: "ホーム", icon: "home" };

const SETTINGS: NavItem = {
  label: "設定",
  icon: "settings",
  // WinUI 版の設定のカテゴリの順。できた画面だけ
  children: [
    { href: "/settings/company", label: "組織情報" },
    { href: "/settings/partners", label: "取引先" },
    { href: "/settings/item-categories", label: "区分" },
    { href: "/settings/items", label: "品目" },
    { href: "/settings/prices", label: "単価" },
    { href: "/settings/units", label: "単位" },
    { href: "/settings/tax-categories", label: "消費税" },
    { href: "/settings/rounding", label: "端数処理" },
  ],
};

/** 仕入は区分ごとに子を持つ（区分は DB から読む） */
export function buildNavItems(categories: readonly { id: string; name: string }[]): NavItem[] {
  return [
    HOME,
    {
      label: "仕入",
      icon: "purchase",
      children: [
        ...categories.map((c) => ({ href: `/purchases/${c.id}`, label: c.name })),
        { href: "/harvests", label: "収穫" },
      ],
    },
    SETTINGS,
  ];
}
