"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Package,
  ShoppingCart,
  Store,
  Wallet,
  RefreshCw,
  AlertTriangle,
  ChevronRight,
  TrendingUp,
  Receipt,
  Scale,
  type LucideIcon,
} from "lucide-react";
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts";

import { MissingCostPrompt } from "@/components/finance/missing-cost-prompt";
import { MissingCostHint, missingCostHref } from "@/components/finance/missing-cost-note";
import { LedgerPendingNotice, TruncatedNotice } from "@/components/finance/truncated-notice";
import { HistoryLoadingNotice } from "@/components/shared/history-loading-notice";
import { AccessDenied } from "@/components/shared/access-denied";
import { AppShell } from "@/components/shell/app-shell";
import { Money } from "@/components/ui/money";
import { StatCard } from "@/components/dashboard/stat-card";
import { DateRangePicker } from "@/components/shared/date-range-picker";
import { Refreshing } from "@/components/shared/refreshing";
import {
  formatRangeLabel,
  matchPreset,
  previousRange,
  RANGE_PRESETS,
  type DateRange,
} from "@/lib/date-range";
import { toneBySign } from "@/components/dashboard/dashboard-card";
import {
  PnlWaterfall,
  PnlWaterfallFooter,
  type WaterfallStep,
} from "@/components/dashboard/pnl-waterfall";
import { ChannelShareCard } from "@/components/dashboard/channel-share-card";
import { RevenueSourceCard } from "@/components/dashboard/revenue-source-card";
import { CommandCenter } from "@/components/dashboard/command-center";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  fetchAnalytics,
  fetchDashboardSummary,
  fetchFinanceAnalytics,
  getStoredUser,
  getToken,
  type AnalyticsResponse,
} from "@/lib/api";
import { qk } from "@/lib/query-keys";
import { useApiQuery } from "@/lib/use-api-query";
import { can, canAccessDashboard, canSeeFinancials } from "@/lib/permissions";
import {
  ALL_CHANNELS,
  ChannelFilter,
  type ChannelFilterValue,
} from "@/components/shared/channel-filter";
import { formatCompactVND, formatVND, formatNumber } from "@/lib/format";
import { TEXT_SUB } from "@/lib/typography";
import { cn } from "@/lib/utils";

/** Cỡ số Hero riêng của Dashboard — 4 thẻ trên một hàng nên nhỏ hơn mặc định. */
const HERO_SIZE = "text-xl font-bold";


/** Một ô chỉ số tích luỹ dạng viên thuốc trên thanh trạng thái. */
function StatusPill({
  icon: Icon,
  label,
  value,
}: {
  icon: LucideIcon;
  label: string;
  value: React.ReactNode;
}) {
  return (
    <span className="inline-flex items-center gap-2 rounded-lg border border-slate-200/80 bg-card px-3 py-1.5">
      <Icon className="size-4 shrink-0 text-slate-400" strokeWidth={2} />
      <span className={TEXT_SUB}>{label}</span>
      <span className="text-sm font-semibold text-slate-900">{value}</span>
    </span>
  );
}

/**
 * BÓC TÁCH DÒNG TIỀN — THÁC NƯỚC (Waterfall)
 *
 * Doanh thu gộp bị "xén" dần qua từng khoản theo đúng thứ tự nghiệp vụ P&L
 * (Giá vốn → Sàn khấu trừ → Quảng cáo → Vận hành) cho tới cột chốt Lợi nhuận
 * ròng — cùng thứ tự với Báo cáo dòng tiền để hai trang đọc giống nhau.
 * Số liệu nguyên xi từ analytics (SSOT computePnlRow); gross − Σ khoản = net
 * đúng từng đồng vì net truyền thẳng từ backend chứ không tự cộng lại ở đây.
 */
