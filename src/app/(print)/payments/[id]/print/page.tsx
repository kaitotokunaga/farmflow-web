// 責務: 支払明細書の帳票のページ。値は機能の読み取りに任せ、帳票か印刷できない理由の文言を出す（印刷 A 設計 §6.1）。清算重量未確定は帳票を出さない
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";

import { Id } from "@/core/id";
import { getPrintDocument, PrintSheet, PrintToolbar, printWeightUnconfirmed } from "@/features/settlements";
import { requireUser } from "@/platform/auth/require-user";

// generateMetadata とページで 1 回だけ読む（リクエストの間だけ。データのキャッシュではない）
const load = cache((id: string) => getPrintDocument("payable", id));

export async function generateMetadata({ params }: PageProps<"/payments/[id]/print">): Promise<Metadata> {
  await requireUser();
  const { id } = await params;
  if (!Id.safeParse(id).success) notFound();
  const r = await load(id);
  return r.status === "ok" ? { title: r.document.pdfTitle } : {};
}

export default async function PaymentPrintPage({ params }: PageProps<"/payments/[id]/print">) {
  await requireUser();
  const { id } = await params;
  if (!Id.safeParse(id).success) notFound();
  const r = await load(id);
  if (r.status === "not_found") notFound();
  if (r.status === "weight_unconfirmed")
    return (
      <div role="alert" className="mx-auto flex max-w-xl flex-col gap-2 p-6 text-sm">
        <h1 className="text-base font-semibold">{printWeightUnconfirmed.title}</h1>
        <p>{printWeightUnconfirmed.fact}</p>
        <p className="text-muted-foreground">{printWeightUnconfirmed.caption}</p>
      </div>
    );
  if (r.status === "no_lines")
    return (
      <p role="alert" className="mx-auto max-w-xl p-6 text-sm">
        この支払は保存し直すと印刷できます。
      </p>
    );
  return (
    <>
      <PrintToolbar />
      <div className="p-4 print:p-0">
        <PrintSheet document={r.document} images={{ logo: null, seal: null }} />
      </div>
    </>
  );
}
