import React from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { AppleCycle } from "@/api/apple-iap";
import type { AppStoreSplit } from "@/lib/app-store-fee";
import { formatMoney, groupVN } from "@/lib/format";

/**
 * THẺ GÓI + TẤM XÁC NHẬN của màn Gói dịch vụ iOS — phần VẼ thuần, không đụng
 * StoreKit (tách khỏi PlanStoreScreen 02/12/2026 để soi được trên máy không có
 * App Store).
 *
 * Tách dòng phí (anh Trung chốt 30/11/2026, docs APPLE-IAP mục 7): khi
 * `split` có giá trị thì thẻ hiện GIÁ GÓI, bấm Mua mở tấm xác nhận kê
 * giá gói + "Phí dịch vụ App Store" + Tổng thanh toán (= displayPrice StoreKit,
 * đúng số bảng Apple hiện ngay sau đó). `split` null → hiện y như trước:
 * chỉ displayPrice, bấm là mua thẳng.
 *
 * ⛔ Luật chữ (Apple 3.1.1 / 3.1.3): phí ghi bằng SỐ TIỀN, không phần trăm;
 * không nhắc web / payOS / chuyển khoản, không "rẻ hơn ở…", không gợi ý mua nơi
 * khác, không nút / link ra ngoài.
 */

export const CYCLE_LABEL: Record<AppleCycle, string> = {
  MONTHLY: "1 tháng",
  QUARTERLY: "3 tháng",
  SEMIANNUAL: "6 tháng",
  YEARLY: "12 tháng",
};
export const CYCLE_MONTHS: Record<AppleCycle, number> = {
  MONTHLY: 1,
  QUARTERLY: 3,
  SEMIANNUAL: 6,
  YEARLY: 12,
};

export interface PlanCycleEntry {
  cycle: AppleCycle;
  productId: string;
  /** Giá StoreKit đã định dạng — luôn là số khách bị trừ. */
  displayPrice: string;
  /** Tách được giá gói + phí dịch vụ; null = hiện kiểu cũ. */
  split: AppStoreSplit | null;
}

export interface PlanGroup {
  planId: string;
  planCode: string;
  planName: string;
  tier: number;
  maxOrdersPerMonth: number | null;
  maxChannels: number | null;
  maxStaff: number | null;
  /** Chỉ các kỳ StoreKit có sản phẩm (đã duyệt + có giá). */
  cycles: PlanCycleEntry[];
}

function limitLine(g: PlanGroup): string {
  const parts = [
    g.maxOrdersPerMonth != null ? `${groupVN(g.maxOrdersPerMonth)} đơn/tháng` : "Không giới hạn đơn",
    g.maxChannels != null ? `${g.maxChannels} gian hàng` : "Không giới hạn gian hàng",
    g.maxStaff != null ? `${g.maxStaff} nhân viên` : "Không giới hạn nhân viên",
  ];
  return parts.join(" · ");
}

