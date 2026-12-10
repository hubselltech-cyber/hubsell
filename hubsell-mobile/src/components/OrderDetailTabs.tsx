import React, { useState } from "react";
import { View, type ViewStyle } from "react-native";
import { useAuth } from "@/auth/AuthContext";
import { OrderPnlPanel } from "@/components/OrderPnlPanel";
import { SegmentedTabs } from "@/components/SegmentedTabs";
import { accessOf } from "@/lib/permissions";

/**
 * HAI TAB của chi tiết một đơn: "Chi tiết đơn hàng" · "Lãi lỗ đơn hàng" (10/12/2026,
 * docs/MOBILE-LAI-LO-DON-HANG.md). Dùng chung cho hộp trượt (OrderDetailSheet) và màn quét (ScanScreen)
 * để hai nơi không lệch nhau:
 *
 *   useOrderDetailTab(orderId)  — ai được thấy tab, đang ở tab nào
 *   <OrderDetailTabBar>         — thanh chọn tab
 *   <OrderDetailTabPanes>       — thân: chi tiết đơn (children) + tab lãi lỗ
 *
 * QUYỀN: tab Lãi lỗ là số TÀI CHÍNH nằm trong mục Đơn hàng → chỉ hiện khi người xem có quyền
 * "Lãi/Lỗ thực hiện" (`accessOf().orderPnl` = `finance.realized-pnl`, đúng khóa máy chủ soát ở
 * /api/finance/realized-pnl). Không có quyền thì `canPnl` = false: nơi gọi không vẽ thanh tab, chi tiết
 * đơn hiện y như trước — nhân viên kho / đóng gói không thấy dấu vết nào của tab.
 */

export type OrderDetailTab = "detail" | "pnl";

const OPTIONS = [
  { key: "detail", label: "Chi tiết đơn hàng", icon: "receipt-outline" },
  { key: "pnl", label: "Lãi lỗ đơn hàng", icon: "trending-up-outline" },
] as const;

export function useOrderDetailTab(orderId: string | undefined) {
  const { user } = useAuth();
  const access = accessOf(user);
  // Gắn theo id đơn: mở / quét đơn khác là quay về tab Chi tiết, tab Lãi lỗ của đơn cũ không dính sang.
  const [picked, setPicked] = useState<{ id: string; tab: OrderDetailTab; pnlOpened: boolean } | null>(null);
  // Đóng hộp (orderId về rỗng) hay sang đơn khác đều xóa lựa chọn cũ — không thì đóng đơn A, xem đơn B rồi
  // mở lại A sẽ rơi thẳng vào tab Lãi lỗ của lần trước. Chỉnh state ngay lúc render (cách React khuyên
  // thay cho effect) nên không có khung hình nào vẽ nhầm tab.
  const [seenId, setSeenId] = useState(orderId);
  if (seenId !== orderId) {
    setSeenId(orderId);
    setPicked(null);
  }
  const mine = access.orderPnl && picked && picked.id === orderId ? picked : null;
  return {
    canPnl: access.orderPnl,
    /** Có quyền nhập giá vốn → dòng nhắc "chưa nhập giá vốn" kèm nút mở màn Giá vốn. */
    canEnterCost: access.costPrices,
    tab: mine?.tab ?? ("detail" as OrderDetailTab),
    /** Đã từng mở tab Lãi lỗ của đơn này → giữ nó sống, chuyển qua lại không tải lại. */
    pnlOpened: mine?.pnlOpened ?? false,
    setTab: (tab: OrderDetailTab) => {
      if (!orderId) return;
      setPicked((prev) => ({
        id: orderId,
        tab,
        pnlOpened: tab === "pnl" || (prev?.id === orderId && prev.pnlOpened),
      }));
    },
  };
}

export function OrderDetailTabBar({
  tab,
  onChange,
  className = "",
}: {
  tab: OrderDetailTab;
  onChange: (tab: OrderDetailTab) => void;
  className?: string;
}) {
  return <SegmentedTabs size="lg" options={OPTIONS} value={tab} onChange={onChange} className={className} />;
}

const HIDDEN: ViewStyle = { display: "none" };

/**
 * Thân hai tab. Tab không xem thì ẨN chứ không gỡ: chi tiết đơn giữ nguyên Hành trình vận chuyển đã tải
 * (gỡ ra dựng lại là tốn thêm một lượt gọi sàn), tab Lãi lỗ giữ số đã tải. Tab Lãi lỗ chỉ dựng — và chỉ gọi
 * máy chủ — từ lần đầu người xem chạm vào nó.
 */
export function OrderDetailTabPanes({
  orderId,
  tab,
  pnlOpened,
  onEnterCost,
  children,
}: {
  orderId: string;
  tab: OrderDetailTab;
  pnlOpened: boolean;
  onEnterCost?: () => void;
  /** Nội dung tab "Chi tiết đơn hàng". */
  children: React.ReactNode;
}) {
  return (
    <>
      <View style={tab === "detail" ? undefined : HIDDEN}>{children}</View>
      {pnlOpened ? (
        <View style={tab === "pnl" ? undefined : HIDDEN}>
          <OrderPnlPanel orderId={orderId} onEnterCost={onEnterCost} />
        </View>
      ) : null}
    </>
  );
}
