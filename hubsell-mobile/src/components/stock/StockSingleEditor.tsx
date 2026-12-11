import React from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import type { ProductDto } from "@/types/api";
import { groupVN } from "@/lib/format";
import type { MoneyField } from "@/lib/product-quick-edit";
import { overExport, overExportText, stockAfter, stockShown, type StockDirection } from "@/lib/stock-view";
import { TABULAR } from "@/theme/tokens";

const STEP_BUTTON =
  "h-14 w-14 items-center justify-center rounded-2xl border border-slate-300 bg-white active:opacity-70 dark:border-slate-600 dark:bg-slate-800";
const BIG_INPUT =
  "h-14 flex-1 rounded-2xl border border-slate-300 bg-slate-50 text-center text-2xl font-bold text-slate-900 dark:border-slate-600 dark:bg-slate-950 dark:text-slate-100";
const PREVIEW_BOX = "mt-3 flex-row flex-wrap items-center justify-center gap-2 rounded-xl px-3 py-2.5";

/** SẢN PHẨM ĐƠN, tab Tồn kho: một ô số to với nút − / + cho tay đeo găng, ô giữa gõ số trực tiếp. */
export function StockSingleQty({
  p,
  direction,
  nonSellable,
  value,
  onChange,
  onStep,
}: {
  p: ProductDto;
  direction: StockDirection;
  nonSellable: boolean;
  value: string;
  onChange: (id: string, text: string) => void;
  onStep: (id: string, delta: number) => void;
}) {
  const qty = Number(value) > 0 ? Number(value) : 0;
  const over = overExport(p, qty, direction, nonSellable);
  const adding = direction === "IMPORT";
  return (
    <>
      <View className="flex-row items-center gap-3">
        <Pressable className={STEP_BUTTON} onPress={() => onStep(p.id, -1)} accessibilityLabel="Giảm số lượng">
          <Ionicons name="remove" size={24} color="#64748b" />
        </Pressable>
        <TextInput
          className={BIG_INPUT}
          // minWidth 0: ô nhập trên web có bề rộng tối thiểu riêng, không ép thì đẩy cả hộp tràn ngang.
          style={[TABULAR, { minWidth: 0 }]}
          keyboardType="number-pad"
          placeholder="Số lượng"
          placeholderTextColor="#94a3b8"
          value={value}
          onChangeText={(t) => onChange(p.id, t)}
          autoFocus
          accessibilityLabel={`Số lượng ${adding ? "nhập" : "xuất"}`}
        />
        <Pressable className={STEP_BUTTON} onPress={() => onStep(p.id, 1)} accessibilityLabel="Tăng số lượng">
          <Ionicons name="add" size={24} color="#64748b" />
        </Pressable>
      </View>

      {/* Xem trước số cũ → số mới */}
      <View className={`${PREVIEW_BOX} ${over ? "bg-red-50 dark:bg-red-500/10" : "bg-slate-100 dark:bg-slate-800"}`}>
        {over ? (
          <Text className="text-center text-[13px] font-medium text-red-600 dark:text-red-300">
            {overExportText(p)}, không xuất được {groupVN(qty)}
          </Text>
        ) : (
          <>
            <Text className="text-xs text-slate-500 dark:text-slate-400">Tồn kho</Text>
            <Text className="text-base font-bold text-slate-500 dark:text-slate-400" style={TABULAR}>
              {groupVN(stockShown(p))}
            </Text>
            <Ionicons name="arrow-forward" size={14} color="#94a3b8" />
            <Text className="text-base font-bold text-slate-900 dark:text-slate-100" style={TABULAR}>
              {qty > 0 ? groupVN(stockAfter(p, qty, direction, nonSellable)) : "—"}
            </Text>
            {qty > 0 ? (
              <Text
                className={`text-xs font-semibold ${adding ? "text-emerald-600 dark:text-emerald-400" : "text-red-500 dark:text-red-400"}`}
                style={TABULAR}
              >
                ({adding ? "+" : "−"}
                {groupVN(qty)})
              </Text>
            ) : null}
          </>
        )}
      </View>
    </>
  );
}

/** SẢN PHẨM ĐƠN, tab Giá bán / Giá vốn: một ô giá to — gõ giá mới, đặt thẳng. */
export function StockSingleMoney({
  id,
  field,
  current,
  value,
  next,
  warn,
  info,
  onChange,
}: {
  id: string;
  field: MoneyField;
  current: number;
  value: string;
  next: number | null;
  warn?: string;
  info?: string;
  onChange: (id: string, text: string) => void;
}) {
  const noun = field === "price" ? "Giá bán" : "Giá vốn";
  return (
    <>
      <View className="flex-row items-center gap-2">
        <TextInput
          className={BIG_INPUT}
          style={[TABULAR, { minWidth: 0 }]}
          keyboardType="number-pad"
          placeholder={current > 0 ? groupVN(current) : `${noun} mới`}
          placeholderTextColor="#94a3b8"
          value={value === "" ? "" : groupVN(Number(value))}
          onChangeText={(t) => onChange(id, t)}
          accessibilityLabel={`${noun} mới`}
        />
        <Text className="text-lg font-bold text-slate-400 dark:text-slate-500">₫</Text>
      </View>
      <View className={`${PREVIEW_BOX} bg-slate-100 dark:bg-slate-800`}>
        <Text className="text-xs text-slate-500 dark:text-slate-400">{noun}</Text>
        <Text className="text-base font-bold text-slate-500 dark:text-slate-400" style={TABULAR}>
          {field === "cost" && !(current > 0) ? "chưa có" : groupVN(current)}
        </Text>
        <Ionicons name="arrow-forward" size={14} color="#94a3b8" />
        <Text className="text-base font-bold text-slate-900 dark:text-slate-100" style={TABULAR}>
          {next !== null ? groupVN(next) : "—"}
        </Text>
      </View>
      {warn ? (
        <Text className="mt-1.5 text-center text-[12px] font-semibold text-amber-600 dark:text-amber-400">{warn}</Text>
      ) : null}
      {info ? <Text className="mt-1 text-center text-[11px] text-slate-500 dark:text-slate-400">{info}</Text> : null}
    </>
  );
}
