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
    { href: "/settings/backup", label: "バックアップ" },
  ],
};

/** 仕入は区分ごとに子を持つ（区分は DB から読む）。下書きには未完了の件数、受注には開いている件数を添える */
export function buildNavItems(
  categories: readonly { id: string; name: string }[],
  openDrafts = 0,
  openOrders = 0,
): NavItem[] {
  return [
    HOME,
    {
      label: "仕入",
      icon: "purchase",
      children: [
        ...categories.map((c) => ({ href: `/purchases/${c.id}`, label: c.name })),
        { href: "/purchases/flow", label: "仕入先ごとの流れ" },
        { href: "/purchases/drafts", label: "下書き", count: openDrafts },
        { href: "/harvests", label: "収穫" },
      ],
    },
    { href: "/orders", label: "受注", icon: "orders", count: openOrders },
    { href: "/sales", label: "販売", icon: "sales" },
    { href: "/inventory", label: "在庫", icon: "inventory" },
    {
      label: "お金",
      icon: "money",
      children: [
        { href: "/closing", label: "締め待ち" },
        { href: "/invoices", label: "請求" },
        { href: "/payments", label: "支払" },
        { href: "/settle", label: "精算" },
      ],
    },
    { href: "/partners", label: "取引先", icon: "partners" },
    SETTINGS,
  ];
}
