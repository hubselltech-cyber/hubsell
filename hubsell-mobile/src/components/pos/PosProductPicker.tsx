import React, { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, Text, TextInput, View } from "react-native";
import { Image } from "expo-image";
import { Ionicons } from "@expo/vector-icons";
import { ApiError } from "@/api/client";
import { fetchPosGroups } from "@/api/pos";
import { quantityInCart, type PosCart } from "@/lib/pos-cart";
import { groupPriceLabel, stockLabel, variantCountLabel } from "@/lib/pos-sell";
import { groupVN } from "@/lib/format";
import { TABULAR } from "@/theme/tokens";
import type { PosGroup } from "@/types/pos";

/** Chờ người bán ngừng gõ rồi mới hỏi máy chủ. */
const SEARCH_DELAY_MS = 300;
/** Trần chữ của ô tìm — đủ một mã vạch dài / một tên hàng. Mức tự chọn. */
const QUERY_MAX = 80;

interface GroupList {
  /** Từ khóa mà các trang này thuộc về; null = chưa tải lượt nào. */
  query: string | null;
  groups: PosGroup[];
  nextOffset: number | null;
  capped: boolean;
}
const EMPTY: GroupList = { query: null, groups: [], nextOffset: null, capped: false };

const errorText = (err: unknown) =>
  err instanceof ApiError && err.status !== 0 ? err.message : "Chưa tải được sản phẩm — kiểm tra mạng rồi thử lại";

/** Ảnh nhỏ của một món; không có ảnh thì ô xám có biểu tượng. */
export function PosThumb({ uri, size = 44 }: { uri: string | null; size?: number }) {
  return uri ? (
    <Image
      source={{ uri }}
      style={{ width: size, height: size, borderRadius: 10, backgroundColor: "#e2e8f0" }}
      contentFit="cover"
      transition={120}
      recyclingKey={uri}
    />
  ) : (
    <View
      className="items-center justify-center rounded-[10px] bg-slate-100 dark:bg-slate-800"
      style={{ width: size, height: size }}
    >
      <Ionicons name="cube-outline" size={size * 0.45} color="#94a3b8" />
    </View>
  );
}

/**
 * CHỌN HÀNG của màn Bán tại quầy trên app (lát B1, 03/12/2026): ô tìm theo tên / mã SKU / mã vạch + nút mở camera
 * quét, bên dưới là danh sách MẪU hàng đang bán (40 mẫu mỗi lượt, kéo xuống tải tiếp). Bấm mẫu một phân loại là vào
 * giỏ ngay; mẫu nhiều phân loại thì người gọi mở hộp chọn phân loại (`onPickGroup`).
 *
 * Gõ xong bấm phím Tìm = tra ĐÚNG mã đó (`onSubmitCode`) — máy quét cầm tay nối Bluetooth "gõ" mã vạch rồi Enter
 * cũng đi lối này, trúng một món thì vào giỏ luôn.
 */
