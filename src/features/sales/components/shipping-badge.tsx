"use client";
// 責務: 出荷のバッジ（白黒。出荷済は塗り＋チェック、未出荷は枠だけ。ADR 019）と、一覧で押して切り替える版
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CheckIcon } from "lucide-react";
import { toast } from "sonner";

import { BusyOverlay } from "@/components/form/busy-overlay";
import { Badge, badgeVariants } from "@/components/ui/badge";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { ActionResult } from "@/platform/action-result";
import { cn } from "@/lib/utils";
import { SHIPPING_LABEL, type ShippingStatus } from "../rules/sales-list";

const SIZE = "w-20";
const variant = (s: ShippingStatus) => (s === "shipped" ? "secondary" : "outline");

export const ShippingBadge = ({ status }: { status: ShippingStatus }) => (
  <Badge variant={variant(status)} className={SIZE}>
    {status === "shipped" && <CheckIcon aria-hidden />}
    {SHIPPING_LABEL[status]}
  </Badge>
);

export function ShippingSelect({
  id,
  version,
  status,
  disabled,
  setShipping,
}: {
  id: string;
  version: number;
  status: ShippingStatus;
  /** 請求に入っている販売は変えられない */
  disabled: boolean;
  setShipping: (input: {
    id: string;
    version: number;
    status: ShippingStatus;
  }) => Promise<ActionResult<{ version: number }>>;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [open, setOpen] = useState(false);
  if (disabled) return <ShippingBadge status={status} />;

  function choose(next: ShippingStatus) {
    setOpen(false);
    if (next === status) return;
    startTransition(async () => {
      const r = await setShipping({ id, version, status: next });
      if (!r.ok) toast.error(r.error.message);
      // 競合のときも読み直して最新の版・状態を見せる
      router.refresh();
    });
  }

  return (
    <>
      <BusyOverlay show={pending} />
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          aria-label={`出荷: ${SHIPPING_LABEL[status]}`}
          className={cn(badgeVariants({ variant: variant(status) }), SIZE, "cursor-pointer")}
        >
          {status === "shipped" && <CheckIcon aria-hidden />}
          {SHIPPING_LABEL[status]}
        </PopoverTrigger>
        <PopoverContent align="start" className="w-32 p-1">
          {(Object.keys(SHIPPING_LABEL) as ShippingStatus[]).map((s) => (
            <button
              key={s}
              type="button"
              className="flex w-full items-center justify-between rounded-md px-2 py-1.5 text-sm hover:bg-muted"
              onClick={() => choose(s)}
            >
              {SHIPPING_LABEL[s]}
              {s === status && <CheckIcon className="size-4" aria-label="選択中" />}
            </button>
          ))}
        </PopoverContent>
      </Popover>
    </>
  );
}
