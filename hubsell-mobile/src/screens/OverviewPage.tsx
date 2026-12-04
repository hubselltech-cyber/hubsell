import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import { useRouter, type Href } from "expo-router";
import Animated, { FadeInDown } from "react-native-reanimated";
import Svg, {
  Defs,
  LinearGradient,
  RadialGradient,
  Rect,
  Stop,
} from "react-native-svg";
import { hapticTap } from "@/lib/haptics";
import { fetchExpenses } from "@/api/expenses";
import { fetchAnalytics, fetchOverview } from "@/api/finance";
import { fetchReturnsSummary } from "@/api/warehouse";
import { fetchChannels } from "@/api/channels";
import { fetchMe } from "@/api/auth";
import { enablePos } from "@/api/pos";
import { ApiError, isPlanLockedError } from "@/api/client";
import { PlanLockedCard } from "@/components/PlanLockedCard";
import type {
  AnalyticsResponse,
  ChannelListItem,
  ChannelName,
  OverviewAnalytics,
  ReturnsSummaryResponse,
} from "@/types/api";
import { rangeFor, yesterdayRange } from "@/lib/dates";
import { compactMoney, groupVN } from "@/lib/format";
import { useAutoRefresh } from "@/lib/useAutoRefresh";
import { useAuth } from "@/auth/AuthContext";
import { accessOf } from "@/lib/permissions";
import { useChannelColors } from "@/theme/channel-colors";
import { DonutChart } from "@/components/DonutChart";
import { DeltaPill } from "@/components/DeltaPill";
import { Card } from "@/components/Card";
import { MissingCostPrompt } from "@/components/MissingCostPrompt";
import { OnboardingChoice } from "@/components/OnboardingChoice";
import { Sparkline } from "@/components/Sparkline";
import { CHANNEL_LABEL } from "@/lib/labels";
import { RAISED_SHADOW, TABULAR } from "@/theme/tokens";

/**
 * Vị trí sàn FIX CỨNG (chốt 13/08): sàn không có đơn vẫn đứng nguyên chỗ với
 * số 0 — chỉ con số và donut thay đổi, layout không bao giờ nhảy. Thứ tự
 * ĐÚNG như legend Tỷ trọng kênh trên web (ChannelShareCard).
 */
const FIXED_CHANNELS: ChannelName[] = ["SHOPEE", "TIKTOK", "LAZADA"];

/* 28/10/2026: nối gian làm NGAY TRONG APP (màn /channels) — thẻ "chưa có gian"
   không còn mở app.hubsell.vn (08/10 Apple 3.1.1 từng soi link sang web; 1.3.1
   thêm lại nút web vì chưa có màn nối). Nay app tự nối nên bỏ hẳn link web. */

/**
 * TỔNG QUAN HÔM NAY — trang đầu tiên chủ shop nhìn thấy khi mở app.
 * Trả lời 3 câu hỏi buổi sáng: hôm nay bán được bao nhiêu? bao nhiêu đơn đang
 * ở đâu? kênh nào đang gánh? (+ đơn hoàn nào cần để mắt)
 *
 * NGUỒN SỐ — hai endpoint, cùng kỳ "hôm nay":
 *   · TIỀN (Doanh thu · Tổng chi phí · Lợi nhuận) = GET /api/finance/analytics
 *     — ĐÚNG 4 thẻ Báo cáo dòng tiền của trang Tài chính (FinancePage), nên
 *     mở Tài chính chọn "Hôm nay" là khớp từng đồng. Trước 05/10 hero đọc
 *     totalRevenue của /api/analytics — số đó là GIÁ TRỊ ĐƠN GỐC (= thẻ "Tổng
 *     giá trị sản phẩm", chưa trừ sàn khấu trừ) nên "Doanh thu hôm nay" cao
 *     hơn ô Doanh thu bên Tài chính (anh Trung phát hiện 05/10).
 *   · ĐƠN (số đơn, số món, phễu, đơn theo sàn, trend 14 ngày) = GET
 *     /api/analytics — như Tổng quan web (frontend/src/app/page.tsx).
 * Trước 03/10 trang này đọc /realized-pnl (Lãi/Lỗ THỰC HIỆN — chỉ đơn đã
 * giao/đã quyết toán) nên số luôn thấp hơn web và không có đơn mới trong ngày.
 *
 * Hero "Kết quả hôm nay" là BAND TỐI navy + glow mint — cùng bộ nhận diện với
 * orb Trợ lý và band tối landing (chốt 21/08), giữ nguyên ở cả hai theme.
 */

/**
 * PHỄU VẬN HÀNH HÔM NAY — đúng 6 bước, đúng nhãn của PipelineStrip trên web
 * (frontend/src/app/page.tsx): đơn phát sinh trong ngày đang ở bước nào.
 * Σ 4 bước giao + Hoàn/Trả + Đơn hủy = tổng đơn trong ngày (phân hoạch loại
 * trừ nhau, backend/src/routes/analytics.ts).
 */
type PipelineKey = keyof OverviewAnalytics["pipeline"];
const PIPELINE_STAGES: { key: PipelineKey; label: string; color: string; dot: string }[] = [
  { key: "PENDING", label: "Chờ xác nhận", color: "text-amber-600 dark:text-amber-400", dot: "#f59e0b" },
  { key: "PROCESSED", label: "Đang xử lý", color: "text-sky-600 dark:text-sky-400", dot: "#0ea5e9" },
  { key: "SHIPPING", label: "Đang giao", color: "text-indigo-600 dark:text-indigo-400", dot: "#6366f1" },
  { key: "DELIVERED", label: "Thành công", color: "text-emerald-600 dark:text-emerald-400", dot: "#10b981" },
  { key: "RETURNING", label: "Hoàn / Trả", color: "text-amber-700 dark:text-amber-300", dot: "#d97706" },
  { key: "CANCELLED", label: "Đơn hủy", color: "text-red-500 dark:text-red-400", dot: "#ef4444" },
];

