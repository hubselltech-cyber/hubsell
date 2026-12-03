"use client";

import * as React from "react";
import { Printer } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Money } from "@/components/ui/money";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { PosDaySummary } from "@/lib/api";
import { formatNumber, formatVND } from "@/lib/format";
import { TEXT_SUB } from "@/lib/typography";
import { cn } from "@/lib/utils";

/** Một ô số của dải tổng kết / thẻ ca: nhãn nhỏ, số to, dòng phụ. Dùng chung cho Tổng kết hôm nay và Ca bán hàng. */
export function PosStat({ label, value, sub, tone }: { label: string; value: React.ReactNode; sub?: React.ReactNode; tone?: "bad" }) {
  return (
    <div className="min-w-0">
      <p className={cn(TEXT_SUB, "truncate")}>{label}</p>
      <p className={cn("truncate text-lg font-semibold tabular-nums", tone === "bad" ? "text-red-500" : "text-slate-900")}>{value}</p>
      {sub && <p className={cn(TEXT_SUB, "truncate tabular-nums")}>{sub}</p>}
    </div>
  );
}

/**
 * DẢI TỔNG KẾT HÔM NAY của màn Lịch sử bán tại quầy (lát 1c; lát 3 thêm hàng khách trả). "Thu tiền mặt" / "Thu
 * chuyển khoản" là tiền THỰC vào trong ngày — đã trừ tiền trả lại khách do hủy hóa đơn và trả hàng.
 */
export function PosDaySummaryBand({ summary, mine, onPrint }: { summary: PosDaySummary | undefined; mine: boolean; onPrint: () => void }) {
  return (
    <section aria-label="Tổng kết hôm nay" className="rounded-lg border bg-card px-4 py-3" data-testid="pos-day-summary">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-slate-900">
          Tổng kết hôm nay
          {mine && <span className="ml-2 font-normal text-slate-500">— hóa đơn của bạn</span>}
        </h2>
        <Button variant="outline" size="sm" onClick={onPrint} disabled={!summary}>
          <Printer className="size-3.5" />
          In tổng kết
        </Button>
      </div>
      {summary ? (
        <div className="mt-2 grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3 xl:grid-cols-6">
          <PosStat label="Hóa đơn" value={formatNumber(summary.saleCount)} />
          <PosStat
            label="Doanh thu"
            value={<Money value={summary.revenue} />}
            sub={
              summary.returns.count > 0 ? (
                <span title={`${formatNumber(summary.returns.count)} phiếu trả hàng lập hôm nay (kể cả cho hóa đơn của ngày trước)`}>
                  Khách trả hàng: −{formatVND(summary.returns.goodsValue)}
                </span>
              ) : undefined
            }
          />
          <PosStat label="Thu tiền mặt" value={<Money value={summary.cash} />} sub={summary.collected > 0 ? "gồm cả tiền thu nợ" : undefined} />
          <PosStat label="Thu chuyển khoản" value={<Money value={summary.transfer} />} />
          <PosStat
            label="Khách ghi nợ"
            value={<Money value={summary.debt} />}
            sub={summary.collected > 0 ? `Thu nợ cũ: ${formatVND(summary.collected)}` : undefined}
            tone={summary.debt > 0 ? "bad" : undefined}
          />
          <div className="min-w-0">
            <p className={cn(TEXT_SUB, "truncate")}>Đã hủy</p>
            {summary.cancelledCount > 0 ? (
              <Popover>
                <PopoverTrigger
                  className="rounded-md text-lg font-semibold tabular-nums text-slate-900 underline decoration-dotted underline-offset-4 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                  title="Xem hóa đơn đã hủy và lý do"
                >
                  {formatNumber(summary.cancelledCount)} hóa đơn
                </PopoverTrigger>
                <PopoverContent align="end" className="w-80">
                  <p className="text-sm font-medium text-slate-900">Hóa đơn đã hủy hôm nay</p>
                  <ul className="max-h-64 divide-y overflow-y-auto">
                    {summary.cancelled.map((c) => (
                      <li key={c.orderId} className="py-1.5">
                        <div className="flex items-baseline justify-between gap-3">
                          <span className="font-mono text-xs text-slate-900">{c.code}</span>
                          <span className="tabular-nums text-slate-900">{formatVND(c.total)}</span>
                        </div>
                        <p className={TEXT_SUB}>
                          Lý do: {c.cancelReason ?? "không ghi"}
                          {c.cashierName ? ` · ${c.cashierName}` : ""}
                        </p>
                      </li>
                    ))}
                  </ul>
                  {summary.cancelledCount > summary.cancelled.length && (
                    <p className={TEXT_SUB}>Còn {formatNumber(summary.cancelledCount - summary.cancelled.length)} hóa đơn hủy khác — xem ở bảng bên dưới.</p>
                  )}
                </PopoverContent>
              </Popover>
            ) : (
              <p className="text-lg font-semibold tabular-nums text-slate-500">0</p>
            )}
          </div>
        </div>
      ) : (
        <p className="mt-2 text-sm text-muted-foreground">Đang tính…</p>
      )}
    </section>
  );
}