export function PlanCard({
  group: g,
  entry,
  isCurrent,
  busy,
  anyBusy,
  ordersUsed,
  onSelectCycle,
  onBuy,
}: {
  group: PlanGroup;
  /** Kỳ đang chọn. */
  entry: PlanCycleEntry;
  isCurrent: boolean;
  /** Đang mua đúng sản phẩm này. */
  busy: boolean;
  /** Đang mua bất kỳ sản phẩm nào → khóa mọi nút. */
  anyBusy: boolean;
  ordersUsed: number;
  onSelectCycle: (cycle: AppleCycle) => void;
  onBuy: () => void;
}) {
  const blocked = g.maxOrdersPerMonth != null && ordersUsed > g.maxOrdersPerMonth;
  const disabled = blocked || busy || anyBusy;
  return (
    <View
      className={`mb-4 rounded-2xl bg-white p-4 dark:bg-slate-900 ${
        isCurrent ? "border border-emerald-300 dark:border-emerald-500/40" : ""
      }`}
      style={{ elevation: 2 }}
    >
      <View className="flex-row items-center justify-between gap-2">
        <Text className="shrink text-base font-bold text-slate-900 dark:text-slate-100">{g.planName}</Text>
        {isCurrent ? (
          <View className="rounded-full bg-emerald-100 px-2 py-0.5 dark:bg-emerald-500/15">
            <Text className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">Đang dùng</Text>
          </View>
        ) : null}
      </View>
      <Text className="mt-1 text-xs text-slate-500 dark:text-slate-400">{limitLine(g)}</Text>
      {blocked ? (
        <Text className="mt-1.5 text-xs font-medium leading-5 text-red-600 dark:text-red-400">
          Tháng này shop đã có {groupVN(ordersUsed)} đơn, gói này tối đa {groupVN(g.maxOrdersPerMonth!)} đơn/tháng —
          chọn gói có hạn mức cao hơn.
        </Text>
      ) : null}

      {/* Kỳ hạn */}
      <View className="mt-3 flex-row flex-wrap gap-2">
        {g.cycles.map((c) => {
          const on = c.cycle === entry.cycle;
          return (
            <Pressable
              key={c.productId}
              onPress={() => onSelectCycle(c.cycle)}
              className={`rounded-full border px-3 py-1.5 ${
                on
                  ? "border-emerald-500 bg-emerald-50 dark:bg-emerald-500/15"
                  : "border-slate-200 dark:border-slate-700"
              }`}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
            >
              <Text
                className={`text-xs font-medium ${
                  on ? "text-emerald-700 dark:text-emerald-300" : "text-slate-600 dark:text-slate-300"
                }`}
              >
                {CYCLE_LABEL[c.cycle]}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {/* Khối giá KHÔNG co (số tiền không được gãy giữa chừng): thiếu chỗ thì nút tự xuống dòng dưới,
          vẫn sát mép phải. Soi 28/12/2026 ở 320 px: bản cũ (flex-1) gãy "1.089.0 / 00 ₫". */}
      <View className="mt-3 flex-row flex-wrap items-end gap-x-3 gap-y-2">
        <View className="max-w-full shrink-0">
          <Text className="text-2xl font-extrabold text-slate-900 dark:text-slate-100">
            {entry.split ? formatMoney(entry.split.planPrice) : entry.displayPrice}
          </Text>
          <Text className="text-[11px] text-slate-400 dark:text-slate-500">
            cho {CYCLE_MONTHS[entry.cycle]} tháng
          </Text>
          {entry.split ? (
            <Text className="text-[11px] text-slate-400 dark:text-slate-500">Chưa gồm phí dịch vụ App Store</Text>
          ) : null}
        </View>
        <Pressable
          onPress={onBuy}
          disabled={disabled}
          className={`ml-auto flex-row items-center gap-2 rounded-xl px-4 py-2.5 ${
            blocked
              ? "bg-slate-200 dark:bg-slate-700"
              : busy || anyBusy
                ? "bg-emerald-300"
                : "bg-emerald-600 active:bg-emerald-700"
          }`}
          accessibilityRole="button"
          accessibilityState={{ disabled }}
        >
          {busy ? (
            <ActivityIndicator color="#fff" />
          ) : (
            <Ionicons
              name={blocked ? "lock-closed-outline" : "logo-apple"}
              size={16}
              color={blocked ? "#64748b" : "#fff"}
            />
          )}
          <Text className={`text-sm font-semibold ${blocked ? "text-slate-500 dark:text-slate-300" : "text-white"}`}>
            {blocked ? "Vượt hạn mức" : isCurrent ? "Gia hạn" : "Mua gói"}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

function Row({ label, value, strong = false }: { label: string; value: string; strong?: boolean }) {
  const tone = strong
    ? "font-bold text-slate-900 dark:text-slate-100"
    : "text-slate-600 dark:text-slate-300";
  return (
    <View className="flex-row items-start justify-between gap-3 py-2">
      <Text className={`min-w-0 flex-1 ${strong ? "text-base" : "text-sm"} ${tone}`}>{label}</Text>
      <Text className={`${strong ? "text-lg" : "text-sm"} ${tone}`}>{value}</Text>
    </View>
  );
}

/**
 * TẤM XÁC NHẬN trước khi mở bảng thanh toán Apple. Cố ý KHÔNG dùng <Modal>
 * (như Sheet.tsx): tấm này là View phủ trong chính màn /plan, để lúc StoreKit
 * dựng bảng thanh toán không có một màn modal gốc nào của mình đang đóng / mở
 * chen vào. Màn /plan là stack gốc (không có thanh tab) nên phủ kín được.
 */
export function PlanConfirmSheet({
  planName,
  entry,
  onClose,
  onPay,
}: {
  planName: string;
  /** Kỳ đã chọn — PHẢI có split (màn chỉ mở tấm này khi tách được). */
  entry: PlanCycleEntry & { split: AppStoreSplit };
  onClose: () => void;
  onPay: () => void;
}) {
  const insets = useSafeAreaInsets();
  return (
    <View className="absolute inset-0 justify-end bg-black/40" accessibilityViewIsModal>
      <Pressable className="flex-1" onPress={onClose} accessibilityLabel="Đóng" />
      <View
        className="rounded-t-3xl bg-white px-4 pt-3 dark:bg-slate-900"
        style={{ paddingBottom: 20 + insets.bottom }}
      >
        <View className="mb-1 items-center">
          <View className="h-1 w-10 rounded-full bg-slate-200 dark:bg-slate-700" />
        </View>
        <View className="mb-1 flex-row items-center gap-2">
          <Text className="min-w-0 flex-1 text-base font-bold text-slate-900 dark:text-slate-100">
            Xác nhận mua gói
          </Text>
          <Pressable onPress={onClose} hitSlop={10} accessibilityRole="button" accessibilityLabel="Đóng">
            <Ionicons name="close" size={20} color="#64748b" />
          </Pressable>
        </View>

        <Row label={`Gói ${planName} · ${CYCLE_LABEL[entry.cycle]}`} value={formatMoney(entry.split.planPrice)} />
        <Row label="Phí dịch vụ App Store" value={formatMoney(entry.split.fee)} />
        <View className="my-1 h-px bg-slate-200 dark:bg-slate-700" />
        {/* Tổng = chuỗi giá StoreKit, không tự tính / tự định dạng. */}
        <Row label="Tổng thanh toán" value={entry.displayPrice} strong />

        <Text className="mt-1 text-[11px] leading-4 text-slate-400 dark:text-slate-500">
          Thanh toán qua tài khoản Apple của bạn. Gói không tự gia hạn.
        </Text>

        <Pressable
          onPress={onPay}
          className="mt-4 flex-row items-center justify-center gap-2 rounded-xl bg-emerald-600 py-3 active:bg-emerald-700"
          accessibilityRole="button"
        >
          <Ionicons name="logo-apple" size={16} color="#fff" />
          <Text className="shrink text-sm font-bold text-white">Thanh toán qua App Store</Text>
        </Pressable>
      </View>
    </View>
  );
}
