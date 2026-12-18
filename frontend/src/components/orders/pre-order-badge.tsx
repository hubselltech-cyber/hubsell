import { cn } from "@/lib/utils";
import { shipByLeftText, shipByState, type ShipByLevel } from "@/lib/pre-order";

/**
 * HÀNG ĐẶT TRƯỚC (18/12/2026, docs/HANG-DAT-TRUOC-KHAO-SAT.md mục 9): nhãn + hạn gửi của đơn có hàng
 * đặt trước. Cờ và hạn là dữ kiện sàn đóng trên đơn, máy chủ lưu sẵn — ở đây chỉ hiển thị.
 *
 * Màu: nhãn tím (không trùng đỏ của Hỏa tốc, vàng của cảnh báo). Hạn còn xa để xám, còn ≤ 24 giờ
 * vàng, quá hạn đỏ. Không viết biến thể dark: — globals.css đổi cả thang màu trong .dark.
 */
const TAG = "inline-flex shrink-0 items-center rounded-full bg-violet-100 font-semibold text-violet-700";

/** Nhãn "Đặt trước". `small` = cỡ đi kèm dòng hàng. */
export function PreOrderTag({ small, className }: { small?: boolean; className?: string }) {
  return (
    <span className={cn(TAG, small ? "px-1.5 py-px text-[10px]" : "px-2 py-0.5 text-[11px]", className)}>Đặt trước</span>
  );
}

const LEVEL_CLASS: Record<ShipByLevel, string> = {
  ok: "text-slate-600",
  soon: "font-medium text-amber-700",
  late: "font-semibold text-red-600",
};

const pad = (n: number) => String(n).padStart(2, "0");

/** "26/12" khi còn xa; kèm giờ "26/12 23:59" khi còn dưới một ngày hoặc đã quá hạn. */
function shipByLabel(at: Date, level: ShipByLevel): string {
  const day = `${pad(at.getDate())}/${pad(at.getMonth() + 1)}`;
  return level === "ok" ? day : `${day} ${pad(at.getHours())}:${pad(at.getMinutes())}`;
}

/**
 * Dòng thứ ba ở ô Mã đơn: nhãn "Đặt trước" + hạn gửi. Đơn thường không chiếm chỗ. Đơn đặt trước đã
 * rời tay shop (đang giao, đã giao, hủy) hoặc chưa có hạn thì chỉ còn nhãn.
 */
export function PreOrderLine({
  order,
  now,
}: {
  order: { isPreOrder?: boolean; shipByAt?: string | null; shippingStatus: string; prepDays?: number | null };
  now?: Date;
}) {
  if (!order.isPreOrder) return null;
  const state = shipByState(order, now);
  const at = state && order.shipByAt ? new Date(order.shipByAt) : null;
  return (
    <p className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs">
      <PreOrderTag />
      {state && at && (
        <span
          className={LEVEL_CLASS[state.level]}
          title={`Sàn yêu cầu gửi kiện trước ${at.toLocaleString("vi-VN")}${
            order.prepDays ? ` · thời gian chuẩn bị ${order.prepDays} ngày` : ""
          }`}
        >
          Hạn gửi {shipByLabel(at, state.level)} · {shipByLeftText(state.leftMs)}
        </span>
      )}
    </p>
  );
}
