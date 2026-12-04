// 責務: 設定 > 区分の一覧（読み取りのみ。編集はマスタの計画で同じ画面に足す）
import { requireUser } from "@/app/_auth/require-user";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { listItemCategories } from "@/server/masters/item-categories";

export default async function ItemCategoriesPage() {
  await requireUser();
  const categories = await listItemCategories();
  return (
    <section className="flex flex-col gap-4">
      <h1 className="text-xl font-bold">区分</h1>
      <Table>
        <TableHeader>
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
    </section>
  );
}