export function PosProductPicker({
  cart,
  onPickGroup,
  onSubmitCode,
  onOpenScan,
  bottomPad,
}: {
  cart: PosCart;
  onPickGroup: (group: PosGroup) => void;
  /** Trả true khi mã đã thêm được một món → ô tìm tự xóa để gõ / quét mã kế. */
  onSubmitCode: (code: string) => Promise<boolean>;
  onOpenScan: () => void;
  /** Đệm đáy của danh sách — chừa chỗ cho thanh giỏ nổi. */
  bottomPad: number;
}) {
  const [input, setInput] = useState("");
  const [query, setQuery] = useState("");
  const [list, setList] = useState<GroupList>(EMPTY);
  const [fail, setFail] = useState<{ query: string; text: string } | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setQuery(input.trim()), SEARCH_DELAY_MS);
    return () => clearTimeout(t);
  }, [input]);

  // Mỗi lượt tải TRANG ĐẦU mang một số thứ tự; kết quả của từ khóa cũ bị bỏ.
  const seq = useRef(0);
  const loadFirst = useCallback((q: string) => {
    const mine = ++seq.current;
    return fetchPosGroups({ q, offset: 0 }).then(
      (res) => {
        if (mine !== seq.current) return;
        setList({ query: q, groups: res.groups, nextOffset: res.nextOffset, capped: res.capped });
        setFail(null);
      },
      (err: unknown) => {
        if (mine !== seq.current) return;
        setFail({ query: q, text: errorText(err) });
      }
    );
  }, []);

  useEffect(() => {
    void loadFirst(query);
  }, [query, loadFirst]);

  const fresh = list.query === query;
  const error = fail?.query === query ? fail.text : "";
  const nextOffset = fresh ? list.nextOffset : null;

  const loadMore = async () => {
    if (nextOffset === null || loadingMore) return;
    const q = query;
    const offset = nextOffset;
    setLoadingMore(true);
    try {
      const res = await fetchPosGroups({ q, offset });
      // Trong lúc chờ, từ khóa đã đổi hoặc danh sách đã tải lại → trang này nối vào sẽ hở khúc, bỏ.
      setList((old) => {
        if (old.query !== q || old.nextOffset !== offset) return old;
        const seen = new Set(old.groups.map((g) => g.key));
        return {
          query: q,
          groups: [...old.groups, ...res.groups.filter((g) => !seen.has(g.key))],
          nextOffset: res.nextOffset,
          capped: res.capped,
        };
      });
    } catch (err) {
      setFail({ query: q, text: errorText(err) });
    } finally {
      setLoadingMore(false);
    }
  };

  const submit = async () => {
    const code = input.trim();
    if (!code || checking) return;
    setChecking(true);
    try {
      if (await onSubmitCode(code)) setInput("");
    } finally {
      setChecking(false);
    }
  };

  return (
    <View className="min-h-0 flex-1">
      <View className="mb-2 flex-row items-center gap-2 px-4">
        <View className="min-w-0 flex-1 flex-row items-center rounded-xl border border-slate-200 bg-white px-3 dark:border-slate-700 dark:bg-slate-900">
          <Ionicons name="search-outline" size={16} color="#94a3b8" />
          <TextInput
            className="flex-1 px-2 py-2.5 text-sm text-slate-900 dark:text-slate-100"
            // minWidth 0: ô nhập trên web có bề rộng tối thiểu riêng, không ép thì đẩy nút quét ra ngoài màn hẹp.
            style={{ minWidth: 0 }}
            placeholder="Tên, mã SKU, mã vạch…"
            placeholderTextColor="#94a3b8"
            value={input}
            onChangeText={(v) => setInput(v.slice(0, QUERY_MAX))}
            onSubmitEditing={() => void submit()}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="search"
            accessibilityLabel="Tìm sản phẩm theo tên, mã SKU hoặc mã vạch"
          />
          {checking ? (
            <ActivityIndicator size="small" color="#94a3b8" />
          ) : input ? (
            <Pressable onPress={() => setInput("")} hitSlop={8} accessibilityRole="button" accessibilityLabel="Xóa từ khóa">
              <Ionicons name="close-circle" size={16} color="#cbd5e1" />
            </Pressable>
          ) : null}
        </View>
        <Pressable
          className="h-11 flex-row items-center gap-1.5 rounded-xl bg-emerald-500 px-3.5 active:opacity-80"
          onPress={onOpenScan}
          accessibilityRole="button"
          accessibilityLabel="Quét mã vạch bằng camera"
        >
          <Ionicons name="barcode-outline" size={19} color="#ffffff" />
          <Text className="text-sm font-bold text-white">Quét</Text>
        </Pressable>
      </View>

      {error && (!fresh || list.groups.length === 0) ? (
        <View className="items-center px-6 py-10">
          <Text className="text-center text-sm text-amber-700 dark:text-amber-300">{error}</Text>
          <Pressable
            className="mt-3 rounded-xl bg-slate-100 px-4 py-2 active:opacity-70 dark:bg-slate-800"
            onPress={() => {
              setFail(null);
              void loadFirst(query);
            }}
            accessibilityRole="button"
          >
            <Text className="text-xs font-semibold text-slate-700 dark:text-slate-200">Tải lại</Text>
          </Pressable>
        </View>
      ) : !fresh && list.groups.length === 0 ? (
        <View className="items-center py-12">
          <ActivityIndicator size="small" color="#64748b" />
        </View>
      ) : (
        <FlatList
          data={list.groups}
          keyExtractor={(g) => g.key}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: bottomPad }}
          style={fresh ? undefined : { opacity: 0.6 }}
          onEndReachedThreshold={0.4}
          onEndReached={() => void loadMore()}
          renderItem={({ item }) => (
            <GroupRow
              group={item}
              inCart={item.product ? quantityInCart(cart, item.product.id) : 0}
              onPress={() => onPickGroup(item)}
            />
          )}
          ListEmptyComponent={
            <View className="items-center px-6 py-10">
              <Ionicons name="search-outline" size={26} color="#94a3b8" />
              <Text className="mt-2 text-center text-sm text-slate-600 dark:text-slate-300">
                {query ? `Không thấy sản phẩm nào khớp “${query}”` : "Chưa có sản phẩm nào đang bán"}
              </Text>
              {query ? (
                <Text className="mt-1 text-center text-xs text-slate-400 dark:text-slate-500">
                  Sản phẩm đang tắt bán ở Tổng kho không hiện ở đây.
                </Text>
              ) : null}
            </View>
          }
          ListFooterComponent={
            list.groups.length === 0 ? null : (
              <View className="items-center py-3">
                {loadingMore ? (
                  <ActivityIndicator size="small" color="#64748b" />
                ) : error ? (
                  <Pressable onPress={() => void loadMore()} hitSlop={8} accessibilityRole="button">
                    <Text className="text-xs font-semibold text-amber-700 dark:text-amber-300">
                      Chưa tải thêm được — bấm để thử lại
                    </Text>
                  </Pressable>
                ) : fresh && list.nextOffset === null && list.capped ? (
                  <Text className="text-center text-[11px] text-slate-400 dark:text-slate-500">
                    Danh sách dài — gõ tên hoặc mã để tìm đúng món.
                  </Text>
                ) : null}
              </View>
            )
          }
        />
      )}
    </View>
  );
}

