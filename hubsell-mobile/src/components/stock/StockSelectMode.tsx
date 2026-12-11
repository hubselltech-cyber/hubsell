import React from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { groupVN } from "@/lib/format";
import { QUICK_FIELD_LABEL, type QuickField, type QuickFill } from "@/lib/product-quick-edit";
import { SELECT_GRID_GAP, type StockDirection } from "@/lib/stock-view";
import { SheetButton } from "@/components/Sheet";
import { hapticSelect } from "@/lib/haptics";
import { TABULAR } from "@/theme/tokens";
import type { SelectView } from "./useSelectView";

/** Ô tròn chọn — tích xanh khi đang chọn. */
export function SelectMark({ on }: { on: boolean }) {
  return (
    <View
      className={`h-[22px] w-[22px] items-center justify-center rounded-full border ${
        on ? "border-emerald-600 bg-emerald-600 dark:border-emerald-500 dark:bg-emerald-500" : "border-slate-300 dark:border-slate-600"
      }`}
    >
      {on ? <Ionicons name="checkmark" size={14} color="#fff" /> : null}
    </View>
  );
}

const VIEW_OPTIONS: { key: SelectView; icon: React.ComponentProps<typeof Ionicons>["name"]; label: string }[] = [
  { key: "list", icon: "list", label: "Xem dạng danh sách" },
  { key: "grid", icon: "grid-outline", label: "Xem dạng lưới" },
];

/** Hai nút đổi kiểu xem của chế độ Chọn nhiều: danh sách (đủ ba số) ↔ lưới (gọn, ít vuốt). */
export function SelectViewToggle({ value, onChange }: { value: SelectView; onChange: (view: SelectView) => void }) {
  return (
    <View className="flex-row rounded-full bg-slate-100 p-0.5 dark:bg-slate-800" accessibilityRole="tablist">
      {VIEW_OPTIONS.map((o) => {
        const on = o.key === value;
        return (
          <Pressable
            key={o.key}
            className={`h-8 w-10 items-center justify-center rounded-full ${on ? "bg-white dark:bg-slate-600" : "active:opacity-60"}`}
            onPress={() => {
              if (on) return;
              hapticSelect();
              onChange(o.key);
            }}
            hitSlop={{ top: 6, bottom: 6 }}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            accessibilityLabel={o.label}
          >
            <Ionicons name={o.icon} size={17} color={on ? "#059669" : "#94a3b8"} />
          </Pressable>
        );
      })}
    </View>
  );
}

/** Một số của dòng đang chọn (kiểu danh sách): nhãn nhỏ + số hiện tại; số sắp đổi (đã điền, chưa lưu) tô xanh. */
export interface SelectCell {
  label: string;
  text: string;
  /** Phần đổi viết sau số ("+50", "−5") — chỉ ô Tồn. */
  delta?: string;
  changed: boolean;
}

/**
 * Kiểu DANH SÁCH: một dòng một phân loại, cả dòng là một ô chạm (chạm = chọn / bỏ chọn), hàng dưới tên hiện đủ
 * Tồn · Giá bán · Giá vốn để khách thấy số đang có trước khi điền. Số xếp ba cột đều nhau → thẳng hàng giữa các
 * dòng ở mọi bề ngang (cột cố định bề ngang thì màn 320 px chỉ còn ~58 px cho tên).
 */
export const StockSelectRow = React.memo(function StockSelectRow({
  id,
  label,
  first,
  selected,
  cells,
  onToggle,
}: {
  id: string;
  label: string;
  first: boolean;
  selected: boolean;
  cells: SelectCell[];
  onToggle: (id: string) => void;
}) {
  return (
    <Pressable
      className={`flex-row items-center gap-2.5 rounded-xl px-1.5 py-2 active:opacity-80 ${
        selected ? "bg-emerald-50 dark:bg-emerald-500/10" : first ? "" : "border-t border-slate-100 dark:border-slate-800"
      }`}
      onPress={() => onToggle(id)}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: selected }}
      accessibilityLabel={label}
    >
      <SelectMark on={selected} />
      <View className="min-w-0 flex-1">
        {/* Tên phân loại luôn hiện đủ chữ — dài thì xuống dòng, không cắt. */}
        <Text className="text-[13px] font-semibold text-slate-900 dark:text-slate-100">{label}</Text>
        <View className="mt-0.5 flex-row gap-2">
          {cells.map((c) => (
            <Text key={c.label} className="flex-1 text-[11px] text-slate-400 dark:text-slate-500" style={TABULAR} numberOfLines={1}>
              {c.label}{" "}
              <Text
                className={`font-semibold ${
                  c.changed && !c.delta ? "text-emerald-600 dark:text-emerald-400" : "text-slate-700 dark:text-slate-200"
                }`}
              >
                {c.text}
              </Text>
              {c.delta ? <Text className="font-semibold text-emerald-600 dark:text-emerald-400"> {c.delta}</Text> : null}
            </Text>
          ))}
        </View>
      </View>
    </Pressable>
  );
});

/** Dòng số nhỏ dưới nhãn của ô chọn: "muted" số đang có, "bad" hết hàng, "changed" đã điền (chưa lưu). */
export type SelectNoteTone = "muted" | "bad" | "changed";

const NOTE_TONE: Record<SelectNoteTone, string> = {
  muted: "text-slate-400 dark:text-slate-500",
  bad: "text-red-600 dark:text-red-400",
  changed: "font-semibold text-emerald-600 dark:text-emerald-400",
};

