"use client";

import type { PnlDetailRow } from "@/lib/api";
import { formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { HintIcon } from "@/components/finance/hint-icon";
import { Money } from "@/components/ui/money";
import {
  Amount,
  BLOCK,
  HEADER_COL,
  HEADER_GROUP,
  PNL_STICKY_HEAD,
  PNL_TABLE_SCROLLER,
  ProductLines,
  ProfitCell,
  RowCheckTd,
  SelectAllTh,
  type PnlSelection,
} from "./cells";
import { PinnedGroupHead, pinCell, usePinnedColumns } from "./pinned-columns";

/**
 * BẢNG LÃI/LỖ THỰC HIỆN — TAB "CỬA HÀNG" (hóa đơn Bán tại quầy; lát 1c, 03/12/2026,
 * docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 23).
 *
 * Hóa đơn quầy không có phí sàn, phí ship, thuế sàn hay đối soát — bảng chỉ còn đúng phép tính của quầy:
 * Tiền hàng − Giảm giá = Doanh thu; Doanh thu − Giá vốn = Lợi nhuận. Số lấy từ CÙNG dòng computePnlRow với mọi bảng
 * khác nên cộng lại khớp tab Tổng quan và Báo cáo dòng tiền.
 * Hóa đơn bán NỢ vẫn tính đủ doanh thu ở đây (doanh thu phát sinh lúc giao hàng); tiền đã thu / còn nợ xem ở Công nợ.
 *
 * Bề ngang (đo 03/12 trên 1366 px): bản đầu 10 cột rộng 1.370 px, cột Lợi nhuận trượt khỏi khung. Gộp lại còn 6 cột —
 * giờ bán + khách + nhãn "Đã hủy" vào ô mã hóa đơn, giảm giá thành dòng phụ của ô Tiền hàng — để cột Lợi nhuận nằm
 * trong khung từ 1366 px; hẹp hơn nữa thì nhóm cột thông tin GHIM bên trái như ba bảng sàn (pinned-columns.tsx).
 */

/** Số cột nhóm "Thông tin hóa đơn & Sản phẩm" — ghim bên trái cùng ô chọn. */
const INFO_COLS = 2;

/** [nhãn, căn lề, tooltip (tùy chọn)] */
type HeadCol = [string, "left" | "right", string?];

const HEAD: HeadCol[] = [
  ["Hóa đơn", "left"],
  ["Chi tiết sản phẩm", "left"],
  ["Tiền hàng", "right", "Giá bán × số lượng của từng món. Dòng nhỏ bên dưới (nếu có) là số tiền giảm trên cả hóa đơn."],
  ["Doanh thu", "right", "= Tiền hàng − Giảm giá. Hóa đơn bán nợ vẫn tính đủ; phần khách chưa trả xem ở mục Công nợ."],
  ["Giá vốn", "right"],
  ["LỢI NHUẬN", "right", "Lợi nhuận thực tế = Doanh thu − Giá vốn."],
];

const DASH = <span className="text-slate-300">—</span>;

export function CounterProfitTable({
  rows,
  selectedIds,
  allSelected,
  someSelected,
  onToggle,
  onToggleAll,
}: { rows: PnlDetailRow[] } & PnlSelection) {
  const { scrollerRef, tableRef, pinned } = usePinnedColumns(INFO_COLS + 1, rows.length);
  return (
    <div ref={scrollerRef} className={PNL_TABLE_SCROLLER}>
      <table ref={tableRef} data-pnl-table className="w-full border-separate border-spacing-0 text-sm" style={{ minWidth: 900 }}>
        <thead className={PNL_STICKY_HEAD}>
          <tr>
            <SelectAllTh allSelected={allSelected} someSelected={someSelected} onToggle={onToggleAll} />
            <PinnedGroupHead total={INFO_COLS} pinned={pinned} className={HEADER_GROUP}>
              Thông tin hóa đơn &amp; Sản phẩm
            </PinnedGroupHead>
            <th className={cn(HEADER_GROUP, "text-center text-emerald-700")} colSpan={2}>
              Doanh thu
            </th>
            <th className={cn(HEADER_GROUP, "text-center")} colSpan={2}>
              Kết quả
            </th>
          </tr>
          <tr>
            {HEAD.map(([label, align, hint], i) => (
              <th
                key={label}
                {...(i < INFO_COLS ? pinCell(i + 1) : null)}
                className={cn(
                  HEADER_COL,
                  "whitespace-nowrap",
                  align === "right" ? "text-right" : "text-left",
                  label === "LỢI NHUẬN" && "font-semibold text-slate-700"
                )}
              >
                {hint ? (
                  <span className="inline-flex items-center gap-1">
                    {label}
                    <HintIcon hint={hint} />
                  </span>
                ) : (
                  label
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="tabular-nums">
          {rows.map((b) => {
            const cell = "border-t border-slate-100 px-2.5 py-2.5";
            const cancelled = b.shippingStatus === "CANCELLED";
            return (
              <tr
                key={b.id}
                data-selected={selectedIds.has(b.id) || undefined}
                className={cn("transition-colors hover:bg-primary/[0.04]", selectedIds.has(b.id) && "bg-primary/[0.07] font-semibold")}
              >
                <RowCheckTd checked={selectedIds.has(b.id)} onToggle={() => onToggle(b)} label={`Chọn hóa đơn ${b.orderCode}`} />
                <td {...pinCell(1)} className={cn(cell, BLOCK.info)}>
                  <span className={cn("block whitespace-nowrap font-mono text-xs", cancelled ? "text-slate-500 line-through" : "text-slate-900")}>{b.orderCode}</span>
                  <span className="mt-0.5 block whitespace-nowrap text-[11px] text-slate-500">
                    {formatDateTime(b.createdAt)}
                    {cancelled && <span className="ml-1.5 font-medium text-rose-600">· Đã hủy</span>}
                  </span>
                  <span className="mt-0.5 block max-w-[9.5rem] truncate text-xs text-slate-600" title={b.customerName}>
                    {b.customerName}
                  </span>
                  {b.missingCostPrice && <span className="mt-0.5 block text-[11px] text-amber-600">Chưa nhập giá vốn</span>}
                </td>
                <td {...pinCell(2)} className={cn(cell, BLOCK.info)}>
                  <ProductLines items={b.items} />
                </td>
                <td className={cn(cell, BLOCK.revenue, "text-right")}>
                  <Amount value={b.revenueGross} tone="text-slate-900" />
                  {b.sellerVoucher > 0 && (
                    <span className="mt-0.5 block whitespace-nowrap text-[11px] text-rose-600" title="Giảm giá trên cả hóa đơn">
                      giảm <Money value={b.sellerVoucher} negative />
                    </span>
                  )}
                </td>
                <td className={cn(cell, BLOCK.revenue, "text-right")}>{cancelled ? DASH : <Amount value={b.platformRevenue} tone="font-medium text-slate-900" />}</td>
                <td className={cn(cell, BLOCK.result, "text-right")}>{cancelled ? DASH : <Amount value={b.costSnapshot} tone="text-slate-700" />}</td>
                <td className={cn(cell, BLOCK.result, "text-right")}>{cancelled ? DASH : <ProfitCell value={b.profit} />}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
