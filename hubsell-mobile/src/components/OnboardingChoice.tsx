import React from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Card } from "@/components/Card";
import { SwitchToPackingLink } from "@/components/PackingProductSwitch";

/**
 * MÀN CHỌN của chủ shop MỚI chưa có gian nào (04/12/2026, lát 2 app — web: tour/onboarding-overlay.tsx, docs/
 * BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 41–42). Hai thẻ NGANG HÀNG (cùng cỡ, cùng kiểu nút), "Bán trên sàn" đứng
 * trước; mỗi thẻ MỘT nút. Điện thoại hẹp nên hai thẻ xếp dọc, chữ tự xuống dòng — không bề ngang cứng.
 *
 * Ai thấy màn này do máy chủ quyết (cờ `onboardingChoice` của /api/auth/me — chủ shop đăng ký từ mốc 13:30 04/12);
 * chủ shop cũ và nhân viên giữ thẻ "Chưa có gian hàng nào" ở OverviewPage. Thẻ chỉ vẽ + báo lựa chọn ra ngoài.
 */
export function OnboardingChoice({
  onConnect,
  onStore,
  opening,
  error,
  onReload,
}: {
  /** "Bán trên sàn" → màn nối gian /channels. */
  onConnect: () => void;
  /** "Bán tại cửa hàng" → bật gian "Cửa hàng" rồi tới Kho › Tồn kho. */
  onStore: () => void;
  /** Đang bật gian "Cửa hàng" — khóa cả hai nút, nút cửa hàng quay vòng. */
  opening: boolean;
  /** Bật gian hỏng (mất mạng…) — hiện dưới hai thẻ, khách bấm lại được. */
  error: string;
  onReload: () => void;
}) {
  return (
    <View>
      {/* Lời chào đã có ở đầu Tổng quan ("Xin chào, …") — ở đây hỏi thẳng. */}
      <Text className="mb-3 mt-1 text-center text-lg font-bold text-slate-900 dark:text-slate-100">
        Bạn đang bán hàng ở đâu?
      </Text>

      <ChoiceCard
        icon="link-outline"
        title="Bán trên sàn"
        text="Shopee, TikTok Shop, Lazada. Liên kết gian hàng là đơn, phí sàn và sản phẩm tự về."
        note="Bạn đăng nhập chính chủ trên trang của sàn. Hubsell không giữ mật khẩu của bạn."
        button="Liên kết gian hàng"
        buttonIcon="link-outline"
        disabled={opening}
        onPress={onConnect}
      />
      <ChoiceCard
        icon="storefront-outline"
        title="Bán tại cửa hàng"
        text="Thêm sản phẩm vào kho rồi lên hóa đơn ở Bán tại quầy. Chưa cần nối sàn nào."
        note="Mỗi hóa đơn tự trừ tồn kho và vào báo cáo Lãi/Lỗ."
        button="Thêm sản phẩm"
        buttonIcon="add-circle-outline"
        disabled={opening}
        loading={opening}
        onPress={onStore}
      />

      {error ? (
        <Text
          className="mb-2 text-center text-sm text-red-600 dark:text-red-400"
          accessibilityRole="alert"
        >
          {error}
        </Text>
      ) : null}
      <Text className="text-center text-xs leading-5 text-slate-500 dark:text-slate-400">
        Bán cả hai nơi? Chọn một nơi để bắt đầu, nơi còn lại thêm sau lúc nào cũng được.
      </Text>
      {/* Đăng ký nhầm cửa (Hubsell Packing lát 2): khách chỉ cần quay video chuyển tài khoản ngay tại đây. Máy chủ chỉ cho
          chuyển khi chưa có gian và chưa thanh toán. */}
      <SwitchToPackingLink />
      <Pressable className="mt-3 items-center" onPress={onReload} hitSlop={8} accessibilityRole="button">
        <Text className="text-xs font-medium text-emerald-600 dark:text-emerald-400">
          Tải lại
        </Text>
      </Pressable>
    </View>
  );
}

/** Một thẻ lựa chọn: biểu tượng, tên lối, một câu nói rõ sẽ được gì, một dòng trấn an, MỘT nút ở đáy thẻ. */
function ChoiceCard({
  icon,
  title,
  text,
  note,
  button,
  buttonIcon,
  disabled,
  loading = false,
  onPress,
}: {
  icon: React.ComponentProps<typeof Ionicons>["name"];
  title: string;
  text: string;
  note: string;
  button: string;
  buttonIcon: React.ComponentProps<typeof Ionicons>["name"];
  disabled: boolean;
  loading?: boolean;
  onPress: () => void;
}) {
  return (
    <Card className="mb-3 p-4">
      <View className="flex-row items-start gap-3">
        <View className="h-12 w-12 items-center justify-center rounded-2xl bg-emerald-100 dark:bg-emerald-500/15">
          <Ionicons name={icon} size={24} color="#059669" />
        </View>
        <View className="min-w-0 flex-1">
          <Text className="text-base font-semibold text-slate-900 dark:text-slate-100">{title}</Text>
          <Text className="mt-1 text-[13px] leading-5 text-slate-600 dark:text-slate-300">{text}</Text>
          <Text className="mt-1 text-[11px] leading-4 text-slate-400 dark:text-slate-400">{note}</Text>
        </View>
      </View>
      <Pressable
        className={`mt-3.5 min-h-[46px] flex-row items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 active:opacity-80 ${
          disabled && !loading ? "opacity-50" : ""
        }`}
        onPress={onPress}
        disabled={disabled}
        accessibilityRole="button"
        accessibilityLabel={button}
        accessibilityState={{ disabled, busy: loading }}
      >
        {loading ? (
          <ActivityIndicator size="small" color="#fff" />
        ) : (
          <Ionicons name={buttonIcon} size={17} color="#fff" />
        )}
        <Text className="text-sm font-semibold text-white">{button}</Text>
      </Pressable>
    </Card>
  );
}
