import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from "react-native";
import { fitHint } from "@/lib/fit-hint";
import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import { useFocusEffect, useRouter, type Href } from "expo-router";
import { fetchProducts, fetchStockLocations } from "@/api/inventory";
import { ApiError } from "@/api/client";
import type { ProductDto, StockLocationDto } from "@/types/api";
import { groupVN } from "@/lib/format";
import { hapticSelect, hapticTap } from "@/lib/haptics";
import { takeProductEdited } from "@/lib/product-edit";
import { takeProductAdded } from "@/lib/product-new";
import { accessOf } from "@/lib/permissions";
import {
  buildGroups,
  heldShown,
  isOut,
  linkState,
  replaceGroupRows,
  sellingPriceText,
  stockShown,
  type StockGroup,
} from "@/lib/stock-view";
import { useAuth } from "@/auth/AuthContext";
import { ActionButton } from "@/components/ActionButton";
import { PickChip } from "@/components/FilterChips";
import { StockSheet, type StockSheetResult } from "@/components/stock/StockSheet";
import { useSelectView } from "@/components/stock/useSelectView";
import { TABULAR } from "@/theme/tokens";

/** Số MẪU mỗi trang (máy chủ phân trang theo mẫu, một mẫu không bị cắt đôi). */
const PAGE_SIZE = 20;
/** Dấu cách không ngắt — giữ một cụm ngắn ("· 3 hết hàng", "89.000 – 129.000 ₫") trên cùng một dòng. */
const NBSP = "\u00a0";

/**
 * TỒN KHO — tab chính của Kho trên mobile (anh Trung 04/10): danh sách MẪU hàng; chạm một mẫu mở hộp mẫu
 * (components/stock/StockSheet) để nhập thêm / xuất bớt theo số lượng và — từ 11/12/2026 — sửa giá bán, giá vốn,
 * điền một lần cho nhiều phân loại. Kiểm kê, chuyển vị trí, cất lên kệ vẫn ở web. Luật đọc một dòng tồn nằm ở
 * lib/stock-view.ts.
 *
 * 05/11/2026 (anh Trung: "giống như cập nhật giá vốn, sản phẩm cha – con"): danh sách là
 * MẪU hàng, bấm vào mở hộp trượt có từng phân loại — trước đây mỗi SKU một thẻ, mẫu 6
 * phân loại là 6 thẻ trùng tên, không thấy màu / size. Máy chủ phân trang theo mẫu
 * (`/api/products?view=grouped`, cùng nguồn với bảng Tổng kho web).
 */