function GroupRow({ group, inCart, onPress }: { group: PosGroup; inCart: number; onPress: () => void }) {
  const stock = stockLabel(group.available);
  const variants = variantCountLabel(group);
  return (
    <Pressable
      className="mb-2 flex-row items-center gap-3 rounded-2xl border border-slate-900/5 bg-white px-3 py-2.5 active:opacity-70 dark:border-white/5 dark:bg-slate-900"
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${group.name}, ${groupPriceLabel(group)}, ${stock.text}${variants ? `, ${variants}` : ""}`}
    >
      <PosThumb uri={group.imageUrl} />
      <View className="min-w-0 flex-1">
        <Text className="text-[13px] leading-[18px] text-slate-900 dark:text-slate-100" numberOfLines={2}>
          {group.name}
        </Text>
        <Text className="mt-0.5 text-[13px] font-bold text-slate-900 dark:text-slate-100" style={TABULAR} numberOfLines={1}>
          {groupPriceLabel(group)}
        </Text>
        <Text
          className={`text-[11px] ${stock.low ? "text-amber-700 dark:text-amber-300" : "text-slate-500 dark:text-slate-400"}`}
          style={TABULAR}
          numberOfLines={1}
        >
          {stock.text}
          {variants ? ` · ${variants}` : ""}
        </Text>
      </View>
      {inCart > 0 ? (
        <View className="min-w-[30px] items-center rounded-full bg-emerald-500 px-2 py-1">
          <Text className="text-xs font-bold text-white" style={TABULAR}>
            {groupVN(inCart)}
          </Text>
        </View>
      ) : (
        <Ionicons name={variants ? "chevron-forward" : "add-circle-outline"} size={variants ? 18 : 24} color={variants ? "#94a3b8" : "#10b981"} />
      )}
    </Pressable>
  );
}