/** Khung lưới: các ô tự xuống hàng, ô cùng hàng cao bằng nhau. Bề ngang từng ô do hộp tính (`selectChipWidth`). */
export function StockSelectGrid({ children }: { children: React.ReactNode }) {
  return (
    <View className="mt-2 flex-row flex-wrap" style={{ gap: SELECT_GRID_GAP }}>
      {children}
    </View>
  );
}

/**
 * Kiểu LƯỚI (11/12/2026, tùy chọn cạnh kiểu danh sách — anh Trung: "không phải bỏ hẳn mà mình thêm tùy chọn dạng
 * lưới"): một phân loại = một Ô CHẠM trong lưới 2–3 cột, cho mẫu nhiều phân loại khỏi vuốt dài mới tích hết.
 * Chạm = chọn / bỏ chọn; ô đang chọn nền xanh + dấu tích ở góc. Dưới nhãn là MỘT dòng số của tab đang mở (tồn /
 * giá bán / giá vốn) — đủ để nhận ra dòng hết hàng hay dòng lệch giá mà ô vẫn thấp.
 * Tên phân loại LUÔN hiện đủ chữ: ô không cắt chữ, tên dài thì xuống dòng (các ô cùng hàng cao bằng nhau) và hộp
 * tự lùi về 2 hoặc 1 cột (`selectGridColumns`).
 */
export const StockSelectChip = React.memo(function StockSelectChip({
  id,
  label,
  note,
  tone,
  selected,
  width,
  onToggle,
}: {
  id: string;
  label: string;
  note: string;
  tone: SelectNoteTone;
  selected: boolean;
  width: number;
  onToggle: (id: string) => void;
}) {
  return (
    <Pressable
      className={`min-h-[46px] justify-center overflow-hidden rounded-xl border py-1.5 pl-2.5 pr-3.5 active:opacity-70 ${
        selected
          ? "border-emerald-500 bg-emerald-50 dark:border-emerald-500/80 dark:bg-emerald-500/15"
          : "border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900"
      }`}
      style={{ width }}
      onPress={() => onToggle(id)}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: selected }}
      accessibilityLabel={`${label}, ${note}`}
    >
      <Text
        className={`text-[13px] font-semibold leading-[17px] ${
          selected ? "text-emerald-900 dark:text-emerald-100" : "text-slate-800 dark:text-slate-100"
        }`}
      >
        {label}
      </Text>
      <Text className={`mt-px text-[11px] leading-[15px] ${NOTE_TONE[tone]}`} style={TABULAR}>
        {note}
      </Text>
      {selected ? (
        <View className="absolute right-0 top-0 h-[17px] w-[17px] items-center justify-center rounded-bl-lg bg-emerald-600 dark:bg-emerald-500">
          <Ionicons name="checkmark" size={12} color="#fff" />
        </View>
      ) : null}
    </Pressable>
  );
});

/**
 * THANH ĐIỀN CHUNG ghim ở chân hộp: mỗi trường một ô, gõ ô nào thì điền ô đó cho các dòng đang chọn, ô để trống
 * thì giữ nguyên. Bấm "Điền" chỉ ghi vào bản nháp — hộp quay về danh sách để soát "cũ → mới" rồi mới Lưu.
 */
export function StockFillBar({
  count,
  fields,
  direction,
  fill,
  error,
  onChange,
  onApply,
}: {
  /** Số phân loại đang chọn. */
  count: number;
  /** Trường nào người này sửa được (theo quyền + mẫu đã tải xong chưa). */
  fields: QuickField[];
  direction: StockDirection;
  fill: QuickFill;
  error: string;
  onChange: (field: QuickField, text: string) => void;
  onApply: () => void;
}) {
  if (count === 0) {
    return (
      <Text className="py-4 text-center text-[13px] text-slate-500 dark:text-slate-400">
        Chạm vào phân loại hoặc tên nhóm để chọn
      </Text>
    );
  }
  const labelOf = (f: QuickField) =>
    f === "stock" ? (direction === "IMPORT" ? "Nhập thêm" : "Xuất bớt") : QUICK_FIELD_LABEL[f];
  return (
    <View>
      <Text className="mb-1.5 text-[11px] text-slate-500 dark:text-slate-400">
        Điền chung cho {count} phân loại{fields.length > 1 ? " · ô để trống thì giữ nguyên" : ""}
      </Text>
      <View className="flex-row gap-2">
        {fields.map((f) => (
          <View key={f} className="min-w-0 flex-1">
            <Text className="mb-1 text-[11px] font-semibold text-slate-600 dark:text-slate-300" numberOfLines={1}>
              {labelOf(f)}
            </Text>
            <TextInput
              className={`h-11 rounded-xl border bg-slate-50 px-1 text-center text-base font-bold text-slate-900 dark:bg-slate-950 dark:text-slate-100 ${
                fill[f] !== "" ? "border-emerald-400 dark:border-emerald-500/70" : "border-slate-300 dark:border-slate-600"
              }`}
              style={[TABULAR, { minWidth: 0, paddingVertical: 0 }]}
              keyboardType="number-pad"
              placeholder="—"
              placeholderTextColor="#94a3b8"
              value={fill[f] === "" ? "" : f === "stock" ? fill[f] : groupVN(Number(fill[f]))}
              onChangeText={(t) => onChange(f, t)}
              accessibilityLabel={`${labelOf(f)} cho ${count} phân loại`}
            />
          </View>
        ))}
      </View>
      {error ? <Text className="mt-2 text-center text-[13px] font-medium text-red-600 dark:text-red-300">{error}</Text> : null}
      <View className="mt-3 flex-row">
        <SheetButton label={`Điền cho ${count} phân loại`} icon="checkmark-done" onPress={onApply} />
      </View>
    </View>
  );
}
