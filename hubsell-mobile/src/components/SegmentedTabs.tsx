import React from "react";
import { Pressable, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useColorScheme } from "nativewind";
import { hapticSelect } from "@/lib/haptics";

/**
 * Thanh tab kiểu segmented — hàng viên thuốc trên nền xám, tab active nổi
 * trắng. Dùng chung cho bộ chọn khoảng thời gian (Tài chính) và tab đơn hoàn
 * (Kho); nhãn do màn hình tự ghép (kèm số đếm nếu cần).
 *
 * `size="lg"` (10/12/2026, hai tab của hộp chi tiết đơn): viên cao 44 px — đủ cỡ ngón tay — chữ 13 px, có
 * biểu tượng trước nhãn; tab đang chọn tô biểu tượng màu nhấn của app. Nhãn tự co cho vừa một dòng khi máy
 * hẹp hoặc cỡ chữ hệ thống lớn.
 *
 * `dot` (11/12/2026, ba tab Tồn kho · Giá bán · Giá vốn của hộp mẫu): chấm xanh sau nhãn = tab đó đang có thay
 * đổi chưa lưu.
 */
export function SegmentedTabs<K extends string>({
  options,
  value,
  onChange,
  size = "md",
  className = "",
}: {
  options: ReadonlyArray<{ key: K; label: string; icon?: keyof typeof Ionicons.glyphMap; dot?: boolean }>;
  value: K;
  onChange: (key: K) => void;
  size?: "md" | "lg";
  /** Class bổ sung cho khung ngoài — thường là margin của màn hình gọi. */
  className?: string;
}) {
  const { colorScheme } = useColorScheme();
  const large = size === "lg";
  const idleIcon = colorScheme === "dark" ? "#94a3b8" : "#64748b";
  return (
    <View
      className={`flex-row bg-slate-200/70 p-1 dark:bg-slate-800 ${large ? "rounded-2xl" : "rounded-xl"} ${className}`}
      accessibilityRole="tablist"
    >
      {options.map((opt) => {
        const active = value === opt.key;
        return (
          <Pressable
            key={opt.key}
            className={`flex-1 items-center ${
              large
                ? "min-h-[44px] flex-row justify-center gap-1 rounded-xl px-1"
                : opt.dot
                  ? "flex-row justify-center gap-1 rounded-lg py-2"
                  : "rounded-lg py-2"
            } ${active ? "bg-white dark:bg-slate-600" : ""}`}
            style={active ? { elevation: 1 } : undefined}
            onPress={() => {
              if (!active) hapticSelect();
              onChange(opt.key);
            }}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            accessibilityLabel={opt.dot ? `${opt.label}, có thay đổi chưa lưu` : opt.label}
          >
            {opt.icon ? (
              <Ionicons name={opt.icon} size={large ? 16 : 14} color={active ? "#10b981" : idleIcon} />
            ) : null}
            <Text
              numberOfLines={large ? 1 : undefined}
              adjustsFontSizeToFit={large}
              minimumFontScale={large ? 0.8 : undefined}
              className={`${large ? "shrink text-[13px]" : "text-xs"} font-semibold ${
                active
                  ? "text-slate-900 dark:text-slate-50"
                  : "text-slate-500 dark:text-slate-400"
              }`}
            >
              {opt.label}
            </Text>
            {opt.dot ? <View className="h-1.5 w-1.5 rounded-full bg-emerald-500" /> : null}
          </Pressable>
        );
      })}
    </View>
  );
}
