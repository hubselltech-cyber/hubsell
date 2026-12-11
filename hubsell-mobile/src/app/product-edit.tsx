import React from "react";
import { Redirect, useLocalSearchParams } from "expo-router";
import { RequireAccess } from "@/components/RequireAccess";
import { ProductEditScreen } from "@/screens/ProductEditScreen";

/**
 * Màn SỬA SẢN PHẨM KHO (11/12/2026) — mở bằng bút chì ở hộp mẫu của Kho › Tồn kho, `id` = một SKU bất kỳ của mẫu.
 * Đặt ở Stack gốc để phủ thanh tab (form có bàn phím). Cửa quyền: lá `warehouse.products`, cùng cửa với đường máy
 * chủ PUT /api/products/:id/group.
 */
export default function ProductEditRoute() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  return (
    <RequireAccess allow={(a) => a.productEdit}>
      {id ? <ProductEditScreen productId={id} /> : <Redirect href="/" />}
    </RequireAccess>
  );
}
