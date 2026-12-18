import React, { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import * as Clipboard from "expo-clipboard";
import type { OrderDto, OrderPaymentDto } from "@/types/api";
import {
  CARRIER_LABEL,
  CHANNEL_LABEL,
  refundAdjustedBadge,
  returnBadge,
  orderStatusBadge,
} from "@/lib/labels";
import { formatDateTime, formatMoney, groupVN } from "@/lib/format";
import { hapticTap } from "@/lib/haptics";
import { isExpressShipping } from "@/lib/shipping";
import { Badge } from "@/components/Badge";
import { useChannelColors } from "@/theme/channel-colors";
import { TABULAR } from "@/theme/tokens";
import { CancelRequestBar } from "@/components/CancelRequestBar";
import { OrderNotes } from "@/components/OrderNotes";
import { OrderTrackingSection } from "@/components/OrderTrackingSection";
import { OrderLines } from "@/components/OrderLines";
import { PreOrderBadge, PreOrderShipByText } from "@/components/PreOrderBadge";
import { SampleOrderBadge } from "@/components/SampleOrderBadge";

/**
 * CHI TIẾT ĐƠN HÀNG sau khi quét mã ở nút QR giữa thanh tab (anh Trung 04/10).
 * Khung theo Salework (Đơn hàng → Khách hàng → Sản phẩm và doanh thu), các dòng
 * tiền theo trang chi tiết đơn của Shopee. Chỉ để XEM, và KHÔNG có giá vốn /
 * lợi nhuận — màn quét ai cầm máy cũng xem được, kể cả nhân viên kho.
 */
export function OrderDetailPanel({
  order,
  payment,
  onCancelDecided,
  loadTracking = true,
  showTracking = true,
}: {
  order: OrderDto;
  payment?: OrderPaymentDto;
  /**
   * Tự tải Hành trình vận chuyển (1 call sàn). Màn quét truyền false cho tới khi người
   * dùng vuốt xuống — nhân viên quét liên tục không tốn call.
   */
  loadTracking?: boolean;
  /**
   * false = không vẽ khối Hành trình vận chuyển: người xem không có quyền "Đơn hàng" (nhân viên chỉ có Đối
   * soát đơn hoàn mở chi tiết từ Kho › Đơn hoàn) — đường hỏi hành trình nằm sau cửa quyền đó.
   */
  showTracking?: boolean;
  /** Sau khi shop Chấp nhận / Từ chối yêu cầu hủy (dải đỏ đầu panel). */
  onCancelDecided?: () => void;
}) {
  // Cùng nhãn với thẻ đơn ngoài danh sách (theo bước đóng gói khi đơn còn ở Đã xử lý).
  const ship = orderStatusBadge(order);
  const ret = returnBadge(order);
  const partRefund = refundAdjustedBadge(order);
  const express = isExpressShipping(order.shippingCarrierName);
  const carrier =
    order.shippingCarrierName ??
    (order.carrier ? (CARRIER_LABEL[order.carrier] ?? order.carrier) : null);
  const channel = CHANNEL_LABEL[order.channel.channelName] ?? order.channel.channelName;
  const channelColors = useChannelColors();
  const channelColor = channelColors[order.channel.channelName] ?? channelColors.OFFLINE;
  // Gắn theo mã đơn: đổi sang đơn khác (quét tiếp) thì dấu "đã chép" tự mất.
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  return (
    <View>
      {/* Tên sàn tô màu nhận diện của sàn — liếc là biết đơn sàn nào (anh Trung 04/10) */}
      <View className="flex-row items-center gap-2">
        <Text className="flex-1 text-base font-bold text-slate-900 dark:text-slate-100">
          Đơn hàng <Text style={{ color: channelColor }}>{channel}</Text>
        </Text>
        <Text className="text-xs text-slate-400 dark:text-slate-500" style={TABULAR}>
          {formatDateTime(order.createdAt)}
        </Text>
      </View>

      {/* Khách xin hủy: dải đỏ + Trả lời sàn đứng TRÊN mọi dòng (cả màn quét) */}
      <CancelRequestBar order={order} onDecided={() => onCancelDecided?.()} />

      <View className="mt-2">
        <Row label="Shop" value={order.channel.shopName} accent />
        {/* HÀNG ĐẶT TRƯỚC (18/12/2026): nhãn + hạn sàn bắt gửi kiện — sàn đóng dấu, app chỉ hiện. */}
        {/* MẪU MIỄN PHÍ (18/12/2026): TikTok đánh dấu đơn mẫu — cùng dòng "Loại đơn", app chỉ hiện nhãn. */}
        {order.isPreOrder || order.isSampleOrder ? (
          <View className="flex-row items-center justify-between gap-3 py-[3px]">
            <Text className="text-[13px] text-slate-500 dark:text-slate-400">Loại đơn</Text>
            <View className="min-w-0 flex-1 flex-row flex-wrap items-center justify-end gap-x-2 gap-y-1">
              <PreOrderShipByText order={order} size="md" />
              {order.isPreOrder ? <PreOrderBadge /> : null}
              {order.isSampleOrder ? <SampleOrderBadge /> : null}
            </View>
          </View>
        ) : null}
        {/* Mã đơn + nút sao chép (12/11/2026, khách: "copy được mã đơn hàng để kiểm tra") */}
        <View className="flex-row items-center justify-between gap-3 py-[3px]">
          <Text className="text-[13px] text-slate-500 dark:text-slate-400">Mã đơn hàng</Text>
          <View className="min-w-0 flex-1 flex-row items-center justify-end gap-1.5">
            <Text
              selectable
              numberOfLines={1}
              className="min-w-0 shrink text-right text-[13px] font-bold text-slate-900 dark:text-slate-100"
              style={TABULAR}
            >
              {order.orderCode}
            </Text>
            <Pressable
              className="h-7 w-7 items-center justify-center rounded-full bg-slate-100 active:opacity-60 dark:bg-slate-800"
              hitSlop={8}
              onPress={() => {
                hapticTap();
                void Clipboard.setStringAsync(order.orderCode).catch(() => {});
                setCopiedCode(order.orderCode);
              }}
              accessibilityRole="button"
              accessibilityLabel="Sao chép mã đơn hàng"
            >
              <Ionicons
                name={copiedCode === order.orderCode ? "checkmark" : "copy-outline"}
                size={13}
                color={copiedCode === order.orderCode ? "#059669" : "#64748b"}
              />
            </Pressable>
          </View>
        </View>
        <View className="flex-row items-center justify-between gap-3 py-[3px]">
          <Text className="text-[13px] text-slate-500 dark:text-slate-400">Trạng thái</Text>
          <View className="flex-row flex-wrap justify-end gap-1">
            <Badge label={ship.label} bg={ship.bg} text={ship.text} />
            {ret ? <Badge label={ret.label} bg={ret.bg} text={ret.text} /> : null}
            {partRefund ? <Badge label={partRefund.label} bg={partRefund.bg} text={partRefund.text} /> : null}
          </View>
        </View>
        <Row label="Đơn vị vận chuyển" value={carrier ?? "—"} danger={express} />
        <Row label="Khách hàng" value={order.customerName || "—"} />
      </View>

      {/* Lời nhắn của người mua + ghi chú của shop: người gói đọc trước khi nhặt hàng. */}
      <OrderNotes className="mt-3" buyerNote={order.buyerNote} sellerNote={order.sellerNote} />

      <Section title="Sản phẩm và doanh thu" icon="cart-outline">
        {/* Tên / PHÂN LOẠI / SKU người bán, gom phân loại cùng sản phẩm (19/11/2026) */}
        <OrderLines items={order.items} showPrice />

        <View className="mt-3 border-t border-slate-200 pt-2 dark:border-slate-700">
          {/* Dòng đậm = TỔNG TIỀN ĐƠN (totalAmount) — đúng số in trên thẻ đơn ngoài
              danh sách; tiền hàng (Σ giá × SL, chưa ship/voucher) là dòng phụ khi
              khác. Trước 26/10 dòng đậm là tiền hàng nên thẻ 250.000 / chi tiết
              230.000 cùng một đơn. */}
          <Row label="Tổng tiền đơn" value={formatMoney(order.totalAmount)} bold />
          {payment && payment.productTotal !== order.totalAmount ? (
            <Row label="Tiền hàng (chưa gồm ship, voucher)" value={formatMoney(payment.productTotal)} />
          ) : null}
          {payment && payment.status !== "none" ? (
            <>
              {payment.groups.map((g) => (
                <View key={g.label}>
                  <Row label={g.label} value={g.total === null ? "" : signed(g.total)} />
                  {g.lines.map((l) => (
                    <Row key={l.label} label={l.label} value={signed(l.amount)} sub />
                  ))}
                </View>
              ))}
              <View className="mt-1.5 flex-row items-center justify-between border-t border-slate-200 pt-2 dark:border-slate-700">
                <Text className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {payment.status === "estimated"
                    ? "Doanh thu đơn hàng ước tính"
                    : "Doanh thu đơn hàng"}
                </Text>
                <Text className="text-lg font-bold text-emerald-600 dark:text-emerald-400" style={TABULAR}>
                  {formatMoney(payment.payout)}
                </Text>
              </View>
              {payment.status === "estimated" ? (
                <Text className="mt-1 text-[11px] text-slate-400 dark:text-slate-500">
                  Số ước tính của sàn, có thể đổi khi sàn quyết toán.
                </Text>
              ) : null}
            </>
          ) : payment ? (
            <Text className="mt-1 text-[11px] text-slate-400 dark:text-slate-500">
              Sàn chưa báo phí và doanh thu của đơn này.
            </Text>
          ) : null}
        </View>
      </Section>

      {showTracking ? <OrderTrackingSection order={order} load={loadTracking} /> : null}
    </View>
  );
}

/** Số có dấu kiểu Shopee: −51.379 ₫ / 30.000 ₫. */
function signed(v: number): string {
  return v < 0 ? `−${groupVN(Math.abs(v))} ₫` : `${groupVN(v)} ₫`;
}

function Section({
  title,
  icon,
  children,
}: {
  title: string;
  icon: keyof typeof Ionicons.glyphMap;
  children: React.ReactNode;
}) {
  return (
    <View className="mt-3 rounded-2xl bg-slate-50 p-3 dark:bg-slate-950">
      <View className="mb-2 flex-row items-center gap-1.5">
        <Ionicons name={icon} size={15} color="#64748b" />
        <Text className="text-[13px] font-semibold text-slate-700 dark:text-slate-200">{title}</Text>
      </View>
      {children}
    </View>
  );
}

function Row({
  label,
  value,
  bold = false,
  sub = false,
  danger = false,
  accent = false,
  selectable = false,
}: {
  label: string;
  value: string;
  bold?: boolean;
  /** Dòng con thụt lề, chữ nhỏ — bóc tách bên trong nhóm phía trên. */
  sub?: boolean;
  danger?: boolean;
  /** Chữ màu nhấn — tên shop. */
  accent?: boolean;
  selectable?: boolean;
}) {
  const tone = danger
    ? "text-red-500 dark:text-red-400"
    : accent
      ? "text-emerald-600 dark:text-emerald-400"
      : sub
        ? "text-slate-500 dark:text-slate-400"
        : "text-slate-900 dark:text-slate-100";
  return (
    <View className={`flex-row items-center justify-between gap-3 py-[3px] ${sub ? "pl-3" : ""}`}>
      <Text className={`${sub ? "text-[11px]" : "text-[13px]"} text-slate-500 dark:text-slate-400`}>
        {label}
      </Text>
      <Text
        selectable={selectable}
        numberOfLines={1}
        className={`flex-1 text-right ${sub ? "text-[11px]" : "text-[13px]"} ${
          bold || accent ? "font-bold" : "font-medium"
        } ${tone}`}
        style={TABULAR}
      >
        {value}
      </Text>
    </View>
  );
}
