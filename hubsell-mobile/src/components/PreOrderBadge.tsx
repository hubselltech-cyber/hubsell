import { Text, View } from "react-native";

import { preOrderShipBy, type ShipByLevel } from "@/lib/pre-order";

/**
 * HÀNG ĐẶT TRƯỚC (18/12/2026, docs/HANG-DAT-TRUOC-KHAO-SAT.md mục 9): nhãn + dòng hạn gửi của đơn có
 * hàng đặt trước. Cờ và hạn là dữ kiện sàn đóng trên đơn, máy chủ lưu sẵn — app chỉ hiển thị.
 * Nhãn tím (không trùng đỏ của Hỏa tốc, vàng của cảnh báo); hạn còn xa để xám, còn ≤ 24 giờ vàng, quá
 * hạn đỏ. Không đặt bề ngang cứng cho chữ (trần cỡ chữ 1,2× của máy vẫn không tràn).
 */
export function PreOrderBadge({ small = false }: { small?: boolean }) {
  return (
    <View className={`rounded-full bg-violet-100 dark:bg-violet-500/20 ${small ? "px-1.5 py-px" : "px-2 py-0.5"}`}>
      <Text className={`font-bold text-violet-700 dark:text-violet-300 ${small ? "text-[9px]" : "text-[10px]"}`}>
        Đặt trước
      </Text>
    </View>
  );
}

const LEVEL_CLASS: Record<ShipByLevel, string> = {
  ok: "text-slate-500 dark:text-slate-400",
  soon: "font-semibold text-amber-600 dark:text-amber-400",
  late: "font-bold text-red-600 dark:text-red-400",
};

/** "Hạn gửi 26/12 · còn 8 ngày" — chỉ hiện ở đơn đặt trước còn trong tay shop và đã có hạn. */
export function PreOrderShipByText({
  order,
  size = "sm",
  className = "",
}: {
  order: { isPreOrder?: boolean; shipByAt?: string | null; shippingStatus: string };
  size?: "sm" | "md";
  className?: string;
}) {
  const due = preOrderShipBy(order);
  if (!due) return null;
  return (
    <Text className={`${size === "md" ? "text-[13px]" : "text-[11px]"} ${LEVEL_CLASS[due.level]} ${className}`}>
      {due.text}
    </Text>
  );
}
