import React from "react";
import { Pressable, Text, View } from "react-native";
import Animated, { FadeInDown } from "react-native-reanimated";
import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import type { ReturnCarrierStatus, ReturnOrderDto } from "@/types/api";
import { CHANNEL_LABEL, RETURN_SHIP_RETURNED, RETURN_STATUS } from "@/lib/labels";
import { returnShipView, type ReturnShipTone } from "@/lib/return-shipping";
import { Badge } from "@/components/Badge";
import { CheckBox } from "@/components/ArrangeSheet";

// Trạng thái đã xong việc — không còn chờ gì nên ẩn đồng hồ "chờ X ngày"
const DONE_STATUSES = new Set(["RECEIVED_INTACT", "CLAIM_SETTLED", "WRITTEN_OFF"]);

/** Màu chấm + chữ của dòng "chặng hoàn" dưới mã vận đơn. */
const SHIP_TONE: Record<ReturnShipTone, { dot: string; text: string }> = {
  red: { dot: "bg-red-500", text: "text-red-600 dark:text-red-400" },
  blue: { dot: "bg-sky-500", text: "text-sky-700 dark:text-sky-300" },
  amber: { dot: "bg-amber-500", text: "text-amber-700 dark:text-amber-300" },
  muted: { dot: "bg-slate-400 dark:bg-slate-500", text: "text-slate-500 dark:text-slate-400" },
};

/**
 * MỘT ĐƠN trong danh sách Kho › Đơn hoàn (tách khỏi WarehouseHubPage 03/12/2026).
 *   · Bấm thẻ  → màn ngoài mở Chi tiết đơn hàng (anh Trung 03/12: "ấn vào sẽ hiện lên Chi tiết đơn hàng giống
 *                như ở phần đơn hàng").
 *   · Ô tích   → chỉ có khi danh sách đang xem cho xử lý hàng loạt (`onToggle` có mặt) — đứng ĐẦU thẻ, vùng bấm
 *                cao bằng cả ảnh sản phẩm để tay đeo găng vẫn trúng mà không lẫn với bấm mở chi tiết.
 */
