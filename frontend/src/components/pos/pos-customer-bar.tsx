"use client";

import { ChevronDown, UserRound, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { formatVND } from "@/lib/format";
import type { PosCartCustomer } from "@/lib/pos-cart";
import { cn } from "@/lib/utils";

/**
 * DÒNG KHÁCH của hóa đơn (lát 2) — đứng ngay dưới các tab hóa đơn. Chưa chọn = "Khách lẻ" (một nút, F4 mở hộp chọn).
 * Đã chọn = tên + số đang nợ + nút Thu nợ (khách không nợ thì hiện số điện thoại). Một dòng 36 px: cột hóa đơn không
 * mất thêm chỗ của danh sách hàng.
 */
export function PosCustomerBar({
  customer,
  onChoose,
  onCollect,
  onClear,
}: {
  /** Khách của giỏ, số nợ đã là số MỚI NHẤT màn bán biết. */
  customer: PosCartCustomer | null;
  onChoose: () => void;
  onCollect: () => void;
  onClear: () => void;
}) {
  return (
    <div className="flex h-9 shrink-0 items-center gap-1.5 border-b bg-card px-3 text-sm" data-testid="pos-customer-bar">
      <button
        type="button"
        onClick={onChoose}
        title={customer ? `${customer.name}${customer.phone ? ` · ${customer.phone}` : ""} — bấm để đổi khách (F4)` : "Chọn khách để ghi nợ (F4)"}
        className={cn(
          "flex min-w-0 items-center gap-1.5 rounded-md py-1 pl-1 pr-1.5 outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50",
          customer ? "text-slate-900" : "text-slate-500"
        )}
      >
        <UserRound className="size-4 shrink-0" />
        <span className={cn("min-w-0 truncate", customer && "font-medium")}>{customer ? customer.name : "Khách lẻ"}</span>
        {/* Số điện thoại chỉ hiện khi khách KHÔNG nợ: dòng 36 px của cột hóa đơn không đủ chỗ cho tên + số + "Đang nợ" +
            nút Thu nợ — soi 1366 px tên bị cắt còn "Chị Lan …". Tên quan trọng hơn; số vẫn có ở tooltip và hộp chọn khách. */}
        {customer?.phone && customer.debtBalance <= 0 && <span className="hidden shrink-0 tabular-nums text-slate-500 sm:inline">· {customer.phone}</span>}
        <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
        {!customer && <kbd className="rounded border bg-muted px-1 py-px font-mono text-[10px] font-normal text-muted-foreground">F4</kbd>}
      </button>

      {customer && (
        <span className="ml-auto flex shrink-0 items-center gap-1.5">
          {customer.debtBalance > 0 ? (
            <>
              <span className="whitespace-nowrap text-slate-500">
                Đang nợ <span className="font-medium tabular-nums text-red-500">{formatVND(customer.debtBalance)}</span>
              </span>
              <Button variant="outline" size="xs" onClick={onCollect}>
                Thu nợ
              </Button>
            </>
          ) : (
            <span className="whitespace-nowrap text-slate-500">Không nợ</span>
          )}
          <button
            type="button"
            onClick={onClear}
            aria-label="Bỏ chọn khách"
            title="Bỏ chọn — bán cho khách lẻ"
            className="flex size-6 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <X className="size-3.5" />
          </button>
        </span>
      )}
    </div>
  );
}
