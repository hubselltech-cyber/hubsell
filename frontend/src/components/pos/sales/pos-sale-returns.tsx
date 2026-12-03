"use client";

import { Printer } from "lucide-react";

import { Button } from "@/components/ui/button";
import type { PosReturn } from "@/lib/api";
import { formatDateTime, formatNumber, formatVND } from "@/lib/format";
import { TEXT_SUB } from "@/lib/typography";
import { cn } from "@/lib/utils";

/** Tiền của một phiếu trả đã đi đâu — một dòng chữ, dùng chung cho danh sách phiếu và lời báo sau khi ghi. */
export function returnMoneyText(ret: PosReturn): string {
  const parts = [
    ret.refundCash > 0 ? `trả khách ${formatVND(ret.refundCash)} tiền mặt` : null,
    ret.refundTransfer > 0 ? `trả khách ${formatVND(ret.refundTransfer)} chuyển khoản` : null,
    ret.debtReduced > 0 ? `trừ nợ ${formatVND(ret.debtReduced)}` : null,
    ret.notRefunded > 0 ? `${formatVND(ret.notRefunded)} không hoàn (nợ đã điều chỉnh giảm trước đó)` : null,
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : "không có tiền phải trả lại";
}

/**
 * CÁC PHIẾU TRẢ HÀNG của một hóa đơn quầy (lát 3) — nằm trong hộp chi tiết hóa đơn, mới nhất trước. Mỗi phiếu:
 * mã, lúc lập, ai lập, lý do, bao nhiêu món / bao nhiêu tiền và tiền đó đã đi đâu; in lại được.
 */
export function PosSaleReturns({ returns, onPrint }: { returns: PosReturn[]; onPrint: (ret: PosReturn) => void }) {
  if (returns.length === 0) return null;
  return (
    <section aria-label="Phiếu trả hàng" data-testid="pos-sale-returns">
      <p className="text-sm font-medium text-slate-900">Phiếu trả hàng ({formatNumber(returns.length)})</p>
      <ul className="mt-1 divide-y rounded-lg border">
        {returns.map((r) => {
          const meta = [formatDateTime(r.createdAt), r.createdByName, `Lý do: ${r.reason}`].filter(Boolean).join(" · ");
          return (
            <li key={r.id} className="flex items-center gap-3 px-3 py-2">
              <span className="min-w-0 flex-1">
                <span className="flex min-w-0 items-baseline justify-between gap-3 text-sm text-slate-900">
                  <span className="truncate">
                    <span className="font-mono text-xs">{r.code}</span> · {formatNumber(r.totalQuantity)} món
                  </span>
                  <span className="shrink-0 tabular-nums">{formatVND(r.goodsValue)}</span>
                </span>
                <span className={cn(TEXT_SUB, "block truncate")} title={meta}>
                  {meta}
                </span>
                <span className={cn(TEXT_SUB, "block truncate first-letter:uppercase")} title={returnMoneyText(r)}>
                  {returnMoneyText(r)}
                </span>
              </span>
              <Button variant="ghost" size="icon-sm" aria-label={`In phiếu trả hàng ${r.code}`} title="In phiếu trả hàng" onClick={() => onPrint(r)}>
                <Printer className="size-4" />
              </Button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
