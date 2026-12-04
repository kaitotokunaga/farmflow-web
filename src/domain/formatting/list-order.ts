// 責務: 一覧・コンボの並び（並び順があるマスタは昇順、ないものは登録日時の降順）。WinUI 版 ListOrder（FarmFlow.Domain/Formatting/ListOrder.cs）。元の配列は並べ替えず新しい配列を返す
import type { Item, ItemCategory, Partner, Spec, SurchargeType, Unit } from "../entities/masters";

const collator = new Intl.Collator("ja-JP");

export const bySortThenName = <T>(source: Iterable<T>, sortOrder: (x: T) => number, name: (x: T) => string): T[] =>
  [...source].sort((a, b) => sortOrder(a) - sortOrder(b) || collator.compare(name(a), name(b)));

export const byCreatedDesc = <T>(source: Iterable<T>, createdAt: (x: T) => Date, name: (x: T) => string): T[] =>
  [...source].sort((a, b) => createdAt(b).getTime() - createdAt(a).getTime() || collator.compare(name(a), name(b)));

export const partners = (source: Iterable<Partner>): Partner[] =>
  byCreatedDesc(
    source,
    (p) => p.createdAt,
    (p) => p.name,
  );

export const categories = (source: Iterable<ItemCategory>): ItemCategory[] =>
  bySortThenName(
    source,
    (c) => c.sortOrder,
    (c) => c.name,
  );

export const items = (source: Iterable<Item>): Item[] =>
  bySortThenName(
    source,
    (i) => i.sortOrder,
    (i) => i.name,
  );

export const specs = (source: Iterable<Spec>): Spec[] =>
  bySortThenName(
    source,
    (s) => s.sortOrder,
    (s) => s.name,
  );

export const units = (source: Iterable<Unit>): Unit[] =>
  bySortThenName(
    source,
    (u) => u.sortOrder,
    (u) => u.name,
  );

export const surcharges = (source: Iterable<SurchargeType>): SurchargeType[] =>
  bySortThenName(
    source,
    (s) => s.sortOrder,
    (s) => s.name,
  );
