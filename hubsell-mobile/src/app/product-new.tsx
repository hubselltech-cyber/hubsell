import React from "react";
import { RequireAccess } from "@/components/RequireAccess";
import { ProductNewScreen } from "@/screens/ProductNewScreen";

/**
 * Màn THÊM SẢN PHẨM vào Tổng kho (04/12/2026, lát 2 app của màn chọn "Bán trên sàn / Bán tại cửa hàng") — mở từ
 * nút "Thêm sản phẩm" ở Kho › Tồn kho, đặt ở Stack gốc để phủ thanh tab (form có bàn phím). Cửa quyền: lá
 * `operations.copy-listing`, cùng cửa với đường máy chủ POST /api/sao-chep-san-pham/warehouse-only.
 */
export default function ProductNewRoute() {
  return (
    <RequireAccess allow={(a) => a.productCreate}>
      <ProductNewScreen />
    </RequireAccess>
  );
}
