import React, { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, Text, TextInput, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { ApiError } from "@/api/client";
import { createPosCustomer, searchPosCustomers } from "@/api/pos";
import { Notice } from "@/components/ArrangeSheet";
import { Card } from "@/components/Card";
import { hapticSelect, hapticTap } from "@/lib/haptics";
import type { PosCartCustomer } from "@/lib/pos-cart";
import { customerFailureOf, customerSubLabel } from "@/lib/pos-sell";
import type { PosCustomer } from "@/types/pos";

const SEARCH_DELAY_MS = 300;
const NAME_MAX = 120;
const PHONE_MAX = 15;

/**
 * CHỌN KHÁCH cho hóa đơn quầy trên app (lát B2, 03/12/2026): tìm theo tên / số điện thoại (ô trống = khách vừa
 * giao dịch gần đây, máy chủ trả tối đa 12 dòng), thêm nhanh khách mới, hoặc về "Khách lẻ". Có khách thì hóa đơn
 * mới ghi nợ được. Là một CHỖ ĐỨNG của màn bán (không phải hộp trượt) để ô tìm nằm trên cùng, bàn phím không che.
 *
 * Thu ngân thấy số nợ của từng khách (cần để bán nợ) nhưng không có danh sách công nợ cả shop — đúng luật máy chủ.
 */
export function PosCustomerView({
  selected,
  bottomPad,
  onPick,
  onClear,
}: {
  /** Khách đang gắn vào giỏ; null = khách lẻ. */
  selected: PosCartCustomer | null;
  bottomPad: number;
  onPick: (customer: PosCustomer) => void;
  /** Về khách lẻ. */
  onClear: () => void;
}) {
  const [input, setInput] = useState("");
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState<PosCustomer[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [adding, setAdding] = useState(false);
  const seq = useRef(0);

  useEffect(() => {
    const t = setTimeout(() => setQuery(input.trim()), SEARCH_DELAY_MS);
    return () => clearTimeout(t);
  }, [input]);

  const load = useCallback((q: string) => {
    const mine = ++seq.current;
    return searchPosCustomers(q).then(
      (res) => {
        if (mine !== seq.current) return;
        setRows(res.customers);
        setLoadError("");
      },
      (err: unknown) => {
        if (mine !== seq.current) return;
        setLoadError(
          err instanceof ApiError && err.status !== 0 ? err.message : "Chưa tải được danh sách khách — kiểm tra mạng rồi thử lại"
        );
      }
    );
  }, []);
  useEffect(() => {
    void load(query);
  }, [query, load]);

  if (adding) {
    return (
      <NewCustomerForm
        seed={input.trim()}
        bottomPad={bottomPad}
        onCancel={() => setAdding(false)}
        onPick={onPick}
      />
    );
  }

  const waiting = rows === null && !loadError;
  return (
    <View className="flex-1">
      <View className="px-4 pb-2">
        <View className="flex-row items-center rounded-xl border border-slate-200 bg-white px-3 dark:border-slate-700 dark:bg-slate-900">
          <Ionicons name="search" size={16} color="#94a3b8" />
          <TextInput
            className="flex-1 py-2.5 pl-2 text-sm text-slate-900 dark:text-slate-100"
            style={{ minWidth: 0 }}
            placeholder="Tên hoặc số điện thoại khách"
            placeholderTextColor="#94a3b8"
            value={input}
            onChangeText={setInput}
            autoCorrect={false}
            returnKeyType="search"
            accessibilityLabel="Tìm khách theo tên hoặc số điện thoại"
          />
          {input ? (
            <Pressable onPress={() => setInput("")} hitSlop={10} accessibilityRole="button" accessibilityLabel="Xóa chữ đang tìm">
              <Ionicons name="close-circle" size={16} color="#94a3b8" />
            </Pressable>
          ) : null}
        </View>
      </View>

      <FlatList
        data={rows ?? []}
        keyExtractor={(c) => c.id}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: bottomPad }}
        ListHeaderComponent={
          <View>
            <Pressable
              className="mb-2 flex-row items-center gap-2 rounded-2xl border border-dashed border-emerald-400 px-3 py-3 active:opacity-70 dark:border-emerald-500/60"
              onPress={() => {
                hapticTap();
                setAdding(true);
              }}
              accessibilityRole="button"
            >
              <Ionicons name="person-add-outline" size={18} color="#10b981" />
              <Text className="text-sm font-semibold text-emerald-700 dark:text-emerald-300">Thêm khách mới</Text>
            </Pressable>
            {selected ? (
              <Pressable
                className="mb-2 flex-row items-center gap-3 rounded-2xl bg-slate-100 px-3 py-3 active:opacity-70 dark:bg-slate-800"
                onPress={() => {
                  hapticSelect();
                  onClear();
                }}
                accessibilityRole="button"
                accessibilityLabel="Về khách lẻ, gỡ khách khỏi hóa đơn"
              >
                <Ionicons name="person-outline" size={18} color="#64748b" />
                <View className="min-w-0 flex-1">
                  <Text className="text-sm font-semibold text-slate-800 dark:text-slate-100">Khách lẻ</Text>
                  <Text className="text-[11px] text-slate-500 dark:text-slate-400">
                    Gỡ {selected.name} khỏi hóa đơn — khách lẻ không ghi nợ được
                  </Text>
                </View>
              </Pressable>
            ) : null}
            {loadError ? (
              <Card className="mb-2 items-center p-5">
                <Text className="text-center text-xs text-amber-700 dark:text-amber-300">{loadError}</Text>
                <Pressable
                  className="mt-3 rounded-xl bg-slate-100 px-4 py-2 active:opacity-70 dark:bg-slate-800"
                  onPress={() => void load(query)}
                  accessibilityRole="button"
                >
                  <Text className="text-xs font-semibold text-slate-700 dark:text-slate-200">Tải lại</Text>
                </Pressable>
              </Card>
            ) : null}
            {waiting ? (
              <View className="items-center py-8">
                <ActivityIndicator size="small" color="#64748b" />
              </View>
            ) : null}
            {rows !== null && rows.length > 0 && !query ? (
              <Text className="mb-1 mt-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400">Khách gần đây</Text>
            ) : null}
          </View>
        }
        ListEmptyComponent={
          rows !== null && !loadError ? (
            <Text className="px-2 py-6 text-center text-xs leading-[17px] text-slate-500 dark:text-slate-400">
              {query
                ? `Không thấy khách nào khớp “${query}”. Bấm “Thêm khách mới” để lưu khách này.`
                : "Shop chưa có khách nào. Bấm “Thêm khách mới” để lưu khách đầu tiên."}
            </Text>
          ) : null
        }
        renderItem={({ item }) => {
          const on = selected?.id === item.id;
          return (
            <Pressable
              className={`mb-2 flex-row items-center gap-3 rounded-2xl border px-3 py-3 active:opacity-70 ${
                on
                  ? "border-emerald-400 bg-emerald-50 dark:border-emerald-500/60 dark:bg-emerald-500/10"
                  : "border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900"
              }`}
              onPress={() => {
                hapticSelect();
                onPick(item);
              }}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              accessibilityLabel={`Chọn khách ${item.name}, ${customerSubLabel(item)}`}
            >
              <View className="min-w-0 flex-1">
                <Text className="text-sm font-semibold leading-[19px] text-slate-900 dark:text-slate-100" numberOfLines={2}>
                  {item.name}
                </Text>
                <Text
                  className={`text-[11px] ${
                    item.debtBalance > 0 ? "text-red-500 dark:text-red-400" : "text-slate-500 dark:text-slate-400"
                  }`}
                  numberOfLines={1}
                >
                  {customerSubLabel(item)}
                </Text>
              </View>
              {on ? <Ionicons name="checkmark-circle" size={20} color="#10b981" /> : null}
            </Pressable>
          );
        }}
      />
    </View>
  );
}

