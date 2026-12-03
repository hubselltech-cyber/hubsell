import Link from "next/link";
import { Store } from "lucide-react";

import { Money } from "@/components/ui/money";
import type { FinanceAnalytics } from "@/lib/api";
import { formatNumber } from "@/lib/format";

/**
 * Dải "Bán tại quầy" của Báo cáo dòng tiền (lát 2, 03/12/2026, docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 24).
 * Bốn thẻ phía trên tính theo NGÀY LẬP hóa đơn; dải này nói thêm điều chủ quầy cần: trong kỳ quầy THỰC THU bao nhiêu
 * (theo ngày nhận tiền, gồm cả tiền thu nợ của hóa đơn cũ và nợ đầu kỳ) và lúc này khách còn nợ bao nhiêu.
 * Shop không bán tại quầy, hoặc đang lọc sàn / gian khác → backend trả null → không hiện gì.
 */
export function CounterCashflowStrip({ counter, canDebts }: { counter: FinanceAnalytics["counter"]; canDebts: boolean }) {
  if (!counter) return null;
  const received = counter.cash + counter.transfer;
  if (received === 0 && counter.collected === 0 && counter.receivableNow === 0) return null;
  return (
    <div
      className="flex flex-wrap items-center gap-x-6 gap-y-1.5 rounded-lg border bg-card px-4 py-2.5 text-sm"
      data-testid="counter-cashflow-strip"
    >
      <span className="flex items-center gap-2 font-medium text-foreground">
        <Store className="size-4 text-muted-foreground" />
        Bán tại quầy
      </span>
      <span className="text-muted-foreground" title="Tiền thực nhận tại quầy trong kỳ, tính theo ngày nhận tiền: tiền bán hàng + tiền thu nợ − tiền trả lại khi hủy hóa đơn.">
        Thực thu trong kỳ{" "}
        <b className="font-semibold tabular-nums text-foreground">
          <Money value={received} />
        </b>
        <span className="tabular-nums">
          {" "}
          (tiền mặt <Money value={counter.cash} /> · chuyển khoản <Money value={counter.transfer} />
          {counter.collected !== 0 && (
            <>
              {" "}
              · trong đó thu nợ <Money value={counter.collected} />
            </>
          )}
          )
        </span>
      </span>
      <span className="text-muted-foreground" title="Tổng số khách đang nợ shop lúc này (không theo kỳ đang chọn), gồm cả nợ đầu kỳ.">
        Khách đang nợ{" "}
        <b className="font-semibold tabular-nums text-amber-700 dark:text-amber-400">
          <Money value={counter.receivableNow} />
        </b>
        {counter.owingCount > 0 && <span className="tabular-nums"> ({formatNumber(counter.owingCount)} khách)</span>}
      </span>
      {canDebts && (
        <Link href="/finance/debts" className="ml-auto font-medium text-foreground underline underline-offset-4">
          Xem công nợ
        </Link>
      )}
    </div>
  );
}
