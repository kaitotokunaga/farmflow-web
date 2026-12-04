// 責務: ヘッダのナビの項目。P2 設計 §5.1 の画面の地図の順に、画面ができるたびに足す
export const NAV_ITEMS: readonly { href: string; label: string }[] = [
  { href: "/", label: "ホーム" },
  { href: "/settings/item-categories", label: "設定" },
];
