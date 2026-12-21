"use client";

// ============================================================
// TRỢ LÝ QUẢNG CÁO TIKTOK — GMV MAX (TikTok Marketing API, số thật, chỉ đọc)
//
// Khác Shopee/Lazada ở gốc: thứ được nối là TÀI KHOẢN QUẢNG CÁO (có thể do
// người chạy thuê giữ, chạy cho nhiều shop của nhiều seller) — backend tự dò và
// chỉ nối gian TikTok của chính chủ shop. Trang này:
//   · tab "Kết nối": bảng "gian → tài khoản quảng cáo", mỗi gian một dòng, nút
//     Kết nối đứng ngay sau tên gian (3 gian có thể là 3 tài khoản quảng cáo
//     khác nhau). Tách tab riêng (anh Trung 17/09): kết nối là việc MỘT LẦN, bày
//     chung thì khách nhiều gian bị rối cả trang. Chưa nối gian nào → mở thẳng
//     tab này; đã nối → mở Tổng quan, gian chưa nối chỉ còn con số vàng trên tab.
//   · đã nối    → thẻ số + biểu đồ + bảng campaign (ROI thực so ROI mục tiêu),
//                 bấm một campaign để soi video tiêu tiền không ra đơn.
// Hòa vốn (18/09): biên lãi trước quảng cáo tính từ đơn đã đối soát, đã cộng ngược
// phí GMV Max sàn trừ trong quyết toán (tiktok-breakeven.tsx). Cột "Lãi/lỗ ước
// tính" (12/10, khách xin giống Shopee) = doanh thu × biên lãi đó − chi phí.
// ============================================================

import { useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import { ArrowRight, Link2, Megaphone, RefreshCw, ShoppingBag, Target, TrendingUp, Unlink, Wallet } from "lucide-react";
import { Area, AreaChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { toast } from "sonner";

import { formatForeign, formatRoi, isForeignCurrency } from "@/components/ads/tiktok-ads-format";
import { TiktokAdviceBadge } from "@/components/ads/tiktok-advice-body";
import { TiktokBreakevenValue } from "@/components/ads/tiktok-breakeven";
import {
  TIKTOK_CAMPAIGN_STATUS_META,
  TiktokCampaignStatusBadge,
  TiktokCampaignStatusFilterChips,
  countTiktokCampaignStatuses,
  isTiktokCampaignStatusFilter,
  sortTiktokCampaignsByStatus,
  tiktokCampaignStatusKey,
  type TiktokCampaignStatusFilter,
} from "@/components/ads/tiktok-campaign-status";
import { AUTO_MODE_BADGE } from "@/components/ads/tiktok-campaign-page";
import { TiktokFxSettingsTab } from "@/components/ads/tiktok-fx-settings-tab";
import { TiktokProductBreakevenTab } from "@/components/ads/tiktok-product-breakeven-tab";
import { HintIcon } from "@/components/finance/hint-icon";
import { AccessDenied } from "@/components/shared/access-denied";
import { DateRangePicker } from "@/components/shared/date-range-picker";
import { AppShell } from "@/components/shell/app-shell";
import { GuideVideoLink, TIKTOK_ADS_VIDEO_ID } from "@/components/tour/guide-video-dialog";
import { DataTable } from "@/components/data-table/data-table";
import { StatCard } from "@/components/dashboard/stat-card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Money } from "@/components/ui/money";
import { NativeSelect } from "@/components/ui/native-select";
import { PageHeaderBand, PageTabs } from "@/components/ui/page-tabs";
import { TIKTOK_AUTO_MODE_LABEL } from "@/lib/api";
import {
  ApiError,
  fetchTiktokAdsDashboard,
  getStoredUser,
  getTiktokAdsAuthUrl,
  requestTiktokAdsRefresh,
  saveTiktokAdsProfitConfig,
  unlinkTiktokAds,
  type TiktokAdsCampaignRow,
} from "@/lib/api";
import { Input } from "@/components/ui/input";
import { RANGE_PRESETS, formatRangeLabel, toDateKey, type DateRange } from "@/lib/date-range";
import { formatNumber, formatVND } from "@/lib/format";
import { can } from "@/lib/permissions";
import { qk } from "@/lib/query-keys";
import { TEXT_NUMBER_STRONG, TEXT_SUB, moneyTone } from "@/lib/typography";
import { useApiQuery } from "@/lib/use-api-query";
import { cn } from "@/lib/utils";

/**
 * Ô "Lãi tối thiểu giữ lại sau quảng cáo" (đ / 100đ doanh thu) của gian — sàn để gợi ý hạ ROI mục tiêu dừng lại
 * (backend profitFloorRoas). Một ô, một nút Lưu; chỉ hiện khi số đổi khác số đang lưu (khách cần đơn giản).
 */
function TiktokProfitFloorField({ channelId, value, onSaved }: { channelId: string; value: number; onSaved: () => void }) {
  const [draft, setDraft] = useState(String(value));
  const [saving, setSaving] = useState(false);
  const parsed = Number(draft.replace(",", "."));
  const valid = Number.isFinite(parsed) && parsed >= 0 && parsed < 100;
  const dirty = valid && Math.round(parsed * 10) / 10 !== value;
  async function save() {
    if (!dirty) return;
    setSaving(true);
    try {
      const r = await saveTiktokAdsProfitConfig(channelId, Math.round(parsed * 10) / 10);
      toast.success(r.message);
      onSaved();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Không lưu được mức lãi mong muốn");
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2 text-sm text-slate-700">
      <label htmlFor="tiktok-min-keep" className="font-medium text-slate-900">
        Lãi tối thiểu giữ lại sau quảng cáo
      </label>
      <div className="flex items-center gap-1.5">
        <Input
          id="tiktok-min-keep"
          inputMode="decimal"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void save();
          }}
          aria-invalid={!valid}
          className="h-8 w-16 text-right"
        />
        <span className="text-muted-foreground">đ trên mỗi 100đ doanh thu</span>
      </div>
      {dirty && (
        <Button size="sm" variant="outline" onClick={() => void save()} disabled={saving || !valid}>
          {saving ? "Đang lưu…" : "Lưu"}
        </Button>
      )}
      <span className="text-xs text-muted-foreground">
        Gợi ý hạ ROI mục tiêu đi từng nấc 10% và dừng ở mức còn giữ được số lãi này; đặt 0 là hạ được tới hòa vốn.
      </span>
    </div>
  );
}

/** Ô tiền của bảng chiến dịch: số đồng là chính; chiến dịch ngoại tệ kèm một dòng nhỏ số nguyên tệ sàn báo. */
function CampaignMoney({ value, orig, currency }: { value: number; orig?: number; currency?: string }) {
  if (!isForeignCurrency(currency) || orig == null) return <Money value={value} className="text-slate-700" />;
  return (
    <span className="inline-flex flex-col items-end">
      <Money value={value} className="text-slate-700" />
      <span className="whitespace-nowrap text-xs tabular-nums text-slate-500">{formatForeign(orig, currency)}</span>
    </span>
  );
}

const CAMPAIGN_COLUMNS: ColumnDef<TiktokAdsCampaignRow>[] = [
  {
    id: "name",
    size: 240,
    meta: { label: "Chiến dịch" },
    header: "Chiến dịch",
    cell: ({ row }) => {
      const c = row.original;
      return (
        <>
          <p className="max-w-60 truncate text-sm text-slate-900">{c.name || `Chiến dịch #${c.campaignId}`}</p>
          <p className="text-xs text-slate-500">
            {c.live ? "LIVE GMV Max" : "GMV Max"}
            {c.biddingMethod === "max_delivery" &&
              ` · phân phối tối đa${c.maxDeliverySince ? ` từ ${new Date(c.maxDeliverySince).toLocaleDateString("vi-VN", { day: "2-digit", month: "2-digit" })}` : ""}`}
            {c.biddingMethod === "target_roi" && " · ROI mục tiêu"}
            {c.perOrderBilling && " · phí trừ trong đơn"}
            {/* Ngân sách của chiến dịch ngoại tệ in bằng NGUYÊN TỆ: đó là con số khách gõ vào Ads Manager. */}
            {c.budget > 0 &&
              ` · ngân sách ${isForeignCurrency(c.currency) && c.budgetOrig != null ? formatForeign(c.budgetOrig, c.currency, 0) : formatVND(c.budget)}/ngày`}
          </p>
        </>
      );
    },
  },
  {
    id: "status",
    size: 110,
    meta: { label: "Trạng thái" },
    header: "Trạng thái",
    cell: ({ row }) => <TiktokCampaignStatusBadge status={row.original.status} />,
  },
  {
    id: "auto",
    size: 120,
    meta: { label: "Tự động" },
    header: "Tự động",
    cell: ({ row }) => {
      const a = row.original.auto;
      const mode = a?.mode ?? "off";
      return (
        <Badge
          className={AUTO_MODE_BADGE[mode]}
          title={a?.lastRunOn ? `Lượt gần nhất ${a.lastRunOn.slice(8, 10)}/${a.lastRunOn.slice(5, 7)}: ${a.lastRunError ?? a.lastRunSkipped ?? a.lastRunSummary ?? ""}` : "Mở chiến dịch để cấu hình tự động loại video"}
        >
          {TIKTOK_AUTO_MODE_LABEL[mode]}
        </Badge>
      );
    },
  },
  {
    id: "spend",
    size: 130,
    meta: { label: "Chi phí", align: "right" },
    header: "Chi phí",
    cell: ({ row }) => <CampaignMoney value={row.original.spend} orig={row.original.spendOrig} currency={row.original.currency} />,
  },
  {
    id: "orders",
    size: 80,
    meta: { label: "Đơn", align: "right" },
    header: "Đơn",
    cell: ({ row }) => <span className="tabular-nums text-slate-700">{formatNumber(row.original.orders)}</span>,
  },
  {
    id: "gmv",
    size: 140,
    meta: { label: "Doanh thu", align: "right" },
    header: "Doanh thu",
    cell: ({ row }) => <CampaignMoney value={row.original.gmv} orig={row.original.gmvOrig} currency={row.original.currency} />,
  },
  {
    id: "cpo",
    size: 120,
    meta: { label: "Chi phí / đơn", align: "right" },
    header: "Chi phí / đơn",
    cell: ({ row }) =>
      row.original.costPerOrder == null ? (
        <span className="text-slate-400">—</span>
      ) : (
        <Money value={row.original.costPerOrder} className="text-slate-700" />
      ),
  },
  {
    id: "target",
    size: 110,
    meta: { label: "ROI mục tiêu", align: "right" },
    header: "ROI mục tiêu",
    cell: ({ row }) => <span className="tabular-nums text-slate-500">{formatRoi(row.original.roasTarget)}</span>,
  },
  {
    id: "breakeven",
    size: 100,
    meta: { label: "Hòa vốn", align: "right" },
    header: "Hòa vốn",
    cell: ({ row }) => <TiktokBreakevenValue breakeven={row.original.breakeven} />,
  },
  {
    id: "roi",
    size: 100,
    meta: { label: "ROI thực", align: "right" },
    header: "ROI thực",
    cell: ({ row }) => {
      const c = row.original;
      const be = c.breakeven?.roi ?? null;
      // Dưới HÒA VỐN = đang lỗ thật (nặng hơn "dưới mục tiêu") → cũng tô đỏ, lời nhắc nói rõ mốc nào.
      const losing = c.roi != null && c.spend > 0 && (c.breakeven?.negativeMargin === true || (be != null && c.roi < be));
      return (
        <span
          className={cn(
            TEXT_NUMBER_STRONG,
            c.roi == null ? "text-slate-400" : c.belowTarget || losing ? "text-red-500" : "text-slate-900"
          )}
          title={
            losing
              ? be != null
                ? `Dưới ROI hòa vốn ${formatRoi(be)} — quảng cáo đang ăn vào vốn`
                : "Sản phẩm đang lỗ trước cả quảng cáo"
              : c.belowTarget
                ? `Thấp hơn ROI mục tiêu ${formatRoi(c.roasTarget)} đã đặt trên TikTok`
                : undefined
          }
        >
          {formatRoi(c.roi)}
        </span>
      );
    },
  },
  {
    id: "estProfit",
    size: 140,
    meta: { label: "Lãi/lỗ ước tính", align: "right" },
    header: () => (
      <span className="inline-flex items-center gap-1">
        Lãi/lỗ ước tính
        <HintIcon hint="Doanh thu GMV Max × biên lãi trước quảng cáo (1 ÷ Hòa vốn) − chi phí trong kỳ. Cùng rổ số với ROI thực: ROI trên hòa vốn thì số này dương, dưới thì âm. Là ước tính vì đơn trong kỳ chưa đối soát; doanh thu GMV Max gồm cả đơn tự nhiên của sản phẩm trong chiến dịch." />
      </span>
    ),
    cell: ({ row }) => {
      const c = row.original;
      if (c.estProfit == null) return <span className="text-slate-400">—</span>;
      // Mượn biên lãi toàn gian (chiến dịch chưa đủ đơn đã đối soát) → số thô: tô nhạt + nói rõ khi trỏ chuột.
      const borrowed = c.breakeven?.source === "shop";
      return (
        <span
          className={cn(TEXT_NUMBER_STRONG, moneyTone(c.estProfit), borrowed && "opacity-60")}
          title={borrowed ? "Tạm tính theo biên lãi toàn gian — chiến dịch chưa đủ 5 đơn đã đối soát có giá vốn" : undefined}
        >
          {formatVND(c.estProfit)}
        </span>
      );
    },
  },
  {
    id: "advice",
    size: 170,
    meta: { label: "Nhận định" },
    header: "Nhận định",
    cell: ({ row }) => {
      const c = row.original;
      // Chiến dịch tắt / chưa tiêu tiền không có gì để nhận định — để trống cho bảng sạch (cùng cách trang chiến dịch ẩn nhãn).
      if (!c.advice || c.advice.kind === "paused" || c.advice.kind === "no_spend") return <span className="text-slate-400">—</span>;
      return <TiktokAdviceBadge advice={c.advice} campaignName={c.name} />;
    },
  },
];

export function TiktokAdsPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const [allowed, setAllowed] = useState<boolean | null>(null);
  const [channelId, setChannelId] = useState(searchParams.get("channelId") ?? "");
  // Bộ lọc thời gian CHUẨN của app (phím nhanh + lịch chọn tay), mở trang ở 7 ngày qua.
  const [range, setRange] = useState<DateRange>(() => RANGE_PRESETS.find((p) => p.key === "last7")!.resolve());
  const fromKey = toDateKey(range.from);
  const toKey = toDateKey(range.to);
  const rangeLabel = formatRangeLabel(range).toLowerCase();
  const [connecting, setConnecting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  // Gỡ kết nối: id gian đang chờ xác nhận (null = hộp đóng).
  const [unlinkId, setUnlinkId] = useState<string | null>(null);
  const [unlinking, setUnlinking] = useState(false);
  // null = chưa tự chọn tab → mặc định theo tình trạng kết nối (xem `tab` bên dưới).
  const [tabPick, setTabPick] = useState<"overview" | "breakeven" | "connect" | "fx" | null>(null);
  // Lọc bảng chiến dịch theo trạng thái — chỉ lọc, không đụng thứ tự (đang chạy luôn trên cùng).
  const [statusFilter, setStatusFilter] = useState<TiktokCampaignStatusFilter>("all");

  useEffect(() => setAllowed(can(getStoredUser(), "ads.tiktok")), []);

  const q = useApiQuery({
    queryKey: qk.tiktokAds({ channelId, from: fromKey, to: toKey }),
    queryFn: () => fetchTiktokAdsDashboard({ channelId: channelId || undefined, from: fromKey, to: toKey }),
    enabled: allowed === true,
  });
  const data = q.data;
  const selectedId = data?.selectedChannelId ?? "";
  const linked = data?.link?.linked === true;
  const linkBroken = linked && data?.link?.status !== "ACTIVE";

  // Gian đang chọn chưa nối mà có gian khác đã nối → nhảy sang gian có số.
  useEffect(() => {
    if (!data || linked) return;
    const firstOk = data.channels.find((c) => c.ads?.status === "ACTIVE") ?? data.channels.find((c) => c.ads != null);
    if (firstOk && firstOk.id !== selectedId) setChannelId(firstOk.id);
  }, [data, linked, selectedId]);

  // Worker đang kéo số (vừa nối / số cũ) → tự nạp lại, khỏi bắt chủ shop bấm.
  const waiting = linked && !linkBroken && (data?.adsRefreshing || !data?.adsSyncedAt);
  useEffect(() => {
    if (!waiting) return;
    const t = setTimeout(() => void queryClient.invalidateQueries({ queryKey: ["tiktok-ads"] }), 20_000);
    return () => clearTimeout(t);
  }, [waiting, data, queryClient]);

  const series = useMemo(
    () => (data?.series ?? []).map((p) => ({ ...p, label: `${p.date.slice(8, 10)}/${p.date.slice(5, 7)}` })),
    [data?.series]
  );

  async function openAuthorize(forChannelId: string, invite: boolean) {
    setConnecting(true);
    try {
      const { url } = await getTiktokAdsAuthUrl(forChannelId, invite);
      if (invite) {
        await navigator.clipboard.writeText(url);
        toast.success("Đã sao chép link. Gửi cho người đang giữ tài khoản quảng cáo — link dùng được trong 7 ngày.");
      } else {
        window.location.assign(url);
      }
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Không tạo được link kết nối");
    } finally {
      setConnecting(false);
    }
  }

  async function runUnlink() {
    if (!unlinkId) return;
    setUnlinking(true);
    try {
      const r = await unlinkTiktokAds(unlinkId);
      toast.success(r.message);
      setUnlinkId(null);
      await queryClient.invalidateQueries({ queryKey: ["tiktok-ads"] });
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Không gỡ được kết nối");
    } finally {
      setUnlinking(false);
    }
  }

  async function runRefresh() {
    if (!selectedId) return;
    setRefreshing(true);
    try {
      const r = await requestTiktokAdsRefresh(selectedId);
      toast.message(r.message);
      if (r.queued) setTimeout(() => void queryClient.invalidateQueries({ queryKey: ["tiktok-ads"] }), 25_000);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Không làm mới được");
    } finally {
      setRefreshing(false);
    }
  }

  if (allowed === false || q.denied) {
    return (
      <AppShell>
        <AccessDenied />
      </AppShell>
    );
  }

  // Gian đã có kết nối quảng cáo (kể cả đang hỏng — vẫn còn số cũ để xem).
  const adsChannels = (data?.channels ?? []).filter((c) => c.ads != null);
  // Gian còn phải làm gì đó ở tab Kết nối: chưa nối hoặc kết nối hỏng.
  const pendingCount = (data?.channels ?? []).filter((c) => c.ads?.status !== "ACTIVE").length;
  // Tài khoản quảng cáo ngoại tệ của gian đang chọn — có thì mới có tab "Cài đặt tỷ giá" (đổi sang gian chỉ tiêu tiền Việt thì về Tổng quan).
  const fxAccounts = data?.fx ?? [];
  const picked = tabPick === "fx" && data && fxAccounts.length === 0 ? "overview" : tabPick;
  const tab = picked ?? (adsChannels.length > 0 ? "overview" : "connect");

  const summary = data?.summary ?? null;
  const campaigns = data?.campaigns ?? [];
  const noChannel = !!data && data.channels.length === 0;
  // Nhóm trạng thái quyết định thứ tự (backend đã xếp, trang xếp lại cho chắc); bộ lọc chỉ cắt bớt.
  const orderedCampaigns = sortTiktokCampaignsByStatus(campaigns);
  const statusCounts = countTiktokCampaignStatuses(campaigns);
  const visibleCampaigns =
    statusFilter === "all" ? orderedCampaigns : orderedCampaigns.filter((c) => tiktokCampaignStatusKey(c.status) === statusFilter);

  return (
    <AppShell>
      <div className="space-y-5 pb-10">
        {/* ===== DẢI ĐẦU TRANG: thanh điều khiển + lỗi + hàng tab. Chưa bật / chưa có
            gian thì không có hàng tab → dải tự thêm đệm đáy. ===== */}
        <PageHeaderBand className={cn("space-y-3", !(data?.configured && !noChannel) && "pb-4")}>
          <div className="flex flex-wrap items-center gap-3">
            <div>
              <h1 className="flex items-center gap-2 text-lg font-semibold text-slate-900">
                Trợ lý quảng cáo TikTok
                <span className="rounded-md border border-slate-300 bg-slate-900 px-1.5 py-0.5 text-[11px] font-semibold text-white dark:bg-slate-200 dark:text-slate-900">
                  GMV Max
                </span>
              </h1>
              <p className="text-sm text-muted-foreground">
                Số thật từ TikTok: chiến dịch nào đang dưới mục tiêu, video nào tiêu tiền mà không ra đơn.
              </p>
            </div>
            {tab === "overview" && linked && (
              <div className="ml-auto flex flex-wrap items-center gap-2">
                {/* Chỉ liệt kê gian ĐÃ nối quảng cáo — gian chưa nối nằm ở tab Kết nối. */}
                <NativeSelect
                  value={selectedId}
                  onChange={(e) => setChannelId(e.target.value)}
                  aria-label="Chọn gian hàng TikTok"
                  className="w-52"
                >
                  {adsChannels.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.shopName}
                    </option>
                  ))}
                </NativeSelect>
                <DateRangePicker value={range} onChange={setRange} />
                <Button variant="outline" size="sm" onClick={() => void runRefresh()} disabled={refreshing || linkBroken}>
                  <RefreshCw className={cn("size-4", refreshing && "animate-spin")} />
                  Làm mới
                </Button>
              </div>
            )}
          </div>

          {q.error && !q.denied && (
            <div className="rounded-lg border border-red-200 bg-red-50 p-3.5 text-sm text-red-700">{q.error}</div>
          )}

          {data?.configured && !noChannel && (
            <PageTabs
              ariaLabel="Khu vực quảng cáo TikTok"
              className="border-b-0"
              tabs={
                [
                  { key: "overview", label: "Tổng quan chiến dịch" },
                  { key: "breakeven", label: "Hòa vốn sản phẩm" },
                  {
                    key: "connect",
                    label: "Kết nối tài khoản quảng cáo",
                    count: pendingCount,
                    countTone: "attention",
                    countTitle: "Số gian chưa kết nối quảng cáo hoặc cần kết nối lại",
                  },
                  ...(fxAccounts.length > 0 ? [{ key: "fx" as const, label: "Cài đặt tỷ giá" }] : []),
                ]
              }
              value={tab}
              onChange={setTabPick}
              // Video hướng dẫn anh Trung tự quay — mở ngay trên trang, nút X để tắt (17/10).
              trailing={
                <GuideVideoLink
                  videoId={TIKTOK_ADS_VIDEO_ID}
                  title="Hướng dẫn Trợ lý quảng cáo TikTok (GMV Max)"
                  hint="Video hướng dẫn: kết nối, đọc số, soi video, cấu hình tự động loại"
                />
              }
            />
          )}
        </PageHeaderBand>

        {/* ===== CHƯA BẬT / CHƯA CÓ GIAN ===== */}
        {data && (!data.configured || noChannel) && (
          <Card>
            <CardContent className="flex flex-col items-center gap-3 py-16 text-center">
              <div className="flex size-12 items-center justify-center rounded-xl bg-slate-100 text-slate-500">
                <Megaphone className="size-6" />
              </div>
              {!data.configured ? (
                <>
                  <p className="text-base font-semibold text-slate-900">Trợ lý quảng cáo TikTok sắp ra mắt</p>
                  <p className={cn(TEXT_SUB, "max-w-md")}>
                    Hubsell đang hoàn tất kết nối dữ liệu quảng cáo GMV Max với TikTok.
                  </p>
                </>
              ) : (
                <>
                  <p className="text-base font-semibold text-slate-900">Chưa có gian TikTok Shop</p>
                  <p className={cn(TEXT_SUB, "max-w-md")}>
                    Kết nối gian TikTok Shop trước, sau đó quay lại đây để nối quảng cáo của gian.
                  </p>
                  <Button onClick={() => router.push("/channels")}>Tới trang Kênh bán</Button>
                </>
              )}
            </CardContent>
          </Card>
        )}

        {/* ===== GIAN HÀNG → TÀI KHOẢN QUẢNG CÁO (anh Trung 17/09): mỗi gian có thể
            chạy ads bằng một tài khoản TikTok khác nhau → mỗi gian MỘT DÒNG, tên
            gian đứng ngay trước nút để khách biết mình đang nối cho gian nào. ===== */}
        {data?.configured && !noChannel && tab === "connect" && (
          <Card>
            <CardHeader>
              <CardTitle>Tài khoản quảng cáo của từng gian</CardTitle>
              <CardDescription className="mt-1.5">
                Mỗi gian có thể chạy quảng cáo bằng một tài khoản TikTok riêng. Bấm Kết nối ở đúng dòng của gian, rồi
                đăng nhập tài khoản TikTok đang chạy GMV Max cho gian đó. Hubsell chỉ đọc số của gian anh/chị đã kết nối.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ul className="divide-y divide-slate-200/80 rounded-lg border border-slate-200/80">
                {data.channels.map((c) => {
                  const ok = c.ads?.status === "ACTIVE";
                  const broken = c.ads != null && !ok;
                  return (
                    <li
                      key={c.id}
                      className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3"
                    >
                      <span className="w-full truncate text-sm font-semibold text-slate-900 sm:w-56" title={c.shopName}>
                        {c.shopName}
                      </span>
                      <ArrowRight className="hidden size-4 shrink-0 text-slate-400 sm:block" aria-hidden />
                      {ok ? (
                        <>
                          <span className="flex min-w-0 items-center gap-2 text-sm text-slate-900">
                            <span className="size-2 shrink-0 rounded-full bg-emerald-500" aria-hidden />
                            <span className="truncate">{c.ads?.advertiserName || "Đã kết nối"}</span>
                          </span>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setChannelId(c.id);
                              setTabPick("overview");
                            }}
                          >
                            Xem số
                          </Button>
                          {/* Ủy quyền lại khi gian đang nối khỏe (vd. app được TikTok cấp thêm quyền — token cũ không tự có quyền
                              mới). Backend chỉ thay token trên dòng nối: cấu hình tự loại, sổ lệnh, số liệu GIỮ nguyên — khác Gỡ kết nối. */}
                          <Button
                            size="sm"
                            variant="ghost"
                            className="ml-auto text-slate-500"
                            title="Ủy quyền lại tài khoản quảng cáo. Cấu hình tự động loại, lịch sử và số liệu giữ nguyên."
                            onClick={() => void openAuthorize(c.id, false)}
                            disabled={connecting}
                          >
                            <RefreshCw className="size-4" />
                            Kết nối lại
                          </Button>
                          <Button size="sm" variant="ghost" className="text-slate-500 hover:text-red-600" onClick={() => setUnlinkId(c.id)}>
                            <Unlink className="size-4" />
                            Gỡ kết nối
                          </Button>
                        </>
                      ) : (
                        <>
                          <Button size="sm" onClick={() => void openAuthorize(c.id, false)} disabled={connecting}>
                            <Link2 className="size-4" />
                            {broken ? "Kết nối lại TikTok Ads" : "Kết nối TikTok Ads"}
                          </Button>
                          {broken && (
                            <Button size="sm" variant="ghost" className="ml-auto text-slate-500 hover:text-red-600" onClick={() => setUnlinkId(c.id)}>
                              <Unlink className="size-4" />
                              Gỡ kết nối
                            </Button>
                          )}
                          {/* Dòng phụ thẳng cột với nút: 14rem tên gian + mũi tên + 2 khe 0.75rem. */}
                          <div className="w-full space-y-1 sm:pl-[16.5rem]">
                            {broken && <p className="text-xs text-red-500">{c.ads?.problem}</p>}
                            <button
                              type="button"
                              onClick={() => void openAuthorize(c.id, true)}
                              disabled={connecting}
                              className="text-left text-xs text-slate-500 underline-offset-2 hover:text-slate-900 hover:underline"
                            >
                              Người khác giữ tài khoản quảng cáo? Sao chép link gửi họ
                            </button>
                          </div>
                        </>
                      )}
                    </li>
                  );
                })}
              </ul>
            </CardContent>
          </Card>
        )}

        {/* ===== HÒA VỐN TỪNG SẢN PHẨM — từ Lãi/Lỗ thực hiện, không cần nối quảng cáo (anh Trung 18/09) ===== */}
        {data?.configured && !noChannel && tab === "breakeven" && <TiktokProductBreakevenTab initialChannelId={selectedId} />}

        {/* ===== CÀI ĐẶT TỶ GIÁ — chỉ với gian chạy quảng cáo bằng tài khoản ngoại tệ ===== */}
        {data?.configured && !noChannel && tab === "fx" && selectedId && (
          <TiktokFxSettingsTab
            channelId={selectedId}
            shopName={data.channels.find((c) => c.id === selectedId)?.shopName ?? ""}
            accounts={fxAccounts}
            rangeLabel={rangeLabel}
            onSaved={() => void queryClient.invalidateQueries({ queryKey: ["tiktok-ads"] })}
          />
        )}

        {data?.configured && !noChannel && tab === "overview" && !linked && (
          <Card>
            <CardContent className="flex flex-col items-center gap-3 py-16 text-center">
              <div className="flex size-12 items-center justify-center rounded-xl bg-slate-100 text-slate-500">
                <Megaphone className="size-6" />
              </div>
              <p className="text-base font-semibold text-slate-900">Chưa có gian nào kết nối quảng cáo</p>
              <p className={cn(TEXT_SUB, "max-w-md")}>Kết nối tài khoản quảng cáo TikTok của gian để xem số GMV Max tại đây.</p>
              <Button onClick={() => setTabPick("connect")}>
                <Link2 className="size-4" />
                Kết nối tài khoản quảng cáo
              </Button>
            </CardContent>
          </Card>
        )}

        {tab === "overview" && linked && (
          <>
            {linkBroken && (
              <div className="flex flex-wrap items-center gap-3 rounded-lg border border-red-200 bg-red-50 p-3.5 text-sm text-red-700">
                <span>
                  {data?.link?.status === "NO_ACCESS" && data.link.lastSyncError
                    ? data.link.lastSyncError
                    : "Kết nối quảng cáo của gian đã hết hiệu lực (tài khoản TikTok đã hủy ủy quyền)."}{" "}
                  Số bên dưới dừng ở lần cập nhật cuối.
                </span>
                <Button size="sm" variant="outline" onClick={() => setTabPick("connect")}>
                  Kết nối lại
                </Button>
              </div>
            )}
            {/* Lần nối đầu Hubsell chỉ kéo lùi được 30 ngày → khoảng xem sớm hơn ngày có số thì nói rõ, đừng để khách tưởng tháng đó không tiêu tiền.
                Kèm phạm vi (20/10/2026, khách so với Seller Center): tổng gồm Product + LIVE GMV Max; "Quảng cáo mua sắm sản phẩm" (tab khác
                của Seller Center) không nằm trong đây. */}
            {data?.dataFrom && fromKey < data.dataFrom && (
              <p className={TEXT_SUB}>
                Hubsell có số quảng cáo của gian từ {data.dataFrom.slice(8, 10)}/{data.dataFrom.slice(5, 7)}/{data.dataFrom.slice(0, 4)}.
                Các ngày trước đó không nằm trong tổng bên dưới. Tổng gồm chiến dịch GMV Max sản phẩm và LIVE, chưa gồm
                &quot;Quảng cáo mua sắm sản phẩm&quot; của Seller Center.
              </p>
            )}
            {waiting && campaigns.length === 0 && (
              <p className="text-sm text-muted-foreground">Đang kéo số 30 ngày từ TikTok, bảng sẽ tự hiện sau ít giây…</p>
            )}

            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-5">
              <StatCard
                label="Chi phí quảng cáo"
                value={<Money value={summary?.spend ?? 0} />}
                icon={Wallet}
                tone="negative"
                colorValue
                subtitle={`${rangeLabel} · ${formatNumber(summary?.liveCampaigns ?? 0)} chiến dịch đang chạy`}
              />
              <StatCard
                label="Doanh thu GMV Max"
                value={<Money value={summary?.gmv ?? 0} />}
                icon={TrendingUp}
                tone="positive"
                colorValue
                subtitle="Gồm cả đơn tự nhiên của sản phẩm trong chiến dịch"
              />
              <StatCard
                label="ROI"
                value={formatRoi(summary?.roi ?? null)}
                icon={Target}
                tone={(summary?.belowTargetCount ?? 0) > 0 ? "negative" : "accent"}
                subtitle={
                  (summary?.belowTargetCount ?? 0) > 0
                    ? `${summary?.belowTargetCount} chiến dịch dưới ROI mục tiêu`
                    : "Doanh thu ÷ chi phí"
                }
              />
              <StatCard
                label="Đơn hàng"
                value={formatNumber(summary?.orders ?? 0)}
                icon={ShoppingBag}
                tone="neutral"
                subtitle={
                  summary?.costPerOrder != null ? `Chi phí mỗi đơn ${formatVND(summary.costPerOrder)}` : "Chưa có đơn"
                }
              />
              <StatCard
                label="Lãi/lỗ ước tính"
                value={summary?.estProfit == null ? "—" : <Money value={summary.estProfit} />}
                icon={Megaphone}
                tone={summary?.estProfit == null ? "neutral" : summary.estProfit >= 0 ? "positive" : "negative"}
                colorValue={summary?.estProfit != null}
                subtitle={summary?.estProfit == null ? "Chưa có đơn đã đối soát để tính biên lãi" : "Doanh thu × biên lãi trước quảng cáo − chi phí"}
              />
            </div>

            {series.length > 0 && (
              <Card>
                <CardHeader>
                  <CardTitle>Chi phí và doanh thu GMV Max ({rangeLabel})</CardTitle>
                  <CardDescription>Số theo ngày của TikTok, gộp mọi chiến dịch của gian đang chọn.</CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="h-72 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={series}>
                        <defs>
                          <linearGradient id="gradTiktokAdsGmv" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor="#10b981" stopOpacity={0.5} />
                            <stop offset="95%" stopColor="#10b981" stopOpacity={0.05} />
                          </linearGradient>
                          <linearGradient id="gradTiktokAdsSpend" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor="#f87171" stopOpacity={0.45} />
                            <stop offset="95%" stopColor="#f87171" stopOpacity={0.05} />
                          </linearGradient>
                        </defs>
                        <CartesianGrid strokeDasharray="3 3" vertical={false} />
                        <XAxis dataKey="label" fontSize={12} tickLine={false} />
                        <YAxis fontSize={11} tickLine={false} width={110} tickFormatter={(v: number) => formatVND(v)} />
                        <Tooltip
                          formatter={(value, name) => [formatVND(Number(value)), name === "gmv" ? "Doanh thu" : "Chi phí"]}
                        />
                        <Legend formatter={(value) => (value === "gmv" ? "Doanh thu" : "Chi phí")} />
                        <Area type="monotone" dataKey="gmv" stroke="#10b981" strokeWidth={2} fill="url(#gradTiktokAdsGmv)" />
                        <Area type="monotone" dataKey="spend" stroke="#f87171" strokeWidth={2} fill="url(#gradTiktokAdsSpend)" />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                </CardContent>
              </Card>
            )}

            <Card>
              <CardHeader>
                <CardTitle>Chiến dịch GMV Max</CardTitle>
                <CardDescription className="mt-1.5">
                  ROI thực <span className="text-red-500">đỏ</span> là đang thấp hơn ROI mục tiêu đã đặt trên TikTok hoặc thấp hơn
                  hòa vốn (mốc bắt đầu lỗ, tính từ Lãi/Lỗ thực hiện của các đơn đã đối soát — trỏ vào số để xem căn cứ). Bấm
                  một chiến dịch để soi từng video: video nào đang tiêu tiền mà không ra đơn.
                </CardDescription>
                {/* 08/10: sàn cho gợi ý hạ ROI mục tiêu — khách đặt mức lãi tối thiểu muốn giữ sau quảng cáo. */}
                {data?.minKeepPer100 != null && selectedId && (
                  <TiktokProfitFloorField
                    key={`${selectedId}-${data.minKeepPer100}`}
                    channelId={selectedId}
                    value={data.minKeepPer100}
                    onSaved={() => void queryClient.invalidateQueries({ queryKey: ["tiktok-ads"] })}
                  />
                )}
                {/* Gian tiêu ngoại tệ: MỘT dòng nói số đã đổi theo tỷ giá nào; chỉnh ở tab riêng (anh Trung 21/12). */}
                {fxAccounts.map((a) => (
                  <p key={a.currency} className="mt-3 text-sm text-muted-foreground">
                    Tài khoản quảng cáo tiêu bằng {a.currency}. Số tiền trong trang đã đổi sang đồng, 1 {a.currency} ={" "}
                    {formatVND(a.effectiveRate)}
                    {a.feePct > 0 ? " (đã gồm phí nạp)" : ""}.{" "}
                    <button
                      type="button"
                      onClick={() => setTabPick("fx")}
                      className="font-medium text-slate-900 underline underline-offset-2 hover:text-slate-700"
                    >
                      Cài đặt tỷ giá
                    </button>
                  </p>
                ))}
              </CardHeader>
              <CardContent>
                {campaigns.length === 0 ? (
                  <p className="py-8 text-center text-sm text-muted-foreground">
                    {q.loading || waiting ? "Đang tải…" : "Gian chưa có chiến dịch GMV Max nào."}
                  </p>
                ) : (
                  <div className="min-w-0 space-y-3">
                    {/* Bộ lọc đứng NGOÀI DataTable để khi bộ lọc trả rỗng, chip vẫn còn đó cho người dùng bấm lại. */}
                    <TiktokCampaignStatusFilterChips value={statusFilter} onChange={setStatusFilter} counts={statusCounts} />
                    {visibleCampaigns.length === 0 ? (
                      <p className="py-8 text-center text-sm text-muted-foreground">
                        Không có chiến dịch nào ở trạng thái {statusFilter === "all" ? "" : TIKTOK_CAMPAIGN_STATUS_META[statusFilter].label.toLowerCase()}.
                      </p>
                    ) : (
                      <DataTable
                        tableId="ads-campaigns-tiktok"
                        columns={CAMPAIGN_COLUMNS}
                        data={visibleCampaigns}
                        getRowId={(c) => c.id}
                        onRowClick={(c) => {
                          // LIVE GMV Max không có tầng video để soi — sàn chỉ trả số chiến dịch × ngày.
                          if (c.live) {
                            toast.info("Chiến dịch LIVE GMV Max chỉ có chi phí, đơn và doanh thu theo ngày — không có danh sách video để soi.");
                            return;
                          }
                          router.push(`/ads/tiktok/campaign?id=${c.id}&from=${fromKey}&to=${toKey}`);
                        }}
                        striped={false}
                        headerEmphasis
                        stickyHeader
                        toolbar={
                          statusFilter === "all"
                            ? `${formatNumber(campaigns.length)} chiến dịch · ${data?.link?.advertiserName ?? ""}`
                            : `${formatNumber(visibleCampaigns.length)} / ${formatNumber(campaigns.length)} chiến dịch · ${data?.link?.advertiserName ?? ""}`
                        }
                        viewExtras={{
                          get: () => ({ statusFilter }),
                          apply: (ex) => {
                            if (isTiktokCampaignStatusFilter(ex.statusFilter)) setStatusFilter(ex.statusFilter);
                          },
                        }}
                      />
                    )}
                  </div>
                )}
              </CardContent>
            </Card>
          </>
        )}
      </div>

      {/* ===== XÁC NHẬN GỠ KẾT NỐI — nói rõ cái gì dừng, cái gì được giữ ===== */}
      <Dialog open={unlinkId != null} onOpenChange={(open) => !unlinking && !open && setUnlinkId(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Gỡ tài khoản quảng cáo khỏi gian {data?.channels.find((c) => c.id === unlinkId)?.shopName}?</DialogTitle>
            <DialogDescription>
              Hubsell sẽ ngừng đọc số GMV Max và ngừng mọi lượt chấm, loại video tự động của gian này. Quảng cáo trên TikTok vẫn chạy bình thường —
              Hubsell không tắt hay sửa gì bên TikTok.
            </DialogDescription>
          </DialogHeader>
          <ul className="list-disc space-y-1 pl-5 text-sm text-slate-700 marker:text-slate-400">
            <li>Số liệu cũ, cấu hình tự động loại và lịch sử lệnh được giữ nguyên.</li>
            <li>Chiến dịch đang bật Tự loại thật sẽ chuyển về Diễn tập — kết nối lại thì máy không tự loại video thật cho tới khi anh/chị bật lại.</li>
            <li>Muốn dùng tài khoản quảng cáo khác cho gian: gỡ xong bấm Kết nối ở đúng dòng này.</li>
          </ul>
          <DialogFooter>
            <Button variant="outline" onClick={() => setUnlinkId(null)} disabled={unlinking}>
              Hủy
            </Button>
            <Button className="bg-red-600 text-white hover:bg-red-700" onClick={() => void runUnlink()} disabled={unlinking}>
              {unlinking ? "Đang gỡ…" : "Gỡ kết nối"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}