/** Thêm nhanh một khách: tên bắt buộc, số điện thoại tùy chọn. Chữ đang gõ ở ô tìm được điền sẵn vào đúng ô. */
function NewCustomerForm({
  seed,
  bottomPad,
  onCancel,
  onPick,
}: {
  seed: string;
  bottomPad: number;
  onCancel: () => void;
  onPick: (customer: PosCustomer) => void;
}) {
  const seedIsPhone = /^[\d\s.+()-]{3,}$/.test(seed);
  const [name, setName] = useState(seedIsPhone ? "" : seed.slice(0, NAME_MAX));
  const [phone, setPhone] = useState(seedIsPhone ? seed.replace(/[^\d+]/g, "").slice(0, PHONE_MAX) : "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [existing, setExisting] = useState<PosCustomer | null>(null);

  const save = async () => {
    const cleanName = name.trim().replace(/\s+/g, " ");
    if (saving) return;
    if (!cleanName) {
      setError("Nhập tên khách hàng.");
      return;
    }
    setSaving(true);
    setError("");
    setExisting(null);
    try {
      const res = await createPosCustomer({ name: cleanName, phone: phone.trim() ? phone.trim() : null });
      hapticSelect();
      onPick(res.customer);
    } catch (err) {
      const failure =
        err instanceof ApiError ? customerFailureOf(err.status, err.body, err.message) : customerFailureOf(0, null, "");
      setError(failure.text);
      if (failure.kind === "PHONE_EXISTS") setExisting(failure.existing);
    } finally {
      setSaving(false);
    }
  };

  return (
    <View className="flex-1 px-4" style={{ paddingBottom: bottomPad }}>
      <Card className="p-4">
        <Text className="mb-1 text-xs font-semibold text-slate-600 dark:text-slate-300">Tên khách</Text>
        <TextInput
          className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
          placeholder="Ví dụ: Chị Lan tạp hóa"
          placeholderTextColor="#94a3b8"
          value={name}
          onChangeText={(v) => setName(v.slice(0, NAME_MAX))}
          autoFocus={!seedIsPhone}
          returnKeyType="next"
          accessibilityLabel="Tên khách"
        />
        <Text className="mb-1 mt-3 text-xs font-semibold text-slate-600 dark:text-slate-300">Số điện thoại (không bắt buộc)</Text>
        <TextInput
          className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
          placeholder="09…"
          placeholderTextColor="#94a3b8"
          keyboardType="phone-pad"
          value={phone}
          onChangeText={(v) => setPhone(v.replace(/[^\d+\s.-]/g, "").slice(0, PHONE_MAX))}
          returnKeyType="done"
          accessibilityLabel="Số điện thoại khách"
        />
        {error ? (
          <View className="mt-3">
            <Notice tone="danger" text={error} />
          </View>
        ) : null}
        {existing ? (
          <Pressable
            className="mt-1 flex-row items-center gap-3 rounded-2xl border border-emerald-400 bg-emerald-50 px-3 py-3 active:opacity-70 dark:border-emerald-500/60 dark:bg-emerald-500/10"
            onPress={() => {
              hapticSelect();
              onPick(existing);
            }}
            accessibilityRole="button"
          >
            <View className="min-w-0 flex-1">
              <Text className="text-[11px] text-emerald-800 dark:text-emerald-200">Chọn khách đã có số này</Text>
              <Text className="text-sm font-semibold text-slate-900 dark:text-slate-100" numberOfLines={2}>
                {existing.name}
              </Text>
              <Text className="text-[11px] text-slate-500 dark:text-slate-400" numberOfLines={1}>
                {customerSubLabel(existing)}
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={17} color="#10b981" />
          </Pressable>
        ) : null}
        <View className="mt-4 flex-row gap-2">
          <Pressable
            className="flex-1 items-center rounded-xl bg-slate-100 py-3 active:opacity-70 dark:bg-slate-800"
            onPress={onCancel}
            disabled={saving}
            accessibilityRole="button"
          >
            <Text className="text-sm font-bold text-slate-600 dark:text-slate-300">Quay lại</Text>
          </Pressable>
          <Pressable
            className={`flex-row items-center justify-center gap-2 rounded-xl bg-emerald-500 py-3 active:opacity-80 ${
              saving ? "opacity-50" : ""
            }`}
            style={{ flex: 1.5 }}
            onPress={() => void save()}
            disabled={saving}
            accessibilityRole="button"
            accessibilityState={{ disabled: saving, busy: saving }}
          >
            {saving ? <ActivityIndicator size="small" color="#ffffff" /> : null}
            <Text className="text-sm font-bold text-white">{saving ? "Đang lưu…" : "Lưu và chọn"}</Text>
          </Pressable>
        </View>
      </Card>
    </View>
  );
}
