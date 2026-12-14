"use client";
// 責務: 一覧の交付ステータスのバッジと、押して開く遷移先のメニュー（WinUI List.xaml.cs InvoiceStatusBadge_Click）。確認は deliveryToggleCopy、未確定の支払の交付は止める（設計 §6.4）
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CheckIcon } from "lucide-react";
import { toast } from "sonner";

import { BusyOverlay } from "@/components/form/busy-overlay";
import { ConfirmDialog } from "@/components/form/confirm-dialog";
import { badgeVariants } from "@/components/ui/badge";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import type { ActionResult } from "@/platform/action-result";

import { canTransition, DELIVERY_LABEL, type DeliveryStatus } from "../rules/delivery-status";
import type { Side } from "../rules/settlement-close";
import { PAYABLE_WEIGHT_BLOCKED } from "../rules/settlement-input";
import { deliveryToggleCopy } from "../rules/settlement-text";

export type SetDelivery = (input: {
  id: string;
  version: number;
  to: "undelivered" | "delivered";
}) => Promise<ActionResult<{ version: number }>>;

const STATUSES = Object.keys(DELIVERY_LABEL) as DeliveryStatus[];
const deliveryVariant = (s: DeliveryStatus) =>
  s === "delivered" ? "secondary" : s === "needs_redelivery" ? "default" : "outline";

export function DeliveryBadgeMenu({
  side,
  id,
  version,
  status,
  amountUnconfirmed,
  setDelivery,
}: {
  side: Side;
  id: string;
  version: number;
  status: DeliveryStatus;
  amountUnconfirmed: boolean;
  setDelivery: SetDelivery;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState<"undelivered" | "delivered" | null>(null);

  function choose(to: "undelivered" | "delivered") {
    setOpen(false);
    if (to === "delivered" && side === "payable" && amountUnconfirmed) {
      toast.error(PAYABLE_WEIGHT_BLOCKED.title, {
        description: `${PAYABLE_WEIGHT_BLOCKED.fact}${PAYABLE_WEIGHT_BLOCKED.caption}`,
      });
      return;
    }
    setConfirming(to);
  }

  function run(to: "undelivered" | "delivered") {
    setConfirming(null);
    startTransition(async () => {
      const r = await setDelivery({ id, version, to });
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
          aria-label={`交付: ${DELIVERY_LABEL[status]}`}
          className={cn(badgeVariants({ variant: deliveryVariant(status) }), "w-20 cursor-pointer")}
        >
          {status === "delivered" && <CheckIcon aria-hidden />}
          {DELIVERY_LABEL[status]}
        </PopoverTrigger>
        <PopoverContent align="start" className="w-36 p-1">
          {STATUSES.map((s) => {
            const current = s === status;
            // 再交付必要は手では選べない
            const selectable = !current && s !== "needs_redelivery" && canTransition(status, s);
            return (
              <button
                key={s}
                type="button"
                disabled={!selectable && !current}
                className="flex w-full items-center justify-between rounded-md px-2 py-1.5 text-sm enabled:hover:bg-muted disabled:text-muted-foreground"
                onClick={() => selectable && choose(s as "undelivered" | "delivered")}
              >
                {DELIVERY_LABEL[s]}
                {current && <CheckIcon className="size-4" aria-label="選択中" />}
              </button>
            );
          })}
        </PopoverContent>
      </Popover>
      {confirming && (
        <ConfirmDialog
          open
          {...deliveryToggleCopy(side, confirming)}
          onConfirm={() => run(confirming)}
          onCancel={() => setConfirming(null)}
        />
      )}
    </>
  );
}