export function StockPage() {
  const router = useRouter();
  const { user } = useAuth();
  // Thêm sản phẩm ngay trên app (04/12/2026, màn /product-new) — chủ shop + nhân viên có lá tạo sản phẩm.
  const access = accessOf(user);
  const canCreate = access.productCreate;
  const [selectView, setSelectView] = useSelectView();
  const openNew = () => {
    hapticTap();
    router.push("/product-new" as Href);
  };
  // Chữ gợi ý ô tìm vừa một dòng ở mọi cỡ màn / cỡ chữ máy (lib/fit-hint.ts).
  const { width: winWidth, fontScale } = useWindowDimensions();
  const searchHint = fitHint(
    ["Tìm tên sản phẩm, mã SKU, phân loại…", "Tìm tên sản phẩm, mã SKU…", "Tìm sản phẩm…"],
    winWidth - 88,
    fontScale
  );
  const [items, setItems] = useState<ProductDto[]>([]);
  const [groupTotals, setGroupTotals] = useState<Record<string, number>>({});
  const [page, setPage] = useState(1);
  const [pageCount, setPageCount] = useState(1);
  const [total, setTotal] = useState(0);
  const [skuTotal, setSkuTotal] = useState(0);
  const [outCount, setOutCount] = useState(0);
  const [search, setSearch] = useState("");
  const [onlyOut, setOnlyOut] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  /** Khóa của mẫu đang mở hộp — hộp đọc mẫu từ danh sách HIỆN TẠI nên số tồn vừa lưu hiện ngay trong hộp. */
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [locations, setLocations] = useState<StockLocationDto[]>([]);
  /** Vị trí chọn ở hộp mẫu GIỮ giữa các lần mở — nhập cả lô vào cùng một kệ không phải chọn lại. */
  const [locationId, setLocationId] = useState("");
  const [toast, setToast] = useState("");
  const queryRef = useRef({ search: "", onlyOut: false });
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Lượt tải mới nhất thắng — gõ tìm nhanh không để kết quả cũ về sau đè lên.
  const loadSeq = useRef(0);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(""), 4000);
  }, []);

  const load = useCallback(async (nextPage: number, append: boolean, asRefresh = false) => {
    const seq = ++loadSeq.current;
    if (append) setLoadingMore(true);
    else if (asRefresh) setRefreshing(true);
    else setLoading(true);
    setError("");
    try {
      const q = queryRef.current;
      const res = await fetchProducts({
        page: nextPage,
        pageSize: PAGE_SIZE,
        search: q.search || undefined,
        grouped: true,
        stock: q.onlyOut ? "out" : undefined,
      });
      if (seq !== loadSeq.current) return;
      setItems((prev) => (append ? [...prev, ...res.items] : res.items));
      setGroupTotals((prev) => (append ? { ...prev, ...(res.groupTotals ?? {}) } : (res.groupTotals ?? {})));
      setPage(res.page);
      setPageCount(res.pageCount);
      setTotal(res.total);
      // Máy chủ cũ chưa có view=grouped trả danh sách phẳng, không có skuTotal → total chính là số SKU.
      setSkuTotal(res.skuTotal ?? res.total);
      setOutCount(res.outOfStockCount ?? 0);
    } catch (err) {
      if (seq !== loadSeq.current) return;
      // Đổi bộ lọc / từ khóa mà tải hỏng: bỏ danh sách cũ, kẻo hàng của bộ lọc trước nằm dưới chip mới.
      if (!append && !asRefresh) setItems([]);
      setError(err instanceof ApiError ? err.message : "Có lỗi xảy ra, kéo xuống thử lại");
    } finally {
      if (seq === loadSeq.current) {
        setLoading(false);
        setLoadingMore(false);
        setRefreshing(false);
      }
    }
  }, []);

  /**
   * Một mẫu vừa được sửa ở màn Sửa sản phẩm (đổi tên, thêm / xóa phân loại): đọc lại mẫu đó bằng tên mới rồi thay
   * các dòng cũ đúng chỗ. `oldIds` = mọi SKU của mẫu trước khi sửa. Đọc hỏng thì tải lại danh sách từ đầu.
   */
  const refreshGroup = useCallback(
    async (name: string, oldIds: ReadonlySet<string>) => {
      try {
        const res = await fetchProducts({ search: name, pageSize: 100 });
        // Tìm theo tên có thể ra cả mẫu khác trùng một phần tên — chỉ lấy mẫu chứa SKU cũ.
        const keys = new Set(res.items.filter((x) => oldIds.has(x.id)).map((x) => x.groupKey ?? x.id));
        const fresh = res.items.filter((x) => keys.has(x.groupKey ?? x.id));
        setItems((prev) => replaceGroupRows(prev, oldIds, fresh));
      } catch {
        void load(1, false);
        return;
      }
      // Dòng đếm "N sản phẩm · M SKU" + chip Hết hàng: đọc lại con số của cả shop.
      fetchProducts({ pageSize: 1, grouped: true })
        .then((r) => {
          setTotal(r.total);
          setSkuTotal(r.skuTotal ?? r.total);
          setOutCount(r.outOfStockCount ?? 0);
        })
        .catch(() => {});
    },
    [load]
  );

  useEffect(() => {
    void load(1, false);
    // Vị trí chứa hàng: shop chưa tạo thì danh sách rỗng → hộp nhập không hiện ô chọn.
    fetchStockLocations()
      .then((r) => setLocations(r.enabled ? r.items : []))
      .catch(() => setLocations([]));
  }, [load]);

  // Quay lại màn (đổi tab dưới, đóng màn Thêm sản phẩm) — chỉ gọi máy chủ trong hai ca:
  //   · vừa lưu một sản phẩm ở màn Thêm sản phẩm: bỏ từ khóa / bộ lọc đang đặt (kẻo món mới bị lọc mất), tải lại
  //     từ đầu và báo một dòng;
  //   · vừa lưu / xóa ở màn Sửa sản phẩm (11/12/2026): đọc lại ĐÚNG mẫu đó, thay tại chỗ (danh sách đang cuộn
  //     không nhảy) và báo một dòng; đang lọc / tìm thì tải lại danh sách theo bộ lọc đang đặt;
  //   · màn đang đứng ở câu LỖI: tải lại. Ca thật (chạy thử 04/12): chủ shop mới ghé Kho lúc chưa có gian (máy chủ
  //     báo "cần kết nối gian hàng"), về Tổng quan chọn "Bán tại cửa hàng" rồi được đưa lại đây — câu lỗi cũ
  //     không được nằm lì.
  // Còn lại quay về màn KHÔNG gọi máy chủ (giữ nết cũ, danh sách đang cuộn không nhảy).
  const errorRef = useRef("");
  useEffect(() => {
    errorRef.current = error;
  }, [error]);
  useFocusEffect(
    useCallback(() => {
      const added = takeProductAdded();
      const edited = added ? null : takeProductEdited();
      if (edited) {
        showToast(edited.message);
        const q = queryRef.current;
        if (q.search || q.onlyOut) void load(1, false);
        else void refreshGroup(edited.name, new Set(edited.oldIds));
        return;
      }
      if (!added && !errorRef.current) return;
      if (added) {
        if (searchTimer.current) clearTimeout(searchTimer.current);
        setSearch("");
        setOnlyOut(false);
        queryRef.current = { search: "", onlyOut: false };
        showToast(`Đã thêm “${added}” vào kho`);
      }
      void load(1, false);
    }, [load, refreshGroup, showToast])
  );

  const onSearch = (text: string) => {
    setSearch(text);
    if (searchTimer.current) clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(() => {
      queryRef.current.search = text.trim();
      void load(1, false);
    }, 450);
  };

  const toggleOnlyOut = () => {
    hapticSelect();
    const next = !onlyOut;
    setOnlyOut(next);
    queryRef.current.onlyOut = next;
    void load(1, false);
  };

  const groups = useMemo(() => buildGroups(items, groupTotals), [items, groupTotals]);

  const editing = useMemo(
    () => (editingKey ? (groups.find((g) => g.key === editingKey) ?? null) : null),
    [groups, editingKey]
  );

  /** Hộp mẫu vừa ghi tồn: hiện ngay số máy chủ trả (hộp còn mở vẫn thấy số mới). */
  const applyStocks = (stocks: Map<string, number>) =>
    setItems((prev) =>
      prev.map((x) => {
        const s = stocks.get(x.id);
        if (s === undefined) return x;
        // Hàng trong kho đổi đúng bằng phần sổ tồn bán vừa đổi (lượt đọc lại khi đóng hộp sẽ lấy số chuẩn).
        const onHand = typeof x.onHand === "number" ? x.onHand + (s - x.quantityInStock) : x.onHand;
        return { ...x, quantityInStock: s, onHand };
      })
    );

  /**
   * Hộp mẫu đóng sau khi có ghi tồn hoặc lưu giá bán: đọc lại các SKU của mẫu để có "Có thể bán" mới (số này còn
   * trừ tồn an toàn, app không tự tính được) và giá bán mới trên thẻ. Đọc lại bằng tên mẫu — một lượt gọi cho cả
   * mẫu, không gọi từng SKU.
   */
  const rereadStock = async (group: StockGroup) => {
    const ids = new Set(group.rows.map((x) => x.id));
    try {
      const res = await fetchProducts({ search: group.name, pageSize: 100 });
      const fresh = new Map(res.items.filter((x) => ids.has(x.id)).map((x) => [x.id, x]));
      if (fresh.size > 0) setItems((prev) => prev.map((x) => fresh.get(x.id) ?? x));
    } catch {
      // Giữ số tồn máy chủ vừa trả; "Có thể bán" đúng lại ở lượt vuốt làm mới kế.
    }
    // Chip "Hết hàng N" đếm cả shop — đọc lại con số, không đụng danh sách đang xem.
    fetchProducts({ pageSize: 1 })
      .then((r) => setOutCount(r.outOfStockCount ?? 0))
      .catch(() => {});
  };

  const closeSheet = (group: StockGroup, result: StockSheetResult) => {
    setEditingKey(null);
    if (result.summary) showToast(result.summary);
    if (result.stockSaved || result.priceSaved) void rereadStock(group);
    if (result.editProductId) {
      router.push({ pathname: "/product-edit", params: { id: result.editProductId } } as unknown as Href);
    }
  };

  const renderGroup = ({ item: g }: { item: StockGroup }) => {
    const multi = g.totalRows > 1;
    const single = multi ? null : g.rows[0];
    const stock = g.rows.reduce((a, p) => a + stockShown(p), 0);
    const sellable = g.rows.reduce((a, p) => a + p.availableToSell, 0);
    const hold = g.rows.reduce((a, p) => a + heldShown(p), 0);
    const outRows = g.rows.filter(isOut).length;
    const lowRows = g.rows.filter((p) => !isOut(p) && p.isLowStock).length;
    const allOut = outRows === g.rows.length;
    const unsynced = g.rows.filter((p) => linkState(p) !== "on").length;
    const allUnlinked = g.rows.every((p) => linkState(p) === "unlinked");
    // Đang lọc / tìm: chỉ một phần phân loại của mẫu nằm trong danh sách.
    const partial = g.rows.length < g.totalRows;
    // Dấu cách không ngắt (NBSP): màn hẹp thì cả cụm "· 3 hết hàng" / cả khoảng giá xuống dòng cùng nhau.
    const price = sellingPriceText(g.rows)?.replace(/ /g, NBSP) ?? null;
    const stockNotes = (
      <>
        {outRows > 0 ? (
          <Text className="font-medium text-red-500 dark:text-red-400">
            {` ·${NBSP}${outRows}${NBSP}hết${NBSP}hàng`}
          </Text>
        ) : null}
        {lowRows > 0 ? (
          <Text className="font-medium text-amber-600 dark:text-amber-400">
            {` ·${NBSP}${lowRows}${NBSP}sắp${NBSP}hết`}
          </Text>
        ) : null}
      </>
    );
    return (
      <Pressable
        className="mb-2 flex-row items-center gap-3 rounded-2xl border border-slate-900/5 bg-white p-3 active:opacity-75 dark:border-white/5 dark:bg-slate-900"
        style={{ elevation: 1 }}
        onPress={() => {
          hapticTap();
          setEditingKey(g.key);
        }}
      >
        <View className="h-12 w-12 items-center justify-center overflow-hidden rounded-xl bg-slate-100 dark:bg-slate-800">
          {g.imageUrl ? (
            <Image source={{ uri: g.imageUrl }} style={{ width: 48, height: 48 }} contentFit="cover" />
          ) : (
            <Ionicons name="cube-outline" size={20} color="#94a3b8" />
          )}
        </View>
        <View className="min-w-0 flex-1">
          {/* Tên cắt 2 dòng (đủ nhận mẫu; hộp nhập / xuất hiện đủ tên) */}
          <Text
            className="text-[13px] font-semibold leading-[18px] text-slate-900 dark:text-slate-100"
            numberOfLines={2}
          >
            {g.name}
          </Text>
          {single ? (
            <Text className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400" numberOfLines={1}>
              {single.variantName ? `${single.variantName} · ` : ""}
              {single.skuCode}
            </Text>
          ) : null}
          {/* Giá bán của sản phẩm kho thay chỗ dòng "N phân loại" (11/12/2026); số phân loại vẫn ở đầu hộp mẫu.
              Chưa đặt giá thì mẫu nhiều phân loại hiện số phân loại như trước — không in "0 ₫". */}
          {price ? (
            <Text className="mt-0.5 text-xs text-slate-500 dark:text-slate-400" style={TABULAR}>
              <Text className="font-medium text-emerald-600 dark:text-emerald-400">{price}</Text>
              {partial ? ` ·${NBSP}${g.rows.length}/${g.totalRows}${NBSP}phân${NBSP}loại` : ""}
              {single ? null : stockNotes}
            </Text>
          ) : single ? null : (
            <Text className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400" style={TABULAR}>
              {partial ? `${g.rows.length}/${g.totalRows}` : g.totalRows} phân loại
              {stockNotes}
            </Text>
          )}
          <Text className="mt-0.5 text-[11px] text-slate-400 dark:text-slate-500" style={TABULAR}>
            Có thể bán {groupVN(sellable)}
            {hold > 0 ? ` · đang giữ ${groupVN(hold)}` : ""}
          </Text>
          {unsynced > 0 ? (
            <Text className="mt-0.5 text-[11px] font-medium text-amber-600 dark:text-amber-400">
              {single
                ? linkState(single) === "unlinked"
                  ? "Chưa liên kết gian hàng"
                  : "Chưa bật đồng bộ tồn lên sàn"
                : allUnlinked
                  ? "Chưa liên kết gian hàng"
                  : `${unsynced}/${g.rows.length} phân loại chưa đẩy tồn lên sàn`}
            </Text>
          ) : null}
        </View>
        <View className="items-end">
          <Text className="text-[10px] text-slate-400 dark:text-slate-500">
            {single ? "Tồn kho" : "Tổng tồn"}
          </Text>
          <Text
            className={`text-xl font-bold ${
              allOut
                ? "text-red-500 dark:text-red-400"
                : single && single.isLowStock
                  ? "text-amber-600 dark:text-amber-400"
                  : "text-slate-900 dark:text-slate-100"
            }`}
            style={TABULAR}
          >
            {groupVN(stock)}
          </Text>
          {allOut ? (
            <Text className="text-[10px] font-semibold text-red-500 dark:text-red-400">
              {stock > 0 ? `Hết hàng · giữ ${groupVN(hold)}` : "Hết hàng"}
            </Text>
          ) : single && single.isLowStock ? (
            <Text className="text-[10px] font-semibold text-amber-600 dark:text-amber-400">Sắp hết</Text>
          ) : null}
        </View>
      </Pressable>
    );
  };

  return (
    <View className="flex-1">
      <View className="px-4 pb-2">
        <View className="flex-row items-center rounded-xl border border-slate-200 bg-white px-3 dark:border-slate-700 dark:bg-slate-900">
          <Ionicons name="search-outline" size={16} color="#94a3b8" />
          <TextInput
            className="flex-1 px-2 py-2.5 text-sm text-slate-900 dark:text-slate-100"
            style={{ minWidth: 0 }}
            placeholder={searchHint}
            placeholderTextColor="#94a3b8"
            value={search}
            onChangeText={onSearch}
            autoCapitalize="none"
            autoCorrect={false}
          />
          {search ? (
            <Pressable onPress={() => onSearch("")} hitSlop={8}>
              <Ionicons name="close-circle" size={16} color="#cbd5e1" />
            </Pressable>
          ) : null}
        </View>
        <View className="mt-2 flex-row items-center justify-between gap-2">
          <Text className="flex-1 text-[11px] text-slate-400 dark:text-slate-500" style={TABULAR} numberOfLines={1}>
            {/* Web ghi "N sản phẩm · M SKU" — app nay cũng đếm theo mẫu nên dùng đúng câu đó. */}
            {loading ? " " : `${groupVN(total)} sản phẩm · ${groupVN(skuTotal)} SKU`}
          </Text>
          {/* Chip chỉ hiện khi shop có SKU hết hàng (ẩn bằng vắng mặt, như web) hoặc đang bật. */}
          {outCount > 0 || onlyOut ? (
            <PickChip label="Hết hàng" count={outCount} active={onlyOut} onPress={toggleOnlyOut} />
          ) : null}
          {/* Kho đã có hàng: nút thêm nằm cạnh dòng đếm. Kho trống thì nút to nằm ngay trong ô trống bên dưới.
              Chữ nút chỉ "Thêm": màn 320 px có cả chip Hết hàng thì "Thêm sản phẩm" ép dòng đếm còn "2 sản phẩm…". */}
          {canCreate && !loading && total > 0 ? (
            <Pressable
              className="flex-row items-center gap-1 rounded-full border border-emerald-600 px-2.5 py-1 active:opacity-70 dark:border-emerald-500"
              onPress={openNew}
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel="Thêm sản phẩm"
            >
              <Ionicons name="add" size={14} color="#059669" />
              <Text className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">Thêm</Text>
            </Pressable>
          ) : null}
        </View>
      </View>

      {loading ? (
        <View className="items-center py-16">
          <ActivityIndicator size="large" color="#64748b" />
        </View>
      ) : (
        <FlatList
          data={groups}
          keyExtractor={(g) => g.key}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ flexGrow: 1, paddingHorizontal: 16, paddingBottom: 32 }}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={() => load(1, false, true)} />
          }
          onEndReachedThreshold={0.4}
          onEndReached={() => {
            if (!loadingMore && !error && page < pageCount) void load(page + 1, true);
          }}
          ListEmptyComponent={
            error || search.trim() || onlyOut ? (
              <Text
                className={`py-10 text-center text-sm ${
                  error ? "text-red-500 dark:text-red-400" : "text-slate-400 dark:text-slate-500"
                }`}
              >
                {error ||
                  (search.trim()
                    ? "Không tìm thấy sản phẩm nào khớp từ khóa"
                    : "Không có SKU nào hết hàng")}
              </Text>
            ) : canCreate ? (
              // Kho trống + người này thêm được sản phẩm: mời thêm món đầu tiên ngay trên app (04/12/2026).
              <View className="mt-6 items-center rounded-2xl border border-slate-200 bg-white px-5 py-6 dark:border-slate-700 dark:bg-slate-900">
                <View className="h-14 w-14 items-center justify-center rounded-2xl bg-emerald-100 dark:bg-emerald-500/15">
                  <Ionicons name="cube-outline" size={28} color="#059669" />
                </View>
                <Text className="mt-3 text-center text-[15px] font-bold text-slate-900 dark:text-slate-100">
                  Kho chưa có sản phẩm nào
                </Text>
                <Text className="mt-1.5 text-center text-[13px] leading-5 text-slate-600 dark:text-slate-300">
                  Thêm món hàng đầu tiên (tên, mã SKU, giá bán, số lượng) là bán được ở Bán tại quầy và theo dõi
                  được tồn kho.
                </Text>
                <ActionButton
                  className="mt-4 self-stretch"
                  label="Thêm sản phẩm"
                  icon="add-circle-outline"
                  onPress={openNew}
                />
                <Text className="mt-3 text-center text-[11px] leading-4 text-slate-400 dark:text-slate-400">
                  Có sẵn danh sách hàng? Nhập cả loạt bằng Excel, hoặc sao chép sản phẩm từ sàn, trên máy tính ở
                  Quản lý kho → Tổng kho.
                </Text>
              </View>
            ) : (
              // Người không có quyền tạo sản phẩm: chỉ thông báo, tạo sản phẩm kho làm trên web.
              <View className="mt-6 items-center rounded-2xl border border-amber-200 bg-amber-50 px-5 py-6 dark:border-amber-500/30 dark:bg-amber-500/10">
                <Ionicons name="cube-outline" size={28} color="#d97706" />
                <Text className="mt-2 text-center text-[15px] font-bold text-slate-900 dark:text-slate-100">
                  Kho chưa có sản phẩm nào
                </Text>
                <Text className="mt-1.5 text-center text-[13px] leading-5 text-slate-600 dark:text-slate-300">
                  Mở Hubsell trên máy tính, vào Quản lý kho → Tổng kho để tạo sản phẩm kho (tạo
                  mới hoặc sao chép từ sàn). Xong bước đó, sản phẩm sẽ hiện ở đây để nhập / xuất.
                </Text>
              </View>
            )
          }
          ListFooterComponent={
            loadingMore ? <ActivityIndicator className="py-4" color="#64748b" /> : null
          }
          renderItem={renderGroup}
        />
      )}

      {toast ? (
        <View className="absolute inset-x-4 top-2 rounded-xl bg-slate-900 px-4 py-3 dark:bg-slate-100">
          <Text className="text-center text-xs font-medium text-white dark:text-slate-900">{toast}</Text>
        </View>
      ) : null}

      {/* key theo mẫu: mỗi lần mở là một hộp mới tinh (bản nháp, tab, lựa chọn) — không phải tự dọn trạng thái. */}
      {editing ? (
        <StockSheet
          key={editing.key}
          group={editing}
          locations={locations}
          locationId={locationId}
          onLocationChange={setLocationId}
          canEdit={access.productEdit}
          canCost={access.productCost}
          selectView={selectView}
          onSelectViewChange={setSelectView}
          onStockSaved={applyStocks}
          onClose={(result) => closeSheet(editing, result)}
        />
      ) : null}
    </View>
  );
}
