// 責務: 設定 > 区分の一覧（読み取りのみ。編集はマスタの計画で同じ画面に足す）
import { requireUser } from "@/platform/auth/require-user";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { listItemCategories } from "@/features/masters";

export default async function ItemCategoriesPage() {
  await requireUser();
  const categories = await listItemCategories();
  return (
    <section className="flex flex-col gap-4">
      <h2 className="text-lg font-semibold">区分</h2>
      <div className="overflow-hidden rounded-lg border">
        <Table>
          <TableHeader className="bg-muted">
            <TableRow>
              <TableHead>区分</TableHead>
              <TableHead className="text-right">並び順</TableHead>
              <TableHead>状態</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {categories.map((c) => (
              <TableRow key={c.id}>
                <TableCell>{c.name}</TableCell>
                <TableCell className="text-right tabular-nums">{c.sortOrder}</TableCell>
                <TableCell>{c.isSuspended ? "停止中" : ""}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </section>
  );
}
