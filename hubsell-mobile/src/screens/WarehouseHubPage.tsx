import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter, type Href } from "expo-router";
import { fetchReturns } from "@/api/warehouse";
import { ApiError } from "@/api/client";
import type {
  ChannelName,
  ReturnOrderDto,
  ReturnShippingFilter,
  ReturnsSummaryResponse,
} from "@/types/api";
import { RETURN_STATUS, CHANNEL_LABEL } from "@/lib/labels";
import { RETURN_SHIP_FILTERS, RETURN_SHIP_LABEL } from "@/lib/return-shipping";
import {
  RETURN_BULK_ACTIONS,
  RETURN_BULK_MAX,
  pruneSelection,
  returnBulkStatusOf,
  selectAllIds,
  selectAllState,
  selectableIds,
  selectionTotals,
  toggleSelected,
  type ReturnBulkAction,
} from "@/lib/return-bulk";
import { accessOf } from "@/lib/permissions";
import { useReturnCarrierStatus } from "@/lib/useReturnCarrierStatus";
import { fitHint } from "@/lib/fit-hint";
import { CheckBox } from "@/components/ArrangeSheet";
import { ActiveChip, PickChip } from "@/components/FilterChips";
import { OrderDetailSheet } from "@/components/OrderDetailSheet";
import { ReturnOrderCard } from "@/components/ReturnOrderCard";
import { ReturnsActionSheet, type ReturnsBulkJob } from "@/components/ReturnsActionSheet";
import { ReturnsBulkBar } from "@/components/ReturnsBulkBar";
import { SegmentedTabs } from "@/components/SegmentedTabs";
import { hapticSelect, hapticTap } from "@/lib/haptics";
import { Card } from "@/components/Card";
import { ICON_TINT, TABULAR, type IconTint } from "@/theme/tokens";
import { useColorScheme } from "nativewind";
import { useAuth } from "@/auth/AuthContext";
import { packVideoRecordCaps } from "@/lib/pack-video-access";

// Bộ lọc sàn — cùng thứ tự với tab Tin nhắn (chốt 13/08)
const CHANNEL_FILTERS = ["", "SHOPEE", "TIKTOK", "LAZADA"] as const;
type ChannelFilter = (typeof CHANNEL_FILTERS)[number];

// 2 tab theo tiêu chí "hàng đã về tay hay chưa" (chốt 14/08):
// AWAITING = chưa quét; SCANNED = backend gộp mọi trạng thái sau khi quét nhận
const RETURN_TABS = [
  { key: "AWAITING", label: "Chờ nhận hoàn" },
  { key: "SCANNED", label: "Đã nhận hoàn" },
] as const;
type ReturnTab = (typeof RETURN_TABS)[number]["key"];

/** Cỡ trang thường của danh sách; "Chọn tất cả" tải một trang RETURN_BULK_MAX để mọi đơn được chọn đều nằm trên màn. */
const PAGE_SIZE = 20;
/** Lựa chọn rỗng dùng chung — giữ một tham chiếu để không dựng Set mới mỗi lần vẽ. */
const EMPTY_IDS: ReadonlySet<string> = new Set();
/** Chỗ thanh thao tác chiếm ở đáy danh sách (hai hàng + khoảng cách) — đệm thêm để dòng cuối không bị che. */
const BULK_BAR_SPACE = 116;

// Trạng thái chi tiết bên trong tab "Đã nhận hoàn" — cho sheet Bộ lọc
const SCANNED_DETAIL_KEYS = [
  "RECEIVED",
  "RECEIVED_INTACT",
  "DAMAGED",
  "CLAIM_SETTLED",
  "WRITTEN_OFF",
] as const;
type ScannedDetail = "" | (typeof SCANNED_DETAIL_KEYS)[number];

/** Lọc theo Trạng thái vận chuyển chiều hoàn — chỉ có nghĩa ở tab "Chờ nhận hoàn". */
type ShipFilter = "" | ReturnShippingFilter;
type ShipCounts = NonNullable<ReturnsSummaryResponse["shippingCounts"]>;

/**
 * ĐƠN HOÀN — tab con phụ của màn Kho (trước 04/10 là trang 3 của Trang chủ).
 * Số liệu đơn hoàn + nút mở camera + Ô TÌM KIẾM + DANH SÁCH đơn hoàn
 * (đơn chờ lâu nhất lên đầu — backend sắp sẵn).
 *
 * 03/12/2026 (anh Trung, docs/MOBILE-KHO-DON-HOAN-XU-LY-TREN-APP.md):
 *   · bấm một đơn → Chi tiết đơn hàng, cùng hộp với tab Đơn hàng;
 *   · thẻ "Đã nhận · chờ nhập kho" và "Hàng hỏng · chờ khiếu nại sàn" có ô tích + Chọn tất cả + thanh thao tác
 *     (Nhập kho / Báo hỏng · Nhập kho lại / Chốt hỏng) — khỏi phải vào máy tính. Luật ở lib/return-bulk.ts,
 *     thẻ đơn / thanh / hộp xác nhận ở components/Return*.tsx; màn này chỉ giữ state.
 */