/**
 * Nền hero: gradient navy sâu + vầng glow mint mờ góc phải. Kích thước SVG
 * lấy từ onLayout của card — width/height "100%" của RN-SVG đo sai khi card
 * đổi cỡ theo nội dung (đã dính trên nút quét trang Kho).
 */
function HeroBackdrop({ width, height }: { width: number; height: number }) {
  if (width <= 0 || height <= 0) return null;
  return (
    <Svg width={width} height={height} style={{ position: "absolute" }}>
      <Defs>
        <LinearGradient id="hero-bg" x1="0" y1="0" x2="1" y2="1">
          <Stop offset="0" stopColor="#0b1626" />
          <Stop offset="1" stopColor="#122036" />
        </LinearGradient>
        <RadialGradient id="hero-glow" cx="85%" cy="0%" r="70%">
          <Stop offset="0" stopColor="#34d399" stopOpacity={0.22} />
          <Stop offset="1" stopColor="#34d399" stopOpacity={0} />
        </RadialGradient>
      </Defs>
      <Rect x="0" y="0" width={width} height={height} fill="url(#hero-bg)" />
      <Rect x="0" y="0" width={width} height={height} fill="url(#hero-glow)" />
    </Svg>
  );
}

export function OverviewPage({ goWarehouse }: { goWarehouse: () => void }) {
  const { user } = useAuth();
  // Nhân viên chỉ có quyền Tổng quan vẫn mở được trang này; từng khối bên dưới hiện
  // theo đúng quyền của API nuôi nó (23/11/2026) — không có quyền thì KHÔNG gọi API
  // đó (gọi là 403, đẩy cả trang vào ô lỗi) và khối đó ẩn đi:
  //   khối tiền (hero + thẻ Chi phí)  → Báo cáo dòng tiền
  //   thẻ đơn hoàn                    → Đối soát đơn hoàn
  //   ô Gian hàng                     → chỉ chủ shop (nối gian là việc của chủ)
  //   ô Giá vốn / Chi phí vận hành    → Cấu hình Giá vốn / Thu chi vận hành
  const access = accessOf(user);
  const canMoney = access.finance;
  const canReturns = access.returns;
  const canExpenses = access.expenses;
  const isOwner = access.owner;
  const router = useRouter();
  const channelColors = useChannelColors();
  const { width } = useWindowDimensions();
  const [analytics, setAnalytics] = useState<OverviewAnalytics | null>(null);
  // Gian hàng (trạng thái nối) cho ô "Gian hàng" — route nhẹ, không đếm đơn.
  const [channels, setChannels] = useState<ChannelListItem[] | null>(null);
  // 4 thẻ Báo cáo dòng tiền hôm nay + hôm qua (để tính ▲/▼ doanh thu)
  const [money, setMoney] = useState<AnalyticsResponse["breakdown"] | null>(null);
  const [prevMoney, setPrevMoney] = useState<AnalyticsResponse["breakdown"] | null>(null);
  const [returns, setReturns] = useState<ReturnsSummaryResponse["summary"] | null>(null);
  // Tổng CHI vận hành tháng này cho ô "Chi phí vận hành" (12/11/2026); null = chưa biết
  // (đang tải, gói khóa, không có quyền) → ô vẫn bấm được, chỉ không khoe số.
  const [opexMonth, setOpexMonth] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  // Shop vừa đăng ký, chưa uỷ quyền gian nào → backend trả 409 NO_CHANNEL cho
  // mọi API số liệu. Hiện thẻ hướng dẫn thay vì câu lỗi thô.
  const [noChannel, setNoChannel] = useState(false);
  // Chủ shop MỚI (đăng ký từ mốc 13:30 04/12/2026) chưa có gian nào → màn CHỌN "Bán trên sàn" / "Bán tại cửa hàng"
  // thay cho thẻ "Liên kết gian hàng ngay" (04/12/2026, lát 2 app). Ai thuộc nhóm này do MÁY CHỦ quyết: cờ
  // `onboardingChoice` của /api/auth/me. Chỉ hỏi /me khi shop đang ở trạng thái chưa có gian; hỏi hỏng / máy chủ cũ
  // chưa có cờ → giữ thẻ cũ.
  const [choice, setChoice] = useState(false);
  const choiceAsked = useRef(false);
  const [openingStore, setOpeningStore] = useState(false);
  const [storeError, setStoreError] = useState("");
  // Gói hết hạn quá ân hạn / vượt trần → /api/finance/analytics trả 403
  // PLAN_LOCKED. CHỈ khối tiền (hero + Chi phí) đổi thành thẻ khóa; số đơn,
  // phễu, tỷ trọng kênh, đơn hoàn (API không bị khóa) vẫn hiện bình thường.
  const [planLocked, setPlanLocked] = useState<string | null>(null);

  /**
   * mode: "first" = lần đầu (spinner thay nội dung) · "pull" = kéo xuống (vòng
   * xoay RefreshControl) · "silent" = tải NỀN (giữ nguyên số cũ trên màn, chỉ
   * thay khi có số mới — như web refetch ngầm, không nháy).
   */
  const reqSeq = useRef(0); // lượt tải cũ về muộn không được ghi đè lượt mới
  const load = useCallback(async (mode: "first" | "pull" | "silent" = "first") => {
    const seq = ++reqSeq.current;
    if (mode === "pull") setRefreshing(true);
    else if (mode === "first") setLoading(true);
    if (mode !== "silent") setError("");
    try {
      const { from, to } = rangeFor("today");
      const yd = yesterdayRange();
      let lockedMsg: string | null = null;
      const month = rangeFor("month");
      const [ana, fin, prevFin, ret, chs, opex] = await Promise.all([
        // Số ĐƠN hôm nay + kỳ trước (hôm qua) để tính ▲/▼ số đơn + trend 14
        // ngày cho sparkline + phễu + đơn theo sàn cho donut.
        fetchOverview(from, to),
        // Số TIỀN hôm nay = 4 thẻ Báo cáo dòng tiền (cùng nguồn trang Tài chính).
        // Gói bị khóa → null + nhớ câu backend, các khối khác vẫn tải tiếp.
        canMoney
          ? fetchAnalytics(from, to).catch((e: unknown) => {
              if (!isPlanLockedError(e)) throw e;
              lockedMsg = e.message;
              return null;
            })
          : null,
        // Hôm qua chỉ để so ▲/▼ doanh thu — hỏng thì bỏ pill, không che màn.
        canMoney ? fetchAnalytics(yd.from, yd.to).catch(() => null) : null,
        canReturns ? fetchReturnsSummary() : null,
        // Hỏng thì giữ ô Gian hàng ở trạng thái "—", không che màn.
        isOwner ? fetchChannels().catch(() => null) : null,
        // Khoản chi vận hành tháng này — hỏng / bị khóa thì ô chỉ mất con số.
        canExpenses ? fetchExpenses(month.from, month.to).catch(() => null) : null,
      ]);
      if (seq !== reqSeq.current) return;
      setAnalytics(ana);
      if (chs) setChannels(chs);
      setOpexMonth(
        opex ? opex.reduce((sum, e) => (e.direction === "EXPENSE" ? sum + e.amount : sum), 0) : null
      );
      setMoney(fin?.breakdown ?? null);
      setPrevMoney(prevFin?.breakdown ?? null);
      setReturns(ret?.summary ?? null);
      setError("");
      setNoChannel(false);
      setPlanLocked(lockedMsg);
    } catch (err) {
      if (seq !== reqSeq.current) return;
      if (
        err instanceof ApiError &&
        err.status === 409 &&
        (err.body as { code?: string } | null)?.code === "NO_CHANNEL"
      ) {
        // Hỏi cờ MỘT lần cho tới khi có câu trả lời — lượt tải nền mỗi phút không gọi lại /me.
        if (isOwner && !choiceAsked.current) {
          const me = await fetchMe().catch(() => null);
          if (seq !== reqSeq.current) return;
          if (me) {
            choiceAsked.current = true;
            setChoice(me.onboardingChoice === true);
          }
        }
        setNoChannel(true);
        return;
      }
      // Tải nền hỏng (mất mạng chốc lát) thì giữ số cũ, không đẩy lỗi che màn.
      if (mode !== "silent") {
        setError(
          err instanceof ApiError ? err.message : "Có lỗi xảy ra, kéo xuống thử lại"
        );
      }
    } finally {
      if (seq === reqSeq.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [canMoney, canReturns, canExpenses, isOwner]);

  useEffect(() => {
    void load("first");
  }, [load]);

  /**
   * Khách chọn "Bán tại cửa hàng": bật gian "Cửa hàng" (mở khóa kho + quầy cho shop chưa nối sàn) rồi đưa tới
   * Kho › Tồn kho — ở đó có nút "Thêm sản phẩm". Tổng quan tải lại ngay phía sau để khi quay về đã hết màn chọn.
   * Bật hỏng thì ở lại, báo ngay dưới hai thẻ, bấm lại được (máy chủ: gọi nhiều lần vẫn một gian).
   */
  const chooseStore = async () => {
    if (openingStore) return;
    hapticTap();
    setOpeningStore(true);
    setStoreError("");
    try {
      await enablePos();
      router.navigate("/(admin)/warehouse?tab=stock" as Href);
      void load("first");
    } catch (err) {
      setStoreError(
        err instanceof ApiError ? err.message : "Chưa mở được cửa hàng — kiểm tra mạng rồi bấm lại"
      );
    } finally {
      setOpeningStore(false);
    }
  };

  // Số tươi như web: tải lại nền khi app quay lại foreground, khi tab được
  // focus lại và định kỳ mỗi 60s (web: staleTime 30s + refetch on focus).
  useAutoRefresh(() => void load("silent"));

  const today = new Date();
  const WEEKDAYS = ["Chủ nhật", "Thứ hai", "Thứ ba", "Thứ tư", "Thứ năm", "Thứ sáu", "Thứ bảy"];
  const dateLabel = `${WEEKDAYS[today.getDay()]}, ${today.getDate()}/${today.getMonth() + 1}/${today.getFullYear()}`;
  // Số đơn + doanh thu hôm nay theo từng SÀN (gộp các gian cùng sàn — như
  // ChannelShareCard web), trên danh sách sàn CỐ ĐỊNH
  const byPlatform = new Map<string, { count: number; revenue: number }>();
  for (const r of analytics?.ordersByChannel ?? []) {
    const cur = byPlatform.get(r.channelName) ?? { count: 0, revenue: 0 };
    byPlatform.set(r.channelName, {
      count: cur.count + r.count,
      revenue: cur.revenue + r.revenue,
    });
  }
  // 3 sàn cố định + kênh NGOÀI danh sách có tiền (Offline, gian đã xoá "KHÁC")
  // — như ChannelShareCard web; trước đây bỏ qua nên tâm donut + % các sàn
  // lệch web khi shop có đơn Offline (rà 26/10/2026).
  const extraChannels = [...byPlatform.keys()].filter(
    (k) => !(FIXED_CHANNELS as string[]).includes(k) && (byPlatform.get(k)?.revenue ?? 0) > 0
  );
  const channelRows: { channel: string; count: number; revenue: number }[] = [
    ...FIXED_CHANNELS,
    ...extraChannels,
  ].map((ch) => ({
    channel: ch,
    count: byPlatform.get(ch)?.count ?? 0,
    revenue: byPlatform.get(ch)?.revenue ?? 0,
  }));
  const channelLabel = (ch: string) =>
    (CHANNEL_LABEL as Record<string, string>)[ch] ?? "Khác";
  const channelColor = (ch: string) =>
    (channelColors as Record<string, string | undefined>)[ch] ?? "#94a3b8";
  const returningTotal = (returns?.AWAITING ?? 0) + (returns?.RECEIVED ?? 0);
  // Ba số TIỀN đọc từ CÙNG một nguồn với 4 thẻ Tài chính (hôm nay):
  //   Doanh thu = thẻ "Doanh thu" (giá trị đơn − sàn khấu trừ), KHÔNG phải
  //   "Tổng giá trị sản phẩm"; Chi phí = thẻ "Chi phí"; Lợi nhuận = thẻ "Lợi
  //   nhuận ròng tạm tính". Lấy lẻ một số từ nguồn khác là % chiếm / biên lệch.
  const revenue = money?.revenue.total ?? 0;
  const netProfit = money?.profit.total ?? 0;
  const totalExpense = money?.costs.total ?? 0;
  // Hôm qua tải hỏng (mạng/429) → null → DeltaPill ẨN, không được hiện "mới"
  // như thể hôm qua = 0 (web: previous == null → không vẽ chip).
  const prevRevenue = prevMoney ? prevMoney.revenue.total : null;
  const orderCount = analytics?.activeOrderCount ?? 0;
  const itemQuantity = analytics?.itemQuantity ?? 0;
  const prevOrders = analytics?.previous?.activeOrderCount ?? 0;
  const pct1 = (part: number) =>
    revenue > 0 ? String(Math.round((part / revenue) * 1000) / 10).replace(".", ",") : null;
  // "Chiếm X% doanh thu" / "biên ròng" — cùng mẫu số với BreakdownTile Tài chính.
  const costRatio = pct1(totalExpense);
  const margin = pct1(netProfit);
  const missingCostOrders = money?.profit.missingCost?.orderCount ?? 0;
  // Sparkline lãi/ngày = doanh thu − chi phí trên trend 14 NGÀY — cùng dữ liệu
  // và cùng công thức với đường sóng dưới thẻ "Lợi nhuận dự kiến" web.
  const trendProfits = (analytics?.trend ?? []).map((d) => d.revenue - (d.cost ?? 0));
  const channelTotalRevenue = channelRows.reduce((sum, r) => sum + r.revenue, 0);
  const pipeline = analytics?.pipeline;
  const [heroSize, setHeroSize] = useState({ w: 0, h: 0 });
  // Ô Gian hàng: ưu tiên việc cần làm — rớt kết nối (đỏ) > đang kéo (vàng) > số đang nối.
  const channelTile = (() => {
    if (!channels) return { value: "—", tone: "muted" as const };
    const live = channels.filter((c) => !c.hibernatedAt);
    const down = live.filter((c) => c.status !== "ACTIVE" || c.needsReauth).length;
    const pulling = live.filter((c) => c.status === "ACTIVE" && c.historyBackfillPending).length;
    if (down > 0) return { value: `${groupVN(down)} mất kết nối`, tone: "bad" as const };
    if (pulling > 0) return { value: `Đang kéo ${groupVN(pulling)} gian`, tone: "warn" as const };
    return { value: `${groupVN(live.length)} đang nối`, tone: "muted" as const };
  })();
  // Số đơn thiếu giá vốn đi theo khối tiền — không có quyền khối tiền thì không khoe "Đủ giá vốn".
  const costTile = !canMoney
    ? { value: "Xem, nhập giá vốn", tone: "muted" as const }
    : missingCostOrders > 0
      ? { value: `${groupVN(missingCostOrders)} đơn chưa có giá`, tone: "warn" as const }
      : { value: "Đủ giá vốn", tone: "muted" as const };
  // Các ô THIẾT LẬP người này được vào — xếp 2 ô một hàng, hàng lẻ có ô trống giữ chỗ.
  const setupTiles: {
    key: string;
    short: string;
    icon: React.ComponentProps<typeof Ionicons>["name"];
    label: string;
    value: string;
    tone: "bad" | "warn" | "muted";
    href: string;
    /** Đích là một TAB của thanh dưới (không phải màn chồng lên) → chuyển tab, không đẩy thêm màn. */
    toTab?: boolean;
  }[] = [];
  if (isOwner) {
    setupTiles.push({
      key: "channels",
      short: "Gian hàng",
      icon: "storefront",
      label: "Gian hàng",
      value: channelTile.value,
      tone: channelTile.tone,
      href: "/channels",
    });
  }
  if (access.costPrices) {
    setupTiles.push({
      key: "cost",
      short: "Giá vốn",
      icon: "pricetag",
      label: "Giá vốn",
      value: costTile.value,
      tone: costTile.tone,
      href: "/cost-prices",
    });
  }
  if (canExpenses) {
    setupTiles.push({
      key: "expenses",
      short: "Chi phí",
      icon: "wallet",
      label: "Chi phí vận hành",
      value:
        opexMonth === null
          ? "Đóng gói, lương…"
          : opexMonth > 0
            ? `Tháng này ${compactMoney(opexMonth)}`
            : "Chưa nhập tháng này",
      tone: "muted",
      href: "/expenses",
    });
  }
  // Lối tắt vào Kho › Bán tại quầy (03/12/2026, anh Trung: "đặt ngay bên dưới mục Giá vốn"). Cửa chính của quầy
  // là tab Kho — thu ngân không có Tổng quan. Ô này KHÔNG gọi máy chủ: không thêm lượt gọi cho shop không dùng quầy.
  if (access.pos) {
    setupTiles.push({
      key: "pos",
      short: "Quầy",
      icon: "cart",
      label: "Bán tại quầy",
      value: "Xem hóa đơn",
      tone: "muted",
      href: "/(admin)/warehouse?tab=pos",
      toTab: true,
    });
  }
  const setupRows: (typeof setupTiles)[] = [];
  for (let i = 0; i < setupTiles.length; i += 2) setupRows.push(setupTiles.slice(i, i + 2));
  // Bề rộng sparkline = màn hình − padding trang (16×2) − padding hero (20×2)
  const sparkW = Math.min(width, 480) - 72;

  return (
    <ScrollView
      className="flex-1 bg-slate-50 dark:bg-slate-950"
      contentContainerStyle={{ padding: 16, paddingBottom: 96 }}
      refreshControl={
        <RefreshControl refreshing={refreshing} onRefresh={() => load("pull")} />
      }
    >
      <Text className="text-base font-semibold text-slate-900 dark:text-slate-100">
        Xin chào, {user?.fullName ?? "chủ shop"} 👋
      </Text>
      <Text className="mb-4 text-xs text-slate-500 dark:text-slate-400">{dateLabel}</Text>

      {loading ? (
        <View className="items-center py-16">
          <ActivityIndicator size="large" color="#64748b" />
        </View>
      ) : noChannel && isOwner && choice ? (
        <OnboardingChoice
          onConnect={() => {
            hapticTap();
            router.push("/channels" as Href);
          }}
          onStore={() => void chooseStore()}
          opening={openingStore}
          error={storeError}
          onReload={() => void load("first")}
        />
      ) : noChannel ? (
        <Card className="items-center p-6">
          <View className="mb-3 h-14 w-14 items-center justify-center rounded-2xl bg-emerald-100 dark:bg-emerald-500/15">
            <Ionicons name="storefront-outline" size={28} color="#059669" />
          </View>
          <Text className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Chưa có gian hàng nào
          </Text>
          <Text className="mt-1.5 text-center text-xs leading-5 text-slate-500 dark:text-slate-400">
            {isOwner
              ? "Kết nối Shopee, TikTok Shop hoặc Lazada ngay tại đây — đơn hàng, đối soát và danh mục sản phẩm sẽ tự về trong vài phút, không cần cài gì thêm."
              : "Chủ shop chưa kết nối gian hàng nào. Khi chủ shop nối Shopee, TikTok Shop hoặc Lazada, số liệu sẽ tự hiện ở đây."}
          </Text>
          {/* 28/10: nối gian ngay trong app (trước 1.3.1 mở app.hubsell.vn). Nối gian là việc của chủ shop. */}
          {isOwner ? (
          <Pressable
            className="mt-4 flex-row items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 active:opacity-80"
            onPress={() => {
              hapticTap();
              router.push("/channels" as Href);
            }}
            accessibilityRole="button"
          >
            <Ionicons name="link-outline" size={16} color="#fff" />
            <Text className="text-sm font-semibold text-white">Liên kết gian hàng ngay</Text>
          </Pressable>
          ) : null}
          <Pressable className="mt-3" onPress={() => void load("first")} hitSlop={8}>
            <Text className="text-xs font-medium text-emerald-600 dark:text-emerald-400">
              {isOwner ? "Đã kết nối xong, tải lại" : "Tải lại"}
            </Text>
          </Pressable>
        </Card>
      ) : error ? (
        <Card className="items-center p-6">
          <Text className="text-center text-sm text-red-500 dark:text-red-400">{error}</Text>
        </Card>
      ) : (
        <>
          {/* HERO Kết quả hôm nay — band tối cả hai theme, bố cục 2 CỘT
              Doanh thu | Lợi nhuận (chốt 13/08), sparkline lãi 7 ngày dưới đáy.
              Các khối vào trang so le 60ms — đủ thấy nhịp, không đủ gây chờ.
              Gói bị khóa → thẻ khóa đứng đúng chỗ hero, phần đơn bên dưới giữ nguyên. */}
          {!canMoney ? null : planLocked ? (
            <Animated.View entering={FadeInDown.duration(280)} className="mb-3">
              <PlanLockedCard message={planLocked} onRetry={() => void load("first")} />
            </Animated.View>
          ) : (
          <Animated.View entering={FadeInDown.duration(280)}>
            <View
              className="mb-3 overflow-hidden rounded-3xl border border-white/10 bg-[#0b1626] p-5"
              style={RAISED_SHADOW}
              onLayout={(e) =>
                setHeroSize({
                  w: e.nativeEvent.layout.width,
                  h: e.nativeEvent.layout.height,
                })
              }
            >
              <HeroBackdrop width={heroSize.w} height={heroSize.h} />
              <View className="flex-row items-center gap-2">
                {/* PNG logo nền trắng vuông — bo góc kiểu app icon trên band tối */}
                <Image
                  source={require("@/assets/images/logo-hubsell.png")}
                  style={{ width: 26, height: 26, borderRadius: 7 }}
                  contentFit="contain"
                />
                <Text className="flex-1 text-sm font-semibold text-white">
                  Kết quả hôm nay
                </Text>
                <View className="rounded-full bg-white/10 px-2.5 py-1">
                  <Text className="text-[11px] font-semibold text-emerald-300" style={TABULAR}>
                    {groupVN(orderCount)} đơn{itemQuantity > 0 ? ` · ${groupVN(itemQuantity)} SP` : ""}
                  </Text>
                </View>
              </View>
              <View className="mt-5 flex-row">
                <View className="flex-1">
                  <Text className="text-xs text-slate-400">Doanh thu hôm nay</Text>
                  <Text className="mt-1 text-[28px] font-bold text-white" style={TABULAR}>
                    {compactMoney(revenue)}
                  </Text>
                  <View className="mt-2 flex-row">
                    <DeltaPill onDark current={revenue} previous={prevRevenue} />
                  </View>
                </View>
                <View className="mx-4 w-px bg-white/10" />
                <View className="flex-1">
                  <Text className="text-xs text-slate-400">Lợi nhuận dự kiến</Text>
                  <Text
                    className={`mt-1 text-[28px] font-bold ${
                      netProfit < 0 ? "text-red-400" : "text-emerald-300"
                    }`}
                    style={TABULAR}
                  >
                    {compactMoney(netProfit)}
                  </Text>
                  <Text className="mt-2 text-[10px] text-slate-400" style={TABULAR}>
                    {missingCostOrders > 0
                      ? `${groupVN(missingCostOrders)} đơn chưa có giá vốn — tạm tính giá vốn 0 đ`
                      : margin !== null
                        ? `Biên lợi nhuận ${margin}%`
                        : "Sau giá vốn & chi phí"}
                  </Text>
                </View>
              </View>
              {/* Chỉ vẽ HÌNH DÁNG nhịp lãi như web, KHÔNG in tổng 14 ngày: tổng đó
                  tính theo lãi/ngày của /api/analytics (không có thu khác, thuế dự
                  phòng) nên khác số "Lợi nhuận dự kiến" ngay trên — khách cộng tay
                  thấy lệch (rà 26/10). Màu theo dấu lợi nhuận hôm nay như web. */}
              {trendProfits.length >= 2 ? (
                <View className="mt-4 border-t border-white/10 pt-3">
                  <Text className="mb-1 text-[10px] text-slate-400">
                    Nhịp lãi 14 ngày gần nhất
                  </Text>
                  <Sparkline
                    data={trendProfits}
                    width={sparkW}
                    height={40}
                    color={netProfit < 0 ? "#f87171" : "#34d399"}
                    gradientId="hero-spark"
                  />
                </View>
              ) : null}
            </View>
          </Animated.View>
          )}

          {/* Hai thẻ KPI: Đơn hàng (+ số món, ▲/▼ so hôm qua — /api/analytics)
              và Chi phí (= thẻ "Chi phí" Tài chính, chiếm % doanh thu) */}
          <Animated.View
            entering={FadeInDown.duration(280).delay(60)}
            className="mb-3 flex-row gap-2"
          >
            <Card className="flex-1 p-3.5">
              <Text className="text-[11px] text-slate-500 dark:text-slate-400">Đơn hàng</Text>
              <View className="mt-1 flex-row flex-wrap items-baseline gap-x-1.5">
                <Text className="text-xl font-bold text-slate-900 dark:text-slate-100" style={TABULAR}>
                  {groupVN(orderCount)}
                </Text>
                {itemQuantity > 0 ? (
                  <Text className="text-[11px] text-slate-400 dark:text-slate-500" style={TABULAR}>
                    · {groupVN(itemQuantity)} sản phẩm
                  </Text>
                ) : null}
              </View>
              <View className="mt-1.5 flex-row">
                <DeltaPill current={orderCount} previous={prevOrders} />
              </View>
            </Card>
            {canMoney ? (
            <Card className="flex-1 p-3.5">
              <Text className="text-[11px] text-slate-500 dark:text-slate-400">Chi phí</Text>
              <Text
                className="mt-1 text-xl font-bold text-slate-900 dark:text-slate-100"
                style={TABULAR}
              >
                {planLocked ? "—" : compactMoney(totalExpense)}
              </Text>
              <Text className="mt-1.5 text-[10px] text-slate-400 dark:text-slate-500" style={TABULAR}>
                {planLocked
                  ? "Đang tạm khóa"
                  : costRatio !== null
                    ? `Chiếm ${costRatio}% doanh thu`
                    : "Giá vốn + vận hành + quảng cáo"}
              </Text>
            </Card>
            ) : null}
          </Animated.View>

          {/* PHỄU VẬN HÀNH HÔM NAY — đơn phát sinh trong ngày đang ở bước nào,
              6 bước đúng như PipelineStrip web (đổi từ 4 ô đếm TOÀN BỘ đơn
              trước đây — số đó lệch web nên seller thắc mắc, anh Trung 03/10) */}
          <Animated.View entering={FadeInDown.duration(280).delay(90)}>
            <Card className="mb-3 p-4">
              <Text className="mb-3 text-sm font-semibold text-slate-900 dark:text-slate-100">
                Phễu vận hành hôm nay
              </Text>
              <View className="flex-row flex-wrap">
                {PIPELINE_STAGES.map((st, i) => (
                  <View
                    key={st.key}
                    className={`w-1/3 items-center py-2 ${i < 3 ? "border-b border-slate-100 dark:border-slate-800" : ""}`}
                  >
                    <View className="flex-row items-center gap-1.5">
                      <View className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: st.dot }} />
                      <Text className={`text-lg font-bold ${st.color}`} style={TABULAR}>
                        {groupVN(pipeline?.[st.key] ?? 0)}
                      </Text>
                    </View>
                    <Text className="text-[10px] text-slate-500 dark:text-slate-400">{st.label}</Text>
                  </View>
                ))}
              </View>
            </Card>
          </Animated.View>

          {/* Tỷ trọng kênh hôm nay — vị trí sàn CỐ ĐỊNH, chỉ số nhảy */}
          <Animated.View entering={FadeInDown.duration(280).delay(120)}>
            <Card className="mb-3 p-4">
              <Text className="mb-3 text-sm font-semibold text-slate-900 dark:text-slate-100">
                Tỷ trọng kênh hôm nay
              </Text>
              {/* Lát = GIÁ TRỊ ĐƠN từng sàn (như bán nguyệt web), không phải số
                  đơn. Là giá trị gốc chưa trừ sàn khấu trừ (ordersByChannel của
                  /api/analytics) nên ghi "giá trị đơn", không ghi "doanh thu" để
                  khỏi lệch với hero phía trên. */}
              <DonutChart
                size={150}
                centerLabel={compactMoney(channelTotalRevenue)}
                centerSub="giá trị đơn"
                slices={channelRows.map((r) => ({
                  label: channelLabel(r.channel),
                  value: r.revenue,
                  color: channelColor(r.channel),
                }))}
              />
              <View className="mt-4">
                {/* Cụm số đứng NGAY CẠNH tên sàn — không kéo giãn hai đầu màn
                    hình bắt mắt người dùng nhảy qua nhảy lại (góp ý 13/08) */}
                {channelRows.map((r) => {
                  // "Chưa có đơn" theo SỐ ĐƠN như LegendTile web — sàn có đơn 0 ₫
                  // (quà tặng) vẫn là có đơn; % lấy 1 chữ số lẻ như web.
                  const idle = r.count <= 0;
                  const share =
                    channelTotalRevenue > 0
                      ? String(Math.round((r.revenue / channelTotalRevenue) * 1000) / 10).replace(".", ",")
                      : "0";
                  // Cùng 3 dòng với LegendTile web: doanh thu · %, số đơn · TB/đơn
                  return (
                    <View
                      key={r.channel}
                      className="flex-row items-center gap-3 border-t border-slate-100 dark:border-slate-800 py-2.5"
                    >
                      <View
                        className="h-2.5 w-2.5 rounded-full"
                        style={{
                          backgroundColor: channelColor(r.channel),
                          opacity: idle ? 0.4 : 1,
                        }}
                      />
                      {/* Tên sàn KHÔNG đặt bề ngang cứng (trước w-16 = 64 px: máy chữ to
                          gãy "Shope / e") — giữ nguyên chữ, không bao giờ co hay xuống dòng. */}
                      <Text
                        numberOfLines={1}
                        className={`shrink-0 text-[13px] font-medium ${
                          idle ? "text-slate-400 dark:text-slate-500" : "text-slate-700 dark:text-slate-300"
                        }`}
                      >
                        {channelLabel(r.channel)}
                      </Text>
                      <View className="min-w-0 flex-1 items-end">
                        <Text
                          numberOfLines={1}
                          className={`text-[13px] font-bold ${
                            idle ? "text-slate-300 dark:text-slate-600" : "text-slate-900 dark:text-slate-100"
                          }`}
                          style={TABULAR}
                        >
                          {compactMoney(r.revenue)}
                        </Text>
                        {/* Một dòng; hẹp thì co chữ (tối đa còn 80 %) thay vì cắt "TB 147 k/" */}
                        <Text
                          numberOfLines={1}
                          adjustsFontSizeToFit
                          minimumFontScale={0.8}
                          className="text-[11px] text-slate-500 dark:text-slate-400"
                          style={TABULAR}
                        >
                          {idle
                            ? "Chưa có đơn"
                            : `${share}% · ${groupVN(r.count)} đơn · TB ${compactMoney(Math.round(r.revenue / r.count))}/đơn`}
                        </Text>
                      </View>
                    </View>
                  );
                })}
              </View>
            </Card>
          </Animated.View>

          {/* Đơn hoàn cần để mắt — bấm sang trang Kho */}
          {canReturns ? (
          <Animated.View entering={FadeInDown.duration(280).delay(180)}>
            <Card
              className="flex-row items-center gap-3 p-4"
              onPress={() => {
                hapticTap();
                goWarehouse();
              }}
            >
              <View className="h-11 w-11 items-center justify-center rounded-xl bg-amber-100 dark:bg-amber-500/15">
                <Ionicons name="arrow-undo-outline" size={20} color="#d97706" />
              </View>
              <View className="flex-1">
                {/* Đếm TẤT CẢ đơn hoàn còn treo (mọi ngày), khác ô "Hoàn / Trả" của
                    phễu chỉ đếm đơn phát sinh hôm nay — ghi rõ để không bị so nhau. */}
                <Text className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {groupVN(returningTotal)} đơn hoàn đang xử lý (mọi ngày)
                </Text>
                <Text className="text-[11px] text-slate-500 dark:text-slate-400">
                  {returns?.AWAITING ?? 0} chờ về kho · {returns?.RECEIVED ?? 0} chờ
                  nhập kho
                  {returns && returns.overdue > 0
                    ? ` · ${returns.overdue} QUÁ HẠN`
                    : ""}
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color="#94a3b8" />
            </Card>
          </Animated.View>
          ) : null}

          {/* THIẾT LẬP — hai ô Gian hàng + Giá vốn (anh Trung 28/10, dời xuống CUỐI
              trang theo ý anh: trang chủ là nơi XEM số, việc thiết lập đứng sau).
              Ô mang TRẠNG THÁI (gian rớt đỏ / đang kéo vàng / thiếu giá vốn vàng /
              ổn xám) chứ không phải lối tắt chết. Hàng ngang bọc View thường vì
              Animated.View trên giả lập web không nhận className. */}
          {setupRows.length > 0 ? (
          <Animated.View entering={FadeInDown.duration(280).delay(210)} className="mt-5">
            <View className="mb-2 flex-row items-baseline justify-between px-1">
              <Text className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                Thiết lập
              </Text>
              <Text className="text-[11px] text-slate-400 dark:text-slate-500">
                {setupTiles.map((t) => t.short).join(" · ")}
              </Text>
            </View>
            {/* Ô nào cũng CÙNG CỠ (anh Trung 12/11: "cùng kích thước khối với Gian hàng, về sau
                còn thêm các mục khác bên cạnh") — hàng lẻ có ô trống giữ chỗ, đừng kéo ô ra hết hàng.
                Ô giữ chỗ mang CÙNG đệm + viền với ô thật: phần chia đều tính sau khi trừ đệm,
                ô trống không đệm sẽ hẹp hơn và làm ô bên cạnh rộng hơn 17 px. */}
            {setupRows.map((row, i) => (
              <View key={row[0].key} className={`flex-row gap-3 ${i > 0 ? "mt-3" : ""}`}>
                {row.map((t) => (
                  <QuickTile
                    key={t.key}
                    icon={t.icon}
                    label={t.label}
                    value={t.value}
                    tone={t.tone}
                    onPress={() => (t.toTab ? router.navigate(t.href as Href) : router.push(t.href as Href))}
                  />
                ))}
                {row.length < 2 ? <View className="flex-1 border border-transparent p-4" /> : null}
              </View>
            ))}
          </Animated.View>
          ) : null}

          {/* Hộp nhắc nhập giá vốn — chỉ khi hôm nay có đơn thiếu giá vốn, hỏi một
              lần, Bỏ qua = không hiện lại (luật web 02/10, không nhắc lúc nối gian). */}
          {user && !planLocked && canMoney && access.costPrices ? (
            <MissingCostPrompt
              userId={user.id}
              orderCount={missingCostOrders}
              onEnter={() => router.push("/cost-prices" as Href)}
            />
          ) : null}
        </>
      )}
    </ScrollView>
  );
}

/**
 * Ô THIẾT LẬP cuối Tổng quan: icon trong đĩa tròn tint, nhãn 14 px, dòng trạng
 * thái dạng viên thuốc có chấm màu (đỏ = rớt, vàng = đang chờ / thiếu, xanh
 * ngọc = ổn). Cả ô bấm được; mũi tên mờ ở góc chỉ để báo "đi tiếp".
 */
function QuickTile({
  icon,
  label,
  value,
  tone,
  onPress,
}: {
  icon: React.ComponentProps<typeof Ionicons>["name"];
  label: string;
  value: string;
  tone: "bad" | "warn" | "muted";
  onPress: () => void;
}) {
  const look = {
    bad: {
      disc: "bg-red-50 dark:bg-red-500/15",
      icon: "#dc2626",
      pill: "bg-red-50 dark:bg-red-500/15",
      text: "text-red-600 dark:text-red-300",
      dot: "#ef4444",
    },
    warn: {
      disc: "bg-amber-50 dark:bg-amber-500/15",
      icon: "#d97706",
      pill: "bg-amber-50 dark:bg-amber-500/15",
      text: "text-amber-700 dark:text-amber-300",
      dot: "#f59e0b",
    },
    muted: {
      disc: "bg-emerald-50 dark:bg-emerald-500/15",
      icon: "#059669",
      pill: "bg-slate-100 dark:bg-slate-800",
      text: "text-slate-600 dark:text-slate-300",
      dot: "#10b981",
    },
  }[tone];
  return (
    <Card
      className="flex-1 p-4"
      onPress={() => {
        hapticTap();
        onPress();
      }}
    >
      <View className="flex-row items-start justify-between">
        <View className={`h-12 w-12 items-center justify-center rounded-full ${look.disc}`}>
          <Ionicons name={icon} size={22} color={look.icon} />
        </View>
        <Ionicons name="arrow-forward" size={15} color="#cbd5e1" />
      </View>
      {/* Máy 320 px: nhãn dài tự co chữ một chút thay vì bị cắt "…" (chỉ có tác dụng trên máy thật). */}
      <Text
        className="mt-3 text-[15px] font-semibold text-slate-900 dark:text-slate-100"
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.85}
      >
        {label}
      </Text>
      <View className="mt-1.5 flex-row">
        <View className={`flex-row items-center gap-1.5 rounded-full py-1 pl-2 pr-2.5 ${look.pill}`} style={{ maxWidth: "100%" }}>
          <View className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: look.dot }} />
          <Text className={`text-[11px] font-medium ${look.text}`} numberOfLines={1} style={[TABULAR, { flexShrink: 1 }]}>
            {value}
          </Text>
        </View>
      </View>
    </Card>
  );
}
