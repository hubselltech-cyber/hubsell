"use client";

// ============================================================
// TỔNG QUAN ĐIỀU HÀNH HUBSELL (/admin — lá hq.overview): dashboard của người
// QUẢN LÝ nền tảng — đăng ký mới theo tuần, tỷ lệ đang hoạt động / rời bỏ,
// phân bố trạng thái chăm sóc, gia hạn gói. Các khu tác nghiệp (Khách hàng /
// Kế toán / Marketing / Hệ thống) là các trang RIÊNG trên sidebar — mỗi vai
// một cửa, Sale không bao giờ lạc vào sổ tiền của kế toán.
// ============================================================

import { useCallback, useEffect, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { AppShell } from "@/components/shell/app-shell";
import { AccessDenied } from "@/components/shared/access-denied";
import { Card, CardContent } from "@/components/ui/card";
import {
  fetchPlatformOverview,
  fetchPlatformStats,
  getStoredUser,
  type PlatformOverviewResponse,
  type PlatformStats,
} from "@/lib/api";
import { cn } from "@/lib/utils";
import { InvestorReport } from "@/components/admin/investor-report";
import {
  AdminError,
  AdminPageHeader,
  CARE_STATUS_META,
  StatCard,
  formatCount,
  formatMoney,
  useAdminPage,
} from "@/components/admin/shared";

interface DashboardData {
  overview: PlatformOverviewResponse;
  stats: PlatformStats;
}

/** Phân bố trạng thái chăm sóc — thanh ngang tự vẽ, màu theo CARE_STATUS_META. */
function CareDistribution({ data }: { data: PlatformOverviewResponse }) {
  const total = data.totals.owners || 1;
  return (
    <div className="space-y-2.5">
      {data.careDistribution.map((row) => {
        const meta = CARE_STATUS_META[row.status];
        const pct = Math.round((row.count / total) * 1000) / 10;
        return (
          <div key={row.status} className="flex items-center gap-3">
            <span
              className={cn(
                "inline-flex w-36 shrink-0 items-center justify-center rounded-full border px-2 py-0.5 text-xs font-semibold",
                meta.className
              )}
            >
              {meta.label}
            </span>
            <div className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-muted">
              <div
                className="h-full rounded-full bg-slate-700"
                style={{ width: `${Math.min(100, pct)}%` }}
              />
            </div>
            <span className="w-24 shrink-0 text-right text-sm text-muted-foreground">
              {formatCount(row.count)} · {pct}%
            </span>
          </div>
        );
      })}
    </div>
  );
}

/** Tỷ lệ trên số tài khoản Packing; chưa có tài khoản nào thì gạch ngang thay cho "0%" (không có gì để chia). */
function packingPct(part: number, whole: number): string {
  return whole > 0 ? `${Math.round((part / whole) * 100)}%` : "—";
}

export default function PlatformOverviewPage() {
  const fetcher = useCallback(async (): Promise<DashboardData> => {
    const [overview, stats] = await Promise.all([
      fetchPlatformOverview(),
      fetchPlatformStats(),
    ]);
    return { overview, stats };
  }, []);
  const { data, loading, denied, error, reload } = useAdminPage(fetcher);

  // Báo cáo nhà đầu tư CHỈ chủ nền tảng (backend gác requirePlatformAdmin) —
  // đọc localStorage trong effect, không đọc lúc render kẻo lệch prerender.
  const [showInvestorReport, setShowInvestorReport] = useState(false);
  useEffect(() => {
    setShowInvestorReport(getStoredUser()?.isPlatformAdmin === true);
  }, []);

  if (denied) {
    return (
      <AppShell>
        <AccessDenied />
      </AppShell>
    );
  }

  const ov = data?.overview;
  const stats = data?.stats;

  return (
    <AppShell>
      <div className="space-y-6">
        <AdminPageHeader
          description="Sức khỏe kinh doanh của nền tảng Hubsell: đăng ký, hoạt động, rời bỏ và gia hạn — số liệu trên TOÀN BỘ hệ thống."
          loading={loading}
          onReload={reload}
        />

        {error && <AdminError message={error} />}

        {loading && !data ? (
          <p className="py-10 text-center text-sm text-muted-foreground">
            Đang tải dữ liệu…
          </p>
        ) : ov && stats ? (
          <>
            {/* ===== Hàng chỉ số kinh doanh ===== */}
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <StatCard
                label="Chủ shop đã đăng ký"
                value={formatCount(ov.totals.owners)}
                hint={`+${formatCount(ov.totals.newOwners30d)} trong 30 ngày qua · không gồm tài khoản Hubsell Packing`}
              />
              <StatCard
                label="Đang hoạt động (30 ngày)"
                value={`${formatCount(ov.totals.active30d)} · ${ov.totals.activePct}%`}
                hint="Shop có đơn hàng phát sinh trong 30 ngày"
              />
              <StatCard
                label="Nguy cơ rời bỏ / Đã rời bỏ"
                value={`${formatCount(ov.totals.churnRisk)} / ${formatCount(ov.totals.churned)}`}
                hint={`Tỷ lệ rời bỏ ${ov.totals.churnedPct}% — theo trạng thái CSKH đánh dấu`}
              />
              <StatCard
                label="Gia hạn gói (30 ngày)"
                value={formatCount(ov.renewals.count30d)}
                hint={`Tích lũy ${formatCount(ov.renewals.countTotal)} lượt · ${formatMoney(ov.renewals.amountTotal)} — khung demo chờ thương mại hóa`}
              />
            </div>

            {/* ===== Biểu đồ đăng ký 12 tuần + phân bố chăm sóc ===== */}
            <div className="grid gap-4 lg:grid-cols-2">
              <Card>
                <CardContent className="py-5">
                  <p className="mb-1 text-sm font-semibold">
                    Đăng ký mới theo tuần
                  </p>
                  <p className="mb-4 text-xs text-muted-foreground">
                    12 tuần gần nhất — cột cuối là tuần đang chạy dở.
                  </p>
                  <div className="h-56">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={ov.signupsByWeek} margin={{ top: 4, right: 4, left: -24, bottom: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                        <XAxis
                          dataKey="label"
                          tick={{ fontSize: 11, fill: "#64748b" }}
                          tickLine={false}
                          axisLine={{ stroke: "#e2e8f0" }}
                        />
                        <YAxis
                          allowDecimals={false}
                          tick={{ fontSize: 11, fill: "#64748b" }}
                          tickLine={false}
                          axisLine={false}
                        />
                        <Tooltip
                          formatter={(value) => [`${value} chủ shop`, "Đăng ký mới"]}
                          labelFormatter={(label) => `Tuần từ ${label}`}
                        />
                        <Bar dataKey="count" fill="#334155" radius={[4, 4, 0, 0]} maxBarSize={28} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardContent className="py-5">
                  <p className="mb-1 text-sm font-semibold">
                    Phân bố trạng thái chăm sóc
                  </p>
                  <p className="mb-4 text-xs text-muted-foreground">
                    Theo CRM khu Khách hàng — khách chưa ai chăm sóc tính là
                    &ldquo;Mới đăng ký&rdquo;. Thanh toán tự chuyển &ldquo;Đang dùng ổn
                    định&rdquo;, hết gói quá 2 ngày ân hạn tự chuyển &ldquo;Đã rời bỏ&rdquo;.
                  </p>
                  <CareDistribution data={ov} />
                </CardContent>
              </Card>
            </div>

            {/* ===== Hàng chỉ số vận hành (từ /stats) ===== */}
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <StatCard
                label="Đơn hàng toàn hệ thống"
                value={`${stats.orders.totalApprox ? "≈ " : ""}${formatCount(stats.orders.total)}`}
                hint={`+${formatCount(stats.orders.last24h)} trong 24 giờ qua${
                  stats.orders.totalApprox ? " · tổng là số ước" : ""
                }`}
              />
              <StatCard
                label="Gian hàng đang hoạt động"
                value={formatCount(
                  stats.channelsByPlatform.reduce((s, c) => s + c.count, 0)
                )}
                hint={[
                  ...stats.channelsByPlatform.map((c) => `${c.platform}: ${c.count}`),
                  ...(stats.channelsDisconnected
                    ? [`đã ngắt: ${formatCount(stats.channelsDisconnected)}`]
                    : []),
                ].join(" · ")}
              />
              <StatCard
                label="Tài khoản nhân viên của các shop"
                value={formatCount(stats.users.totalStaff)}
                hint="Do các chủ shop tự tạo"
              />
              <StatCard
                label="Đăng ký mới 7 ngày"
                value={formatCount(stats.users.newOwners7d)}
                hint={`${formatCount(stats.users.newOwners30d)} trong 30 ngày`}
              />
            </div>

            {/* ===== Hubsell Packing (27/12/2026): tài khoản chỉ quay video, đếm RIÊNG — các số chủ shop ở trên không gồm
                nhóm này. Máy chủ bản cũ không trả `packing` thì ẩn cả hàng. ===== */}
            {stats.packing && (
              <div>
                <p className="mb-2 text-sm font-semibold">Hubsell Packing</p>
                <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                  <StatCard
                    label="Tài khoản chỉ quay video"
                    value={formatCount(stats.packing.owners)}
                    hint={`+${formatCount(stats.packing.new7d)} trong 7 ngày · +${formatCount(stats.packing.new30d)} trong 30 ngày`}
                  />
                  <StatCard
                    label="Đã quay ít nhất một video"
                    value={`${formatCount(stats.packing.recorded)} · ${packingPct(stats.packing.recorded, stats.packing.owners)}`}
                    hint="Tính cả video đã tự xóa theo hạn"
                  />
                  <StatCard
                    label="Đã mua giờ quay"
                    value={`${formatCount(stats.packing.purchased)} · ${packingPct(stats.packing.purchased, stats.packing.owners)}`}
                    hint="Ít nhất một lần mua, không tính giờ được tặng"
                  />
                  <StatCard
                    label="Chưa mua giờ lần nào"
                    value={formatCount(Math.max(0, stats.packing.owners - stats.packing.purchased))}
                    hint="Đang dùng số giờ được tặng lúc tạo tài khoản"
                  />
                </div>
              </div>
            )}

            {/* ===== Báo cáo nhà đầu tư (GĐ6, chỉ chủ nền tảng) ===== */}
            {showInvestorReport && <InvestorReport />}
          </>
        ) : null}
      </div>
    </AppShell>
  );
}
