import React from "react";
import { Redirect } from "expo-router";
import { useAuth } from "@/auth/AuthContext";
import { hasPermission } from "@/lib/permissions";
import { LabelTemplateScreen } from "@/screens/LabelTemplateScreen";

/**
 * Màn THIẾT LẬP PHIẾU IN (19/11/2026; tên cũ "Tùy chỉnh phiếu in") — Stack gốc, mở từ nút "Phiếu in" trên màn
 * Đơn hàng, hộp Xử lý đơn và hộp In phiếu. Cùng cửa quyền với backend (/api/orders/label-template gác bằng quyền Đơn
 * hàng): nhân viên có quyền Đơn hàng vào XEM được, chỉ chủ shop lưu được (máy chủ chặn).
 */
export default function LabelTemplateRoute() {
  const { status, user } = useAuth();
  if (status === "loading") return null;
  if (status === "signedOut" || !user) return <Redirect href="/login" />;
  const allowed = user.role === "ADMIN" || hasPermission(user.permissions, "orders");
  if (!allowed) return <Redirect href="/no-access" />;
  return <LabelTemplateScreen />;
}