function PnlBreakdown({ analytics }: { analytics: AnalyticsResponse }) {
  const adsExpense = analytics.expensesByCategory
    .filter((e) => e.category === "ADS")
    .reduce((sum, e) => sum + e.amount, 0);
  // Vận hành = cố định + biến đổi (ngoài quảng cáo) — gộp 1 cột để 6 cột vừa
  // khít card 5/12; tách nhỏ hơn nữa thì nhãn trục X không còn chỗ.
  // Thất thu hàng mất/hỏng (13/11/2026) đứng bậc riêng: gỡ phần đang nằm trong
  // giá vốn và phần backend gộp vào chi phí hoạt động (cho bản app cũ) ra khỏi
  // hai bậc đó — tổng thác không đổi.
  const damagedLoss = analytics.damagedLoss ?? 0;
  const damagedInCost = analytics.damagedLossInCost ?? 0;
  const operatingExpense =
    analytics.totalOperatingExpense - adsExpense - (damagedLoss - damagedInCost);

  // KHUYẾN MÃI = voucher shop tự bỏ, tách thành bậc riêng ngay sau cột giá trị SP
  // (góp ý khách 22/10, anh Trung chốt 23/10: giữ tên chuẩn GMV / doanh thu, thác
  // nước thêm bậc này; cùng mobile). Chi phí sàn bỏ phần voucher để không trừ đôi.
  const promo = analytics.platformFeeBreakdown?.voucher ?? 0;

  const steps: WaterfallStep[] = [
    { key: "promo", label: "Khuyến mãi (voucher shop tự bỏ)", short: "Khuyến mãi", amount: promo, hue: "rose" },
    { key: "cogs", label: "Giá vốn hàng bán (COGS)", short: "Giá vốn", amount: analytics.totalCost - damagedInCost, hue: "rose" },
    // Sàn khấu trừ TÁCH 2 CỘT: "Chi phí" = phí dịch vụ/thanh toán/voucher/chênh
    // lệch VC… và "Thuế sàn" = GTGT + TNCN thu hộ. Cộng lại = totalPlatformFee
    // (= Giá trị đơn − "Tổng tiền" sàn báo, cùng thước đo Báo cáo dòng tiền) nên
    // thác vẫn cộng ra đúng Lãi ròng.
    { key: "fee", label: "Chi phí sàn (phí dịch vụ, thanh toán, vận chuyển; voucher tách riêng)", short: "Chi phí", amount: analytics.totalPlatformFee - analytics.totalPlatformTax - promo, hue: "rose" },
    { key: "tax", label: "Thuế sàn TMĐT (GTGT + TNCN thu hộ)", short: "Thuế sàn", amount: analytics.totalPlatformTax, hue: "rose" },
    {
      key: "ads",
      // Từ 26/11/2026 số quảng cáo sàn gồm cả thuế GTGT sàn cộng thêm lúc nạp tiền.
      label:
        (analytics.platformAdsVat ?? 0) > 0 ? "Chi phí quảng cáo (gồm thuế GTGT)" : "Chi phí quảng cáo",
      short: "Ads",
      amount: adsExpense,
      hue: "amber",
    },
    { key: "ops", label: "Chi phí vận hành (cố định + biến đổi)", short: "Vận hành", amount: operatingExpense, hue: "amber" },
    { key: "damaged", label: "Thất thu hàng mất/hỏng (hàng hoàn kho đã báo hỏng)", short: "Thất thu", amount: damagedLoss, hue: "amber" },
    // Đơn chưa có giá vốn tính như giá vốn 0 (anh Trung chốt 02/11/2026, áp 04/11):
    // không còn bậc "Thiếu vốn" (30/09 → 04/11) — giá vốn 0 đã nằm trong bậc Giá
    // vốn nên thác tự đóng; số đơn thiếu nhắc ở phụ đề thẻ Lợi nhuận + hộp nhắc.
    // THU vận hành khác (đền bù, thưởng… nhập tay) là bậc CỘNG — amount âm để
    // thác vẽ xanh "+"; THUẾ BỔ SUNG dự phòng là bậc trừ cuối. Hai khoản này
    // trước 26/10/2026 chỉ có thẻ Lợi nhuận của Báo cáo dòng tiền tính nên hai
    // số "lợi nhuận ròng" lệch nhau. amount = 0 thì chart tự bỏ bậc.
    { key: "income", label: "Thu nhập vận hành khác (đền bù, thưởng…)", short: "Thu khác", amount: -(analytics.operatingIncome ?? 0), hue: "amber" },
    { key: "provisionTax", label: "Thuế bổ sung dự phòng (theo % bạn cài ở Hóa đơn & Thuế)", short: "Thuế DP", amount: analytics.additionalTax ?? 0, hue: "amber" },
  ];

  return (
    <Card className="h-full lg:col-span-5">
      <CardHeader>
        <CardTitle>Bóc tách dòng tiền</CardTitle>
        <CardDescription>
          Doanh thu bị bào mòn qua từng khoản tới lợi nhuận ròng.
        </CardDescription>
      </CardHeader>
      {/* flex-col + fill: chart giãn theo chiều cao card (card kéo bằng card
          Tỷ trọng kênh bán bên cạnh) — hai khối luôn chạm đáy cùng nhau */}
      <CardContent className="flex flex-1 flex-col">
        <PnlWaterfall
          gross={analytics.totalRevenue}
          steps={steps}
          net={analytics.netProfit}
          fill
        />
        <PnlWaterfallFooter net={analytics.netProfit} gross={analytics.totalRevenue} />
      </CardContent>
    </Card>
  );
}

/**
 * NHÃN TĂNG/GIẢM so với kỳ trước liền kề.
 * previous = null nghĩa là đang xem toàn bộ lịch sử — không có kỳ trước để so.
 */
function DeltaChip({
  current,
  previous,
  compareLabel,
}: {
  current: number;
  previous: number | null | undefined;
  compareLabel: string;
}) {
  if (previous == null) return null;
  // Kỳ trước bằng 0 thì mọi phép chia % đều vô nghĩa — nói thẳng bằng chữ
  if (previous === 0) {
    return (
      <span className={TEXT_SUB}>
        {current > 0 ? `Kỳ trước: 0 · ${compareLabel}` : `Bằng ${compareLabel}`}
      </span>
    );
  }
  const pct = Math.round(((current - previous) / previous) * 1000) / 10;
  const up = pct >= 0;
  return (
    <span className="inline-flex items-center gap-1">
      <span
        className={cn(
          "inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-xs font-medium",
          up ? "bg-emerald-50 text-emerald-500" : "bg-rose-50 text-red-500"
        )}
      >
        {up ? "▲" : "▼"} {Math.abs(pct)}%
      </span>
      <span className={TEXT_SUB}>{compareLabel}</span>
    </span>
  );
}