export function ReturnOrderCard({
  order: o,
  carrier,
  index,
  selected = false,
  onToggle,
  onPress,
}: {
  order: ReturnOrderDto;
  /** Kết quả hỏi hãng của kiện giao thất bại (lib/useReturnCarrierStatus.ts). */
  carrier?: ReturnCarrierStatus;
  /** Thứ tự trong danh sách — so le hiệu ứng hiện của mấy dòng đầu. */
  index: number;
  selected?: boolean;
  /** Có = đơn này tích được. */
  onToggle?: () => void;
  onPress: () => void;
}) {
  // Đơn chờ về mà sàn / hãng báo kiện ĐÃ VỀ shop → nhãn "Ship báo đã hoàn"
  // thay cho "Chờ hàng về"; dòng phụ nói ai báo, lúc nào.
  const shipView = returnShipView(o, carrier);
  const ret = shipView?.shipReturned ? RETURN_SHIP_RETURNED : RETURN_STATUS[o.returnStatus];
  const thumb = o.items.map((i) => i.imageUrl ?? i.product?.imageUrl).find((u) => u) ?? null;
  const overdue = o.agingLevel === "overdue";
  return (
    <Animated.View
      // So le tối đa 6 dòng đầu — dòng tải thêm vào ngay không chờ
      entering={FadeInDown.duration(220).delay(Math.min(index, 6) * 40)}
      className="mb-2"
    >
      <Pressable
        className={`flex-row gap-3 rounded-2xl border p-3 active:opacity-80 ${
          selected
            ? "border-emerald-400 bg-emerald-50/60 dark:border-emerald-500/60 dark:bg-emerald-500/10"
            : "border-slate-900/5 bg-white dark:border-white/5 dark:bg-slate-900"
        }`}
        style={{ elevation: 1 }}
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={`Xem chi tiết đơn ${o.orderCode}`}
      >
        {onToggle ? (
          <Pressable
            className="h-12 justify-center"
            onPress={onToggle}
            hitSlop={{ top: 12, bottom: 12, left: 12, right: 6 }}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: selected }}
            accessibilityLabel={`Chọn đơn ${o.orderCode}`}
          >
            <CheckBox checked={selected} />
          </Pressable>
        ) : null}
        <View className="h-12 w-12 items-center justify-center overflow-hidden rounded-xl bg-slate-100 dark:bg-slate-800">
          {thumb ? (
            <Image source={{ uri: thumb }} style={{ width: 48, height: 48 }} contentFit="cover" />
          ) : (
            <Ionicons name="cube-outline" size={20} color="#94a3b8" />
          )}
        </View>
        <View className="min-w-0 flex-1">
          {/* Mã đơn + nhãn trạng thái: vừa một hàng thì mã trái, nhãn phải như cũ; KHÔNG vừa (màn hẹp, cỡ chữ
              máy lớn, nhãn dài kiểu "Hàng hỏng · chờ khiếu nại sàn") thì nhãn tự xuống dòng dưới — mã đơn
              không bị ép cụt, nhãn không tràn khỏi thẻ. */}
          <View className="flex-row flex-wrap items-center justify-between gap-x-2 gap-y-1">
            <Text className="shrink text-[13px] font-semibold text-slate-900 dark:text-slate-100" numberOfLines={1}>
              {o.orderCode}
            </Text>
            <View className="max-w-full shrink">
              <Badge label={ret.label} bg={ret.bg} text={ret.text} />
            </View>
          </View>
          <Text className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400" numberOfLines={1}>
            {/* Chỉ gọi "VĐ hoàn" khi sàn đã cấp mã hoàn; chưa có thì ghi rõ là
                mã vận đơn chiều đi, kho khỏi so nhầm với tem hoàn (rà 26/10). */}
            {o.returnTrackingCode
              ? `VĐ hoàn: ${o.returnTrackingCode}`
              : o.trackingCode
                ? `VĐ đi: ${o.trackingCode} · chưa có mã hoàn`
                : "Chưa có mã vận đơn hoàn"}
          </Text>
          {shipView?.line ? (
            <View className="mt-0.5 flex-row items-start gap-1.5">
              <View className={`mt-[5px] h-1.5 w-1.5 rounded-full ${SHIP_TONE[shipView.tone].dot}`} />
              <Text
                className={`flex-1 text-[11px] ${shipView.shipReturned ? "font-semibold" : ""} ${
                  SHIP_TONE[shipView.tone].text
                }`}
                numberOfLines={2}
              >
                {shipView.line}
              </Text>
            </View>
          ) : null}
          <View className="mt-0.5 flex-row items-center justify-between gap-2">
            <Text className="min-w-0 flex-1 text-[11px] text-slate-400 dark:text-slate-500" numberOfLines={1}>
              {CHANNEL_LABEL[o.channel.channelName] ?? o.channel.channelName}
              {" · "}
              {o.customerName}
            </Text>
            {o.daysWaiting !== null && !DONE_STATUSES.has(o.returnStatus) ? (
              <Text
                className={`text-[11px] font-semibold ${
                  overdue
                    ? "text-red-500 dark:text-red-400"
                    : o.agingLevel === "warning"
                      ? "text-amber-600 dark:text-amber-400"
                      : "text-slate-400 dark:text-slate-500"
                }`}
              >
                {/* AWAITING: số ngày đang chờ; đã nhận/hỏng: backend trả số
                    ngày hàng ĐI ĐƯỜNG (requestedAt→returnedAt) — không phải
                    "chờ" nữa. */}
                {overdue ? "⚠ " : ""}
                {o.returnStatus === "AWAITING" ? `chờ ${o.daysWaiting} ngày` : `về sau ${o.daysWaiting} ngày`}
              </Text>
            ) : null}
          </View>
        </View>
      </Pressable>
    </Animated.View>
  );
}
