import React from "react";
import { RequireAccess } from "@/components/RequireAccess";
import { PosSellScreen } from "@/screens/PosSellScreen";

/**
 * Màn BÁN TẠI QUẦY — lập hóa đơn (lát B1, 03/12/2026), mở từ nút "Bán hàng" ở Kho › Bán tại quầy. Đặt ở Stack gốc
 * để phủ kín thanh tab (màn quét camera và thanh Thanh toán cần trọn đáy màn). Cửa quyền: lá `warehouse.pos`, cùng
 * cửa với /api/pos; việc được làm trong màn (lập hóa đơn) do máy chủ trả ở `can`.
 */
export default function PosSellRoute() {
  return (
    <RequireAccess allow={(a) => a.pos}>
      <PosSellScreen />
    </RequireAccess>
  );
}
