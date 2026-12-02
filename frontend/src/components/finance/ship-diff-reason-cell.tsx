"use client";

import { HintText } from "@/components/finance/hint-icon";
import { ShipDiffReasonChip } from "@/components/finance/ship-diff-reason-chip";
import { formatNumber } from "@/lib/format";
import { shipDiffExplain, type ShipDiffExplainInput } from "@/lib/shipping-diff-explain";
import { SHIPPING_DIFF_REASON_META } from "@/lib/shipping-diff-reason";
import { cn } from "@/lib/utils";

/**
 * Ô NGUYÊN NHÂN của một đơn lệch phí ship (02/12/2026, docs DOI-SOAT-PHI-SHIP-NGUYEN-NHAN-KHAO-SAT-31-10.md
 * mục 9) — dùng chung cho trang Đối soát phí ship (kho) và bảng Theo đơn của Kiểm toán phí:
 *   · viên nhãn: đơn có phụ phí gọi được tên thì in "<tên> · <tiền>", không thì nhãn nguyên nhân như cũ;
 *   · trỏ chuột: số của chính đơn, mỗi dữ kiện một dòng, kết luận + việc nên kiểm tra để riêng bên dưới;
 *   · `showSummary`: thêm một dòng rất ngắn dưới viên nhãn cho đơn nhãn phụ phí ("Cước shop chịu 74.200")
 *     — nhãn phụ phí hay che mất khoản chính là cước vượt mức sàn trợ. Không thêm cột (chốt 31/10: trang
 *     vẫn là trang đối soát, bảng không được cuộn ngang ở 1440).
 * Đơn chưa tách được tiền (Shopee, Lazada, backend cũ) hiện đúng như trước: viên nhãn + lời giải thích chung.
 */
export function ShipDiffReasonCell({
  row,
  showSummary = false,
  className,
}: {
  row: ShipDiffExplainInput & { surchargeChip?: { label: string; amount: number } | null };
  showSummary?: boolean;
  className?: string;
}) {
  const explain = shipDiffExplain(row);
  const chip = (
    <ShipDiffReasonChip
      reason={row.reason}
      surchargeChip={row.reason === "LOGISTICS_SURCHARGE" ? row.surchargeChip : null}
    />
  );
  if (!explain) {
    return (
      <HintText className={cn("block", className)} hint={SHIPPING_DIFF_REASON_META[row.reason].hint}>
        {chip}
      </HintText>
    );
  }
  return (
    <HintText
      className={cn("block", className)}
      hint={
        <div className="space-y-2 whitespace-normal">
          <div className="space-y-0.5">
            {explain.facts.map((f) => (
              <p
                key={f.label}
                className={cn(
                  "flex items-baseline justify-between gap-3",
                  f.total && "mt-1 border-t border-current/20 pt-1 font-semibold"
                )}
              >
                <span>{f.label}</span>
                <span className="shrink-0 tabular-nums">{formatNumber(f.amount)} đ</span>
              </p>
            ))}
          </div>
          {explain.conclusion && <p className="font-semibold">{explain.conclusion}</p>}
          {explain.notes.map((n) => (
            <p key={n} className="opacity-80">
              {n}
            </p>
          ))}
        </div>
      }
    >
      {chip}
      {showSummary && explain.summary && (
        <span className="mt-1 block text-xs font-normal whitespace-normal text-slate-600">{explain.summary}</span>
      )}
    </HintText>
  );
}
