// 責務: 受注（1 件または同じ得意先の複数件）から販売の新規を開く規則（開けるか、まとめられるか、フォームの初期値）と、規格・区分を選んだときの単価・税の決め方（フォームと共有）。設計 2026-12-20-sales-orders §4.4
import { resolveUnitPrice, type RevisionPrice } from "@/core/unit-price";

import { ORDER_BUNDLE_MAX } from "./sales-input";

export const ORDER_CATEGORY_SUSPENDED_MESSAGE = "この受注の区分は停止されています。削除するか、区分を戻してください。";
export const ORDER_BUNDLE_CUSTOMER_STOPPED_MESSAGE =
  "停止された得意先の受注は、まとめて販売にできません。1 件ずつ販売にしてください。";

/** 規格を選んだときの単価（販売日時点の単価表。無ければ 0）。フォームの規格の選択と受注の初期値で同じものを使う */
export const salesSpecUnitPrice = (prices: readonly RevisionPrice[], specId: string, date: string) =>
  String(resolveUnitPrice(prices, specId, date, "sales"));

/** 区分の既定の税率区分。区分が見つからなければ fallback */
export const categoryDefaultTax = (
  categories: readonly { id: string; defaultTaxCategoryId: string }[],
  categoryId: string,
  fallback: string,
) => categories.find((c) => c.id === categoryId)?.defaultTaxCategoryId || fallback;

/**
 * 受注の区分は、規格が今選べればその規格の今の区分（品目は区分を移せる。ボードと一覧も品目の今の区分で読む）。
 * 規格が選べなければ受注に残した区分
 */
export const orderCategoryId = (
  order: { categoryId: string; specId: string },
  specs: readonly { id: string; categoryId: string }[],
) => specs.find((s) => s.id === order.specId)?.categoryId ?? order.categoryId;

/** 受注を開けるか。無い・済みは completed、区分が販売の新規に出ない（停止など）は suspended（仕入の下書きと同じ） */
export function orderOpenState(
  order: { completedSalesDocumentId: string | null; categoryId: string; specId: string } | null,
  data: { categories: readonly { id: string }[]; specs: readonly { id: string; categoryId: string }[] },
): "open" | "completed" | "suspended" {
  if (!order || order.completedSalesDocumentId !== null) return "completed";
  const categoryId = orderCategoryId(order, data.specs);
  return data.categories.some((c) => c.id === categoryId) ? "open" : "suspended";
}

// 文言は仕入の下書きの dropUnselectable に合わせる（ADR 017）
const reselect = (what: string) => `停止された${what}です。選び直してください。`;

/** 1 件の販売にまとめられるか: 1 件以上・得意先が全部同じ・上限まで（設計 2026-12-22-orders-bundle） */
export const canBundle = (orders: readonly { partnerId: string }[]) =>
  orders.length >= 1 && orders.length <= ORDER_BUNDLE_MAX && orders.every((o) => o.partnerId === orders[0].partnerId);

/** 選んだ受注をまとめられない理由（得意先の混在を先に）。まとめられる・0 件なら null */
export const bundleBlockReason = (orders: readonly { partnerId: string }[]): string | null =>
  new Set(orders.map((o) => o.partnerId)).size > 1
    ? "同じ得意先の受注だけまとめられます。"
    : orders.length > ORDER_BUNDLE_MAX
      ? `まとめられるのは ${ORDER_BUNDLE_MAX} 件までです。`
      : null;

/**
 * ?order= の受注（渡した順。無い id は null）から販売の新規を開けるか。見る順: 済み・無し → 区分の停止 → 得意先の混在・上限 → 2 件以上で得意先の停止。
 * 1 件なら得意先が停止でも開く（得意先を空にして選び直させる）。2 件以上は選び直すと保存の照合で止まるので開かない
 */
