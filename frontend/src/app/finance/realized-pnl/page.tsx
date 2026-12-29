"use client";

import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  BadgeCheck,
  ChevronLeft,
  ChevronRight,
  Download,
  Loader2,
  PackageOpen,
  RefreshCw,
  Search,
  TrendingDown,
} from "lucide-react";

import { LoadError, StaleDataNotice } from "@/components/shared/load-error";
import { AccessDenied } from "@/components/shared/access-denied";
import { AppShell } from "@/components/shell/app-shell";
import { DateRangePicker } from "@/components/shared/date-range-picker";
import { Refreshing } from "@/components/shared/refreshing";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { NativeSelect } from "@/components/ui/native-select";
import { PageHeaderBand, PageTabs } from "@/components/ui/page-tabs";
import { OverviewDashboard } from "@/components/finance/realized-pnl/OverviewDashboard";
import { CounterProfitTable } from "@/components/finance/realized-pnl/CounterProfitTable";
import { LazadaProfitTable } from "@/components/finance/realized-pnl/LazadaProfitTable";
import { ShopeeProfitTable } from "@/components/finance/realized-pnl/ShopeeProfitTable";
import { TiktokProfitTable } from "@/components/finance/realized-pnl/TiktokProfitTable";
import { LedgerPendingNotice, TruncatedNotice } from "@/components/finance/truncated-notice";
import { HistoryLoadingNotice } from "@/components/shared/history-loading-notice";
import {
  fetchChannels,
  fetchRealizedPnl,
  fetchRealizedPnlInsights,
  getStoredUser,
  getToken,
  type ChannelFilterQuery,
  type ChannelName,
  type PnlDetailRow,
  type ReconciliationStatus,
} from "@/lib/api";
import { can } from "@/lib/permissions";
import { defaultRange, rangeToQuery, type DateRange } from "@/lib/date-range";
import { qk } from "@/lib/query-keys";
import { useApiQuery } from "@/lib/use-api-query";
import { exportPnlRows, exportRealizedPnl } from "@/lib/excel";
import { formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";

type PnlTab = "overview" | "shopee" | "tiktok" | "lazada" | "counter";

const TABS: { key: PnlTab; label: string; platform: ChannelName | "ALL" }[] = [
  { key: "overview", label: "Tổng quan Lợi nhuận", platform: "ALL" },
  { key: "shopee", label: "Shopee", platform: "SHOPEE" },
  { key: "tiktok", label: "TikTok Shop", platform: "TIKTOK" },
  { key: "lazada", label: "Lazada", platform: "LAZADA" },
  // Hóa đơn Bán tại quầy (gian "Cửa hàng", 03/12/2026) — tab CHỈ hiện khi shop có gian ngoài sàn (xem visibleTabs).
  { key: "counter", label: "Cửa hàng", platform: "OFFLINE" },
];

/** Tab Cửa hàng: hóa đơn quầy không đi giao, không đối soát → chỉ còn hai lọc có nghĩa. */
const COUNTER_STATUS_KEYS: ReconciliationStatus[] = ["all", "cancelled"];

const STATUS_TABS: { key: ReconciliationStatus; label: string }[] = [
  { key: "all", label: "Tất cả" },
  { key: "delivered", label: "Giao thành công" },
  { key: "shipping", label: "Đang vận chuyển" },
  // Hai trục ĐỘC LẬP: "Đã hủy" lọc shippingStatus; "Hoàn/Trả" lọc theo trục
  // returnStatus + đơn có hoàn tiền (nhãn cũ "Đã hủy / Hoàn trả" gây hiểu nhầm
  // là gồm cả đơn hoàn — thực tế chỉ ra đơn hủy).
  { key: "cancelled", label: "Đã hủy" },
  { key: "returning", label: "Hoàn / Trả hàng" },
];

const PAGE_SIZES = [20, 50, 100];

function channelOf(platform: ChannelName | "ALL"): ChannelFilterQuery | undefined {
  return platform === "ALL" ? undefined : { channelName: platform };
}

export default function RealizedPnlPage() {
  const router = useRouter();
  const [tab, setTab] = useState<PnlTab>("overview");
  const [range, setRange] = useState<DateRange>(defaultRange);
  const [status, setStatus] = useState<ReconciliationStatus>("all");
  const [lossOnly, setLossOnly] = useState(false);
  // "Đã đối soát" (29/12/2026): nút BẬT / TẮT như "Lợi nhuận âm", không nằm trong nhóm trạng thái —
  // đối soát là trục riêng nên chồng được với Giao thành công / Hoàn-Trả / Lợi nhuận âm.
  const [settledOnly, setSettledOnly] = useState(false);
  // Tìm theo mã đơn: searchInput là ô gõ, search là giá trị đã debounce 400ms
  // (tránh dội API theo từng phím).
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [exporting, setExporting] = useState(false);
  // Đơn đang tích chọn — lưu cả object để xuất Excel không cần gọi lại API.
  const [selected, setSelected] = useState<Map<string, PnlDetailRow>>(new Map());

  const platform = TABS.find((t) => t.key === tab)!.platform;
  const allowed = can(getStoredUser(), "finance.realized-pnl");

  // Tab "Cửa hàng" chỉ hiện với shop có gian ngoài sàn (đã bật Bán tại quầy) — shop chỉ bán sàn không thấy tab rỗng.
  // Cùng ô cache 5 phút với bộ lọc gian hàng (components/shared/channel-filter.tsx); lỗi thì coi như không có.
  const channelsQ = useQuery({ queryKey: qk.channels(), queryFn: () => fetchChannels(), staleTime: 5 * 60_000, retry: false, enabled: allowed });
  const hasCounter = (channelsQ.data ?? []).some((c) => c.channelName === "OFFLINE");
  const visibleTabs = useMemo(() => TABS.filter((t) => t.key !== "counter" || hasCounter), [hasCounter]);
  const statusTabs = tab === "counter" ? STATUS_TABS.filter((s) => COUNTER_STATUS_KEYS.includes(s.key)) : STATUS_TABS;

  useEffect(() => {
    if (!getToken()) router.replace("/login");
  }, [router]);

  // Mỗi tổ hợp bộ lọc là một ô cache riêng — đảo qua lại giữa các tab sàn /
  // trạng thái là thấy ngay số cũ, refetch chạy ngầm (keepPreviousData giữ
  // bảng cũ trên màn khi đổi bộ lọc, Refreshing lo phần mờ số).
  const pnlQ = useApiQuery({
    queryKey: qk.realizedPnl({
      ...rangeToQuery(range),
      platform,
      status,
      lossOnly,
      settledOnly,
      search,
      page,
      pageSize,
    }),
    queryFn: () =>
      fetchRealizedPnl({
        range,
        channel: channelOf(platform),
        status,
        lossOnly,
        settledOnly,
        search,
        page,
        pageSize,
      }),
    enabled: allowed,
  });
  const data = pnlQ.data ?? null;
  const loading = pnlQ.refreshing;
  const denied = !allowed || pnlQ.denied;

  // Tab Tổng quan Lợi nhuận: số liệu phân tích (kỳ trước, top sản phẩm, phân
  // bố biên lãi, giờ vàng, cầu nối Lợi nhuận ròng) — CÙNG bộ lọc với bảng,
  // không phụ thuộc trang; chỉ gọi khi đang mở tab này.
  const insightsQ = useApiQuery({
    queryKey: qk.realizedPnlInsights({
      ...rangeToQuery(range),
      platform,
      status,
      lossOnly,
      settledOnly,
      search,
    }),
    queryFn: () =>
      fetchRealizedPnlInsights({
        range,
        channel: channelOf(platform),
        status,
        lossOnly,
        settledOnly,
        search,
      }),
    enabled: allowed && tab === "overview",
  });
  const insights = insightsQ.data ?? null;
  const load = () => {
    pnlQ.refetch();
    if (tab === "overview") insightsQ.refetch();
  };

  // Debounce ô tìm kiếm → cập nhật search sau 400ms ngừng gõ, về trang 1.
  useEffect(() => {
    const t = setTimeout(() => {
      setSearch(searchInput.trim());
      setPage(1);
    }, 400);
    return () => clearTimeout(t);
  }, [searchInput]);

  // Đổi tab / bộ lọc thì về trang 1 VÀ xóa lựa chọn (tránh lẫn dữ liệu giữa các
  // ngữ cảnh khác nhau — theo yêu cầu quản lý trạng thái).
  function changeTab(t: PnlTab) {
    setTab(t);
    setPage(1);
    setSelected(new Map());
    // Sang tab Cửa hàng mà đang lọc "Đang vận chuyển"… (không có ở quầy) → về "Tất cả" để không ra bảng rỗng khó hiểu.
    if (t === "counter" && !COUNTER_STATUS_KEYS.includes(status)) setStatus("all");
    // Hóa đơn quầy không qua đối soát của sàn → tab Cửa hàng không có nút này, tắt luôn để khỏi lọc ngầm.
    if (t === "counter") setSettledOnly(false);
  }
  function changeStatus(s: ReconciliationStatus) {
    setStatus(s);
    setPage(1);
    setSelected(new Map());
  }
  function toggleLossOnly() {
    setLossOnly((v) => !v);
    setPage(1);
    setSelected(new Map());
  }
  function toggleSettledOnly() {
    setSettledOnly((v) => !v);
    setPage(1);
    setSelected(new Map());
  }
  function changeRange(r: DateRange) {
    setRange(r);
    setPage(1);
    setSelected(new Map());
  }
  function changePageSize(n: number) {
    setPageSize(n);
    setPage(1);
  }

  async function handleExport() {
    setExporting(true);
    try {
      let count: number;
      if (selected.size > 0) {
        // CÓ tích chọn → chỉ xuất đúng các đơn đã chọn (mọi trang).
        count = exportPnlRows(platform, [...selected.values()]);
      } else {
        // KHÔNG chọn → xuất toàn bộ theo bộ lọc hiện tại (logic cũ).
        count = await exportRealizedPnl({ platform, range, status, lossOnly, settledOnly });
      }
      if (count === 0) {
        toast.info("Không có đơn nào để xuất");
      } else {
        toast.success(
          `Đã xuất ${formatNumber(count)} đơn ra file Excel` +
            (selected.size > 0 ? " (theo lựa chọn)" : "")
        );
      }
    } catch {
      toast.error("Không xuất được file Excel");
    } finally {
      setExporting(false);
    }
  }

  if (denied) {
    return (
      <AppShell>
        <AccessDenied />
      </AppShell>
    );
  }

  const rows = data?.rows ?? [];
  const summary = data?.summary;

  // Trạng thái tích chọn suy ra từ Map — áp cho các bảng.
  const selectedIds = new Set(selected.keys());
  const allSelected =
    rows.length > 0 && rows.every((r) => selectedIds.has(r.id));
  const someSelected = rows.some((r) => selectedIds.has(r.id)) && !allSelected;

  /** Tích/bỏ tích một đơn (giữ object để xuất được kể cả khi sang trang khác). */
  function toggleRow(row: PnlDetailRow) {
    setSelected((prev) => {
      const next = new Map(prev);
      if (next.has(row.id)) next.delete(row.id);
      else next.set(row.id, row);
      return next;
    });
  }

  /** Chọn/bỏ chọn TẤT CẢ đơn của TRANG hiện tại. */
  function toggleAll() {
    setSelected((prev) => {
      const next = new Map(prev);
      if (rows.every((r) => next.has(r.id))) {
        rows.forEach((r) => next.delete(r.id));
      } else {
        rows.forEach((r) => next.set(r.id, r));
      }
      return next;
    });
  }

  const selectionProps = {
    selectedIds,
    allSelected,
    someSelected,
    onToggle: toggleRow,
    onToggleAll: toggleAll,
  };

  return (
    <AppShell>
      <div className="space-y-5 pb-10">
        <PageHeaderBand>
          <p className="text-sm text-muted-foreground">
            Đối soát lãi/lỗ thực hiện của từng đơn, chi tiết hóa toàn bộ chi phí
            sàn theo cấu trúc dữ liệu thực tế của mỗi kênh.
          </p>
          {/* ===== TAB LỚN THEO SÀN ===== */}
          <PageTabs
            ariaLabel="Lãi/Lỗ thực hiện theo sàn"
            className="mt-2 border-b-0"
            tabs={visibleTabs.map((t) => ({
              key: t.key,
              label: t.label,
              count: summary && tab === t.key ? summary.count : undefined,
            }))}
            value={tab}
            onChange={changeTab}
          />
        </PageHeaderBand>

        <TruncatedNotice show={data?.truncated} />
        <LedgerPendingNotice count={data?.ledgerPending} />
        <HistoryLoadingNotice range={range} channel={channelOf(platform)} />

        {/* ===== FILTER BAR + XUẤT EXCEL =====
            Bộ lọc ngày nằm BÊN PHẢI (yêu cầu chủ shop 05/08 — dễ nhìn hơn);
            bên trái là tìm kiếm mã đơn + các lọc trạng thái. */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <input
                type="search"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Tìm mã đơn hàng…"
                aria-label="Tìm kiếm theo mã đơn hàng"
                className="h-9 w-52 rounded-md border bg-background pl-8 pr-3 text-sm outline-none transition-colors placeholder:text-muted-foreground focus:border-primary"
              />
            </div>
            <div className="flex flex-wrap gap-1.5">
              {statusTabs.map((s) => {
                const active = status === s.key;
                return (
                  <button
                    key={s.key}
                    type="button"
                    aria-pressed={active}
                    onClick={() => changeStatus(s.key)}
                    className={cn(
                      "rounded-full border px-3 py-1.5 text-sm font-medium transition-colors",
                      active
                        ? "border-primary bg-primary text-primary-foreground"
                        : "bg-background text-muted-foreground hover:bg-muted hover:text-foreground"
                    )}
                  >
                    {s.label}
                  </button>
                );
              })}
            </div>
            {/* Bộ lọc nhanh: chỉ hiện đơn LỖ (lợi nhuận thực tế < 0) */}
            <button
              type="button"
              aria-pressed={lossOnly}
              onClick={toggleLossOnly}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm font-medium transition-colors",
                lossOnly
                  ? "border-rose-500 bg-rose-500 text-white"
                  : "border-rose-200 bg-rose-50 text-red-500 hover:bg-rose-100"
              )}
            >
              <TrendingDown className="size-4" />
              Lợi nhuận âm
            </button>
            {/* Bộ lọc nhanh: chỉ đơn sàn ĐÃ ĐỐI SOÁT (số thật từ sao kê, không còn ước tính).
                Viền + nền nhạt khi tắt để không lẫn với nhóm trạng thái bên trái; tab Cửa hàng không có. */}
            {tab !== "counter" && (
              <button
                type="button"
                aria-pressed={settledOnly}
                onClick={toggleSettledOnly}
                title="Chỉ hiện đơn sàn đã quyết toán — số thật từ sao kê, không còn ước tính"
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm font-medium transition-colors",
                  settledOnly
                    ? "border-emerald-600 bg-emerald-600 text-white"
                    : "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                )}
              >
                <BadgeCheck className="size-4" />
                Đã đối soát
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <DateRangePicker value={range} onChange={changeRange} disabled={loading} />
            <Button variant="ghost" size="sm" onClick={load} disabled={loading}>
              <RefreshCw className={cn("size-4", loading && "animate-spin")} />
              Làm mới
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={handleExport}
              disabled={exporting || loading}
            >
              {exporting ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Download className="size-4" />
              )}
              Xuất file Excel
            </Button>
          </div>
        </div>

        {/* ===== NỘI DUNG THEO TAB =====
            Tab "Tổng quan" = dashboard báo cáo (đọc NGUYÊN summary — số của
            TOÀN BỘ đơn khớp lọc, không phụ thuộc trang); các tab sàn con =
            bảng đối soát chi tiết + phân trang. Cùng một state lọc/nạp dùng
            chung nên chuyển tab không vỡ ngữ cảnh. */}
        {/* Lượt tải hỏng (máy chủ bận, mất mạng) KHÔNG được rơi vào câu "Không có đơn hàng nào khớp bộ lọc":
            còn số cũ thì báo bằng dải mỏng trên số đó, chưa có gì thì khối báo lỗi thay cho bảng. */}
        {pnlQ.error && summary && (
          <StaleDataNotice message={pnlQ.error} onRetry={() => void pnlQ.refetch()} retrying={loading} />
        )}
        {!pnlQ.error && tab === "overview" && insightsQ.error && summary && summary.count > 0 && (
          <StaleDataNotice message={insightsQ.error} onRetry={() => void insightsQ.refetch()} retrying={insightsQ.refreshing} />
        )}
        {pnlQ.error && !summary ? (
          <Card className="shadow-sm">
            <CardContent>
              <LoadError message={pnlQ.error} onRetry={() => void pnlQ.refetch()} retrying={loading} />
            </CardContent>
          </Card>
        ) : tab === "overview" ? (
          (loading && !summary) || (insightsQ.refreshing && !insights) ? (
            <Card className="shadow-sm">
              <CardContent>
                <p className="py-12 text-center text-sm text-muted-foreground">
                  Đang tải dữ liệu…
                </p>
              </CardContent>
            </Card>
          ) : !summary || summary.count === 0 ? (
            <Card className="shadow-sm">
              <CardContent>
                <div className="py-14 text-center text-sm text-muted-foreground">
                  <PackageOpen className="mx-auto mb-2 size-8" />
                  Không có đơn hàng nào khớp bộ lọc.
                </div>
              </CardContent>
            </Card>
          ) : (
            <Refreshing active={loading || insightsQ.refreshing}>
              <OverviewDashboard
                summary={summary}
                insights={insights}
                range={range}
                lossOnly={lossOnly}
                onToggleLossOnly={toggleLossOnly}
              />
            </Refreshing>
          )
        ) : (
          <Card className="shadow-sm">
            <CardContent className="p-0">
              {loading && rows.length === 0 ? (
                <p className="py-12 text-center text-sm text-muted-foreground">
                  Đang tải dữ liệu…
                </p>
              ) : rows.length === 0 ? (
                <div className="py-14 text-center text-sm text-muted-foreground">
                  <PackageOpen className="mx-auto mb-2 size-8" />
                  Không có đơn hàng nào khớp bộ lọc.
                </div>
              ) : (
                <Refreshing active={loading}>
                  {tab === "shopee" ? (
                    <ShopeeProfitTable rows={rows} {...selectionProps} />
                  ) : tab === "tiktok" ? (
                    <TiktokProfitTable rows={rows} {...selectionProps} />
                  ) : tab === "counter" ? (
                    <CounterProfitTable rows={rows} {...selectionProps} />
                  ) : (
                    <LazadaProfitTable rows={rows} {...selectionProps} />
                  )}
                </Refreshing>
              )}
            </CardContent>
          </Card>
        )}

        {/* ===== PHÂN TRANG — chỉ có nghĩa với bảng chi tiết tab sàn con ===== */}
        {tab !== "overview" && data && rows.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <span className="text-sm text-muted-foreground">Hiển thị</span>
              <NativeSelect
                className="w-20"
                aria-label="Số dòng mỗi trang"
                value={String(pageSize)}
                onChange={(e) => changePageSize(Number(e.target.value))}
              >
                {PAGE_SIZES.map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </NativeSelect>
              <span className="text-sm text-muted-foreground">
                dòng/trang · {formatNumber(data.total)} đơn · trang {data.page}/
                {Math.max(1, data.pageCount)}
              </span>
            </div>
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={page <= 1 || loading}
                onClick={() => setPage((p) => p - 1)}
              >
                <ChevronLeft className="size-4" />
                Trang trước
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={page >= data.pageCount || loading}
                onClick={() => setPage((p) => p + 1)}
              >
                Trang sau
                <ChevronRight className="size-4" />
              </Button>
            </div>
          </div>
        )}

        <p className="text-center text-xs text-muted-foreground">
          Hubsell Finance · Lãi/Lỗ Thực Hiện
        </p>
      </div>
    </AppShell>
  );
}
