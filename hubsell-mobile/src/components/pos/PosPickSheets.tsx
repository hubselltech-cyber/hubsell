import React, { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { ApiError } from "@/api/client";
import { fetchPosVariants } from "@/api/pos";
import { Notice } from "@/components/ArrangeSheet";
import { PosThumb } from "@/components/pos/PosProductPicker";
import { Sheet, SheetButton } from "@/components/Sheet";
import { groupVN } from "@/lib/format";
import { quantityInCart, type PosCart } from "@/lib/pos-cart";
import { stockLabel } from "@/lib/pos-sell";
import { TABULAR } from "@/theme/tokens";
import type { PosGroup, PosProduct } from "@/types/pos";

/** Một món trong hộp chọn — bấm là +1 vào giỏ, hộp KHÔNG tự đóng (khách lấy mỗi màu một chiếc). */
function ProductRow({ product, inCart, onAdd }: { product: PosProduct; inCart: number; onAdd: () => void }) {
  const stock = stockLabel(product.available);
  const title = product.variantName?.trim() || product.productName;
  return (
    <Pressable
      className="flex-row items-center gap-3 border-b border-slate-100 py-2.5 active:opacity-70 dark:border-slate-800"
      onPress={onAdd}
      accessibilityRole="button"
      accessibilityLabel={`Thêm ${title}, ${groupVN(product.price)} đồng, ${stock.text}`}
    >
      <PosThumb uri={product.imageUrl} size={40} />
      <View className="min-w-0 flex-1">
        <Text className="text-[13px] leading-[18px] text-slate-900 dark:text-slate-100" numberOfLines={2}>
          {title}
        </Text>
        <Text className="text-[11px] text-slate-500 dark:text-slate-400" style={TABULAR} numberOfLines={1}>
          {product.skuCode}
        </Text>
        <Text className="text-[11px]" style={TABULAR} numberOfLines={1}>
          <Text className="font-bold text-slate-900 dark:text-slate-100">{groupVN(product.price)} ₫</Text>
          <Text className={stock.low ? "text-amber-700 dark:text-amber-300" : "text-slate-500 dark:text-slate-400"}>
            {" · "}
            {stock.text}
          </Text>
        </Text>
      </View>
      {inCart > 0 ? (
        <View className="min-w-[30px] items-center rounded-full bg-emerald-500 px-2 py-1">
          <Text className="text-xs font-bold text-white" style={TABULAR}>
            {groupVN(inCart)}
          </Text>
        </View>
      ) : (
        <Ionicons name="add-circle-outline" size={24} color="#10b981" />
      )}
    </Pressable>
  );
}

/**
 * HỘP CHỌN PHÂN LOẠI của một mẫu hàng (lát B1, 03/12/2026). Danh sách tải theo khóa của mẫu; bấm một phân loại là
 * +1 vào giỏ và hộp ở lại, bấm "Xong" để về danh sách.
 */
export function PosVariantSheet({
  group,
  cart,
  onAdd,
  onClose,
}: {
  /** Mẫu đang mở; null = đóng hộp. */
  group: PosGroup | null;
  cart: PosCart;
  onAdd: (product: PosProduct) => void;
  onClose: () => void;
}) {
  // Giữ mẫu vừa mở để hộp còn nội dung trong lúc trượt xuống.
  const [shown, setShown] = useState<PosGroup | null>(group);
  if (group && group !== shown) setShown(group);
  return (
    <Sheet visible={group !== null} title={shown?.name ?? ""} subtitle="Chọn phân loại" onClose={onClose} height="tall">
      {shown ? <VariantBody key={shown.key} group={shown} cart={cart} onAdd={onAdd} onClose={onClose} /> : null}
    </Sheet>
  );
}

function VariantBody({
  group,
  cart,
  onAdd,
  onClose,
}: {
  group: PosGroup;
  cart: PosCart;
  onAdd: (product: PosProduct) => void;
  onClose: () => void;
}) {
  const [data, setData] = useState<{ products: PosProduct[]; truncated: boolean } | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    fetchPosVariants(group.key).then(
      (res) => {
        if (!cancelled) setData(res);
      },
      (err: unknown) => {
        if (cancelled) return;
        setError(
          err instanceof ApiError && err.status !== 0 ? err.message : "Chưa tải được phân loại — kiểm tra mạng rồi thử lại"
        );
      }
    );
    return () => {
      cancelled = true;
    };
  }, [group.key, attempt]);

  return (
    <View className="min-h-0 flex-1">
      {!data ? (
        error ? (
          <View className="flex-1 items-center justify-center py-8">
            <Text className="text-center text-xs text-amber-700 dark:text-amber-300">{error}</Text>
            <Pressable
              className="mt-3 rounded-xl bg-slate-100 px-4 py-2 active:opacity-70 dark:bg-slate-800"
              onPress={() => {
                setError("");
                setAttempt((n) => n + 1);
              }}
              accessibilityRole="button"
            >
              <Text className="text-xs font-semibold text-slate-700 dark:text-slate-200">Tải lại</Text>
            </Pressable>
          </View>
        ) : (
          <View className="flex-1 items-center justify-center py-8">
            <ActivityIndicator size="small" color="#64748b" />
          </View>
        )
      ) : (
        <ScrollView className="min-h-0 flex-1" keyboardShouldPersistTaps="handled">
          {data.products.length === 0 ? (
            <Text className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
              Mẫu này không còn phân loại nào đang bán.
            </Text>
          ) : (
            data.products.map((p) => (
              <ProductRow key={p.id} product={p} inCart={quantityInCart(cart, p.id)} onAdd={() => onAdd(p)} />
            ))
          )}
          {data.truncated ? (
            <View className="mt-2">
              <Notice tone="info" text="Mẫu có rất nhiều phân loại — phần còn lại tìm bằng mã SKU ở ô tìm." />
            </View>
          ) : null}
        </ScrollView>
      )}
      <View className="mt-2 flex-row">
        <SheetButton label="Xong" onPress={onClose} />
      </View>
    </View>
  );
}

/**
 * HỘP CHỌN MÓN khi một mã (quét / gõ) khớp NHIỀU sản phẩm — hai phân loại dùng chung một mã vạch. Chọn một món là
 * vào giỏ và hộp đóng.
 */
export function PosMatchSheet({
  matches,
  code,
  cart,
  onAdd,
  onClose,
}: {
  /** Các món khớp mã; null = đóng hộp. */
  matches: PosProduct[] | null;
  code: string;
  cart: PosCart;
  onAdd: (product: PosProduct) => void;
  onClose: () => void;
}) {
  const [shown, setShown] = useState<PosProduct[] | null>(matches);
  if (matches && matches !== shown) setShown(matches);
  return (
    <Sheet
      visible={matches !== null}
      title="Mã khớp nhiều sản phẩm"
      subtitle={code ? `Mã ${code} — chọn đúng món khách lấy` : undefined}
      onClose={onClose}
    >
      <ScrollView className="min-h-0" keyboardShouldPersistTaps="handled">
        {(shown ?? []).map((p) => (
          <ProductRow
            key={p.id}
            product={{ ...p, variantName: p.variantName?.trim() ? `${p.productName} - ${p.variantName.trim()}` : p.productName }}
            inCart={quantityInCart(cart, p.id)}
            onAdd={() => onAdd(p)}
          />
        ))}
      </ScrollView>
    </Sheet>
  );
}