export function WarehouseHubPage() {
  const router = useRouter();
  const { user } = useAuth();
  // Quay video KHUI hàng hoàn: chủ shop đã mở Video đóng hàng, hoặc nhân viên có quyền Đối soát đơn hoàn của chủ đó
  // (anh Trung chốt 24/11/2026) — và bản app có phần gốc camera quay video (lib/pack-video-access.ts).
  const canRecordUnbox = packVideoRecordCaps(user).unbox;
  // Nhập kho / Báo hỏng đi qua /api/orders — cửa quyền "Đơn hàng" ở máy chủ (backend/src/app.ts). Nhân viên chỉ
  // có Đối soát đơn hoàn vẫn xem danh sách + chi tiết rút gọn, nhưng không có ô tích: không vẽ nút bấm vào là 403.
  const canProcess = accessOf(user).orders;
  const [summary, setSummary] = useState<ReturnsSummaryResponse["summary"] | null>(null);
  const [items, setItems] = useState<ReturnOrderDto[]>([]);
  const [page, setPage] = useState(1);
  const [pageCount, setPageCount] = useState(1);
  const [total, setTotal] = useState(0);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [channel, setChannel] = useState<ChannelFilter>("");
  const [tab, setTab] = useState<ReturnTab>("AWAITING");
  const [statusDetail, setStatusDetail] = useState<ScannedDetail>("");
  const [ship, setShip] = useState<ShipFilter>("");
  // Thẻ "Quá 14 ngày chưa về" đang bật — lọc tab Chờ nhận hoàn về các đơn quá hạn.
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [shipCounts, setShipCounts] = useState<ShipCounts>({});
  const [sheetOpen, setSheetOpen] = useState(false);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchRef = useRef("");
  const channelRef = useRef<ChannelFilter>("");
  const tabRef = useRef<ReturnTab>("AWAITING");
  const statusDetailRef = useRef<ScannedDetail>("");
  const shipRef = useRef<ShipFilter>("");
  const overdueRef = useRef(false);
  const pageSizeRef = useRef(PAGE_SIZE);
  /** Số thứ tự lượt tải — kết quả của lượt cũ về sau lượt mới thì bỏ, không đè danh sách đang xem. */
  const loadSeq = useRef(0);
  const [detailOrder, setDetailOrder] = useState<ReturnOrderDto | null>(null);
  const scrollRef = useRef<ScrollView>(null);
  /** Vị trí hàng tab + danh sách trong vùng cuộn — bấm thẻ số thì cuộn tới đây. */
  const listY = useRef(0);
  // Hãng vừa báo một kiện giao thất bại đã trả → backend đã lưu mốc, số đếm nhóm lọc đổi.
  // Chỉ tải lại SỐ ĐẾM (1 dòng), không đụng danh sách đang cuộn / các trang đã "Xem thêm".
  const refreshCounts = useCallback(async () => {
    try {
      const res = await fetchReturns({
        page: 1,
        pageSize: 1,
        search: searchRef.current || undefined,
        channelName: channelRef.current || undefined,
        status:
          statusDetailRef.current ||
          (overdueRef.current && tabRef.current === "AWAITING" ? "OVERDUE" : tabRef.current),
      });
      setSummary(res.summary);
      setShipCounts(res.shippingCounts ?? {});
    } catch {
      // Số đếm cũ vẫn dùng được; lượt tải danh sách kế sẽ cập nhật.
    }
  }, []);
  // Kiện giao thất bại: hãng đã trả kiện chưa — hỏi cho các dòng đang hiện (đệm 10 phút).
  const carrierById = useReturnCarrierStatus(items, refreshCounts);

  /**
   * Tải danh sách. `quiet` = thay danh sách tại chỗ, không hiện vòng xoay và không báo lỗi lên màn (tải nốt cho
   * "Chọn tất cả", làm mới sau một lượt xử lý) — lỗi thì giữ danh sách cũ. Trả các dòng vừa nhận, null khi lỗi
   * hoặc đã có lượt tải mới hơn.
   */
  const load = useCallback(
    async (
      nextPage: number,
      append: boolean,
      asRefresh = false,
      quiet = false
    ): Promise<ReturnOrderDto[] | null> => {
      const seq = ++loadSeq.current;
      if (append) setLoadingMore(true);
      else if (asRefresh) setRefreshing(true);
      else if (!quiet) setLoading(true);
      if (!quiet) setError("");
      try {
        const res = await fetchReturns({
          page: nextPage,
          pageSize: pageSizeRef.current,
          search: searchRef.current || undefined,
          channelName: channelRef.current || undefined,
          // Chọn trạng thái chi tiết trong sheet thì lọc đúng trạng thái đó,
          // không thì lấy cả nhóm của tab (AWAITING / SCANNED); thẻ "Quá 14 ngày"
          // thu tab Chờ nhận hoàn về các đơn quá hạn (backend: status=OVERDUE).
          status:
            statusDetailRef.current ||
            (overdueRef.current && tabRef.current === "AWAITING" ? "OVERDUE" : tabRef.current),
          ship: shipRef.current || undefined,
        });
        if (seq !== loadSeq.current) return null;
        setSummary(res.summary);
        setShipCounts(res.shippingCounts ?? {});
        setItems((prev) => (append ? [...prev, ...res.items] : res.items));
        setPage(res.page);
        setPageCount(res.pageCount);
        setTotal(res.total);
        if (quiet) setError("");
        return res.items;
      } catch (err) {
        if (seq !== loadSeq.current || quiet) return null;
        setError(
          err instanceof ApiError ? err.message : "Có lỗi xảy ra, kéo xuống thử lại"
        );
        return null;
      } finally {
        if (seq === loadSeq.current) {
          setLoading(false);
          setLoadingMore(false);
          setRefreshing(false);
        }
      }
    },
    []
  );

  useEffect(() => {
    // Đổi bộ lọc là về cỡ trang thường (lượt "Chọn tất cả" trước đó có thể đã nới lên RETURN_BULK_MAX).
    pageSizeRef.current = PAGE_SIZE;
    channelRef.current = channel;
    tabRef.current = tab;
    statusDetailRef.current = statusDetail;
    shipRef.current = ship;
    overdueRef.current = overdueOnly;
    void load(1, false);
  }, [channel, tab, statusDetail, ship, overdueOnly, load]);

  const onSearch = (text: string) => {
    setSearch(text);
    if (searchTimer.current) clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(() => {
      searchRef.current = text.trim();
      void load(1, false);
    }, 450);
  };

  // ── TÍCH ĐƠN + XỬ LÝ HÀNG LOẠT (03/12/2026). Ô tích chỉ có ở hai danh sách một-trạng-thái còn việc (lib/
  // return-bulk.ts). Lựa chọn gắn với BỘ LỌC lúc tích (như tab Đơn hàng): đổi thẻ / sàn / từ khóa là lựa chọn
  // hết hiệu lực; mỗi lần danh sách đổi lại lọc bỏ đơn không còn trên màn — không bao giờ làm trên đơn khuất mắt.
  const bulkStatus = canProcess ? returnBulkStatusOf(tab, statusDetail) : null;
  const scopeKey = [tab, statusDetail, channel, search.trim()].join("|");
  const [selection, setSelection] = useState<{ key: string; ids: ReadonlySet<string> }>({
    key: "",
    ids: EMPTY_IDS,
  });
  const selected = useMemo(
    () => (selection.key === scopeKey ? pruneSelection(selection.ids, items, bulkStatus) : EMPTY_IDS),
    [selection, scopeKey, items, bulkStatus]
  );
  const clearSelection = () => setSelection({ key: "", ids: EMPTY_IDS });
  const selectableCount = bulkStatus ? selectableIds(items, bulkStatus).length : 0;
  const allState = bulkStatus ? selectAllState(items, bulkStatus, selected) : "none";
  const [selectingAll, setSelectingAll] = useState(false);
  const [selectNote, setSelectNote] = useState("");
  const capNote = `Mỗi lượt tối đa ${RETURN_BULK_MAX} đơn — xử lý xong rồi chọn tiếp`;
  const toggleSelect = (id: string) => {
    hapticTap();
    if (!selected.has(id) && selected.size >= RETURN_BULK_MAX) {
      setSelectNote(capNote);
      return;
    }
    setSelectNote("");
    setSelection({ key: scopeKey, ids: toggleSelected(selected, id) });
  };
  /**
   * "Chọn tất cả" = mọi đơn của danh sách (tới trần một lượt). Đơn chưa cuộn tới thì TẢI NỐT vào danh sách trước
   * rồi mới tích — số "Đã chọn" luôn bằng số ô đang tích nhìn thấy được. Bấm lại khi đã tích đủ = bỏ chọn.
   */
  const selectAll = async () => {
    if (!bulkStatus || selectingAll) return;
    hapticTap();
    setSelectNote("");
    if (allState === "all") {
      clearSelection();
      return;
    }
    const key = scopeKey;
    let rows = items;
    if (items.length < Math.min(total, RETURN_BULK_MAX)) {
      setSelectingAll(true);
      pageSizeRef.current = RETURN_BULK_MAX;
      const loaded = await load(1, false, false, true);
      setSelectingAll(false);
      if (!loaded) {
        setSelectNote("Chưa tải được đủ đơn để chọn — thử lại");
        return;
      }
      rows = loaded;
    }
    setSelection({ key, ids: selectAllIds(rows, bulkStatus) });
    if (total > RETURN_BULK_MAX) setSelectNote(capNote);
  };
  // Một lượt xử lý = việc + đúng các đơn đang tích lúc bấm nút; hộp xác nhận giữ bản chụp này tới khi đóng.
  const [job, setJob] = useState<ReturnsBulkJob | null>(null);
  const jobSeq = useRef(0);
  const openAction = (action: ReturnBulkAction) => {
    if (selected.size === 0) return;
    jobSeq.current += 1;
    setJob({
      seq: jobSeq.current,
      action,
      ids: [...selected],
      units: selectionTotals(items, selected).units,
    });
  };

  // BỐN THẺ SỐ = BỘ LỌC BẤM ĐƯỢC (26/11/2026, anh Trung: "khối này click vào chưa ra đơn
  // cụ thể, khách hàng đang khá khó chịu") — cùng nết thẻ lọc của web Đối soát đơn hoàn.
  // Mỗi thẻ là một tổ hợp (tab, trạng thái chi tiết, quá hạn); thẻ khớp danh sách đang
  // hiện thì có viền. Bấm lại thẻ đang chọn = về mặc định (Chờ nhận hoàn, không lọc).
  type TileKey = "AWAITING" | "RECEIVED" | "OVERDUE" | "DAMAGED";
  const tiles: {
    key: TileKey;
    label: string;
    value: number;
    color: string;
    icon: "time-outline" | "archive-outline" | "alert-circle-outline" | "bandage-outline";
    tint: IconTint;
  }[] = [
    { key: "AWAITING", label: "Chờ hàng về", value: summary?.AWAITING ?? 0, color: "text-amber-600 dark:text-amber-400", icon: "time-outline", tint: "amber" },
    { key: "RECEIVED", label: "Đã nhận · chờ nhập kho", value: summary?.RECEIVED ?? 0, color: "text-sky-600 dark:text-sky-400", icon: "archive-outline", tint: "sky" },
    { key: "OVERDUE", label: "Quá 14 ngày chưa về", value: summary?.overdue ?? 0, color: "text-red-500 dark:text-red-400", icon: "alert-circle-outline", tint: "red" },
    { key: "DAMAGED", label: "Hàng hỏng · chờ khiếu nại sàn", value: summary?.DAMAGED ?? 0, color: "text-red-500 dark:text-red-400", icon: "bandage-outline", tint: "red" },
  ];
  const activeTile: TileKey | null =
    tab === "AWAITING"
      ? overdueOnly
        ? "OVERDUE"
        : "AWAITING"
      : statusDetail === "RECEIVED" || statusDetail === "DAMAGED"
        ? statusDetail
        : null;
  const pickTile = (key: TileKey) => {
    hapticSelect();
    // Bấm lại thẻ đang chọn → về mặc định; thẻ "Chờ hàng về" chính là mặc định.
    const next: TileKey = key === activeTile ? "AWAITING" : key;
    const scanned = next === "RECEIVED" || next === "DAMAGED";
    setTab(scanned ? "SCANNED" : "AWAITING");
    setStatusDetail(scanned ? next : "");
    setOverdueOnly(next === "OVERDUE");
    // Trạng thái vận chuyển chỉ có nghĩa với đơn chờ về — sang thẻ đã nhận thì gỡ.
    if (scanned) setShip("");
    // Đưa danh sách lên tầm mắt: người bấm thẻ muốn thấy NGAY các đơn của con số đó.
    scrollRef.current?.scrollTo({ y: Math.max(0, listY.current - 8), animated: true });
  };
  const { colorScheme } = useColorScheme();
  const dark = colorScheme === "dark";
  // Chữ gợi ý ô tìm vừa một dòng ở mọi cỡ màn / cỡ chữ máy (lib/fit-hint.ts): ô rộng hết hàng, trừ đệm + icon.
  const { width: winWidth, fontScale } = useWindowDimensions();
  const searchHint = fitHint(
    ["Tìm mã đơn, mã vận đơn, tên khách…", "Tìm mã đơn, mã vận đơn…", "Tìm đơn hoàn…"],
    winWidth - 88,
    fontScale
  );
  const filterCount =
    (channel ? 1 : 0) + (statusDetail ? 1 : 0) + (ship ? 1 : 0) + (overdueOnly ? 1 : 0);

  return (
    <View className="flex-1">
    <ScrollView
      ref={scrollRef}
      className="flex-1 bg-slate-50 dark:bg-slate-950"
      contentContainerStyle={{
        paddingHorizontal: 16,
        paddingBottom: 32 + (selected.size > 0 ? BULK_BAR_SPACE : 0),
      }}
      keyboardShouldPersistTaps="handled"
      refreshControl={
        <RefreshControl refreshing={refreshing} onRefresh={() => load(1, false, true)} />
      }
    >
      {loading && !summary ? (
        <View className="items-center py-16">
          <ActivityIndicator size="large" color="#64748b" />
        </View>
      ) : (
        <>
          {/* Bộ lọc gom vào bottom sheet (pattern màn Đơn hàng) — sàn áp cho
              CẢ thẻ đếm lẫn danh sách, trạng thái chi tiết chỉ áp danh sách */}
          <View className="mb-3 flex-row items-center gap-2">
            <Pressable
              className="flex-row items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 active:opacity-70 dark:border-slate-700 dark:bg-slate-900"
              onPress={() => {
                hapticTap();
                setSheetOpen(true);
              }}
            >
              <Ionicons name="options-outline" size={15} color="#64748b" />
              <Text className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Bộ lọc
              </Text>
              {filterCount > 0 ? (
                <View className="min-w-[16px] items-center rounded-full bg-slate-900 px-1 dark:bg-slate-600">
                  <Text className="text-[10px] font-bold text-white">{filterCount}</Text>
                </View>
              ) : null}
            </Pressable>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ gap: 6, alignItems: "center" }}
            >
              {channel ? (
                <ActiveChip
                  label={`Sàn: ${CHANNEL_LABEL[channel as ChannelName]}`}
                  onClear={() => setChannel("")}
                />
              ) : null}
              {statusDetail ? (
                <ActiveChip
                  label={RETURN_STATUS[statusDetail].label}
                  onClear={() => setStatusDetail("")}
                />
              ) : null}
              {overdueOnly ? (
                <ActiveChip label="Quá 14 ngày chưa về" onClear={() => setOverdueOnly(false)} />
              ) : null}
              {ship ? (
                <ActiveChip label={RETURN_SHIP_LABEL[ship]} onClear={() => setShip("")} />
              ) : null}
            </ScrollView>
          </View>

          <View className="mb-3 flex-row flex-wrap gap-2">
            {tiles.map((t) => {
              const tint = ICON_TINT[t.tint];
              const active = activeTile === t.key;
              return (
                <Card
                  key={t.key}
                  className="w-[48%] flex-grow p-4"
                  // Thẻ đang lọc: viền đậm màu của chính thẻ (viền 1.5 đè viền hairline của Card).
                  style={active ? { borderColor: tint.icon, borderWidth: 1.5 } : { borderWidth: 1.5 }}
                  onPress={() => pickTile(t.key)}
                >
                  {/* Nhãn dài ("Hàng hỏng · chờ khiếu nại sàn") hiện ĐỦ chữ: 2 dòng ở màn thường, tới 3 dòng ở màn hẹp +
                      cỡ chữ máy lớn (thẻ cùng hàng tự cao bằng nhau). min-h 2 dòng để hàng trên / hàng dưới đều nhau. */}
                  <View className="mb-1.5 min-h-[32px] flex-row items-center gap-2">
                    <View
                      className="h-6 w-6 items-center justify-center rounded-md"
                      style={{ backgroundColor: dark ? tint.dark : tint.light }}
                    >
                      <Ionicons name={t.icon} size={13} color={tint.icon} />
                    </View>
                    <Text
                      className="flex-1 text-[11px] leading-4 text-slate-500 dark:text-slate-400"
                      numberOfLines={3}
                    >
                      {t.label}
                    </Text>
                  </View>
                  <Text className={`text-2xl font-bold ${t.color}`} style={TABULAR}>
                    {t.value}
                  </Text>
                </Card>
              );
            })}
          </View>

          {/* CTA quét — emerald đặc màu logo; bóng màu chỉ ăn iOS, Android
              trên nền tối elevation thành quầng đen bẩn nên không dùng */}
          <Pressable
            className="mb-4 flex-row items-center justify-center gap-2 rounded-2xl bg-emerald-500 py-4 active:opacity-85"
            style={{
              shadowColor: "#059669",
              shadowOpacity: 0.35,
              shadowRadius: 12,
              shadowOffset: { width: 0, height: 5 },
            }}
            onPress={() => {
              hapticTap();
              router.push("/scan-returns" as Href);
            }}
          >
            <Ionicons name="scan" size={20} color="#fff" />
            <Text className="text-base font-bold text-white">
              Mở camera quét đơn hoàn
            </Text>
          </Pressable>

          {/* Kiện hoàn về là quay mở kiện ngay tại đây — vào thẳng màn quay ở chế độ khui (màu tím như web). */}
          {canRecordUnbox ? (
            <Pressable
              className="-mt-2 mb-4 flex-row items-center justify-center gap-2 rounded-2xl border border-violet-300 bg-white py-3 active:opacity-70 dark:border-violet-700 dark:bg-slate-900"
              onPress={() => {
                hapticTap();
                router.push("/pack-video?mode=unbox" as Href);
              }}
              accessibilityRole="button"
              accessibilityLabel="Quay video khui hàng hoàn"
            >
              <Ionicons name="videocam" size={18} color="#8b5cf6" />
              <Text className="text-sm font-bold text-violet-700 dark:text-violet-300">Quay video khui hàng</Text>
            </Pressable>
          ) : null}

          {/* 2 tab: hàng đã về tay (đã quét) hay chưa — đơn xong việc không còn
              chen giữa đơn cần đi đòi. Số đếm SCANNED backend tính sẵn, cùng
              một định nghĩa với bộ lọc nên không sợ lệch. */}
          <View
            onLayout={(e) => {
              listY.current = e.nativeEvent.layout.y;
            }}
          />
          <SegmentedTabs
            className="mb-2.5"
            options={RETURN_TABS.map((t) => ({
              key: t.key,
              label: `${t.label} (${
                t.key === "AWAITING"
                  ? summary?.AWAITING ?? 0
                  : summary?.SCANNED ?? 0
              })`,
            }))}
            value={tab}
            onChange={(k) => {
              setTab(k);
              // Trạng thái chi tiết + trạng thái vận chuyển thuộc về tab đang mở — đổi tab thì gỡ
              setStatusDetail("");
              setShip("");
              setOverdueOnly(false);
            }}
          />

          {/* Tìm kiếm đơn hoàn */}
          <View className="mb-2.5 flex-row items-center rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3">
            <Ionicons name="search-outline" size={16} color="#94a3b8" />
            <TextInput
              className="flex-1 px-2 py-2.5 text-sm text-slate-900 dark:text-slate-100"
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

          <View className="mb-2 flex-row items-center justify-between gap-2">
            {bulkStatus && selectableCount > 0 && !loading && !error ? (
              // Ô "Chọn tất cả" đứng thẳng cột với ô tích của từng thẻ bên dưới (đệm 12 + viền 1 của thẻ).
              <Pressable
                className="flex-row items-center gap-2 py-0.5 pl-[13px] active:opacity-70"
                onPress={() => void selectAll()}
                disabled={selectingAll}
                hitSlop={8}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: allState === "all" ? true : allState === "some" ? "mixed" : false }}
                accessibilityLabel="Chọn tất cả đơn trong danh sách"
              >
                {selectingAll ? (
                  <View className="h-5 w-5 items-center justify-center">
                    <ActivityIndicator size="small" color="#64748b" />
                  </View>
                ) : (
                  <CheckBox checked={allState === "all"} partial={allState === "some"} />
                )}
                <Text className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {selectingAll ? "Đang chọn…" : "Chọn tất cả"}
                </Text>
              </Pressable>
            ) : (
              <Text className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Danh sách đơn hoàn
              </Text>
            )}
            <Text className="text-[11px] text-slate-400 dark:text-slate-500">{total} đơn</Text>
          </View>
          {bulkStatus && selectNote ? (
            <Text className="-mt-1 mb-2 text-[11px] text-amber-700 dark:text-amber-300">{selectNote}</Text>
          ) : null}

          {error ? (
            <Text className="py-6 text-center text-sm text-red-500 dark:text-red-400">{error}</Text>
          ) : loading ? (
            <ActivityIndicator className="py-6" color="#64748b" />
          ) : items.length === 0 ? (
            <Text className="py-6 text-center text-sm text-slate-400 dark:text-slate-500">
              {searchRef.current
                ? "Không tìm thấy đơn hoàn nào khớp từ khóa"
                : ship
                  ? `Không có đơn nào ở nhóm “${RETURN_SHIP_LABEL[ship]}”`
                  : overdueOnly
                    ? "Không có đơn nào quá 14 ngày chưa về"
                    : statusDetail
                      ? `Không có đơn nào ở trạng thái “${RETURN_STATUS[statusDetail].label}”`
                      : channel
                    ? `Không có đơn hoàn nào trên ${CHANNEL_LABEL[channel]}`
                    : tab === "AWAITING"
                      ? "Không có đơn nào chờ hàng về"
                      : "Chưa nhận đơn hoàn nào"}
            </Text>
          ) : (
            items.map((o, idx) => (
              <ReturnOrderCard
                key={o.id}
                order={o}
                carrier={carrierById[o.id]}
                index={idx}
                selected={selected.has(o.id)}
                // Dòng cũ chưa tải lại (đã rời trạng thái của danh sách) thì không có ô tích.
                onToggle={bulkStatus && o.returnStatus === bulkStatus ? () => toggleSelect(o.id) : undefined}
                onPress={() => setDetailOrder(o)}
              />
            ))
          )}

          {!loading && page < pageCount ? (
            <Pressable
              className="mt-1 items-center rounded-xl bg-slate-100 dark:bg-slate-800 py-3 active:opacity-70"
              onPress={() => void load(page + 1, true)}
              disabled={loadingMore}
            >
              {loadingMore ? (
                <ActivityIndicator size="small" color="#64748b" />
              ) : (
                <Text className="text-sm font-semibold text-slate-600 dark:text-slate-300">
                  Xem thêm ({total - items.length} đơn)
                </Text>
              )}
            </Pressable>
          ) : null}

          <View className="mt-3 rounded-2xl bg-slate-100 dark:bg-slate-800 p-4">
            <Text className="text-[11px] leading-4 text-slate-500 dark:text-slate-400">
              {canProcess
                ? "Luồng 2 công đoạn: quét trên điện thoại ghi nhận ĐÃ NHẬN hàng về tay. Nhập kho (cộng tồn kho): bấm thẻ “Đã nhận · chờ nhập kho”, tích đơn rồi bấm Nhập kho — làm ngay trên app hoặc trên web."
                : "Luồng 2 công đoạn: quét trên điện thoại chỉ ghi nhận ĐÃ NHẬN hàng về tay. Nhập kho (cộng tồn kho) do người có quyền Đơn hàng làm — trên app hoặc trên web, Kho → Đối soát đơn hoàn."}
            </Text>
          </View>
        </>
      )}

      <ReturnsFilterSheet
        visible={sheetOpen}
        tab={tab}
        summary={summary}
        channel={channel}
        statusDetail={statusDetail}
        ship={ship}
        shipCounts={shipCounts}
        onClose={() => setSheetOpen(false)}
        onApply={(ch, st, sh) => {
          hapticSelect();
          setChannel(ch);
          setStatusDetail(st);
          setShip(sh);
          setSheetOpen(false);
        }}
      />
    </ScrollView>

      {/* THANH THAO TÁC nổi ở đáy khi đang tích đơn — vùng ngón cái, như thanh "Xử lý đơn" của tab Đơn hàng. */}
      {bulkStatus && selected.size > 0 ? (
        <View pointerEvents="box-none" style={{ position: "absolute", left: 16, right: 16, bottom: 12 }}>
          <ReturnsBulkBar
            count={selected.size}
            actions={RETURN_BULK_ACTIONS[bulkStatus]}
            onClear={clearSelection}
            onAction={openAction}
          />
        </View>
      ) : null}

      <ReturnsActionSheet
        job={job}
        onClose={() => setJob(null)}
        onDone={() => {
          // Máy chủ đã xử lý: bỏ chọn + làm mới tại chỗ (số trên thẻ và danh sách), hộp vẫn mở để đọc kết quả.
          clearSelection();
          setSelectNote("");
          void load(1, false, false, true);
        }}
      />
      <OrderDetailSheet
        order={detailOrder}
        onClose={() => setDetailOrder(null)}
        onChanged={() => {
          setDetailOrder(null);
          void load(1, false, false, true);
        }}
        basicOnly={!canProcess}
        onRecordUnbox={
          canRecordUnbox
            ? (o) => {
                // Hộp là Modal nằm trên mọi màn → đóng trước rồi mới sang màn quay. Đưa MÃ ĐƠN HÀNG (duy nhất trong
                // gian) — màn quay tự tra ra mã vận đơn thật để in lên video.
                setDetailOrder(null);
                router.push(`/pack-video?mode=unbox&code=${encodeURIComponent(o.orderCode)}` as Href);
              }
            : undefined
        }
      />
    </View>
  );
}

