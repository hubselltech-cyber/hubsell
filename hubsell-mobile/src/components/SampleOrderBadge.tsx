import { Text, View } from "react-native";

/**
 * ĐƠN "MẪU MIỄN PHÍ" CỦA TIKTOK (18/12/2026, docs/LAI-LO-HOAN-MOT-PHAN-VA-DON-MAU-KHAO-SAT.md mục 6):
 * đơn shop gửi mẫu cho nhà sáng tạo. Cờ là dữ kiện sàn đóng trên đơn, máy chủ lưu sẵn — app CHỈ hiện
 * nhãn để người đọc phân biệt; mọi số tiền của đơn vẫn theo đúng sàn trả (anh Trung 18/12/2026).
 * Xanh trời: không trùng tím của "Đặt trước", đỏ của Hỏa tốc, vàng của cảnh báo. Không đặt bề ngang
 * cứng cho chữ (trần cỡ chữ 1,2× của máy vẫn không tràn).
 */
export const SAMPLE_ORDER_LABEL = "Mẫu miễn phí";

export function SampleOrderBadge({ small = false }: { small?: boolean }) {
  return (
    <View className={`rounded-full bg-sky-100 dark:bg-sky-500/20 ${small ? "px-1.5 py-px" : "px-2 py-0.5"}`}>
      <Text className={`font-bold text-sky-700 dark:text-sky-300 ${small ? "text-[9px]" : "text-[10px]"}`}>
        {SAMPLE_ORDER_LABEL}
      </Text>
    </View>
  );
}
