import React from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Notice } from "@/components/ArrangeSheet";
import { Card } from "@/components/Card";
import { PosReceiptActions } from "@/components/pos/PosReceiptActions";
import { groupVN } from "@/lib/format";
import { dayAndTime, saleCustomerLabel, saleMoneyRows } from "@/lib/pos-sales";
import { TABULAR } from "@/theme/tokens";
import type { PosSale, PosStore } from "@/types/pos";

/**
 * MÀN "ĐÃ LẬP HÓA ĐƠN" ngay sau khi bán xong trên app (lát B1, 03/12/2026): mã hóa đơn, tiền thừa phải trả khách
 * (dòng to nhất — việc người bán làm NGAY lúc này), các dòng tiền đúng như phiếu, hai nút In phiếu / Gửi phiếu của
 * lát A, rồi "Hóa đơn mới". `replayed` = máy chủ nhận ra khóa giỏ này đã lập từ lượt bấm trước (mạng chập chờn) —
 * nói rõ để người bán yên tâm không có hóa đơn thứ hai. Số trên màn luôn là số của hóa đơn ĐÃ LƯU ở máy chủ.
 */
export function PosDoneView({
  sale,
  store,
  replayed,
  differs,
  bottomPad,
  onNew,
  onBackToLobby,
}: {
  sale: PosSale;
  store: PosStore;
  replayed: boolean;
  /** Hóa đơn đã lưu KHÁC giỏ vừa bấm thanh toán (giỏ bị sửa sau lượt bấm bị rớt mạng). */
  differs: boolean;
  bottomPad: number;
  onNew: () => void;
  onBackToLobby: () => void;
}) {
  const rows = saleMoneyRows(sale);
  return (
    <ScrollView className="flex-1" contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: bottomPad }}>
      <View className="items-center pb-3 pt-2">
        <Ionicons name="checkmark-circle" size={56} color="#10b981" />
        <Text className="mt-1 text-lg font-bold text-slate-900 dark:text-slate-50">Đã lập hóa đơn</Text>
        <Text className="text-[13px] font-semibold text-slate-700 dark:text-slate-200" selectable>
          {sale.code}
        </Text>
        <Text className="text-[11px] text-slate-500 dark:text-slate-400" style={TABULAR}>
          {dayAndTime(sale.createdAt)} · {groupVN(sale.totalQuantity)} món
        </Text>
        {sale.customerName ? (
          <Text className="mt-0.5 text-center text-xs text-slate-600 dark:text-slate-300" numberOfLines={2}>
            Khách: {saleCustomerLabel(sale)}
          </Text>
        ) : null}
      </View>

      {differs ? (
        <Notice
          tone="danger"
          text="Hóa đơn này đã được lưu từ lượt bấm TRƯỚC khi bạn sửa giỏ — số tiền và món bên dưới là của lượt đó. Phần sửa sau CHƯA được tính: kiểm lại với khách, thiếu món nào thì lập hóa đơn mới cho món đó."
        />
      ) : replayed ? (
        <Notice tone="info" text="Hóa đơn này đã được lưu từ lượt bấm trước — hệ thống không lập thêm hóa đơn thứ hai." />
      ) : null}

      {sale.changeDue > 0 ? (
        <View className="mb-3 items-center rounded-2xl border border-emerald-200 bg-emerald-50 p-4 dark:border-emerald-500/30 dark:bg-emerald-500/10">
          <Text className="text-xs font-semibold text-emerald-800 dark:text-emerald-200">Tiền thừa trả khách</Text>
          <Text
            className="text-[30px] font-extrabold leading-[38px] text-emerald-700 dark:text-emerald-300"
            style={TABULAR}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.6}
          >
            {groupVN(sale.changeDue)} ₫
          </Text>
        </View>
      ) : null}

      <Card className="mb-3 px-4 py-3">
        {rows.map((m) => (
          <View key={m.label} className="flex-row items-baseline justify-between gap-3 py-1">
            <Text
              className={`min-w-0 flex-1 ${
                m.weight === "total"
                  ? "text-[13px] font-bold text-slate-900 dark:text-slate-50"
                  : m.weight === "bold"
                    ? "text-xs font-bold text-slate-900 dark:text-slate-100"
                    : "text-xs text-slate-600 dark:text-slate-300"
              }`}
            >
              {m.label}
            </Text>
            <Text
              className={
                m.weight === "total"
                  ? "text-base font-bold text-slate-900 dark:text-slate-50"
                  : m.weight === "bold"
                    ? "text-[13px] font-bold text-red-500 dark:text-red-400"
                    : "text-[13px] text-slate-900 dark:text-slate-100"
              }
              style={TABULAR}
            >
              {m.value}
            </Text>
          </View>
        ))}
      </Card>

      <PosReceiptActions sale={sale} store={store} />

      <Pressable
        className="mt-3 flex-row items-center justify-center gap-2 rounded-2xl bg-emerald-600 py-4 active:opacity-85 dark:bg-emerald-500"
        onPress={onNew}
        accessibilityRole="button"
      >
        <Ionicons name="add-circle-outline" size={19} color="#ffffff" />
        <Text className="text-base font-bold text-white">Hóa đơn mới</Text>
      </Pressable>
      <Pressable className="mt-2 items-center py-3 active:opacity-70" onPress={onBackToLobby} accessibilityRole="button">
        <Text className="text-xs font-semibold text-slate-600 dark:text-slate-300">Về danh sách hóa đơn</Text>
      </Pressable>
    </ScrollView>
  );
}
