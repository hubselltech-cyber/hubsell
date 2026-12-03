import React, { useEffect, useState } from "react";
import { Text, View } from "react-native";
import { useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useAuth } from "@/auth/AuthContext";
import { accessOf, bellTabFor } from "@/lib/permissions";
import { NotificationBell } from "@/components/NotificationBell";
import { SegmentedTabs } from "@/components/SegmentedTabs";
import { PosLobbyPage } from "@/screens/PosLobbyPage";
import { StockPage } from "@/screens/StockPage";
import { WarehouseHubPage } from "@/screens/WarehouseHubPage";

type KhoTab = "stock" | "returns" | "pos";

const TAB_LABEL: Record<KhoTab, string> = { stock: "Tồn kho", returns: "Đơn hoàn", pos: "Bán tại quầy" };

/**
 * KHO — một tab ở thanh dưới (anh Trung 04/10), ba tab con:
 *   Tồn kho (chính)  — nhập thêm / xuất bớt từng SKU;
 *   Đơn hoàn         — số đếm, danh sách và nút quét nhận đơn hoàn;
 *   Bán tại quầy     — tổng kết hôm nay + hóa đơn của quầy (03/12/2026, lát A: chỉ xem + gửi phiếu).
 * Dùng chung cho chủ shop và nhân viên: tab con hiện theo quyền, chỉ có
 * một quyền thì không hiện thanh chọn. Tài khoản "Thu ngân" (chỉ quyền quầy) vào thẳng Bán tại quầy.
 */
export function KhoScreen() {
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const params = useLocalSearchParams<{ tab?: string }>();
  // Cùng cửa với backend: /api/products + /api/inventory mở cho "warehouse.products" hoặc "orders".
  const { stock: canStock, returns: canReturns, pos: canPos } = accessOf(user);
  const allowed: Record<KhoTab, boolean> = { stock: canStock, returns: canReturns, pos: canPos };
  // Thứ tự cố định Tồn kho → Đơn hoàn → Bán tại quầy; tab mở đầu = tab đầu tiên người này có.
  const tabs = (["stock", "returns", "pos"] as const).filter((k) => allowed[k]);
  const [picked, setTab] = useState<KhoTab>(tabs[0] ?? "stock");
  // Quyền vừa bị rút khi màn đang mở → rơi về tab đầu tiên còn quyền, không vẽ một trang máy chủ sẽ từ chối.
  const tab = allowed[picked] ? picked : (tabs[0] ?? "stock");
  // Thu ngân chỉ có quầy: không có thanh chọn tab con, nên tiêu đề nói thẳng đây là màn gì.
  const title = tabs.length === 1 && tab === "pos" ? TAB_LABEL.pos : "Kho";

  // Thẻ "đơn hoàn đang xử lý" và ô "Bán tại quầy" ở Tổng quan, thông báo đẩy… nhảy thẳng vào tab con.
  useEffect(() => {
    if (params.tab === "returns" && canReturns) setTab("returns");
    else if (params.tab === "stock" && canStock) setTab("stock");
    else if (params.tab === "pos" && canPos) setTab("pos");
  }, [params.tab, canReturns, canStock, canPos]);

  return (
    <View className="flex-1 bg-slate-50 dark:bg-slate-950" style={{ paddingTop: insets.top + 12 }}>
      <View className="px-4 pb-3">
        {/* Chuông khi người này không có Trang chủ lẫn Đơn hàng (nhân viên chỉ quyền kho, 23/11/2026). */}
        {bellTabFor(user) === "warehouse" ? (
          <View className="mb-1 flex-row items-center justify-between">
            <Text className="text-xl font-bold text-slate-900 dark:text-slate-100">{title}</Text>
            <NotificationBell />
          </View>
        ) : (
          <Text className="mb-2.5 text-xl font-bold text-slate-900 dark:text-slate-100">{title}</Text>
        )}
        {tabs.length > 1 ? (
          <SegmentedTabs options={tabs.map((key) => ({ key, label: TAB_LABEL[key] }))} value={tab} onChange={setTab} />
        ) : null}
      </View>
      {tab === "stock" ? <StockPage /> : tab === "pos" ? <PosLobbyPage /> : <WarehouseHubPage />}
    </View>
  );
}
