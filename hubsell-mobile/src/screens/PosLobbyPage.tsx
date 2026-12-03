import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, Text, TextInput, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect, useRouter, type Href } from "expo-router";
import { ApiError } from "@/api/client";
import { fetchPosContext, fetchPosSales, fetchPosSummary } from "@/api/pos";
import { ActionButton } from "@/components/ActionButton";
import { Notice } from "@/components/ArrangeSheet";
import { Card } from "@/components/Card";
import { PosSaleRow } from "@/components/pos/PosSaleRow";
import { PosSaleSheet } from "@/components/pos/PosSaleSheet";
import { PosSummaryCard } from "@/components/pos/PosSummaryCard";
import { SegmentedTabs } from "@/components/SegmentedTabs";
import { hapticTap } from "@/lib/haptics";
import { POS_CODE_MAX, emptySalesText, mergeSalePages, posCanFrom, posScopeLabel } from "@/lib/pos-sales";
import { useAutoRefresh } from "@/lib/useAutoRefresh";
import type { PosContext, PosDaySummary, PosSaleHeader } from "@/types/pos";

type Scope = "today" | "all";

const SCOPES: readonly { key: Scope; label: string }[] = [
  { key: "today", label: "Hôm nay" },
  { key: "all", label: "Tất cả" },
];

interface SaleFilter {
  code: string;
  today: boolean;
}
const filterKeyOf = (f: SaleFilter) => `${f.today ? "today" : "all"}|${f.code}`;

/** Các trang đã tải, con trỏ của trang CUỐI và bộ lọc mà chúng thuộc về — một ô trạng thái, đổi cùng nhau. */
interface SaleList {
  /** null = chưa tải lượt nào. */
  key: string | null;
  pages: PosSaleHeader[][];
  nextCursor: string | null;
}
const EMPTY_LIST: SaleList = { key: null, pages: [], nextCursor: null };

/** Chờ người dùng ngừng gõ mã rồi mới hỏi máy chủ. */
const SEARCH_DELAY_MS = 300;

const errorText = (err: unknown, fallback: string) => (err instanceof ApiError ? err.message : fallback);

/**
 * KHO › BÁN TẠI QUẦY — "sảnh" của quầy trên app (lát A, 03/12/2026, docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md
 * mục 32): tổng kết hôm nay, danh sách hóa đơn (Hôm nay / Tất cả, tìm theo mã), bấm một hóa đơn để xem chi tiết
 * và gửi / in phiếu. Lát B1 (mục 33) thêm nút "Bán hàng" mở màn lập hóa đơn (/pos-sell); quay lại sảnh thì tổng kết
 * + danh sách tự tải lại (useAutoRefresh). Hủy, trả hàng, ca, thu nợ vẫn làm trên web — các lát sau gắn thêm nút
 * vào đúng ô của `can` (việc được làm do MÁY CHỦ trả, lib/pos-sales.ts → posCanFrom).
 *
 * Người bán chỉ nhận hóa đơn + tổng kết của mình, chủ shop nhận cả quầy — máy chủ lọc, màn không lọc lại.
 * Danh sách tải theo con trỏ ("Xem thêm"), không đếm tổng. Số tự làm mới khi quay lại màn / mỗi phút, và chỉ
 * khi màn đang được nhìn (không gọi máy chủ từ một tab đang khuất).
 */
