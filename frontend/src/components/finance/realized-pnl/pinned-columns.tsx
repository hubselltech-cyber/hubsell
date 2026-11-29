"use client";

import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";

import { cn } from "@/lib/utils";

/**
 * GHIM NHÓM CỘT "THÔNG TIN ĐƠN" BÊN TRÁI (anh Trung 29/11/2026: "cố định các cột màu trắng bên
 * trái" — kéo thanh ngang thì chỉ các cột số bên phải trượt ra, ô chọn · Mã đơn … Chi tiết sản
 * phẩm đứng im). Dùng chung 3 bảng Shopee / TikTok / Lazada.
 *
 * Cách chạy:
 * - Mỗi ô của cột ghim thứ i (ô tiêu đề + ô dữ liệu) gắn `{...pinCell(i)}` (0 = ô chọn); ô tiêu
 *   đề nhóm "Thông tin đơn & Sản phẩm" thay bằng `<PinnedGroupHead>`.
 * - `usePinnedColumns` đo bề rộng THẬT từng cột (bảng tự co giãn theo nội dung, không ép bề rộng
 *   cố định) rồi ghi biến CSS lên <table>: `--pnl-left-i` (mép trái), `--pnl-pos-i`
 *   (sticky | static), `--pnl-edge-i` (bóng mép phải cột ghim cuối). Ô chỉ đọc biến → đổi trang /
 *   tích chọn / cuộn không làm React vẽ lại.
 * - Màn hẹp: chỉ ghim phần ĐẦU nhóm sao cho còn ≥ MIN_FREE_PX cho cột số trượt (1280 mở thanh
 *   bên: cột Chi tiết sản phẩm trượt theo) — ghim hết thì không còn chỗ xem số. Khi đó ô tiêu đề
 *   nhóm tách đôi: phần phủ cột ghim đứng im, phần còn lại trượt (nếu không, nhãn nhóm khác
 *   trượt đè lên vùng ghim). Số cột ghim là state duy nhất, chỉ đổi khi đổi bề rộng màn.
 * - Bóng mép chỉ hiện khi đã cuộn ngang (lúc đầu bảng phẳng như cũ).
 * Nền đặc của ô ghim (theo trạng thái hover / đang chọn) ở globals.css, mục "LÃI/LỖ — CỘT GHIM".
 */

/** Bề ngang tối thiểu phải chừa cho vùng cột số trượt. Mặc định tự chọn (không có nguồn ngoài):
 *  320px ≈ 3 cột tiền (mỗi cột 100–110px) — ít hơn thì kéo ngang chỉ thấy từng cột một. */
const MIN_FREE_PX = 320;
/** Ghim ít hơn số này (chỉ ô chọn) thì vô nghĩa → không ghim gì. */
const MIN_PINNED = 2;
const EDGE_SHADOW =
  "inset -1px 0 0 0 var(--color-slate-200), 6px 0 8px -6px rgb(15 23 42 / 0.18)";

/** Thuộc tính cho ô (th / td) của cột ghim thứ `index` (0 = ô chọn). */
export function pinCell(index: number): { "data-pin": number; style: CSSProperties } {
  return {
    "data-pin": index,
    style: {
      position: `var(--pnl-pos-${index}, static)` as CSSProperties["position"],
      left: `var(--pnl-left-${index}, 0px)`,
      boxShadow: `var(--pnl-edge-${index}, none)`,
    },
  };
}

/**
 * Ô tiêu đề nhóm (tầng trên) của các cột thông tin, đứng ngay sau ô chọn.
 * @param total  số cột thông tin của bảng (không tính ô chọn)
 * @param pinned số cột đang ghim tính cả ô chọn — lấy từ `usePinnedColumns`
 */
export function PinnedGroupHead({
  total,
  pinned,
  className,
  children,
}: {
  total: number;
  pinned: number;
  className?: string;
  children: ReactNode;
}) {
  const pinnedInfo = Math.min(total, Math.max(0, pinned - 1));
  const stuck: CSSProperties = { position: "sticky", left: "var(--pnl-left-1, 0px)" };
  if (pinnedInfo === 0 || pinnedInfo === total) {
    return (
      <th
        data-pin-group=""
        style={pinnedInfo ? stuck : undefined}
        className={cn(className, "text-center")}
        colSpan={total}
      >
        {children}
      </th>
    );
  }
  return (
    <>
      <th data-pin-group="" style={stuck} className={cn(className, "text-center")} colSpan={pinnedInfo}>
        {children}
      </th>
      <th aria-hidden className={className} colSpan={total - pinnedInfo} />
    </>
  );
}

/**
 * @param count số cột ghim tính cả ô chọn (Shopee 7, TikTok 9, Lazada 6).
 * @param dataKey đổi khi dữ liệu đổi (vd số dòng) — ResizeObserver đã bắt phần lớn, đây là lưới an toàn.
 * @returns ref cho khung cuộn + bảng, và `pinned` = số cột đang ghim (0 = không ghim).
 */
export function usePinnedColumns(count: number, dataKey?: unknown) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const tableRef = useRef<HTMLTableElement>(null);
  // Mặc định ghim cả nhóm (ca phổ biến) để lần vẽ đầu không phải tách ô tiêu đề rồi gộp lại.
  const [pinned, setPinned] = useState(count);

  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    const table = tableRef.current;
    if (!scroller || !table) return;

    let current = 0;
    let scrolled = scroller.scrollLeft > 0;
    const set = (name: string, value: string) => {
      if (table.style.getPropertyValue(name) !== value) table.style.setProperty(name, value);
    };

    const paintEdge = () => {
      for (let i = 0; i < count; i++) {
        set(`--pnl-edge-${i}`, scrolled && i === current - 1 ? EDGE_SHADOW : "none");
      }
    };

    const measure = () => {
      const limit = scroller.clientWidth - MIN_FREE_PX;
      let left = 0;
      let fit = 0;
      for (let i = 0; i < count; i++) {
        const el = table.querySelector<HTMLElement>(`[data-pin="${i}"]`);
        if (!el) break;
        const w = el.getBoundingClientRect().width;
        if (left + w > limit) break;
        set(`--pnl-left-${i}`, `${left}px`);
        left += w;
        fit = i + 1;
      }
      current = fit < MIN_PINNED ? 0 : fit;
      for (let i = 0; i < count; i++) set(`--pnl-pos-${i}`, i < current ? "sticky" : "static");
      paintEdge();
      setPinned(current);
    };

    const onScroll = () => {
      const now = scroller.scrollLeft > 0;
      if (now === scrolled) return;
      scrolled = now;
      paintEdge();
    };

    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(scroller);
    ro.observe(table);
    scroller.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      ro.disconnect();
      scroller.removeEventListener("scroll", onScroll);
    };
  }, [count, dataKey]);

  return { scrollerRef, tableRef, pinned };
}
