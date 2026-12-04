import React, { useRef, useState } from "react";
import { KeyboardAvoidingView, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter, type Href } from "expo-router";
import * as Haptics from "expo-haptics";
import { ApiError } from "@/api/client";
import { createWarehouseProduct } from "@/api/inventory";
import { useAuth } from "@/auth/AuthContext";
import { ActionButton } from "@/components/ActionButton";
import { Notice } from "@/components/ArrangeSheet";
import { Card } from "@/components/Card";
import { groupVN } from "@/lib/format";
import { hapticTap } from "@/lib/haptics";
import { accessOf, hasPermission } from "@/lib/permissions";
import {
  EMPTY_PRODUCT_DRAFT,
  PRODUCT_MONEY_DIGITS,
  PRODUCT_STOCK_DIGITS,
  PRODUCT_TITLE_MAX,
  buildProductPayload,
  cleanSku,
  digitsOnly,
  markProductAdded,
  validateProduct,
  type ProductDraft,
  type ProductErrors,
} from "@/lib/product-new";
import { useKeyboardScroll } from "@/lib/useKeyboardScroll";
import { TABULAR } from "@/theme/tokens";

const LABEL = "mb-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300";
const INPUT =
  "rounded-xl border bg-slate-50 px-3.5 py-3 text-[15px] text-slate-900 dark:bg-slate-950 dark:text-slate-100";
const BORDER_OK = "border-slate-200 dark:border-slate-700";
const BORDER_BAD = "border-red-400 dark:border-red-500/70";
const HINT = "mt-1 text-[11px] leading-4 text-slate-400 dark:text-slate-400";
const ERROR = "mt-1 text-[11px] font-medium leading-4 text-red-600 dark:text-red-400";

/**
 * THÊM SẢN PHẨM (04/12/2026, lát 2 app của màn chọn "Bán trên sàn / Bán tại cửa hàng" — docs/
 * BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 42). Chủ cửa hàng chọn "Bán tại cửa hàng" trên điện thoại phải thêm được
 * món hàng đầu tiên ngay trên app — trước đó Kho › Tồn kho chỉ bảo "mở máy tính".
 *
 * Bản GỌN của form "Thêm sản phẩm" trên web: tên, mã SKU, giá bán, số lượng tồn, giá vốn; MỘT nút "Lưu sản
 * phẩm". Sản phẩm nhiều phân loại, ảnh, nhập Excel làm trên web. Cùng đường máy chủ với web (POST /api/
 * sao-chep-san-pham/warehouse-only) nên cùng luật: mã SKU 6–50 ký tự, không trùng mã đã có trong shop.
 * Luật ô nhập + thân gửi: lib/product-new.ts. Lưu xong đóng màn, Kho › Tồn kho tự tải lại + báo một dòng.
 */