export function PosLobbyPage() {
  const router = useRouter();
  const [ctx, setCtx] = useState<PosContext | null>(null);
  const [ctxError, setCtxError] = useState("");
  const [summary, setSummary] = useState<PosDaySummary | null>(null);
  const [summaryError, setSummaryError] = useState("");
  const [list, setList] = useState<SaleList>(EMPTY_LIST);
  // Lỗi tải danh sách, kèm bộ lọc của lượt bị lỗi — lỗi của bộ lọc cũ không hiện dưới bộ lọc mới.
  const [listFail, setListFail] = useState<{ key: string; text: string } | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [scope, setScope] = useState<Scope>("today");
  const [codeInput, setCodeInput] = useState("");
  const [code, setCode] = useState("");
  const [open, setOpen] = useState<PosSaleHeader | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setCode(codeInput.trim()), SEARCH_DELAY_MS);
    return () => clearTimeout(t);
  }, [codeInput]);

  // Đang tìm theo mã thì tìm trên MỌI ngày: khách cầm phiếu cũ quay lại, người bán khỏi phải đổi bộ lọc.
  const today = scope === "today" && code === "";
  const can = useMemo(() => (ctx ? posCanFrom(ctx) : null), [ctx]);
  const canSummary = can?.viewSummary ?? false;

  // Mỗi lượt tải TRANG ĐẦU mang một số thứ tự; kết quả của lượt cũ (bộ lọc đã đổi, lượt mới hơn đã bắn) bị bỏ.
  const listSeq = useRef(0);
  const filter = useMemo<SaleFilter>(() => ({ code, today }), [code, today]);
  const filterKey = filterKeyOf(filter);
  // Danh sách đang giữ có đúng là của bộ lọc đang chọn không. Chưa đúng + chưa lỗi = đang tải.
  const fresh = list.key === filterKey;
  const listError = listFail?.key === filterKey ? listFail.text : "";

  const loadContext = useCallback(
    () =>
      fetchPosContext().then(
        (res) => {
          setCtx(res);
          setCtxError("");
        },
        (err: unknown) => setCtxError(errorText(err, "Chưa mở được Bán tại quầy — kiểm tra mạng rồi thử lại"))
      ),
    []
  );

  const loadSummary = useCallback(
    () =>
      fetchPosSummary().then(
        (res) => {
          setSummary(res);
          setSummaryError("");
        },
        (err: unknown) => setSummaryError(errorText(err, "Chưa tải được tổng kết"))
      ),
    []
  );

  /**
   * Tải trang đầu của danh sách theo một bộ lọc.
   *   "replace" — bộ lọc vừa đổi / kéo để tải lại: bỏ các trang cũ;
   *   "merge"   — làm mới nền: trang đầu mới ghép lên trước các trang đã tải, không làm co danh sách đang đọc.
   */
  const loadFirstPage = useCallback((mode: "replace" | "merge", f: SaleFilter) => {
    const key = filterKeyOf(f);
    const seq = ++listSeq.current;
    return fetchPosSales(f).then(
      (res) => {
        if (seq !== listSeq.current) return;
        setList((old) =>
          mode === "replace" || old.key !== key || old.pages.length <= 1
            ? { key, pages: [res.sales], nextCursor: res.nextCursor }
            : // Đã "Xem thêm": trang đầu mới ghép lên trước, con trỏ vẫn là của trang cuối đang giữ.
              { key, pages: [res.sales, ...old.pages], nextCursor: old.nextCursor }
        );
        setListFail(null);
      },
      (err: unknown) => {
        if (seq !== listSeq.current) return;
        setListFail({ key, text: errorText(err, "Chưa tải được hóa đơn — kiểm tra mạng rồi thử lại") });
      }
    );
  }, []);

  useEffect(() => {
    void loadContext();
  }, [loadContext]);

  useEffect(() => {
    if (canSummary) void loadSummary();
  }, [canSummary, loadSummary]);

  // Có ngữ cảnh rồi mới tải danh sách; đổi bộ lọc thì tải lại từ đầu.
  const ready = ctx !== null;
  useEffect(() => {
    if (ready) void loadFirstPage("replace", filter);
  }, [ready, filter, loadFirstPage]);

  const focused = useRef(true);
  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      return () => {
        focused.current = false;
      };
    }, [])
  );
  useAutoRefresh(() => {
    if (!focused.current) return;
    if (!ctx) {
      void loadContext();
      return;
    }
    if (canSummary) void loadSummary();
    void loadFirstPage("merge", filter);
  });

  const onRefresh = async () => {
    setRefreshing(true);
    await Promise.all([loadContext(), canSummary ? loadSummary() : null, ctx ? loadFirstPage("replace", filter) : null]);
    setRefreshing(false);
  };

  // "Xem thêm" chỉ có khi danh sách đang giữ đúng là của bộ lọc đang chọn.
  const nextCursor = fresh ? list.nextCursor : null;
  const loadMore = async () => {
    if (!nextCursor || loadingMore) return;
    hapticTap();
    const key = filterKey;
    const cursor = nextCursor;
    setLoadingMore(true);
    try {
      const res = await fetchPosSales({ ...filter, cursor });
      // Trong lúc chờ, danh sách đã được tải lại từ đầu hoặc đổi bộ lọc → trang này nối vào sẽ hở khúc, bỏ.
      setList((old) =>
        old.key === key && old.nextCursor === cursor
          ? { key, pages: [...old.pages, res.sales], nextCursor: res.nextCursor }
          : old
      );
      setListFail(null);
    } catch (err) {
      setListFail({ key, text: errorText(err, "Chưa tải thêm được — thử lại") });
    } finally {
      setLoadingMore(false);
    }
  };

  const rows = useMemo(() => mergeSalePages(list.pages), [list.pages]);
  const empty = emptySalesText({ code, today });

  return (
    <ScrollView
      className="flex-1"
      contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 96 }}
      keyboardShouldPersistTaps="handled"
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void onRefresh()} />}
    >
      {!ctx || !can ? (
        ctxError ? (
          <Card className="items-center p-6">
            <Text className="text-center text-sm text-amber-700 dark:text-amber-300">{ctxError}</Text>
            <Pressable
              className="mt-3 rounded-xl bg-slate-100 px-4 py-2 active:opacity-70 dark:bg-slate-800"
              onPress={() => void loadContext()}
              accessibilityRole="button"
            >
              <Text className="text-xs font-semibold text-slate-700 dark:text-slate-200">Tải lại</Text>
            </Pressable>
          </Card>
        ) : (
          <View className="items-center py-16">
            <ActivityIndicator size="large" color="#64748b" />
          </View>
        )
      ) : (
        <>
          {canSummary ? (
            <PosSummaryCard
              summary={summary}
              scopeLabel={posScopeLabel(can, ctx.cashierName)}
              error={summaryError}
            />
          ) : null}

          {can.sell ? (
            <ActionButton
              className="mb-3"
              label="Bán hàng"
              sublabel="Tìm hoặc quét mã, thu tiền, gửi phiếu"
              icon="cart-outline"
              onPress={() => {
                hapticTap();
                router.push("/pos-sell" as Href);
              }}
            />
          ) : null}

          <SegmentedTabs className="mb-2.5 mt-1" options={SCOPES} value={scope} onChange={setScope} />

          <View className="mb-2.5 flex-row items-center rounded-xl border border-slate-200 bg-white px-3 dark:border-slate-700 dark:bg-slate-900">
            <Ionicons name="search-outline" size={16} color="#94a3b8" />
            <TextInput
              className="flex-1 px-2 py-2.5 text-sm text-slate-900 dark:text-slate-100"
              placeholder="Tìm mã hóa đơn (mọi ngày)…"
              placeholderTextColor="#94a3b8"
              value={codeInput}
              onChangeText={(v) => setCodeInput(v.slice(0, POS_CODE_MAX))}
              autoCapitalize="characters"
              autoCorrect={false}
              returnKeyType="search"
              accessibilityLabel="Tìm theo mã hóa đơn"
            />
            {codeInput ? (
              <Pressable onPress={() => setCodeInput("")} hitSlop={8} accessibilityLabel="Xóa từ khóa">
                <Ionicons name="close-circle" size={16} color="#cbd5e1" />
              </Pressable>
            ) : null}
          </View>

          {listError && (!fresh || rows.length === 0) ? (
            <Card className="items-center p-6">
              <Text className="text-center text-sm text-amber-700 dark:text-amber-300">{listError}</Text>
              <Pressable
                className="mt-3 rounded-xl bg-slate-100 px-4 py-2 active:opacity-70 dark:bg-slate-800"
                onPress={() => {
                  setListFail(null);
                  void loadFirstPage("replace", filter);
                }}
                accessibilityRole="button"
              >
                <Text className="text-xs font-semibold text-slate-700 dark:text-slate-200">Tải lại</Text>
              </Pressable>
            </Card>
          ) : !fresh && rows.length === 0 ? (
            <View className="items-center py-10">
              <ActivityIndicator size="small" color="#64748b" />
            </View>
          ) : rows.length === 0 ? (
            <Card className="items-center px-5 py-8">
              <Ionicons name="receipt-outline" size={28} color="#94a3b8" />
              <Text className="mt-2 text-center text-sm text-slate-600 dark:text-slate-300">{empty.title}</Text>
              {empty.hint ? (
                <Text className="mt-1 text-center text-xs text-slate-400 dark:text-slate-500">{empty.hint}</Text>
              ) : null}
            </Card>
          ) : (
            <View className={fresh ? "" : "opacity-60"}>
              {rows.map((s) => (
                <PosSaleRow
                  key={s.orderId}
                  sale={s}
                  showDay={!today}
                  showCashier={can.viewAllSales}
                  onPress={() => {
                    hapticTap();
                    setOpen(s);
                  }}
                />
              ))}
              {listError ? <Notice tone="warn" text={listError} /> : null}
              {nextCursor ? (
                <Pressable
                  className="mt-1 flex-row items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white py-3 active:opacity-70 dark:border-slate-700 dark:bg-slate-900"
                  onPress={() => void loadMore()}
                  disabled={loadingMore}
                  accessibilityRole="button"
                >
                  {loadingMore ? <ActivityIndicator size="small" color="#64748b" /> : null}
                  <Text className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    {loadingMore ? "Đang tải…" : "Xem thêm"}
                  </Text>
                </Pressable>
              ) : null}
            </View>
          )}
        </>
      )}

      <PosSaleSheet
        sale={open}
        store={ctx?.store ?? { name: null, address: null, phone: null }}
        onClose={() => setOpen(null)}
        onChanged={() => {
          // Vừa hủy một hóa đơn: số tổng kết và nhãn của dòng ngoài danh sách phải đổi theo ngay.
          if (canSummary) void loadSummary();
          void loadFirstPage("merge", filter);
        }}
      />
    </ScrollView>
  );
}