/**
 * Một ô trạng thái trong phễu. Có `href` thì cả ô là link sang đúng tab của
 * trang Xử lý đơn hàng (anh Trung 22/11/2026); không có thì thuần hiển thị.
 */
function PipelineStep({
  label,
  count,
  countClassName,
  href,
}: {
  label: string;
  count: number;
  countClassName?: string;
  href?: string;
}) {
  const body = (
    <>
      <span
        className={cn(
          "text-lg font-semibold text-slate-900",
          countClassName
        )}
      >
        {formatNumber(count)}
      </span>
      <span className={cn(TEXT_SUB, "whitespace-nowrap")}>{label}</span>
    </>
  );
  const box = "flex min-w-24 flex-col items-center gap-0.5 rounded-lg px-3 py-2";
  if (!href) return <div className={box}>{body}</div>;
  return (
    <Link
      href={href}
      title={`Mở ${label.toLowerCase()} ở Xử lý đơn hàng`}
      className={cn(
        box,
        "transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      )}
    >
      {body}
    </Link>
  );
}

/**
 * PHỄU VẬN HÀNH ĐƠN HÀNG — đọc từ trái sang phải theo vòng đời đơn,
 * hai ô cảnh báo (hoàn / hủy) tách riêng bên phải.
 *
 * Mỗi ô dẫn sang tab cùng trạng thái của /orders, mang theo sàn / gian đang lọc.
 * `tab` là khóa TABS của app/orders/page.tsx — đổi khóa bên đó thì sửa ở đây.
 * Tài khoản không có quyền Đơn hàng (`linked` = false) thì ô chỉ để xem.
 */
function PipelineStrip({
  pipeline,
  channel,
  linked,
}: {
  pipeline: AnalyticsResponse["pipeline"];
  channel: ChannelFilterValue;
  linked: boolean;
}) {
  const steps = [
    { key: "PENDING", label: "Chờ xác nhận", tab: "pending" },
    { key: "PROCESSED", label: "Đang xử lý", tab: "processed" },
    { key: "SHIPPING", label: "Đang giao", tab: "shipping" },
    { key: "DELIVERED", label: "Thành công", tab: "delivered" },
  ] as const;
  const hrefOf = (tab: string) => {
    if (!linked) return undefined;
    const qs = new URLSearchParams({ tab });
    if (channel.channelName) qs.set("channelName", channel.channelName);
    if (channel.channelId) qs.set("channelId", channel.channelId);
    return `/orders?${qs.toString()}`;
  };
  return (
    <Card>
      <CardContent className="flex flex-wrap items-center gap-x-1 gap-y-2 p-3">
        {steps.map((st, i) => (
          <div key={st.key} className="flex items-center gap-1">
            {i > 0 && (
              <ChevronRight className="size-4 shrink-0 text-slate-300" />
            )}
            <PipelineStep
              label={st.label}
              count={pipeline[st.key]}
              href={hrefOf(st.tab)}
            />
          </div>
        ))}

        {/* Nhóm cảnh báo — chỉ nhuộm màu khi thật sự có đơn cần xử lý.
            Trang đơn gộp hủy và hoàn vào một tab nên hai ô cùng về tab đó. */}
        <div className="ml-auto flex items-center gap-1 border-l border-slate-200 pl-2">
          <PipelineStep
            label="Hoàn / Trả hàng"
            count={pipeline.RETURNING}
            countClassName={pipeline.RETURNING > 0 ? "text-amber-600" : ""}
            href={hrefOf("cancelled")}
          />
          <PipelineStep
            label="Đơn hủy"
            count={pipeline.CANCELLED}
            countClassName={pipeline.CANCELLED > 0 ? "text-red-500" : ""}
            href={hrefOf("cancelled")}
          />
        </div>
      </CardContent>
    </Card>
  );
}

/**
 * CƠ CẤU CHI PHÍ — donut bóc tách theo ĐÚNG các dòng khấu trừ của Báo cáo
 * dòng tiền (7 bucket sàn từ platformFeeBreakdown) + giá vốn + 3 nhóm chi phí
 * vận hành. Σ mọi mảnh = totalPlatformFee + totalCost + totalOperatingExpense
 * — luôn khớp từng đồng với thẻ "Tổng Chi phí"; khoản 0 đồng tự ẩn.
 */
function CostStructure({ analytics }: { analytics: AnalyticsResponse }) {
  const adsExpense = analytics.expensesByCategory
    .filter((e) => e.category === "ADS")
    .reduce((sum, e) => sum + e.amount, 0);
  const fee = analytics.platformFeeBreakdown;
  const damagedLoss = analytics.damagedLoss ?? 0;
  const damagedInCost = analytics.damagedLossInCost ?? 0;

  const segments = [
    // ---- Sàn khấu trừ: cùng nhãn với thẻ "Tổng giá trị SP" bên Dòng tiền ----
    { key: "service", label: "Phí nền tảng (CĐ, thanh toán, dịch vụ)", amount: fee.service, color: "#f97316" },
    { key: "affiliate", label: "Phí tiếp thị liên kết", amount: fee.affiliate, color: "#f59e0b" },
    { key: "tax", label: "Thuế sàn TMĐT (GTGT + TNCN)", amount: fee.tax, color: "#ef4444" },
    { key: "refund", label: "Tiền hoàn trả khách", amount: fee.refund, color: "#f43f5e" },
    { key: "voucher", label: "Voucher & xu của shop", amount: fee.voucher, color: "#ec4899" },
    { key: "shippingDiff", label: "Chênh lệch phí vận chuyển", amount: fee.shippingDiff, color: "#14b8a6" },
    { key: "adWallet", label: "Nạp ví quảng cáo sàn", amount: fee.adWallet, color: "#6366f1" },
    { key: "feeOther", label: "Khấu trừ khác của sàn", amount: fee.other, color: "#94a3b8" },
    // ---- Ngoài sàn ----
    { key: "cogs", label: "Giá vốn hàng bán (COGS)", amount: analytics.totalCost - damagedInCost, color: "#3b82f6" },
    {
      key: "ads",
      label:
        (analytics.platformAdsVat ?? 0) > 0 ? "Chi phí quảng cáo (gồm thuế GTGT)" : "Chi phí quảng cáo",
      amount: adsExpense,
      color: "#8b5cf6",
    },
    { key: "varops", label: "Chi phí Biến đổi Vận hành", amount: analytics.operatingVariableExpense, color: "#10b981" },
    { key: "fixops", label: "Chi phí Cố định Vận hành", amount: analytics.operatingFixedExpense, color: "#a16207" },
    { key: "damaged", label: "Thất thu hàng mất/hỏng", amount: damagedLoss, color: "#be123c" },
  ].filter((s) => s.amount !== 0);
  // Khoản ÂM (sàn ghi có: trợ giá, bồi hoàn, hoàn phí) không vẽ lát nhưng VẪN
  // trừ vào tổng — tâm donut khớp thẻ "Tổng Chi phí" từng đồng (16/09: trước
  // đây lọc bỏ khoản âm nên donut cao hơn thẻ đúng bằng phần sàn bù lại).
  const slices = segments.filter((s) => s.amount > 0);
  const total = segments.reduce((sum, s) => sum + s.amount, 0);

  return (
    <Card className="h-full lg:col-span-5">
      <CardHeader>
        <CardTitle>Cơ cấu Chi phí</CardTitle>
        <CardDescription>Tỷ lệ % các khoản chi trong kỳ.</CardDescription>
      </CardHeader>
      {/* flex-1 + items-center: khối donut căn giữa chiều cao card (card kéo
          bằng chart Doanh thu vs Chi phí bên cạnh) — hết hở đáy */}
      <CardContent className="flex flex-1 items-center">
        {total <= 0 ? (
          <p className="w-full py-10 text-center text-sm text-slate-500">
            Chưa ghi nhận khoản chi nào trong kỳ này.
          </p>
        ) : (
          /* BỐ CỤC THEO BỀ RỘNG THẺ, không theo bề rộng màn (20/12/2026). Thẻ này chỉ
             chiếm 5/12 hàng nên ở màn 1280–1440 nó hẹp hơn màn nhiều: bố cục cũ gãy theo
             `sm:` luôn xếp vòng tròn TRÁI — chú thích PHẢI, tên khoản bị cắt còn "Phí …"
             (1440) hoặc mất hẳn (1280).
             · Thẻ HẸP (< 36rem): vòng tròn thu nhỏ nằm cạnh dòng "Tổng chi", chú thích
               trải hết bề ngang bên dưới — tên khoản hiện đủ mà thẻ không cao lên đáng kể.
             · Thẻ RỘNG: như cũ, vòng tròn size-44 trái (giữ size-44, nới to làm cụt
               chú thích) — tổng ở tâm.
             Tên khoản KHÔNG cắt "…" nữa: thiếu chỗ thì xuống dòng; con số giữ nguyên. */
          <div className="@container w-full">
            <div className="flex w-full flex-col gap-2 @xl:flex-row @xl:items-center @xl:gap-5">
              <div className="flex items-center gap-3">
                <div className="relative size-18 shrink-0 @xl:size-44">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={slices}
                        dataKey="amount"
                        nameKey="label"
                        innerRadius="62%"
                        outerRadius="92%"
                        paddingAngle={2}
                        strokeWidth={0}
                      >
                        {slices.map((s) => (
                          <Cell key={s.key} fill={s.color} />
                        ))}
                      </Pie>
                      <Tooltip
                        formatter={(value, name) => [formatVND(Number(value)), name]}
                      />
                    </PieChart>
                  </ResponsiveContainer>
                  {/* Tâm vòng (chỉ thẻ rộng): tổng chi của kỳ. Từ 1 tỷ trở lên viết gọn
                      ("81,63 tỷ") — số đủ 11 chữ số tràn khỏi lỗ vòng; số đầy đủ ở title. */}
                  <div
                    className="pointer-events-none absolute inset-0 hidden flex-col items-center justify-center @xl:flex"
                    title={formatVND(total)}
                  >
                    <span className={TEXT_SUB}>Tổng chi</span>
                    {Math.abs(total) >= 1_000_000_000 ? (
                      <span className="text-sm font-semibold text-slate-900 tabular-nums">
                        {formatCompactVND(total)}
                      </span>
                    ) : (
                      <Money
                        value={total}
                        className="text-sm font-semibold text-slate-900"
                      />
                    )}
                  </div>
                </div>
                {/* Thẻ hẹp: tổng chi đứng cạnh vòng tròn nhỏ, luôn đủ chữ số. */}
                <div className="min-w-0 @xl:hidden">
                  <p className={TEXT_SUB}>Tổng chi</p>
                  <Money
                    value={total}
                    className="text-lg font-semibold text-slate-900 tabular-nums"
                  />
                </div>
              </div>

              {/* Chú thích: số tiền + tỷ trọng từng khoản */}
              <div className="w-full min-w-0 flex-1">
                {segments.map((s) => {
                  const pct = Math.round((s.amount / total) * 1000) / 10;
                  return (
                    <div
                      key={s.key}
                      className="flex flex-wrap items-baseline gap-x-2.5 border-b border-slate-100 py-1.5 last:border-b-0 @xl:py-2"
                    >
                      <span
                        className="size-2.5 shrink-0 self-start rounded-full mt-[5px]"
                        style={{ backgroundColor: s.color }}
                      />
                      {/* Thẻ rất hẹp (< 20rem, điện thoại): tên chiếm trọn dòng đầu, số rớt xuống dòng dưới.
                          Ngưỡng `xs` chứ không `sm`: ở màn 1280–1366 thẻ rộng 344–370 px, dùng `sm` thì dòng nào cũng hai tầng, thẻ cao 559 px. */}
                      <span className="min-w-0 flex-1 text-sm text-slate-900 @max-xs:basis-[calc(100%-1.25rem)]">
                        {s.label}
                        {s.amount < 0 && (
                          <span className={cn(TEXT_SUB, "ml-1")}>(sàn bù lại)</span>
                        )}
                      </span>
                      <Money
                        value={s.amount}
                        className={cn(
                          "ml-auto shrink-0 text-right text-sm tabular-nums",
                          s.amount < 0 ? "text-emerald-600" : "text-slate-600"
                        )}
                      />
                      <span className="w-12 shrink-0 text-right text-sm font-semibold text-slate-900 tabular-nums">
                        {pct}%
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export default function DashboardPage() {
  const router = useRouter();
  // Command Center mở ra là thấy HÔM NAY — câu hỏi đầu ngày của chủ shop là
  // "hôm nay đang chạy thế nào", không phải bức tranh 30 ngày
  const [range, setRange] = useState<DateRange>(() =>
    RANGE_PRESETS.find((p) => p.key === "today")!.resolve()
  );
  const [channel, setChannel] = useState<ChannelFilterValue>(ALL_CHANNELS);
  // SALES xem được doanh thu và sản lượng, nhưng không được biết giá vốn hay lãi.
  // Backend đã cắt các trường đó khỏi phản hồi; ở đây bỏ luôn thẻ để không hiện "—".
  const seesFinancials = canSeeFinancials(getStoredUser());
  // Kho không có việc gì ở Tổng quan; SALES vào được nhưng bị cắt chỉ số tài chính
  const allowed = canAccessDashboard(getStoredUser());

  useEffect(() => {
    if (!getToken()) router.replace("/login");
  }, [router]);

  // Hai khối số của trang nằm trong cache React Query: quay lại Tổng quan là
  // thấy ngay số cũ, refetch chạy ngầm phía sau (401/403/409 hook tự xử).
  const summaryQ = useApiQuery({
    queryKey: qk.dashboardSummary(),
    queryFn: fetchDashboardSummary,
    enabled: allowed,
  });
  const analyticsQ = useApiQuery({
    queryKey: qk.analytics(range, channel),
    queryFn: () => fetchAnalytics(range, channel),
    enabled: allowed,
  });

  // 3 THẺ TIỀN (Doanh thu · Chi phí · Lợi nhuận) đọc từ Báo cáo dòng tiền
  // (/api/finance/analytics) — cùng nguồn, cùng kỳ, cùng cache với 4 thẻ của
  // trang /finance/analytics nên khớp từng đồng. Trước 05/10 thẻ Doanh thu lấy
  // totalRevenue của /api/analytics = Σ GIÁ TRỊ ĐƠN GỐC (chưa trừ sàn khấu
  // trừ) = thẻ "Tổng giá trị sản phẩm" bên Tài chính — chủ shop thấy hai
  // trang hai "doanh thu" khác nhau (anh Trung phát hiện 05/10 trên app).
  // SALES không có quyền finance → giữ thẻ Doanh thu theo /api/analytics.
  const financeQ = useApiQuery({
    queryKey: qk.financeAnalytics(range, channel),
    queryFn: () => fetchFinanceAnalytics(range, channel),
    enabled: allowed && seesFinancials,
  });
  // Kỳ trước chỉ để vẽ ▲/▼ — nạp lỗi thì ẩn mũi tên, trang vẫn chạy.
  const prevFinanceQ = useApiQuery({
    queryKey: qk.financeAnalytics(previousRange(range), channel),
    queryFn: () =>
      fetchFinanceAnalytics(previousRange(range), channel).catch(() => null),
    enabled: allowed && seesFinancials,
  });

  const data = summaryQ.data ?? null;
  const analytics = analyticsQ.data ?? null;
  const money = seesFinancials ? (financeQ.data?.breakdown ?? null) : null;
  const prevMoney = seesFinancials ? (prevFinanceQ.data?.breakdown ?? null) : null;
  // loading nghĩa "đang tính lại" (lần đầu LẪN nền) — điều khiển Refreshing,
  // nút Làm mới và icon xoay, giữ nguyên ngữ nghĩa cũ của trang.
  const loading =
    summaryQ.refreshing || analyticsQ.refreshing || (seesFinancials && financeQ.refreshing);
  const error = analyticsQ.error ?? summaryQ.error ?? (seesFinancials ? financeQ.error : null);
  const denied = !allowed || summaryQ.denied || analyticsQ.denied;

  // Chỉ dùng cho nút "Làm mới" — không cần useCallback vì không effect nào phụ thuộc.
  const load = () => {
    summaryQ.refetch();
    analyticsQ.refetch();
    if (seesFinancials) {
      financeQ.refetch();
      prevFinanceQ.refetch();
    }
  };

  if (denied) {
    return (
      <AppShell>
        <AccessDenied />
      </AppShell>
    );
  }

  // Doanh thu của thẻ: chủ shop = thẻ "Doanh thu" Báo cáo dòng tiền (giá trị
  // đơn − sàn khấu trừ); SALES = giá trị đơn gốc của /api/analytics (không có
  // quyền finance). Có số khi nguồn tương ứng đã về.
  const revenue = seesFinancials ? (money ? money.revenue.total : null) : (analytics?.totalRevenue ?? null);
  const prevRevenue = seesFinancials
    ? (prevMoney?.revenue.total ?? null)
    : (analytics?.previous?.totalRevenue ?? null);
  // Chi phí + Lợi nhuận = thẻ "Chi phí" + "Lợi nhuận ròng tạm tính" của Báo cáo
  // dòng tiền — cùng mẫu số doanh thu với thẻ trên nên "% doanh thu" / biên
  // không lệch. Lấy lẻ một số từ /api/analytics là phí sàn bị tính hai lần.
  const totalExpense = money?.costs.total ?? 0;
  const netProfit = money?.profit.total ?? 0;
  const missingCostOrders = money?.profit.missingCost?.orderCount ?? 0;

  // Tỷ trọng so với doanh thu — undefined khi chưa có doanh thu để không vẽ
  // thanh rỗng gây hiểu nhầm.
  const ratioOfRevenue = (part: number | undefined) =>
    revenue != null && revenue > 0 && part !== undefined
      ? Math.round((part / revenue) * 1000) / 10
      : undefined;
  // Tỷ trọng chi phí trên doanh thu — doanh thu bằng 0 thì tỷ lệ vô nghĩa → null
  const costRatio = money ? (ratioOfRevenue(totalExpense) ?? null) : null;

  // Nhãn động theo phím nhanh đang chọn: xem "Hôm nay" thì thẻ ghi đúng như
  // vậy và mốc so sánh là "hôm qua" — chủ shop khỏi phải tự luận ra kỳ trước
  const presetKey = matchPreset(range)?.key;
  const revenueLabel =
    presetKey === "today"
      ? "Doanh thu hôm nay"
      : presetKey === "yesterday"
        ? "Doanh thu hôm qua"
        : "Doanh thu";
  const compareLabel =
    presetKey === "today" ? "so với hôm qua" : "so với kỳ trước";

  // ĐƯỜNG SÓNG 14 NGÀY dưới 4 thẻ KPI — chuỗi trend từ backend (14 ngày liền
  // trước tính đến cuối kỳ lọc, nên xem "Hôm nay" vẫn có sóng). Màu theo ngữ
  // nghĩa: tăng/lãi → emerald, giảm/lỗ → rose, chi phí → amber (luôn là tiền ra).
  const trend = analytics?.trend ?? [];
  const sparkRevenue = trend.map((p) => p.revenue);
  const sparkOrders = trend.map((p) => p.orders);
  const sparkCost = trend.map((p) => p.cost ?? 0);
  const sparkProfit = trend.map((p) => p.revenue - (p.cost ?? 0));
  const deltaTone = (current: number, previous: number | null | undefined) =>
    previous != null && current < previous ? "negative" : "positive";

  return (
    <AppShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <p className="text-sm text-muted-foreground">
            Bảng điều khiển tổng quan hoạt động kinh doanh của bạn.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {/* Phím tắt 4 khoảng hay dùng nhất; khoảng khác đã có DateRangePicker */}
            <div className="flex items-center gap-1 rounded-lg border border-slate-200/80 bg-card p-1">
              {RANGE_PRESETS.filter((preset) =>
                ["today", "yesterday", "last7", "last30"].includes(preset.key)
              ).map((preset) => {
                const active = matchPreset(range)?.key === preset.key;
                return (
                  <button
                    key={preset.key}
                    type="button"
                    onClick={() => setRange(preset.resolve())}
                    className={cn(
                      "rounded-md px-2.5 py-1 text-sm font-medium transition-colors",
                      active
                        ? "bg-primary text-primary-foreground shadow-sm"
                        : "text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                    )}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
            <ChannelFilter value={channel} onChange={setChannel} />
            <DateRangePicker value={range} onChange={setRange} disabled={loading} />
            <Button variant="outline" size="sm" onClick={load} disabled={loading}>
              <RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`} />
              Làm mới
            </Button>
          </div>
        </div>

        <TruncatedNotice show={analytics?.truncated} />
        <LedgerPendingNotice count={analytics?.ledgerPending} />
        <HistoryLoadingNotice range={range} channel={channel} />

        {/* THANH TRẠNG THÁI — số liệu tích luỹ toàn thời gian, KHÔNG đổi theo bộ
            lọc ngày. Trước đây chiếm 4 thẻ lớn ngang màn hình; chúng chỉ là số
            tham chiếu nên thu về dạng pill, nhường chỗ cho dữ liệu tài chính. */}
        <div className="flex flex-wrap items-center gap-2">
          <StatusPill
            icon={Wallet}
            label="Doanh thu đã thanh toán"
            value={data ? <Money value={data.totalRevenue} /> : "—"}
          />
          <StatusPill
            icon={ShoppingCart}
            label="Tổng đơn"
            value={data ? formatNumber(data.orderCount) : "—"}
          />
          <StatusPill
            icon={Package}
            label="Sản phẩm"
            value={data ? formatNumber(data.productCount) : "—"}
          />
          <StatusPill
            icon={Store}
            label="Gian hàng"
            value={data ? formatNumber(data.channelCount) : "—"}
          />
          <span className={cn(TEXT_SUB, "ml-1")}>
            Số liệu tích luỹ toàn thời gian
          </span>
        </div>

        {/* Trạng thái lỗi kết nối */}
        {error && (
          <Card className="border-amber-300 bg-amber-50">
            <CardContent className="flex items-start gap-3 p-5">
              <AlertTriangle className="mt-0.5 size-5 shrink-0 text-amber-600" />
              <div className="space-y-1 text-sm">
                <p className="font-medium text-amber-700">{error}</p>
                {/* Gợi ý dưới đây chỉ dành cho máy lập trình: khách thật thấy nó khi máy chủ bận là sai chỗ
                    (rà 28/12/2026 trước khi bật cổng theo shop). */}
                {process.env.NODE_ENV === "development" && (
                  <p className="text-amber-700">
                    Bấm đúp file{" "}
                    <code className="rounded bg-amber-50 px-1">start-backend.bat</code>{" "}
                    trong thư mục dự án, sau đó bấm “Làm mới”.
                  </p>
                )}
              </div>
            </CardContent>
          </Card>
        )}

        {/* Thẻ "Quảng cáo hôm nay" từng đặt ở đây (15/10/2026) đã GỠ HẲN cùng
            ngày — anh Trung: Tổng quan để như cũ, khách vào app vì quảng cáo
            nhưng vẫn phải qua nối gian → giá vốn → tài chính rồi mới tới
            quảng cáo; đừng đặt lại. */}

        {/* ===== BÁO CÁO TÀI CHÍNH (đơn Đã giao) ===== */}
        <div>
          <h2 className="text-lg font-semibold tracking-tight">
            {seesFinancials ? "Báo cáo tài chính" : "Báo cáo bán hàng"}
          </h2>
          <p className="text-sm text-muted-foreground">
            Tính trên {analytics ? formatNumber(analytics.activeOrderCount) : "—"}{" "}
            đơn phát sinh (không tính đơn hủy & hoàn/trả) trong khoảng{" "}
            <b>{formatRangeLabel(range).toLowerCase()}</b>.
          </p>
        </div>

        {/* ===== TẦNG 1: HIỆU SUẤT TÀI CHÍNH — 4 thẻ cùng hàng, kèm delta ===== */}
        <Refreshing
          active={loading}
          className={cn(
            "grid grid-cols-1 gap-4 sm:grid-cols-2",
            seesFinancials && "xl:grid-cols-4"
          )}
        >
          <StatCard
            label={revenueLabel}
            value={revenue != null ? <Money value={revenue} /> : "—"}
            icon={TrendingUp}
            valueClassName={HERO_SIZE}
            // Sóng 14 ngày vẫn là chuỗi trend của /api/analytics (giá trị đơn
            // theo ngày) — chỉ để thấy nhịp, màu theo ▲/▼ của số trên thẻ.
            sparkline={
              analytics && revenue != null
                ? { data: sparkRevenue, tone: deltaTone(revenue, prevRevenue) }
                : undefined
            }
            subtitle={
              revenue != null && (
                <DeltaChip current={revenue} previous={prevRevenue} compareLabel={compareLabel} />
              )
            }
          />
          <StatCard
            label="Đơn hàng"
            // Rổ ĐƠN PHÁT SINH (loại hủy & hoàn/trả) — khớp caption "tính trên
            // N đơn" của khối; tổng kèm hủy đã có phễu vận hành bên dưới lo
            // (anh Trung 26/08: thẻ 20 đơn cạnh caption 19 đơn là tự mâu thuẫn).
            // Số món bán ra nằm CẠNH số đơn (chữ xám nhỏ) — thẻ không cao lên,
            // 4 thẻ hàng này vẫn bằng nhau. flex-wrap: thẻ hẹp + số dài thì cụm
            // phụ rớt NGUYÊN xuống dòng dưới thay vì bị cắt im lặng (inline
            // liền nhau không có điểm ngắt dòng).
            value={
              analytics ? (
                <span className="flex flex-wrap items-baseline gap-x-1.5">
                  {formatNumber(analytics.activeOrderCount)}
                  {analytics.itemQuantity > 0 && (
                    <span
                      className="whitespace-nowrap text-xs font-normal text-muted-foreground"
                      title="Tổng số lượng món hàng trong các đơn phát sinh của kỳ (không tính đơn hủy & hoàn/trả). Combo trên sàn tính là 1 món."
                    >
                      · {formatNumber(analytics.itemQuantity)} sản phẩm
                    </span>
                  )}
                </span>
              ) : (
                "—"
              )
            }
            icon={ShoppingCart}
            valueClassName={HERO_SIZE}
            sparkline={
              analytics
                ? {
                    data: sparkOrders,
                    tone: deltaTone(
                      analytics.activeOrderCount,
                      analytics.previous?.activeOrderCount
                    ),
                  }
                : undefined
            }
            subtitle={
              analytics && (
                <DeltaChip
                  current={analytics.activeOrderCount}
                  previous={analytics.previous?.activeOrderCount ?? null}
                  compareLabel={compareLabel}
                />
              )
            }
          />
          {seesFinancials && (
            <>
              <StatCard
                label="Chi phí"
                value={money ? <Money value={totalExpense} /> : "—"}
                icon={Receipt}
                valueClassName={HERO_SIZE}
                sparkline={
                  analytics && money ? { data: sparkCost, tone: "warning" } : undefined
                }
                subtitle={
                  costRatio === null
                    ? "Giá vốn + vận hành + quảng cáo"
                    : `Chiếm ${costRatio}% doanh thu`
                }
              />
              {(() => {
                const margin = ratioOfRevenue(netProfit);
                return (
                  <StatCard
                    label="Lợi nhuận dự kiến"
                    value={money ? <Money value={netProfit} /> : "—"}
                    icon={Scale}
                    tone={toneBySign(netProfit)}
                    featured
                    valueClassName={HERO_SIZE}
                    sparkline={
                      analytics && money
                        ? { data: sparkProfit, tone: deltaTone(netProfit, 0) }
                        : undefined
                    }
                    subtitle={
                      missingCostOrders > 0
                        ? (
                          <>
                            {formatNumber(missingCostOrders)} đơn chưa có giá vốn — đang tính với giá vốn 0 đ
                            <MissingCostHint />
                          </>
                        )
                        : margin !== undefined
                          ? `Biên lợi nhuận ${margin}%`
                          : "Sau giá vốn & chi phí"
                    }
                  />
                );
              })()}
            </>
          )}
        </Refreshing>

        {/* ===== TẦNG 2: PHỄU VẬN HÀNH ĐƠN HÀNG ===== */}
        {analytics && (
          <Refreshing active={loading}>
            <PipelineStrip
              pipeline={analytics.pipeline}
              channel={channel}
              linked={can(getStoredUser(), "orders")}
            />
          </Refreshing>
        )}

        {/* ===== TẦNG 3: TỶ TRỌNG KÊNH 7 cột | BÓC TÁCH DÒNG TIỀN 5 cột =====
            CÙNG lưới 12 cột chia 7/5 với Tầng 4 bên dưới — vạch ngăn dọc của
            hai hàng gióng thẳng nhau, không còn lệch 3fr/2fr vs 7/5. */}
        <div className="grid grid-cols-1 items-stretch gap-4 lg:grid-cols-12">
          {analytics && (
            <ChannelShareCard
              analytics={analytics}
              className={seesFinancials ? "lg:col-span-7" : "lg:col-span-12"}
            />
          )}
          {seesFinancials && analytics && (
            <PnlBreakdown analytics={analytics} />
          )}
        </div>

        {/* ===== TẦNG 4: NHỊP DÒNG TIỀN 7 cột | CƠ CẤU CHI PHÍ 5 cột =====
            Mobile xếp dọc 1 cột; SALES không thấy chart tròn nên chart cột
            giãn đủ 12 cột. */}
        <div className="grid grid-cols-1 items-stretch gap-4 lg:grid-cols-12">
          {/* Một ô, hai chế độ (19/12/2026): "Theo ngày" = biểu đồ như cũ,
              "Theo nguồn" = shop tự bán / qua tiếp thị liên kết / chờ quyết toán. */}
          <RevenueSourceCard
            analytics={analytics}
            seesFinancials={seesFinancials}
            className={seesFinancials ? "lg:col-span-7" : "lg:col-span-12"}
          />

          {seesFinancials && analytics && (
            <CostStructure analytics={analytics} />
          )}
        </div>

        {/* ===== OPERATIONS COMMAND CENTER — thay khối Chi phí + Đơn gần đây =====
            Tính năng đóng gói riêng trong components/dashboard/command-center/
            (cách ly lỗi). Chỉ hiện với chủ shop — nhân viên xem Dashboard rút gọn. */}
        {seesFinancials && <CommandCenter />}

        {/* Tạm ẩn theo yêu cầu anh Trung 13/09/2026 — mở lại khi cần.
        <p className="text-center text-xs text-muted-foreground">
          Hoàng Sa - Trường Sa là của Việt Nam
        </p>
        */}
      </div>
      {/* Hộp nhắc nhập giá vốn — theo đúng số "đơn chưa có giá vốn" của kỳ đang xem. */}
      <MissingCostPrompt summary={analytics?.missingCost} href={missingCostHref(range, channel)} />
    </AppShell>
  );
}
