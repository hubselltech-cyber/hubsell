import React from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import type { ProductDto } from "@/types/api";
import { groupVN } from "@/lib/format";
import type { MoneyField } from "@/lib/product-quick-edit";
import {
  heldShown,
  isOut,
  linkState,
  overExport,
  overExportText,
  stockAfter,
  stockShown,
  type StockDirection,
} from "@/lib/stock-view";
import { TABULAR } from "@/theme/tokens";

const STEP_BUTTON =
  "h-10 w-9 items-center justify-center rounded-xl border border-slate-300 bg-white active:opacity-70 dark:border-slate-600 dark:bg-slate-800";
const INPUT = "h-10 rounded-xl border bg-slate-50 text-center text-base font-bold text-slate-900 dark:bg-slate-950 dark:text-slate-100";
const BORDER = {
  idle: "border-slate-300 dark:border-slate-600",
  changed: "border-emerald-400 dark:border-emerald-500/70",
  bad: "border-red-400 dark:border-red-500/70",
};
const PREVIEW = "mt-1 text-[10px] text-slate-500 dark:text-slate-400";

function RowShell({ first, children }: { first: boolean; children: React.ReactNode }) {
  return (
    <View className={`flex-row items-center gap-3 py-2.5 ${first ? "" : "border-t border-slate-100 dark:border-slate-800"}`}>
      {children}
    </View>
  );
}

function RowTitle({ label, skuCode }: { label: string; skuCode: string }) {
  return (
    <>
      {/* Tên phân loại và mã SKU luôn hiện đủ chữ — dài thì xuống dòng, không cắt. */}
      <Text className="text-[13px] font-semibold text-slate-900 dark:text-slate-100">{label}</Text>
      {label !== skuCode ? (
        <Text className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400" style={TABULAR}>
          {skuCode}
        </Text>
      ) : null}
    </>
  );
}

/**
 * Một dòng phân loại ở tab TỒN KHO: tên + mã + tồn bên trái, ô số lượng − / + bên phải, "số cũ → số mới" bên dưới.
 * Số gõ vào là số lượng NHẬP THÊM / XUẤT BỚT (app không gõ đè tồn — chốt 04/10).
 */
export const StockQtyRow = React.memo(function StockQtyRow({
  p,
  label,
  first,
  direction,
  nonSellable,
  value,
  onChange,
  onStep,
}: {
  p: ProductDto;
  label: string;
  first: boolean;
  direction: StockDirection;
  /** Đang nhập / xuất ở vị trí "không bán" — tồn bán không đổi. */
  nonSellable: boolean;
  /** Chuỗi chữ số đang gõ; rỗng = không đổi. */
  value: string;
  onChange: (id: string, text: string) => void;
  onStep: (id: string, delta: number) => void;
}) {
  const qty = Number(value) > 0 ? Number(value) : 0;
  const over = overExport(p, qty, direction, nonSellable);
  const link = linkState(p);
  return (
    <RowShell first={first}>
      <View className="min-w-0 flex-1">
        <RowTitle label={label} skuCode={p.skuCode} />
        <Text className="mt-0.5 text-[11px] text-slate-400 dark:text-slate-500" style={TABULAR}>
          Tồn{" "}
          <Text
            className={`font-semibold ${isOut(p) ? "text-red-500 dark:text-red-400" : "text-slate-700 dark:text-slate-200"}`}
          >
            {groupVN(stockShown(p))}
          </Text>
          {" · "}bán được {groupVN(p.availableToSell)}
          {heldShown(p) > 0 ? ` · giữ ${groupVN(heldShown(p))}` : ""}
        </Text>
        {link !== "on" ? (
          <Text className="mt-0.5 text-[10px] font-medium text-amber-600 dark:text-amber-400">
            {link === "unlinked" ? "Chưa liên kết gian hàng" : "Chưa bật đồng bộ tồn"}
          </Text>
        ) : null}
      </View>
      <View className="items-end">
        <View className="flex-row items-center gap-1.5">
          <Pressable className={STEP_BUTTON} onPress={() => onStep(p.id, -1)} accessibilityLabel={`Giảm số lượng ${label}`}>
            <Ionicons name="remove" size={18} color="#64748b" />
          </Pressable>
          <TextInput
            className={`w-[58px] ${INPUT} ${over ? BORDER.bad : qty > 0 ? BORDER.changed : BORDER.idle}`}
            // minWidth 0: ô nhập trên web có bề rộng tối thiểu riêng, không ép thì đẩy cả dòng tràn ngang.
            style={[TABULAR, { minWidth: 0, paddingVertical: 0 }]}
            keyboardType="number-pad"
            placeholder="0"
            placeholderTextColor="#94a3b8"
            value={value}
            onChangeText={(t) => onChange(p.id, t)}
            accessibilityLabel={`Số lượng ${direction === "IMPORT" ? "nhập" : "xuất"} ${label}`}
          />
          <Pressable className={STEP_BUTTON} onPress={() => onStep(p.id, 1)} accessibilityLabel={`Tăng số lượng ${label}`}>
            <Ionicons name="add" size={18} color="#64748b" />
          </Pressable>
        </View>
        {over ? (
          <Text className="mt-1 text-[10px] font-semibold text-red-500 dark:text-red-400" style={TABULAR}>
            {overExportText(p)}
          </Text>
        ) : qty > 0 ? (
          <Text className={PREVIEW} style={TABULAR}>
            {groupVN(stockShown(p))} →{" "}
            <Text className="font-bold text-slate-900 dark:text-slate-100">
              {groupVN(stockAfter(p, qty, direction, nonSellable))}
            </Text>
          </Text>
        ) : null}
      </View>
    </RowShell>
  );
});