export function salesFromOrdersState(
  orders: readonly ({
    completedSalesDocumentId: string | null;
    partnerId: string;
    categoryId: string;
    specId: string;
  } | null)[],
  data: {
    customers: readonly { id: string }[];
    categories: readonly { id: string }[];
    specs: readonly { id: string; categoryId: string }[];
  },
): "open" | "completed" | "suspended" | "customer_stopped" | "not_found" {
  const states = orders.map((o) => orderOpenState(o, data));
  if (states.includes("completed")) return "completed";
  if (states.includes("suspended")) return "suspended";
  const open = orders.filter((o) => o !== null);
  // 一覧は違う得意先をまとめさせないので、URL を手で作ったときだけ
  if (!canBundle(open)) return "not_found";
  if (open.length >= 2 && !data.customers.some((c) => c.id === open[0].partnerId)) return "customer_stopped";
  return "open";
}

/**
 * 受注（1 件以上。まとめるときは同じ得意先）を販売の新規の初期値に。明細は渡した順、得意先は 1 件目、メモは空でないものを改行でつなぐ。
 * 今選べない得意先・規格は空にして知らせる（同じ知らせは 1 回）。単価・税は画面で規格を選んだときと同じ。
 * 重量清算の紐づけ・仕入先は受注が持たないので、人が選ぶ（販売の新規と同じ）
 */
export function orderPrefill(
  orders: readonly {
    id: string;
    partnerId: string;
    categoryId: string;
    specId: string;
    quantity: string;
    memo: string;
  }[],
  data: {
    customers: readonly { id: string }[];
    categories: readonly { id: string; defaultTaxCategoryId: string }[];
    specs: readonly { id: string; categoryId: string }[];
    taxCategories: readonly { id: string }[];
    prices: readonly RevisionPrice[];
  },
  salesDate: string,
) {
  const messages = new Set<string>();
  const partnerId = orders[0]?.partnerId ?? "";
  const customerOk = data.customers.some((c) => c.id === partnerId);
  if (!customerOk) messages.add(reselect("得意先"));
  const lines = orders.map((order) => {
    const specOk = data.specs.some((s) => s.id === order.specId);
    if (!specOk) messages.add(reselect("規格"));
    const categoryId = orderCategoryId(order, data.specs);
    return {
      categoryId,
      specId: specOk ? order.specId : "",
      quantity: order.quantity,
      unitPrice: specOk ? salesSpecUnitPrice(data.prices, order.specId, salesDate) : "",
      // 新しい明細の既定（先頭の税率区分）を区分の既定で上書きする（画面で区分を選んだときと同じ）
      taxCategoryId: categoryDefaultTax(data.categories, categoryId, data.taxCategories[0]?.id ?? ""),
    };
  });
  return {
    orderIds: orders.map((o) => o.id),
    customerId: customerOk ? partnerId : "",
    memo: orders
      .map((o) => o.memo)
      .filter((m) => m !== "")
      .join("\n"),
    lines,
    messages: [...messages],
  };
}

export type OrderPrefill = ReturnType<typeof orderPrefill>;

/**
 * 受注の直しの初期値。今選べない得意先・区分・規格は空にして知らせる（仕入の下書きのクイックの続きの dropUnselectable と同じ）。
 * 区分の停止も直しでは戻さず空にする（直しの画面から削除できるように）。区分を空にしたら規格も空。区分は規格の今の区分
 */
export function dropUnselectableOrder<V extends { partnerId: string; categoryId: string; specId: string }>(
  order: V,
  options: {
    customers: readonly { id: string }[];
    categories: readonly { id: string }[];
    specs: readonly { id: string; categoryId: string }[];
  },
): { values: V; messages: string[] } {
  const messages: string[] = [];
  let { partnerId, specId } = order;
  let categoryId = orderCategoryId(order, options.specs);
  if (!options.customers.some((c) => c.id === partnerId)) {
    partnerId = "";
    messages.push(reselect("得意先"));
  }
  if (!options.categories.some((c) => c.id === categoryId)) {
    categoryId = "";
    specId = "";
    messages.push(reselect("区分"));
  } else if (!options.specs.some((s) => s.id === specId && s.categoryId === categoryId)) {
    specId = "";
    messages.push(reselect("規格"));
  }
  return { values: { ...order, partnerId, categoryId, specId }, messages };
}
