import React from "react";
import { Pressable, Text, View, useWindowDimensions } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { groupVN } from "@/lib/format";
import { hapticTap } from "@/lib/haptics";
import type { ReturnBulkAction } from "@/lib/return-bulk";
import { RAISED_SHADOW, TABULAR } from "@/theme/tokens";

/**
 * THANH THAO TÁC của các đơn hoàn đang tích (03/12/2026) — nổi ở đáy danh sách, vùng ngón cái, cùng nết với
 * thanh "Xử lý đơn" của tab Đơn hàng (nền đen / slate, nút chính xanh). Hai hàng để vừa màn 320 px ở cỡ chữ
 * máy lớn: hàng trên = bỏ chọn + số đơn đang tích; hàng dưới = hai việc của danh sách, chia đôi bề ngang,
 * việc chính nằm bên phải. Bấm một việc chỉ MỞ hộp xác nhận — thanh này không tự gọi máy chủ.
 */
export function ReturnsBulkBar({
  count,
  actions,
  onClear,
  onAction,
}: {
  count: number;
  /** [chính, phụ] — lib/return-bulk.ts RETURN_BULK_ACTIONS. */
  actions: readonly [ReturnBulkAction, ReturnBulkAction];
  onClear: () => void;
  onAction: (action: ReturnBulkAction) => void;
}) {
  const { width } = useWindowDimensions();
  const [main, side] = actions;
  // Màn dưới 360 px: bỏ biểu tượng trong nút để chữ "Chốt hỏng / mất" không bị cắt.
  const roomy = width >= 360;
  const press = (a: ReturnBulkAction) => {
    hapticTap();
    onAction(a);
  };
  return (
    <View
      className="w-full rounded-2xl bg-slate-900 px-3 py-2.5 dark:border dark:border-slate-600 dark:bg-slate-800"
      style={RAISED_SHADOW}
    >
      <View className="flex-row items-center gap-2.5">
        <Pressable
          className="h-7 w-7 items-center justify-center rounded-full bg-white/10 active:opacity-60"
          onPress={onClear}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel="Bỏ chọn"
        >
          <Ionicons name="close" size={15} color="#e2e8f0" />
        </Pressable>
        <Text className="min-w-0 flex-1 text-[13px] font-bold text-white" style={TABULAR} numberOfLines={1}>
          Đã chọn {groupVN(count)} đơn
        </Text>
      </View>
      <View className="mt-2 flex-row gap-2">
        <Pressable
          className="flex-1 flex-row items-center justify-center gap-1.5 rounded-xl border border-rose-400/70 px-2 py-2.5 active:opacity-70"
          onPress={() => press(side)}
          accessibilityRole="button"
          accessibilityLabel={`${side.label} ${count} đơn đã chọn`}
        >
          {roomy ? <Ionicons name={side.icon} size={14} color="#fda4af" /> : null}
          <Text className="shrink text-xs font-bold text-rose-300" numberOfLines={1}>
            {side.label}
          </Text>
        </Pressable>
        <Pressable
          className="flex-1 flex-row items-center justify-center gap-1.5 rounded-xl bg-emerald-500 px-2 py-2.5 active:opacity-80"
          onPress={() => press(main)}
          accessibilityRole="button"
          accessibilityLabel={`${main.label} ${count} đơn đã chọn`}
        >
          {roomy ? <Ionicons name={main.icon} size={14} color="#fff" /> : null}
          <Text className="shrink text-xs font-bold text-white" numberOfLines={1}>
            {main.label}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}
