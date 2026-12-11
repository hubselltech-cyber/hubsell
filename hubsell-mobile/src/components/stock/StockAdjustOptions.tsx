import React, { useState } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import type { StockLocationDto } from "@/types/api";
import { hapticSelect } from "@/lib/haptics";
import { STOCK_REASONS, type StockReasonCode } from "@/lib/stock-reason";
import type { StockDirection } from "@/lib/stock-view";
import { PickChip } from "@/components/FilterChips";

/**
 * Phần đi kèm một lượt NHẬP / XUẤT: vị trí chứa hàng (shop có tạo vị trí mới hiện), lý do theo danh sách chuẩn
 * chung với web (lib/stock-reason.ts — máy chủ ghi tên lý do vào nhật ký kho) và ô ghi chú thêm. Chỉ áp cho phần
 * tồn nên chỉ hiện ở tab Tồn kho của hộp mẫu.
 */
export function StockAdjustOptions({
  direction,
  locations,
  locationId,
  onLocationChange,
  reasonCode,
  onReasonCodeChange,
  note,
  onNoteChange,
}: {
  direction: StockDirection;
  locations: StockLocationDto[];
  locationId: string;
  onLocationChange: (id: string) => void;
  reasonCode: StockReasonCode | "";
  onReasonCodeChange: (code: StockReasonCode | "") => void;
  note: string;
  onNoteChange: (text: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const location = locations.find((l) => l.id === locationId);
  return (
    <>
      {locations.length > 0 ? (
        <View className="mt-3">
          <Pressable
            className="flex-row items-center justify-between rounded-xl border border-slate-200 px-3 py-2.5 active:opacity-70 dark:border-slate-700"
            onPress={() => setOpen((o) => !o)}
          >
            <Text className="text-xs font-semibold text-slate-500 dark:text-slate-400">Vị trí</Text>
            <View className="flex-1 flex-row items-center justify-end gap-1 pl-3">
              <Text className="text-[13px] font-medium text-slate-900 dark:text-slate-100" numberOfLines={1}>
                {location ? location.path : "Tự động"}
              </Text>
              <Ionicons name={open ? "chevron-up" : "chevron-down"} size={14} color="#94a3b8" />
            </View>
          </Pressable>
          {open ? (
            <ScrollView
              className="mt-1 rounded-xl border border-slate-200 dark:border-slate-700"
              style={{ maxHeight: 180 }}
              nestedScrollEnabled
              keyboardShouldPersistTaps="handled"
            >
              {[{ id: "", path: "Tự động", sellable: true }, ...locations].map((l) => (
                <Pressable
                  key={l.id || "auto"}
                  className="flex-row items-center justify-between px-3 py-2.5 active:bg-slate-100 dark:active:bg-slate-800"
                  onPress={() => {
                    hapticSelect();
                    onLocationChange(l.id);
                    setOpen(false);
                  }}
                >
                  <Text className="flex-1 text-[13px] text-slate-900 dark:text-slate-100" numberOfLines={1}>
                    {l.path}
                    {l.sellable ? "" : " · không bán"}
                  </Text>
                  {l.id === (location?.id ?? "") ? <Ionicons name="checkmark" size={16} color="#10b981" /> : null}
                </Pressable>
              ))}
            </ScrollView>
          ) : (
            <Text className="mt-1 text-[11px] text-slate-400 dark:text-slate-500">
              {location
                ? location.sellable
                  ? ""
                  : "Vị trí không bán: hàng vào kho chờ kiểm, tồn bán giữ nguyên."
                : direction === "IMPORT"
                  ? "Tự động: nhập vào vị trí mặc định của kho."
                  : "Tự động: trừ theo thứ tự ưu tiên vị trí đã đặt trên web."}
            </Text>
          )}
        </View>
      ) : null}

      <Text className="mb-1.5 mt-3 text-xs font-semibold text-slate-500 dark:text-slate-400">
        Lý do (ghi vào nhật ký kho)
      </Text>
      <View className="mb-2 flex-row flex-wrap gap-1.5">
        {STOCK_REASONS[direction].map((r) => (
          <PickChip
            key={r.code}
            label={r.label}
            active={reasonCode === r.code}
            onPress={() => onReasonCodeChange(reasonCode === r.code ? "" : r.code)}
          />
        ))}
      </View>
      <TextInput
        className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
        placeholder="Ghi chú thêm — tùy chọn"
        placeholderTextColor="#94a3b8"
        value={note}
        onChangeText={onNoteChange}
      />
    </>
  );
}