// ============================================================
// Panel BỘ LỌC trang Kho — sàn + trạng thái vận chuyển (tab Chờ nhận hoàn) hoặc
// trạng thái chi tiết (tab Đã nhận hoàn).
// Nháp trong panel, bấm Áp dụng mới đổ ra ngoài — cùng nết với màn Đơn hàng.
// ============================================================
function ReturnsFilterSheet({
  visible,
  tab,
  summary,
  channel,
  statusDetail,
  ship,
  shipCounts,
  onClose,
  onApply,
}: {
  visible: boolean;
  tab: ReturnTab;
  summary: ReturnsSummaryResponse["summary"] | null;
  channel: ChannelFilter;
  statusDetail: ScannedDetail;
  ship: ShipFilter;
  /** Số đơn từng nhóm vận chuyển trong tab đang mở (chưa áp chính bộ lọc này). */
  shipCounts: ShipCounts;
  onClose: () => void;
  onApply: (channel: ChannelFilter, statusDetail: ScannedDetail, ship: ShipFilter) => void;
}) {
  const [draftChannel, setDraftChannel] = useState<ChannelFilter>(channel);
  const [draftStatus, setDraftStatus] = useState<ScannedDetail>(statusDetail);
  const [draftShip, setDraftShip] = useState<ShipFilter>(ship);
  const insets = useSafeAreaInsets();
  useEffect(() => {
    if (visible) {
      setDraftChannel(channel);
      setDraftStatus(statusDetail);
      setDraftShip(ship);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  return (
    <Modal visible={visible} transparent statusBarTranslucent navigationBarTranslucent animationType="slide" onRequestClose={onClose}>
      <View className="flex-1 justify-end bg-black/40">
        <Pressable className="flex-1" onPress={onClose} />
        <View
          className="rounded-t-3xl bg-white px-4 pt-3 dark:bg-slate-900"
          style={{ paddingBottom: 20 + insets.bottom }}
        >
          <View className="mb-1 items-center">
            <View className="h-1 w-10 rounded-full bg-slate-200 dark:bg-slate-700" />
          </View>
          <View className="mb-2 flex-row items-center justify-between">
            <Text className="text-base font-bold text-slate-900 dark:text-slate-100">
              Bộ lọc
            </Text>
            <Pressable onPress={onClose} hitSlop={8}>
              <Ionicons name="close" size={20} color="#64748b" />
            </Pressable>
          </View>

          <Text className="mb-1.5 text-xs font-semibold text-slate-500 dark:text-slate-400">
            Sàn
          </Text>
          <View className="mb-3 flex-row flex-wrap gap-1.5">
            {CHANNEL_FILTERS.map((ch) => (
              <PickChip
                key={ch || "ALL"}
                label={ch ? CHANNEL_LABEL[ch] : "Tất cả"}
                active={draftChannel === ch}
                onPress={() => setDraftChannel(ch)}
              />
            ))}
          </View>

          {tab === "AWAITING" ? (
            <>
              <Text className="mb-1.5 text-xs font-semibold text-slate-500 dark:text-slate-400">
                Trạng thái vận chuyển
              </Text>
              <View className="mb-1.5 flex-row flex-wrap gap-1.5">
                <PickChip
                  label="Tất cả"
                  active={draftShip === ""}
                  onPress={() => setDraftShip("")}
                />
                {RETURN_SHIP_FILTERS.map((f) => (
                  <PickChip
                    key={f.key}
                    label={f.label}
                    count={shipCounts[f.key] ?? 0}
                    active={draftShip === f.key}
                    onPress={() => setDraftShip(f.key)}
                  />
                ))}
              </View>
              <Text className="mb-3 text-[11px] leading-4 text-slate-400 dark:text-slate-500">
                “Ship báo đã hoàn” = sàn hoặc hãng vận chuyển báo kiện đã về shop mà kho chưa
                quét nhận. Kiện giao thất bại được hỏi hãng khi dòng hiện ra; hãng báo đã trả
                thì kiện chuyển từ “Giao thất bại” sang nhóm này.
              </Text>
            </>
          ) : null}

          {tab === "SCANNED" ? (
            <>
              <Text className="mb-1.5 text-xs font-semibold text-slate-500 dark:text-slate-400">
                Trạng thái sau khi nhận
              </Text>
              <View className="mb-3 flex-row flex-wrap gap-1.5">
                <PickChip
                  label="Tất cả"
                  active={draftStatus === ""}
                  onPress={() => setDraftStatus("")}
                />
                {SCANNED_DETAIL_KEYS.map((k) => (
                  <PickChip
                    key={k}
                    label={RETURN_STATUS[k].label}
                    count={summary?.[k] ?? 0}
                    active={draftStatus === k}
                    onPress={() => setDraftStatus(k)}
                  />
                ))}
              </View>
            </>
          ) : null}

          <Pressable
            className="mt-1 items-center rounded-xl bg-slate-900 py-3 active:opacity-80 dark:bg-slate-700"
            onPress={() => onApply(draftChannel, draftStatus, draftShip)}
          >
            <Text className="text-sm font-semibold text-white">Áp dụng</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}
