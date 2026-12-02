"use client";

import * as React from "react";
import { Loader2 } from "lucide-react";

import { posGroupPrice, PosStock } from "@/components/pos/pos-product-grid";
import { PosThumb } from "@/components/pos/pos-thumb";
import type { PosGroupsView } from "@/components/pos/use-pos-groups";
import { apiErrorMessage, type PosGroup } from "@/lib/api";
import { formatNumber } from "@/lib/format";
import { PRODUCT_NAME_CLAMP, TEXT_SUB } from "@/lib/typography";
import { cn } from "@/lib/utils";

/** Số dòng gợi ý hiện dưới ô tìm ở chế độ Bán nhanh (một trang kết quả của máy chủ là 30). */
export const POS_QUICK_RESULTS = 12;

/**
 * BẢNG GỢI Ý DƯỚI Ô TÌM — chế độ Bán nhanh (không có lưới ảnh). Mỗi dòng một mẫu hàng; ↑ ↓ chọn dòng, Enter
 * lấy dòng đang chọn (phím do màn bán xử lý và truyền `activeIndex` xuống). Bấm chuột dùng onMouseDown để ô tìm
 * không mất con trỏ trước khi kịp chọn.
 */
export function PosSearchResults({
  view,
  term,
  activeIndex,
  onHover,
  onPick,
}: {
  view: PosGroupsView;
  term: string;
  activeIndex: number;
  onHover: (index: number) => void;
  onPick: (g: PosGroup) => void;
}) {
  const rows = view.groups.slice(0, POS_QUICK_RESULTS);
  const listRef = React.useRef<HTMLUListElement>(null);
  React.useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-index="${activeIndex}"]`)?.scrollIntoView({ block: "nearest" });
  }, [activeIndex]);

  return (
    <div className="absolute inset-x-0 top-full z-20 mt-1 overflow-hidden rounded-xl border bg-popover text-popover-foreground shadow-lg">
      {view.loading ? (
        <div className="flex items-center gap-2 px-3 py-4 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" />
          Đang tìm…
        </div>
      ) : view.error && rows.length === 0 ? (
        <p className="px-3 py-4 text-sm text-muted-foreground">{apiErrorMessage(view.error, "Chưa tìm được, thử lại.")}</p>
      ) : rows.length === 0 ? (
        <p className="px-3 py-4 text-sm text-muted-foreground">
          Không thấy món nào khớp “{term}”. Gõ có dấu như tên sản phẩm, hoặc gõ mã SKU / mã vạch.
        </p>
      ) : (
        <ul ref={listRef} role="listbox" aria-label="Kết quả tìm hàng" className={cn("max-h-[min(26rem,60dvh)] overflow-y-auto py-1", view.stale && "opacity-60")}>
          {rows.map((g, i) => (
            <li key={g.key} role="option" aria-selected={i === activeIndex} data-index={i}>
              <button
                type="button"
                tabIndex={-1}
                onMouseDown={(e) => {
                  e.preventDefault();
                  onPick(g);
                }}
                onMouseEnter={() => onHover(i)}
                className={cn("flex w-full min-w-0 items-center gap-3 px-3 py-2 text-left", i === activeIndex && "bg-muted")}
              >
                <PosThumb src={g.imageUrl} alt="" className="size-9" />
                <span className="min-w-0 flex-1">
                  <span className={cn(PRODUCT_NAME_CLAMP, "block text-sm text-slate-900")} title={g.name}>
                    {g.name}
                  </span>
                  <span className={cn(TEXT_SUB, "block truncate")}>
                    {g.variantCount > 1
                      ? `${formatNumber(g.variantCount)} phân loại — bấm để chọn`
                      : [g.product?.variantName, g.product?.skuCode].filter(Boolean).join(" · ")}
                  </span>
                </span>
                <span className="shrink-0 text-right">
                  <span className="block text-sm font-semibold tabular-nums text-slate-900">{posGroupPrice(g)}</span>
                  <PosStock available={g.available} />
                </span>
              </button>
            </li>
          ))}
          {view.groups.length > rows.length || view.hasMore ? (
            <li className={cn(TEXT_SUB, "px-3 py-2")}>Còn nhiều món khớp nữa — gõ thêm chữ để thu hẹp.</li>
          ) : null}
        </ul>
      )}
    </div>
  );
}