export function ProductNewScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { user } = useAuth();
  // Giá vốn: cùng cửa với máy chủ (canSeeFinancials — chủ shop hoặc có một lá "finance.*"); không có thì ẩn ô.
  const canCost = accessOf(user).owner || hasPermission(user?.permissions ?? [], "finance");
  const { scrollRef, onInputFocus } = useKeyboardScroll();
  const [draft, setDraft] = useState<ProductDraft>(EMPTY_PRODUCT_DRAFT);
  // Lỗi từng ô chỉ hiện SAU lần bấm Lưu đầu tiên — không đỏ cả form khi khách chưa gõ gì.
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState(false);
  // Máy chủ từ chối: lỗi về mã SKU (trùng mã đã có) đặt ngay dưới ô mã, còn lại hiện trên nút Lưu.
  const [serverSkuError, setServerSkuError] = useState("");
  const [serverError, setServerError] = useState("");
  const skuRef = useRef<TextInput>(null);
  const priceRef = useRef<TextInput>(null);
  const stockRef = useRef<TextInput>(null);
  const costRef = useRef<TextInput>(null);

  const errors: ProductErrors = tried ? validateProduct(draft) : {};
  const skuError = errors.sku ?? serverSkuError;
  const set = (patch: Partial<ProductDraft>) => {
    setDraft((d) => ({ ...d, ...patch }));
    setServerError("");
    if (patch.sku !== undefined) setServerSkuError("");
  };

  const leave = () => {
    if (router.canGoBack()) router.back();
    else router.replace("/(admin)/warehouse?tab=stock" as Href);
  };

  const save = async () => {
    if (saving) return;
    hapticTap();
    setTried(true);
    setServerError("");
    setServerSkuError("");
    if (Object.keys(validateProduct(draft)).length > 0) return;
    const payload = buildProductPayload(draft, { allowCost: canCost });
    setSaving(true);
    try {
      await createWarehouseProduct(payload);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      markProductAdded(payload.title);
      leave();
    } catch (err) {
      const text = err instanceof ApiError ? err.message : "Chưa lưu được — kiểm tra mạng rồi bấm lại";
      if (err instanceof ApiError && /^Mã SKU/.test(text)) setServerSkuError(text);
      else setServerError(text);
    } finally {
      setSaving(false);
    }
  };

  return (
    <KeyboardAvoidingView
      className="flex-1 bg-slate-50 dark:bg-slate-950"
      behavior="padding"
      style={{ paddingTop: insets.top + 6 }}
    >
      <View className="mb-1 flex-row items-center gap-1 px-2">
        <Pressable
          className="h-10 w-10 items-center justify-center rounded-full active:opacity-60"
          onPress={leave}
          accessibilityRole="button"
          accessibilityLabel="Quay lại"
        >
          <Ionicons name="chevron-back" size={24} color="#64748b" />
        </Pressable>
        <Text className="flex-1 text-lg font-bold text-slate-900 dark:text-slate-100">Thêm sản phẩm</Text>
      </View>

      <ScrollView
        ref={scrollRef}
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 32 + insets.bottom }}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <Text className="mb-3 px-1 text-[13px] leading-5 text-slate-500 dark:text-slate-400">
          Điền tên, mã SKU và giá bán là lưu được. Sản phẩm vào kho ngay, bán được ở Bán tại quầy.
        </Text>

        <Card className="p-4">
          <Text className={LABEL}>Tên sản phẩm</Text>
          <TextInput
            className={`${INPUT} ${errors.title ? BORDER_BAD : BORDER_OK}`}
            placeholder="Áo thun trắng"
            placeholderTextColor="#94a3b8"
            value={draft.title}
            onChangeText={(t) => set({ title: t.slice(0, PRODUCT_TITLE_MAX) })}
            onFocus={onInputFocus}
            autoCapitalize="sentences"
            returnKeyType="next"
            onSubmitEditing={() => skuRef.current?.focus()}
            submitBehavior="submit"
            accessibilityLabel="Tên sản phẩm"
          />
          {errors.title ? <Text className={ERROR}>{errors.title}</Text> : null}

          <Text className={`mt-4 ${LABEL}`}>Mã SKU</Text>
          <TextInput
            ref={skuRef}
            className={`${INPUT} ${skuError ? BORDER_BAD : BORDER_OK}`}
            style={TABULAR}
            placeholder="AO-THUN-01"
            placeholderTextColor="#94a3b8"
            value={draft.sku}
            onChangeText={(t) => set({ sku: cleanSku(t) })}
            onFocus={onInputFocus}
            autoCapitalize="characters"
            autoCorrect={false}
            autoComplete="off"
            returnKeyType="next"
            onSubmitEditing={() => priceRef.current?.focus()}
            submitBehavior="submit"
            accessibilityLabel="Mã SKU"
          />
          {skuError ? (
            <Text className={ERROR}>{skuError}</Text>
          ) : (
            <Text className={HINT}>
              Mã riêng của món hàng để tìm và quét khi bán. 6–50 ký tự: chữ không dấu, số, gạch ngang.
            </Text>
          )}

          <Text className={`mt-4 ${LABEL}`}>Giá bán (₫)</Text>
          <TextInput
            ref={priceRef}
            className={`${INPUT} ${errors.price ? BORDER_BAD : BORDER_OK}`}
            style={TABULAR}
            placeholder="120.000"
            placeholderTextColor="#94a3b8"
            keyboardType="number-pad"
            value={draft.price ? groupVN(Number(draft.price)) : ""}
            onChangeText={(t) => set({ price: digitsOnly(t, PRODUCT_MONEY_DIGITS) })}
            onFocus={onInputFocus}
            accessibilityLabel="Giá bán"
          />
          {errors.price ? <Text className={ERROR}>{errors.price}</Text> : null}

          <Text className={`mt-4 ${LABEL}`}>Số lượng tồn</Text>
          <TextInput
            ref={stockRef}
            className={`${INPUT} ${BORDER_OK}`}
            style={TABULAR}
            placeholder="0"
            placeholderTextColor="#94a3b8"
            keyboardType="number-pad"
            value={draft.stock ? groupVN(Number(draft.stock)) : ""}
            onChangeText={(t) => set({ stock: digitsOnly(t, PRODUCT_STOCK_DIGITS) })}
            onFocus={onInputFocus}
            accessibilityLabel="Số lượng tồn"
          />
          <Text className={HINT}>Số hàng đang có trong kho. Để trống là 0, nhập thêm sau ở Tồn kho.</Text>

          {canCost ? (
            <>
              <Text className={`mt-4 ${LABEL}`}>Giá vốn (₫)</Text>
              <TextInput
                ref={costRef}
                className={`${INPUT} ${BORDER_OK}`}
                style={TABULAR}
                placeholder="70.000"
                placeholderTextColor="#94a3b8"
                keyboardType="number-pad"
                value={draft.cost ? groupVN(Number(draft.cost)) : ""}
                onChangeText={(t) => set({ cost: digitsOnly(t, PRODUCT_MONEY_DIGITS) })}
                onFocus={onInputFocus}
                accessibilityLabel="Giá vốn"
              />
              <Text className={HINT}>Để tính lãi từng hóa đơn. Chưa biết thì để trống, nhập sau ở Giá vốn.</Text>
            </>
          ) : null}
        </Card>

        <View className="mt-4">
          {serverError ? <Notice tone="danger" text={serverError} /> : null}
          <ActionButton
            label="Lưu sản phẩm"
            icon="checkmark-circle-outline"
            onPress={() => void save()}
            loading={saving}
          />
        </View>

        <Text className="mt-4 px-1 text-center text-[11px] leading-4 text-slate-400 dark:text-slate-400">
          Sản phẩm nhiều phân loại (màu, cỡ), ảnh sản phẩm và nhập hàng loạt bằng Excel làm trên máy tính, mục Quản
          lý kho → Tổng kho.
        </Text>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
