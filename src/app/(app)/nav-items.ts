// 責務: サイドバーのメニューの項目。P2 設計 §5.1 の画面の地図の順に、画面ができるたびに足す
import type { NavItem } from "@/components/nav-main";

export const NAV_ITEMS: readonly NavItem[] = [
  { href: "/", label: "ホーム", icon: "home" },
  {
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
  },
];
