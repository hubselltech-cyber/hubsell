"use client";

import { patternLabel, slotKey, slotLabel } from "@/components/operations/flash-sale/shared";
import type { FlashSaleSlotPattern } from "@/lib/api";
import { TEXT_SUB } from "@/lib/typography";
import { cn } from "@/lib/utils";

/**
 * CHỌN KHUNG GIỜ — các khung do SÀN quy định, gom theo kiểu ngày: ngày thường và ngày sale dùng hai bộ
 * khung khác hẳn nhau (đo 23/12/2026) nên phải bày riêng. Dùng cho bước 1 của form (chọn MỘT khung) và
 * hộp Sao chép (chọn NHIỀU khung). Khung đã có chiến dịch khác thì khóa, kèm lý do khi rê chuột.
 */
export function SlotPicker({
  patterns,
  selected,
  taken,
  onToggle,
}: {
  patterns: FlashSaleSlotPattern[];
  /** Khóa các khung đang chọn (slotKey). */
  selected: Set<string>;
  /** Khung đã có chiến dịch khác: slotKey → tên chiến dịch. */
  taken: Map<string, string>;
  onToggle: (slot: { startMin: number; endMin: number }) => void;
}) {
  return (
    <div className="space-y-3">
      {patterns.map((p) => (
        <div key={p.kind + p.dates[0]}>
          <p className={cn(TEXT_SUB, "mb-1.5")}>
            {patternLabel(p)}
            {p.kind === "sale" ? " — ngày sale sàn mở bộ khung riêng, chiến dịch ngày thường không chạy hôm đó" : ""}
          </p>
          <div className="flex flex-wrap gap-2">
            {p.slots.map((s) => {
              const key = slotKey(s);
              const on = selected.has(key);
              const owner = taken.get(key);
              return (
                <button
                  key={key}
                  type="button"
                  aria-pressed={on}
                  disabled={Boolean(owner) && !on}
                  title={owner ? `Khung này đã có chiến dịch “${owner}”` : undefined}
                  onClick={() => onToggle(s)}
                  className={cn(
                    "rounded-full border px-3 py-1.5 text-sm font-medium tabular-nums transition-colors",
                    on
                      ? "border-primary bg-primary text-primary-foreground"
                      : owner
                        ? "cursor-not-allowed border-slate-200 bg-slate-50 text-slate-500 line-through"
                        : "border-slate-200 bg-card text-slate-900 hover:bg-slate-50"
                  )}
                >
                  {slotLabel(s.startMin, s.endMin)}
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
