"use client";

import { Check } from "lucide-react";

import type { PrintLayout } from "@/lib/api";
import { LAYOUT_OPTIONS, layoutScopeSentence, writesGoodsBox } from "@/lib/print-template";
import { TEXT_SUB } from "@/lib/typography";
import { cn } from "@/lib/utils";

/**
 * CHỌN KIỂU MẪU (anh Trung 10/12/2026: "thêm vài mẫu khác… mẫu rút gọn… mẫu cắt hẳn đuôi tờ phiếu").
 * Mỗi kiểu một thẻ, mỗi thẻ một hình nhỏ cho thấy chú thích nằm đâu trên tờ vận đơn (ô xanh = phần Hubsell in).
 * Kiểu nào chưa in ra được thật với sàn của shop thì khóa lại, không cho chọn thứ không in được.
 */

const PAPER = "#ffffff";
const INK = "#64748b";
const MARK = "#10b981";

function Thumb({ layout }: { layout: PrintLayout }) {
  const bars = [0, 3, 5, 9, 11, 14, 18, 20, 23, 27, 29, 32];
  return (
    <svg viewBox="0 0 44 62" className="h-[62px] w-11 shrink-0 rounded-[3px] ring-1 ring-black/15" aria-hidden>
      <rect width={44} height={62} fill={PAPER} />
      {bars.map((x, i) => (
        <rect key={i} x={5 + x} y={4} width={i % 3 === 0 ? 2 : 1} height={7} fill={INK} />
      ))}
      {layout === "compact" ? (
        <>
          <rect x={4} y={14} width={36} height={13} fill="none" stroke={INK} strokeWidth={0.8} />
          <line x1={22} x2={22} y1={14} y2={27} stroke={INK} strokeWidth={0.8} />
          <rect x={30.5} y={15.5} width={8} height={8} fill={INK} />
          <rect x={6} y={16.5} width={12} height={1.4} fill={INK} />
          <rect x={6} y={19.5} width={9} height={1.4} fill={INK} />
          <rect x={4} y={27} width={36} height={5} fill="none" stroke={INK} strokeWidth={0.8} />
          <rect x={4} y={32} width={36} height={26} rx={1} fill={MARK} fillOpacity={0.3} stroke={MARK} strokeWidth={1} />
        </>
      ) : (
        <>
          <rect x={4} y={14} width={36} height={10} fill="none" stroke={INK} strokeWidth={0.8} />
          <rect x={4} y={24} width={36} height={5} fill="none" stroke={INK} strokeWidth={0.8} />
          <rect x={4} y={29} width={36} height={16} fill="none" stroke={INK} strokeWidth={0.8} />
          <rect x={30} y={30.5} width={8.5} height={8.5} fill={INK} />
          <rect x={4} y={45} width={36} height={13} fill="none" stroke={INK} strokeWidth={0.8} />
          {layout === "inside" ? (
            <rect x={5.5} y={30.5} width={22} height={11} rx={1} fill={MARK} fillOpacity={0.3} stroke={MARK} strokeWidth={1} />
          ) : layout === "tail" ? (
            <rect x={4} y={52} width={36} height={6} rx={1} fill={MARK} fillOpacity={0.3} stroke={MARK} strokeWidth={1} />
          ) : (
            // Mẫu khuyết: ô hàng hóa như Chuẩn + ô ghi chú riêng ở cuối tem (trim2 cao hơn).
            <>
              <rect x={5.5} y={30.5} width={22} height={layout === "trim2" ? 7.5 : 11} rx={1} fill={MARK} fillOpacity={0.3} stroke={MARK} strokeWidth={1} />
              <rect
                x={4}
                y={layout === "trim2" ? 41 : 48}
                width={36}
                height={layout === "trim2" ? 17 : 10}
                rx={1}
                fill={PAPER}
                stroke={MARK}
                strokeWidth={1}
              />
              <rect x={4} y={layout === "trim2" ? 41 : 48} width={36} height={layout === "trim2" ? 17 : 10} rx={1} fill={MARK} fillOpacity={0.3} />
              {[0, 1, 2].slice(0, layout === "trim2" ? 3 : 2).map((i) => (
                <rect key={i} x={7} y={(layout === "trim2" ? 44.5 : 50.5) + i * 3.6} width={i === 1 ? 24 : 29} height={1.3} fill={MARK} />
              ))}
            </>
          )}
        </>
      )}
    </svg>
  );
}

export function LayoutPicker({
  value,
  onChange,
  available,
  shown,
  scope,
  disabled,
}: {
  value: PrintLayout;
  onChange: (layout: PrintLayout) => void;
  /** Kiểu in ra được thật với ít nhất một sàn của shop. */
  available: PrintLayout[];
  /** Kiểu được HIỆN thẻ (có sàn nào đó in được) — kiểu chưa sàn nào in được thì không hiện. Thiếu = hiện hết. */
  shown?: PrintLayout[];
  /** Kiểu chỉ in được với một phần đơn của shop → câu nêu phần đó (vd "Shopee giao qua SPX Express"). */
  scope?: (layout: PrintLayout) => string | null;
  disabled?: boolean;
}) {
  const options = LAYOUT_OPTIONS.filter((o) => !shown || shown.includes(o.key) || value === o.key);
  // Kiểu chỉ áp cho một phần đơn: gom các kiểu cùng phạm vi vào MỘT câu dưới lưới thẻ (thẻ hẹp không bị dài thêm).
  // Kiểu có bảng sản phẩm tách câu riêng: đơn của hãng khác vẫn in bảng, không phải "in theo mẫu Chuẩn".
  const scopes = new Map<string, { only: string; table: boolean; titles: string[] }>();
  for (const o of options) {
    const only = available.includes(o.key) ? scope?.(o.key) : null;
    if (!only) continue;
    const table = writesGoodsBox(o.key);
    const group = scopes.get(`${table}|${only}`) ?? { only, table, titles: [] };
    group.titles.push(o.title);
    scopes.set(`${table}|${only}`, group);
  }
  return (
    <div className="grid gap-2">
      <div role="radiogroup" aria-label="Mẫu phiếu" className="grid gap-2 2xl:grid-cols-3">
        {options.map((o) => {
          const usable = available.includes(o.key);
          const picked = value === o.key;
          return (
            <button
              key={o.key}
              type="button"
              role="radio"
              aria-checked={picked}
              disabled={disabled || !usable}
              onClick={() => onChange(o.key)}
              className={cn(
                "relative flex items-start gap-3 rounded-lg border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                picked ? "border-primary bg-primary/5 ring-1 ring-primary" : "border-border bg-card hover:bg-muted/60",
                (disabled || !usable) && "cursor-not-allowed opacity-60 hover:bg-card"
              )}
            >
              <Thumb layout={o.key} />
              <span className="grid min-w-0 gap-0.5">
                <span className="font-medium text-slate-900">{o.title}</span>
                <span className={TEXT_SUB}>{usable ? o.hint : "Chưa in được với vận đơn của sàn shop đang dùng."}</span>
              </span>
              {picked && (
                <span className="absolute right-2 top-2 flex size-4 items-center justify-center rounded-full bg-primary text-primary-foreground">
                  <Check className="size-3" />
                </span>
              )}
            </button>
          );
        })}
      </div>
      {[...scopes].map(([key, g]) => (
        <p key={key} className={TEXT_SUB}>
          {layoutScopeSentence(g.titles, g.only, g.table)}
        </p>
      ))}
    </div>
  );
}