/**
 * Một dòng phân loại ở tab GIÁ BÁN / GIÁ VỐN: giá đang có bên trái, MỘT ô giá bên phải (gõ giá mới, đặt thẳng),
 * "giá cũ → giá mới" và chú thích bên dưới. Ô trống hoặc gõ lại đúng giá cũ = không đổi.
 */
export const StockMoneyRow = React.memo(function StockMoneyRow({
  id,
  label,
  skuCode,
  first,
  field,
  current,
  value,
  next,
  warn,
  info,
  inputWidth,
  onChange,
}: {
  id: string;
  label: string;
  skuCode: string;
  first: boolean;
  field: MoneyField;
  /** Giá đang có ở máy chủ; null = mẫu chưa có dòng này (vừa tạo ở nơi khác) → không sửa được. */
  current: number | null;
  value: string;
  /** Giá mới nếu khác giá đang có. */
  next: number | null;
  warn?: string;
  info?: string;
  /** Bề ngang ô giá, đã nhân theo cỡ chữ máy. */
  inputWidth: number;
  onChange: (id: string, text: string) => void;
}) {
  const noun = field === "price" ? "Giá bán" : "Giá vốn";
  return (
    <RowShell first={first}>
      <View className="min-w-0 flex-1">
        <RowTitle label={label} skuCode={skuCode} />
        <Text className="mt-0.5 text-[11px] text-slate-400 dark:text-slate-500" style={TABULAR}>
          {current === null ? (
            "Chưa đọc được giá"
          ) : field === "cost" && !(current > 0) ? (
            "Chưa có giá vốn"
          ) : (
            <>
              {field === "price" ? "Đang bán " : "Giá vốn "}
              <Text className="font-semibold text-slate-700 dark:text-slate-200">{groupVN(current)}</Text>
            </>
          )}
        </Text>
      </View>
      <View className="items-end">
        <TextInput
          className={`${INPUT} ${next !== null ? BORDER.changed : BORDER.idle} ${current === null ? "opacity-50" : ""}`}
          style={[TABULAR, { width: inputWidth, minWidth: 0, paddingVertical: 0 }]}
          keyboardType="number-pad"
          editable={current !== null}
          placeholder={current !== null && current > 0 ? groupVN(current) : "0"}
          placeholderTextColor="#94a3b8"
          value={value === "" ? "" : groupVN(Number(value))}
          onChangeText={(t) => onChange(id, t)}
          accessibilityLabel={`${noun} mới ${label}`}
        />
        {next !== null && current !== null ? (
          <Text className={PREVIEW} style={TABULAR}>
            {groupVN(current)} → <Text className="font-bold text-slate-900 dark:text-slate-100">{groupVN(next)}</Text>
          </Text>
        ) : null}
        {warn ? <Text className="mt-0.5 text-[10px] font-semibold text-amber-600 dark:text-amber-400">{warn}</Text> : null}
        {info ? <Text className="mt-0.5 text-[10px] text-slate-500 dark:text-slate-400">{info}</Text> : null}
      </View>
    </RowShell>
  );
});
