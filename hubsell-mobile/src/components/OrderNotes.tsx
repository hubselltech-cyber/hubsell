import React from "react";
import { Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

/**
 * GHI CHÚ CỦA ĐƠN DO SÀN TRẢ (09/12/2026, docs/CHU-THICH-VAN-DON-KHAO-SAT.md mục 10.12 + 10.15):
 * lời nhắn người mua để lại lúc đặt + ghi chú người bán gõ ở trang quản lý của sàn. Nằm ngay
 * trên cụm sản phẩm trong Chi tiết đơn vì người gói hàng đọc hai thứ này cùng lúc. Hiện ĐỦ chữ
 * (máy chủ đã cắt ở 500 ký tự) — hộp chi tiết cuộn được, không cần rút gọn. Đơn không có ghi chú
 * thì không chiếm chỗ. Lời nhắn người mua tô vàng để không bị lướt qua; ghi chú của shop để xám.
 */
function Note({ label, text, buyer = false }: { label: string; text: string; buyer?: boolean }) {
  return (
    <View
      className={`flex-row gap-2 rounded-xl px-3 py-2 ${
        buyer ? "bg-amber-50 dark:bg-amber-500/15" : "bg-slate-100 dark:bg-slate-800"
      }`}
    >
      <Ionicons
        name={buyer ? "chatbubble-ellipses-outline" : "document-text-outline"}
        size={14}
        color={buyer ? "#b45309" : "#64748b"}
        style={{ marginTop: 2 }}
      />
      <Text
        className={`min-w-0 flex-1 text-[13px] leading-[18px] ${
          buyer ? "text-amber-900 dark:text-amber-200" : "text-slate-700 dark:text-slate-200"
        }`}
        selectable
      >
        <Text className="font-semibold">{label}: </Text>
        {text}
      </Text>
    </View>
  );
}

export function OrderNotes({
  buyerNote,
  sellerNote,
  className = "",
}: {
  buyerNote?: string | null;
  sellerNote?: string | null;
  className?: string;
}) {
  if (!buyerNote && !sellerNote) return null;
  return (
    <View className={`gap-1.5 ${className}`}>
      {buyerNote ? <Note label="Khách nhắn" text={buyerNote} buyer /> : null}
      {sellerNote ? <Note label="Shop ghi" text={sellerNote} /> : null}
    </View>
  );
}
