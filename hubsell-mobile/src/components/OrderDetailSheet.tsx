import React, { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Modal, Pressable, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter, type Href } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { lookupOrder } from "@/api/orders";
import type { OrderDto, OrderPaymentDto } from "@/types/api";
import { OrderDetailPanel } from "@/components/OrderDetailPanel";
import { OrderDetailTabBar, OrderDetailTabPanes, useOrderDetailTab } from "@/components/OrderDetailTabs";
import { hapticTap } from "@/lib/haptics";

/**
 * Hộp trượt CHI TIẾT ĐƠN HÀNG khi bấm một đơn trong danh sách — cùng nội dung
 * với màn quét QR (OrderDetailPanel). Thông tin đơn hiện ngay từ dòng đã có,
 * khối phí / doanh thu tải sau qua lượt tra theo mã đơn.
 *
 * Người có quyền "Lãi/Lỗ thực hiện" thấy HAI TAB ở đầu hộp thay cho dòng tiêu đề: Chi tiết đơn hàng ·
 * Lãi lỗ đơn hàng (10/12/2026, components/OrderDetailTabs.tsx). Người không có quyền: hộp y như cũ.
 */
export function OrderDetailSheet({
  order,
  onClose,
  onChanged,
  onArrange,
  onPrint,
  onRecordUnbox,
  basicOnly = false,
}: {
  order: OrderDto | null;
  onClose: () => void;
  /** Shop vừa trả lời sàn về yêu cầu hủy — màn ngoài tải lại. */
  onChanged?: () => void;
  /**
   * Việc kế tiếp của RIÊNG đơn này (19/11/2026): đơn Chờ xử lý → Chuẩn bị hàng, đơn Đã xử
   * lý → In phiếu. Màn ngoài mở hộp tương ứng; không truyền thì hộp chỉ để xem như trước.
   */
  onArrange?: (order: OrderDto) => void;
  onPrint?: (order: OrderDto) => void;
  /**
   * Quay video khui cho ĐÚNG đơn này (22/12/2026) — Kho › Đơn hoàn truyền khi người dùng có quyền quay khui: kiện
   * mất tem / tem rách thì tìm đơn trong danh sách rồi bấm quay, khỏi gõ mã.
   */
  onRecordUnbox?: (order: OrderDto) => void;
  /**
   * Chỉ hiện những gì dòng đã có, KHÔNG tra phí / doanh thu và không có Hành trình vận chuyển (03/12/2026):
   * hai đường đó nằm sau cửa quyền "Đơn hàng" ở máy chủ. Kho › Đơn hoàn truyền true cho nhân viên chỉ có
   * quyền Đối soát đơn hoàn — khỏi hiện một hộp toàn báo lỗi thiếu quyền.
   */
  basicOnly?: boolean;
}) {
  // Đáy hộp chừa phần nút điều hướng / vạch vuốt của máy.
  const insets = useSafeAreaInsets();
  // Kết quả tra gắn theo id đơn — đổi đơn là kết quả cũ tự hết hiệu lực.
  const [result, setResult] = useState<{
    id: string;
    payment?: OrderPaymentDto;
    order?: OrderDto;
  } | null>(null);

  const orderId = order?.id;
  const orderCode = order?.orderCode;
  const router = useRouter();
  const tabs = useOrderDetailTab(orderId);
  const scrollRef = useRef<ScrollView>(null);
  useEffect(() => {
    if (!orderId || !orderCode || basicOnly) return;
    let cancelled = false;
    lookupOrder(orderCode, { detail: true })
      .then((res) => {
        if (cancelled) return;
        // Mã đơn trùng mã vận đơn của đơn khác thì bỏ, giữ dòng đang xem.
        setResult(res.order.id === orderId ? { id: orderId, ...res } : { id: orderId });
      })
      .catch(() => {
        if (!cancelled) setResult({ id: orderId });
      });
    return () => {
      cancelled = true;
    };
  }, [orderId, orderCode, basicOnly]);

  const detail = result && result.id === orderId ? result : null;
  const loading = order !== null && detail === null && !basicOnly;

  // Việc kế tiếp theo trạng thái MỚI NHẤT của đơn (lượt tra chi tiết có thể mới hơn dòng
  // ngoài danh sách). Đơn khách chưa thanh toán: sàn chưa cho chuẩn bị → không hiện nút.
  const current = detail?.order ?? order;
  const next: { label: string; icon: "cube-outline" | "print-outline"; run: () => void } | null = !current
    ? null
    : current.shippingStatus === "PENDING" && current.paymentStatus !== "UNPAID" && onArrange
      ? { label: "Chuẩn bị hàng", icon: "cube-outline", run: () => onArrange(current) }
      : current.shippingStatus === "PROCESSED" && onPrint
        ? {
            label: current.labelPrintedAt ? "In lại phiếu" : "In phiếu",
            icon: "print-outline",
            run: () => onPrint(current),
          }
        : null;

  return (
    <Modal
      visible={order !== null}
      transparent
      statusBarTranslucent
      navigationBarTranslucent
      animationType="slide"
      onRequestClose={onClose}
    >
      <View className="flex-1 justify-end bg-black/40">
        <Pressable className="flex-1" onPress={onClose} />
        <View
          className="max-h-[85%] rounded-t-3xl bg-white px-4 pt-3 dark:bg-slate-900"
          style={{ paddingBottom: 20 + insets.bottom }}
        >
          {tabs.canPnl ? (
            <>
              {/* Hai tab chiếm trọn bề ngang cho dễ bấm → nút Đóng lên hàng vạch kéo. */}
              <View className="mb-2 h-6 items-center justify-center">
                <View className="h-1 w-10 rounded-full bg-slate-200 dark:bg-slate-700" />
                <Pressable
                  className="absolute right-0 h-6 w-6 items-center justify-center"
                  onPress={onClose}
                  hitSlop={10}
                  accessibilityRole="button"
                  accessibilityLabel="Đóng"
                >
                  <Ionicons name="close" size={20} color="#64748b" />
                </Pressable>
              </View>
              <OrderDetailTabBar
                className="mb-3"
                tab={tabs.tab}
                onChange={(tab) => {
                  tabs.setTab(tab);
                  // Hai tab chung một khung cuộn: đổi tab thì về đầu, khỏi rơi giữa chừng tab kia.
                  scrollRef.current?.scrollTo({ y: 0, animated: false });
                }}
              />
            </>
          ) : (
            <>
              <View className="mb-1 items-center">
                <View className="h-1 w-10 rounded-full bg-slate-200 dark:bg-slate-700" />
              </View>
              <View className="mb-2 flex-row items-center justify-between">
                <Text className="text-base font-bold text-slate-900 dark:text-slate-100">
                  Chi tiết đơn hàng
                </Text>
                <Pressable onPress={onClose} hitSlop={8} accessibilityLabel="Đóng">
                  <Ionicons name="close" size={20} color="#64748b" />
                </Pressable>
              </View>
            </>
          )}
          {order ? (
            <ScrollView ref={scrollRef} showsVerticalScrollIndicator={false}>
              <OrderDetailTabPanes
                orderId={order.id}
                tab={tabs.tab}
                pnlOpened={tabs.pnlOpened}
                onEnterCost={
                  tabs.canEnterCost
                    ? () => {
                        // Hộp là Modal nằm trên mọi màn → đóng trước rồi mới sang màn Giá vốn.
                        onClose();
                        router.push("/cost-prices" as Href);
                      }
                    : undefined
                }
              >
                <OrderDetailPanel
                  order={detail?.order ?? order}
                  payment={detail?.payment}
                  onCancelDecided={onChanged}
                  showTracking={!basicOnly}
                />
                {loading ? (
                  <View className="mt-2 flex-row items-center gap-2">
                    <ActivityIndicator size="small" color="#64748b" />
                    <Text className="text-[11px] text-slate-400 dark:text-slate-500">
                      Đang tải phí và doanh thu của đơn…
                    </Text>
                  </View>
                ) : null}
              </OrderDetailTabPanes>
            </ScrollView>
          ) : null}
          {next ? (
            <Pressable
              className="mt-3 flex-row items-center justify-center gap-1.5 rounded-xl bg-emerald-500 py-3 active:opacity-80"
              onPress={() => {
                hapticTap();
                next.run();
              }}
              accessibilityRole="button"
            >
              <Ionicons name={next.icon} size={16} color="#fff" />
              <Text className="text-sm font-bold text-white">{next.label}</Text>
            </Pressable>
          ) : null}
          {order && onRecordUnbox ? (
            <Pressable
              className="mt-3 flex-row items-center justify-center gap-1.5 rounded-xl border border-violet-300 py-3 active:opacity-70 dark:border-violet-700"
              onPress={() => {
                hapticTap();
                onRecordUnbox(order);
              }}
              accessibilityRole="button"
              accessibilityLabel="Quay video khui đơn này"
            >
              <Ionicons name="videocam" size={16} color="#8b5cf6" />
              <Text className="text-sm font-bold text-violet-700 dark:text-violet-300">Quay video khui</Text>
            </Pressable>
          ) : null}
        </View>
      </View>
    </Modal>
  );
}
