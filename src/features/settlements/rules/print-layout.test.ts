import { describe, expect, it } from "vitest";

import { pruneLayout } from "./print-layout";
import type { PrintLayout } from "./version-snapshot";

let seq = 0;
const newId = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`;
const member = (documentId: string, lineId: string) => ({ documentId, lineId, specId: newId(), sourcePartnerId: null });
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
