import { describe, expect, it } from "vitest";

import {
  addMergeGroup,
  canCheck,
  canMerge,
  DUPLICATE_GROUP,
  layoutLinesOf,
  layoutViolation,
  MERGE_NEEDS_TWO,
  MERGE_SAME_ITEM,
  normalizeLayout,
  pruneLayout,
  removeMergeGroup,
  setLineShowSpec,
  showsSpec,
  type LayoutLine,
} from "./print-layout";
import type { SourceDocument, SourceLine } from "./version-content";
import type { PrintLayout } from "./version-snapshot";

let seq = 0;
const newId = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`;
type Member = PrintLayout["mergeGroups"][number]["members"][number];
const member = (documentId: string, lineId: string): Member => ({
  documentId,
  lineId,
  specId: newId(),
  sourcePartnerId: null,
});
const group = (members: ReturnType<typeof member>[], over: Partial<PrintLayout["mergeGroups"][number]> = {}) => ({
  id: newId(),
  sortOrder: 0,
  displayDate: null,
  displayItemId: null,
  displayPartnerId: null,
  memo: null,
  showSpec: true,
  members,
  ...over,
});

describe("pruneLayout", () => {
  it("外した伝票のメンバーを落とし、2 つ未満になったグループを消す", () => {
    const docA = newId();
    const docB = newId();
    const layout: PrintLayout = { mergeGroups: [group([member(docA, newId()), member(docB, newId())])], lineSpecs: [] };
    expect(pruneLayout(layout, [docA]).mergeGroups).toEqual([]);
  });

  it("残るグループは id と表示の欄を保ち、重なるメンバーを 1 つにし、並びを振り直す", () => {
    const docA = newId();
    const docB = newId();
    const item = newId();
    const lineA = newId();
    const dropped = group([member(docA, newId()), member(newId(), newId())], { sortOrder: 0 });
    const kept = group([member(docA, lineA), member(docA, lineA), member(docB, newId())], {
      sortOrder: 1,
      displayDate: "2026-08-20",
      displayItemId: item,
      memo: "まとめて",
      showSpec: false,
    });
    const pruned = pruneLayout({ mergeGroups: [dropped, kept], lineSpecs: [] }, [docA, docB]).mergeGroups;
    expect(pruned).toHaveLength(1);
    expect(pruned[0]).toMatchObject({
      id: kept.id,
      sortOrder: 0,
      memo: "まとめて",
      displayItemId: item,
      displayDate: "2026-08-20",
      showSpec: false,
    });
    expect(pruned[0].members).toHaveLength(2);
  });

  it("規格表示の上書きは、マージ済みの行と外した伝票の行を落とし、同じ行は最後の 1 つ", () => {
    const doc = newId();
    const gone = newId();
    const line = newId();
    const other = newId();
    const kept = newId();
    const layout: PrintLayout = {
      mergeGroups: [group([member(doc, line), member(doc, other)])],
      lineSpecs: [
        { documentId: doc, lineId: line, showSpec: false },
        { documentId: doc, lineId: other, showSpec: false },
        { documentId: doc, lineId: kept, showSpec: false },
        { documentId: gone, lineId: newId(), showSpec: false },
        { documentId: doc, lineId: kept, showSpec: true },
      ],
    };
    expect(pruneLayout(layout, [doc]).lineSpecs).toEqual([{ documentId: doc, lineId: kept, showSpec: true }]);
  });
});

const ITEM = "00000000-0000-4000-8000-0000000000a1";
const lineOf = (over: Partial<LayoutLine> = {}): LayoutLine => ({
  documentId: newId(),
  lineId: newId(),
  itemId: ITEM,
  specId: newId(),
  sourcePartnerId: null,
  unitPriceTaxMode: "exclusive",
  date: "2026-08-05",
  usesSpecs: true,
  defaultShowSpec: true,
  ...over,
});
const docsOf = (ls: readonly LayoutLine[]) => [...new Set(ls.map((l) => l.documentId))];
const EMPTY: PrintLayout = { mergeGroups: [], lineSpecs: [] };

describe("canMerge・canCheck", () => {
  // legacy SettlementPrintMergeTests.Merge_requires_same_item_and_tax_mode_spec_may_differ（品目なし = Guid.Empty は null）
  it("同じ品目かつ同じ単価税区分ならマージでき、規格は違ってよい。品目なしは不可", () => {
    const other = newId();
    const a = { itemId: ITEM, unitPriceTaxMode: "exclusive" as const };
    expect(canMerge(a, { itemId: ITEM, unitPriceTaxMode: "exclusive" })).toBe(true);
    expect(canMerge(a, { itemId: other, unitPriceTaxMode: "exclusive" })).toBe(false);
    expect(canMerge(a, { itemId: ITEM, unitPriceTaxMode: "inclusive" })).toBe(false);
    expect(
      canMerge({ itemId: null, unitPriceTaxMode: "exclusive" }, { itemId: null, unitPriceTaxMode: "exclusive" }),
    ).toBe(false);
  });

  it("チェックが無ければ品目のある行、あれば 1 件目とマージできる行だけ", () => {
    const anchor = lineOf();
    expect(canCheck(lineOf(), null)).toBe(true);
    expect(canCheck(lineOf({ itemId: null }), null)).toBe(false);
    expect(canCheck(lineOf({ specId: newId() }), anchor)).toBe(true);
    expect(canCheck(lineOf({ itemId: newId() }), anchor)).toBe(false);
    expect(canCheck(lineOf({ unitPriceTaxMode: "inclusive" }), anchor)).toBe(false);
  });
});

describe("addMergeGroup・removeMergeGroup", () => {
  it("2 件未満・条件違いは文を返す", () => {
    expect(addMergeGroup(EMPTY, [lineOf()], newId())).toEqual({ ok: false, message: MERGE_NEEDS_TWO });
    expect(MERGE_NEEDS_TWO).toBe("マージするには明細を2件以上選んでください。");
    expect(addMergeGroup(EMPTY, [lineOf(), lineOf({ unitPriceTaxMode: "inclusive" })], newId())).toEqual({
      ok: false,
      message: MERGE_SAME_ITEM,
    });
    expect(MERGE_SAME_ITEM).toBe("同じ単価税区分かつ同じ品目の明細だけマージできます。規格が違っても構いません。");
  });

  it("新しいグループは 一番新しい日付・1 件目の品目と仕入先と規格表示の既定・並びは今の数。メンバーの規格表示の上書きは消す", () => {
    const partner = newId();
    const a = lineOf({ date: "2026-08-05", sourcePartnerId: partner, defaultShowSpec: false });
    const b = lineOf({ date: "2026-08-20" });
    const c = lineOf({ date: "2026-08-10" });
    const keep = lineOf();
    const existing = group([member(newId(), newId()), member(newId(), newId())]);
    const layout: PrintLayout = {
      mergeGroups: [existing],
      lineSpecs: [
        { documentId: a.documentId, lineId: a.lineId, showSpec: true },
        { documentId: keep.documentId, lineId: keep.lineId, showSpec: false },
      ],
    };
    const id = newId();
    const r = addMergeGroup(layout, [a, b, c], id);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.layout.mergeGroups).toHaveLength(2);
    expect(r.layout.mergeGroups[1]).toEqual({
      id,
      sortOrder: 1,
      displayDate: "2026-08-20",
      displayItemId: ITEM,
      displayPartnerId: partner,
      memo: null,
      showSpec: false,
      members: [a, b, c].map((l) => ({
        documentId: l.documentId,
        lineId: l.lineId,
        specId: l.specId,
        sourcePartnerId: l.sourcePartnerId,
      })),
    });
    expect(r.layout.lineSpecs).toEqual([{ documentId: keep.documentId, lineId: keep.lineId, showSpec: false }]);
  });

  it("解除するとグループが消える", () => {
    const g1 = group([member(newId(), newId()), member(newId(), newId())]);
    const g2 = group([member(newId(), newId()), member(newId(), newId())]);
    expect(removeMergeGroup({ mergeGroups: [g1, g2], lineSpecs: [] }, g1.id).mergeGroups).toEqual([g2]);
  });
});

describe("setLineShowSpec・showsSpec", () => {
  it("既定と違えば上書きを置き、既定と同じなら消す。上書きが無ければ既定", () => {
    const line = lineOf({ defaultShowSpec: true });
    expect(showsSpec(EMPTY, line)).toBe(true);
    const off = setLineShowSpec(EMPTY, line, false);
    expect(off.lineSpecs).toEqual([{ documentId: line.documentId, lineId: line.lineId, showSpec: false }]);
    expect(showsSpec(off, line)).toBe(false);
    expect(setLineShowSpec(off, line, true).lineSpecs).toEqual([]);
  });

  it("既にある上書きは位置を保って置き換える（同じ行を 2 つ持たない）", () => {
    const line = lineOf({ defaultShowSpec: true });
    const other = lineOf();
    const layout: PrintLayout = {
      mergeGroups: [],
      lineSpecs: [
        { documentId: line.documentId, lineId: line.lineId, showSpec: true },
        { documentId: other.documentId, lineId: other.lineId, showSpec: false },
      ],
    };
    expect(setLineShowSpec(layout, line, false).lineSpecs).toEqual([
      { documentId: line.documentId, lineId: line.lineId, showSpec: false },
      { documentId: other.documentId, lineId: other.lineId, showSpec: false },
    ]);
  });
});

describe("normalizeLayout", () => {
  const normalize = (layout: PrintLayout, ls: readonly LayoutLine[], docs = docsOf(ls)) =>
    normalizeLayout(layout, ls, docs);

  it("メンバーの specId・sourcePartnerId を明細から入れ直し（画面の値を信じない）、メモを trim、空なら null", () => {
    const partner = newId();
    const a = lineOf({ sourcePartnerId: partner });
    const b = lineOf();
    const layout: PrintLayout = {
      mergeGroups: [
        group(
          [
            { documentId: a.documentId, lineId: a.lineId, specId: newId(), sourcePartnerId: null },
            { documentId: b.documentId, lineId: b.lineId, specId: newId(), sourcePartnerId: newId() },
          ],
          { memo: "  まとめ  ", sortOrder: 5 },
        ),
        group(
          [
            { documentId: a.documentId, lineId: newId(), specId: newId(), sourcePartnerId: null },
            { documentId: newId(), lineId: newId(), specId: newId(), sourcePartnerId: null },
          ],
          { memo: "   " },
        ),
      ],
      lineSpecs: [],
    };
    const n = normalize(layout, [a, b]);
    // 2 つ目のグループは対象取引に無い伝票のメンバーを落として 2 件未満になり消える
    expect(n.mergeGroups).toHaveLength(1);
    expect(n.mergeGroups[0]).toMatchObject({ sortOrder: 0, memo: "まとめ" });
    expect(n.mergeGroups[0].members).toEqual([
      { documentId: a.documentId, lineId: a.lineId, specId: a.specId, sourcePartnerId: partner },
      { documentId: b.documentId, lineId: b.lineId, specId: b.specId, sourcePartnerId: null },
    ]);
  });

  it("空白だけのメモは null", () => {
    const a = lineOf();
    const b = lineOf();
    const layout: PrintLayout = {
      mergeGroups: [group([member(a.documentId, a.lineId), member(b.documentId, b.lineId)], { memo: " \n " })],
      lineSpecs: [],
    };
    expect(normalize(layout, [a, b]).mergeGroups[0].memo).toBeNull();
  });

  it("規格表示は既定と違うものだけを明細の順に残し、明細に無い行は落とす。2 度かけても同じ", () => {
    const a = lineOf({ defaultShowSpec: true });
    const b = lineOf({ defaultShowSpec: false });
    const c = lineOf({ defaultShowSpec: true });
    const layout: PrintLayout = {
      mergeGroups: [],
      lineSpecs: [
        { documentId: c.documentId, lineId: c.lineId, showSpec: false },
        { documentId: a.documentId, lineId: a.lineId, showSpec: true },
        { documentId: newId(), lineId: newId(), showSpec: false },
        { documentId: b.documentId, lineId: b.lineId, showSpec: true },
      ],
    };
    const n = normalize(layout, [a, b, c]);
    expect(n.lineSpecs).toEqual([
      { documentId: b.documentId, lineId: b.lineId, showSpec: true },
      { documentId: c.documentId, lineId: c.lineId, showSpec: false },
    ]);
    expect(normalize(n, [a, b, c])).toEqual(n);
  });
  it("明細が消えたメンバーも、伝票が対象取引にあれば残す（WinUI の Prune と同じ）", () => {
    const a = lineOf();
    const ghost = member(a.documentId, newId());
    const layout: PrintLayout = { mergeGroups: [group([member(a.documentId, a.lineId), ghost])], lineSpecs: [] };
    const n = normalize(layout, [a]);
    expect(n.mergeGroups).toHaveLength(1);
    expect(n.mergeGroups[0].members).toEqual([
      { documentId: a.documentId, lineId: a.lineId, specId: a.specId, sourcePartnerId: null },
      ghost,
    ]);
  });
});

describe("layoutViolation", () => {
  const violation = (layout: PrintLayout, ls: readonly LayoutLine[], docs = docsOf(ls), saved = EMPTY) =>
    layoutViolation(layout, ls, docs, saved);

  const two = () => [lineOf(), lineOf()];
  const groupOf = (ls: readonly LayoutLine[], over: Partial<PrintLayout["mergeGroups"][number]> = {}) =>
    group(
      ls.map((l) => ({ documentId: l.documentId, lineId: l.lineId, specId: l.specId, sourcePartnerId: null })),
      over,
    );

  it("正しい調整は null", () => {
    const ls = two();
    const free = lineOf();
    expect(
      violation(
        {
          mergeGroups: [groupOf(ls, { memo: "あ".repeat(2000) })],
          lineSpecs: [{ documentId: free.documentId, lineId: free.lineId, showSpec: false }],
        },
        [...ls, free],
      ),
    ).toBeNull();
  });

  it("対象取引に無い明細のメンバー", () => {
    const ls = two();
    expect(violation({ mergeGroups: [groupOf([ls[0], lineOf()])], lineSpecs: [] }, ls)).toBe(
      "対象取引に無い明細はマージできません。",
    );
  });

  it("メンバー 1 件のグループ", () => {
    const ls = two();
    expect(violation({ mergeGroups: [groupOf([ls[0]])], lineSpecs: [] }, ls)).toBe(MERGE_NEEDS_TWO);
  });

  it("品目・単価税区分の混在、品目なし", () => {
    const a = lineOf();
    const otherItem = lineOf({ itemId: newId() });
    const inclusive = lineOf({ unitPriceTaxMode: "inclusive" });
    const noItem = [lineOf({ itemId: null }), lineOf({ itemId: null })];
    const all = [a, otherItem, inclusive, ...noItem];
    expect(violation({ mergeGroups: [groupOf([a, otherItem])], lineSpecs: [] }, all)).toBe(MERGE_SAME_ITEM);
    expect(violation({ mergeGroups: [groupOf([a, inclusive])], lineSpecs: [] }, all)).toBe(MERGE_SAME_ITEM);
    expect(violation({ mergeGroups: [groupOf(noItem)], lineSpecs: [] }, all)).toBe(MERGE_SAME_ITEM);
  });

  it("同じ明細が 2 つのグループ（同じグループに 2 度も）", () => {
    const [a, b, c] = [lineOf(), lineOf(), lineOf()];
    const message = "同じ明細を2つのマージに入れることはできません。";
    expect(violation({ mergeGroups: [groupOf([a, b]), groupOf([b, c])], lineSpecs: [] }, [a, b, c])).toBe(message);
    expect(violation({ mergeGroups: [groupOf([a, a])], lineSpecs: [] }, [a, b, c])).toBe(message);
  });

  it("メモ 2001 字", () => {
    const ls = two();
    expect(violation({ mergeGroups: [groupOf(ls, { memo: "あ".repeat(2001) })], lineSpecs: [] }, ls)).toBe(
      "メモは 2000 文字以内で入力してください。",
    );
  });

  it("マージ済みの行・対象取引に無い行の規格表示", () => {
    const ls = two();
    expect(
      violation(
        {
          mergeGroups: [groupOf(ls)],
          lineSpecs: [{ documentId: ls[0].documentId, lineId: ls[0].lineId, showSpec: false }],
        },
        ls,
      ),
    ).toBe("マージした明細の規格表示は変えられません。");
    expect(
      violation({ mergeGroups: [], lineSpecs: [{ documentId: newId(), lineId: newId(), showSpec: false }] }, ls),
    ).toBe("対象取引に無い明細の規格表示は変えられません。");
  });
  it("伝票が対象取引にあって明細が消えたメンバーは、保存済みに同じメンバーがあれば通す（数に入れ、品目は明細のあるメンバーだけで見る）", () => {
    const a = lineOf();
    const ghost = member(a.documentId, newId());
    const withGhost = group([
      { documentId: a.documentId, lineId: a.lineId, specId: a.specId, sourcePartnerId: null },
      ghost,
    ]);
    const saved: PrintLayout = { mergeGroups: [group([member(a.documentId, a.lineId), ghost])], lineSpecs: [] };
    expect(violation({ mergeGroups: [withGhost], lineSpecs: [] }, [a], docsOf([a]), saved)).toBeNull();
    // 保存済みに無い（元から無い）明細は拒否
    expect(violation({ mergeGroups: [withGhost], lineSpecs: [] }, [a])).toBe("対象取引に無い明細はマージできません。");
    // 別の伝票の id のメンバーは今までどおり拒否
    const foreign = group([member(a.documentId, a.lineId), member(newId(), newId())]);
    expect(violation({ mergeGroups: [foreign], lineSpecs: [] }, [a])).toBe("対象取引に無い明細はマージできません。");
    // 明細が全部消えた伝票も documentIds にあれば通す
    const gone = newId();
    const allGone = group([member(gone, newId()), member(gone, newId())]);
    expect(
      violation({ mergeGroups: [allGone], lineSpecs: [] }, [a], [a.documentId, gone], {
        mergeGroups: [allGone],
        lineSpecs: [],
      }),
    ).toBeNull();
  });

  it("同じ id のグループが 2 つ", () => {
    const [a, b, c, d] = [lineOf(), lineOf(), lineOf(), lineOf()];
    const g = groupOf([a, b]);
    expect(violation({ mergeGroups: [g, { ...groupOf([c, d]), id: g.id }], lineSpecs: [] }, [a, b, c, d])).toBe(
      DUPLICATE_GROUP,
    );
  });
});

describe("layoutLinesOf", () => {
  it("伝票の順 → 明細の順。日付は伝票の日付、規格表示の既定は usesSpecs && printSpecOnDocuments", () => {
    const line = (lineId: string, usesSpecs: boolean, printSpecOnDocuments: boolean) =>
      ({
        lineId,
        itemId: "i",
        specId: "s",
        sourcePartnerId: null,
        unitPriceTaxMode: "exclusive",
        usesSpecs,
        printSpecOnDocuments,
      }) as SourceLine;
    const docs = [
      { id: "d1", date: "2093-01-10", lines: [line("a", true, true), line("b", true, false)] },
      { id: "d2", date: "2093-01-09", lines: [line("c", false, true)] },
    ] as SourceDocument[];
    expect(layoutLinesOf(docs)).toEqual([
      {
        documentId: "d1",
        lineId: "a",
        itemId: "i",
        specId: "s",
        sourcePartnerId: null,
        unitPriceTaxMode: "exclusive",
        date: "2093-01-10",
        usesSpecs: true,
        defaultShowSpec: true,
      },
      {
        documentId: "d1",
        lineId: "b",
        itemId: "i",
        specId: "s",
        sourcePartnerId: null,
        unitPriceTaxMode: "exclusive",
        date: "2093-01-10",
        usesSpecs: true,
        defaultShowSpec: false,
      },
      {
        documentId: "d2",
        lineId: "c",
        itemId: "i",
        specId: "s",
        sourcePartnerId: null,
        unitPriceTaxMode: "exclusive",
        date: "2093-01-09",
        usesSpecs: false,
        defaultShowSpec: false,
      },
    ]);
  });
});
