"use client";

// ============================================================
// KHÁCH HÀNG ĐĂNG KÝ (/admin/customers — lá hq.customers): CRM nội bộ, khu
// làm việc của SALE/CSKH. 2 tab:
//   1. Khách đã đăng ký — mọi chủ shop có tài khoản (chăm sóc, phân công).
//   2. Lead tư vấn — form "Đăng ký tư vấn" từ landing (khách CHƯA có tài
//      khoản); tự match theo email/SĐT để thấy lead đã đăng ký → đang gói nào.
// Cố ý KHÔNG có số liệu tiền nong nào ở đây (đó là khu Kế toán).
// ============================================================

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import {
  CircleDollarSign,
  HeartHandshake,
  LifeBuoy,
  PhoneCall,
  PhoneOff,
  Search,
  ShoppingBag,
} from "lucide-react";

import { AppShell } from "@/components/shell/app-shell";
import { AccessDenied } from "@/components/shared/access-denied";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  ApiError,
  cancelPlatformUpgradeRequest,
  fetchAdminSupportRequests,
  fetchPlatformUpgradeRequests,
  type BillingCycle,
  type PlatformUpgradeRequest,
  fetchConsultLeads,
  fetchHqStaff,
  fetchPlatformUsers,
  type AdminSupportRequestRow,
  type AdminSupportRequestsResponse,
  type SupportRequestStatus,
  type ConsultLeadRow,
  type ConsultLeadStatus,
  type ConsultLeadsResponse,
  type HqMember,
  type PlatformCareStatus,
  type PlatformUserRow,
  type PlatformUsersResponse,
} from "@/lib/api";
import { formatDateTime, formatVND } from "@/lib/format";
import { looksLikeVnPhone, phoneDigitCount } from "@/lib/phone";
import { adSpendBandLabel, isHighAdSpend } from "@/lib/ad-spend-band";
import { cn } from "@/lib/utils";
import { CareDialog } from "@/components/admin/care-dialog";
import { LeadDialog } from "@/components/admin/lead-dialog";
import { SupportDialog } from "@/components/admin/support-dialog";
import {
  AdminError,
  AdminPageHeader,
  CARE_AUTO_SOURCE_LABEL,
  CARE_STATUS_META,
  CARE_STATUSES,
  LEAD_SOURCE_LABEL,
  LEAD_STATUS_META,
  LEAD_STATUSES,
  SUPPORT_STATUS_META,
  SUPPORT_STATUSES,
  formatCount,
  pageCount,
  useAdminPage,
} from "@/components/admin/shared";

interface CustomersData {
  users: PlatformUsersResponse;
  leads: ConsultLeadsResponse;
  support: AdminSupportRequestsResponse;
  upgrade: { pendingCount: number; requests: PlatformUpgradeRequest[] };
  members: HqMember[];
}

type ViewTab = "customers" | "leads" | "support" | "upgrade";

const CYCLE_LABEL: Record<BillingCycle, string> = {
  MONTHLY: "1 tháng",
  QUARTERLY: "3 tháng",
  SEMIANNUAL: "6 tháng",
  YEARLY: "12 tháng",
};

/** "đã chờ 3 giờ" / "đã chờ 2 ngày" — yêu cầu mua gói để lâu là mất khách. */
function waitedLabel(iso: string): { text: string; late: boolean } {
  const hours = Math.max(0, (Date.now() - new Date(iso).getTime()) / 3_600_000);
  if (hours < 1) return { text: "vừa gửi", late: false };
  if (hours < 24) return { text: `đã chờ ${Math.floor(hours)} giờ`, late: false };
  return { text: `đã chờ ${Math.floor(hours / 24)} ngày`, late: true };
}

/** Email báo HQ trỏ ?tab=support — mở thẳng tab Yêu cầu hỗ trợ. Đọc từ
 *  window để khỏi bọc Suspense của useSearchParams. */
function initialTab(): ViewTab {
  if (typeof window === "undefined") return "customers";
  const t = new URLSearchParams(window.location.search).get("tab");
  return t === "support" || t === "leads" || t === "upgrade" ? t : "customers";
}

const PRODUCT_FILTERS = [
  { value: "hubsell", label: "Khách Hubsell" },
  { value: "packing", label: "Chỉ quay video" },
] as const;

export default function PlatformCustomersPage() {
  const [tab, setTab] = useState<ViewTab>(initialTab);
  const [page, setPage] = useState(1);
  const [careFilter, setCareFilter] = useState<"" | PlatformCareStatus>("");
  // Chip "Chưa có SĐT" — bật/tắt độc lập, ghép với lọc chăm sóc + tìm nhanh.
  const [noPhone, setNoPhone] = useState(false);
  // Lọc theo sản phẩm (27/12/2026): "" = tất cả · khách Hubsell · tài khoản chỉ quay video (Hubsell Packing).
  const [product, setProduct] = useState<"" | "hubsell" | "packing">("");
  const [careFor, setCareFor] = useState<PlatformUserRow | null>(null);
  // Ô tìm nhanh: gõ xong 400ms mới gọi API (debounce), đổi từ khóa về trang 1.
  const [qInput, setQInput] = useState("");
  const [q, setQ] = useState("");
  useEffect(() => {
    const t = setTimeout(() => {
      setQ(qInput.trim());
      setPage(1);
    }, 400);
    return () => clearTimeout(t);
  }, [qInput]);
  const [leadPage, setLeadPage] = useState(1);
  const [leadFilter, setLeadFilter] = useState<"" | ConsultLeadStatus>("");
  const [leadFor, setLeadFor] = useState<ConsultLeadRow | null>(null);
  // Tab Yêu cầu hỗ trợ (anh Trung 27/09) — khách đã đăng nhập gửi từ app.
  const [supportPage, setSupportPage] = useState(1);
  const [supportFilter, setSupportFilter] = useState<"" | SupportRequestStatus>("");
  const [supportFor, setSupportFor] = useState<AdminSupportRequestRow | null>(null);
  // Tab Mua gói (11/11/2026): yêu cầu mua / tư vấn khách gửi từ trang Gói dịch vụ.
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  // Nạp cả 2 tab một lượt — bảng còn nhỏ, đổi tab là thấy ngay không chờ,
  // và badge "n chưa gọi" luôn đúng kể cả đang đứng ở tab khách hàng.
  const fetcher = useCallback(async (): Promise<CustomersData> => {
    const [users, leads, support, staff, upgrade] = await Promise.all([
      fetchPlatformUsers({
        page,
        pageSize: 20,
        careStatus: careFilter || undefined,
        q: q || undefined,
        noPhone: noPhone || undefined,
        product: product || undefined,
      }),
      fetchConsultLeads({
        page: leadPage,
        pageSize: 20,
        status: leadFilter || undefined,
      }),
      fetchAdminSupportRequests({
        page: supportPage,
        pageSize: 20,
        status: supportFilter || undefined,
      }),
      fetchHqStaff(),
      fetchPlatformUpgradeRequests(),
    ]);
    return { users, leads, support, upgrade, members: staff.members };
  }, [page, careFilter, noPhone, product, q, leadPage, leadFilter, supportPage, supportFilter]);
  const { data, loading, denied, error, reload } = useAdminPage(fetcher);

  if (denied) {
    return (
      <AppShell>
        <AccessDenied />
      </AppShell>
    );
  }

  const users = data?.users;
  const leads = data?.leads;
  const support = data?.support;
  const upgrade = data?.upgrade;

  async function handleCancelUpgrade(id: string) {
    setCancellingId(id);
    try {
      await cancelPlatformUpgradeRequest(id);
      toast.success("Đã hủy yêu cầu mua gói");
      reload();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Không hủy được yêu cầu");
    } finally {
      setCancellingId(null);
    }
  }

  return (
    <AppShell>
      <div className="space-y-4">
        <AdminPageHeader
          description="CRM khách hàng Hubsell: chủ shop đã đăng ký + lead tư vấn từ landing — trạng thái, người phụ trách và ghi chú."
          loading={loading}
          onReload={reload}
        />

        {error && <AdminError message={error} />}

        {/* Tab lớn: Khách đã đăng ký / Lead tư vấn (badge lead chưa gọi) */}
        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              ["customers", "Khách đã đăng ký", HeartHandshake],
              ["leads", "Lead tư vấn", PhoneCall],
              ["support", "Yêu cầu hỗ trợ", LifeBuoy],
              ["upgrade", "Mua gói", ShoppingBag],
            ] as const
          ).map(([value, label, Icon]) => (
            <button
              key={value}
              type="button"
              onClick={() => setTab(value)}
              className={cn(
                "inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 text-sm font-semibold transition-colors",
                tab === value
                  ? "border-primary bg-primary text-primary-foreground shadow-sm"
                  : "border-slate-200 bg-card text-slate-600 hover:bg-slate-50"
              )}
            >
              <Icon className="size-4" />
              {label}
              {value === "leads" && (leads?.newCount ?? 0) > 0 && (
                <span
                  className={cn(
                    "rounded-full px-1.5 py-0.5 text-[11px] font-bold leading-none",
                    tab === "leads"
                      ? "bg-white/20 text-white"
                      : "bg-orange-100 text-orange-700"
                  )}
                >
                  {formatCount(leads!.newCount)} chưa gọi
                </span>
              )}
              {value === "support" && (support?.newCount ?? 0) > 0 && (
                <span
                  className={cn(
                    "rounded-full px-1.5 py-0.5 text-[11px] font-bold leading-none",
                    tab === "support"
                      ? "bg-white/20 text-white"
                      : "bg-orange-100 text-orange-700"
                  )}
                >
                  {formatCount(support!.newCount)} chưa xử lý
                </span>
              )}
              {/* Đỏ, không đổi màu khi đang đứng ở tab: khách đang chờ mua là việc gấp nhất trang */}
              {value === "upgrade" && (upgrade?.pendingCount ?? 0) > 0 && (
                <span className="rounded-full bg-rose-600 px-1.5 py-0.5 text-[11px] font-bold leading-none text-white tabular-nums">
                  {formatCount(upgrade!.pendingCount)}
                </span>
              )}
            </button>
          ))}
        </div>

        {tab === "customers" ? (
          <>
            {/* Lọc theo trạng thái chăm sóc + tìm nhanh */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200/80 bg-card p-1">
              <div className="flex flex-wrap items-center gap-1">
                {([["", "Tất cả"]] as [string, string][])
                  .concat(CARE_STATUSES.map((s) => [s, CARE_STATUS_META[s].label]))
                  .map(([value, label]) => (
                    <button
                      key={value || "all"}
                      type="button"
                      onClick={() => {
                        setCareFilter(value as "" | PlatformCareStatus);
                        setPage(1);
                      }}
                      className={cn(
                        "rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                        careFilter === value
                          ? "bg-primary text-primary-foreground shadow-sm"
                          : "text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                      )}
                    >
                      {label}
                    </button>
                  ))}
                <span className="mx-1 h-4 w-px bg-slate-200" aria-hidden />
                {/* Chip bật/tắt "Chưa có SĐT" (anh Trung 27/09): khách Google
                    chưa bổ sung số — sale chăm qua email/chat thay vì gọi. */}
                <button
                  type="button"
                  aria-pressed={noPhone}
                  onClick={() => {
                    setNoPhone((v) => !v);
                    setPage(1);
                  }}
                  className={cn(
                    "flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                    noPhone
                      ? "bg-amber-100 text-amber-900 shadow-sm"
                      : "text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                  )}
                >
                  <PhoneOff className="size-3.5" />
                  Chưa có SĐT
                </button>
                <span className="mx-1 h-4 w-px bg-slate-200" aria-hidden />
                {/* Lọc theo sản phẩm (27/12/2026): tài khoản Hubsell Packing chỉ quay video, không nối gian — chăm sóc khác
                    hẳn khách Hubsell nên sale cần tách được hai nhóm. Bấm lại chip đang chọn là bỏ lọc. */}
                {PRODUCT_FILTERS.map((f) => (
                  <button
                    key={f.value}
                    type="button"
                    aria-pressed={product === f.value}
                    onClick={() => {
                      setProduct((v) => (v === f.value ? "" : f.value));
                      setPage(1);
                    }}
                    className={cn(
                      "rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                      product === f.value
                        ? "bg-emerald-100 text-emerald-900 shadow-sm"
                        : "text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                    )}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
                <input
                  value={qInput}
                  onChange={(e) => setQInput(e.target.value)}
                  placeholder="Tìm tên, email, SĐT…"
                  className="h-8 w-52 rounded-md border border-slate-200 bg-background pl-8 pr-2 text-sm outline-none transition-colors placeholder:text-slate-400 focus:border-ring focus:ring-2 focus:ring-ring/30"
                />
              </div>
            </div>

            <Card>
              <CardContent className="p-0">
                {loading && !users ? (
                  <p className="py-10 text-center text-sm text-muted-foreground">
                    Đang tải dữ liệu…
                  </p>
                ) : users && users.users.length === 0 ? (
                  <p className="py-10 text-center text-sm text-muted-foreground">
                    Không có khách hàng nào khớp bộ lọc.
                  </p>
                ) : users ? (
                  <>
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Đăng ký lúc</TableHead>
                          <TableHead>Chủ shop</TableHead>
                          <TableHead>Liên hệ</TableHead>
                          <TableHead>Quy mô</TableHead>
                          <TableHead>Gói</TableHead>
                          <TableHead>Đã thu</TableHead>
                          <TableHead title="Lần gần nhất khách gọi app (ghi nhận tối đa 1 lần / 6 giờ, tích lũy từ 13/08/2026)">Đăng nhập gần nhất</TableHead>
                          <TableHead>Trạng thái</TableHead>
                          <TableHead>Phụ trách</TableHead>
                          <TableHead className="text-right">CSKH</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {users.users.map((u) => {
                          const care = CARE_STATUS_META[u.care?.status ?? "NEW"];
                          return (
                            <TableRow key={u.id}>
                              <TableCell className="whitespace-nowrap text-sm text-muted-foreground">
                                {formatDateTime(u.createdAt)}
                              </TableCell>
                              <TableCell>
                                <p className="text-sm">{u.fullName}</p>
                                {u.username && (
                                  <p className="font-mono text-xs text-muted-foreground">
                                    @{u.username}
                                  </p>
                                )}
                              </TableCell>
                              <TableCell className="text-sm">
                                {u.email}
                                {u.phone && (
                                  <p className="font-mono text-xs text-muted-foreground">
                                    {u.phone}
                                  </p>
                                )}
                              </TableCell>
                              <TableCell className="whitespace-nowrap text-sm text-muted-foreground">
                                {formatCount(u.channelCount)} gian ·{" "}
                                {formatCount(u.productCount)} SP ·{" "}
                                {formatCount(u.orderCount)} đơn
                                {/* Mức chi ads/tháng khách tự chọn lúc đăng ký web
                                    (từ 12/11/2026): ≥10 triệu = đúng chân dung khách
                                    trả tiền → tô đậm để gọi / Zalo trước. */}
                                {u.adSpendBand && (
                                  <p
                                    className={cn(
                                      "mt-0.5 text-xs",
                                      isHighAdSpend(u.adSpendBand)
                                        ? "font-semibold text-emerald-700"
                                        : "text-muted-foreground"
                                    )}
                                  >
                                    Ads/tháng: {adSpendBandLabel(u.adSpendBand)}
                                  </p>
                                )}
                              </TableCell>
                              <TableCell className="whitespace-nowrap">
                                {/* Nhảy theo Subscription — kế toán ghi nhận
                                    thanh toán bên Gói dịch vụ là đổi ở đây */}
                                {u.plan ? (
                                  (() => {
                                    const end = u.plan.currentPeriodEnd
                                      ? new Date(u.plan.currentPeriodEnd)
                                      : null;
                                    const expired = end !== null && end.getTime() < Date.now();
                                    return (
                                      <>
                                        <span
                                          className={cn(
                                            "inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold",
                                            u.plan.isTrial
                                              ? "border-sky-200 bg-sky-50 text-sky-700"
                                              : "border-indigo-200 bg-indigo-50 text-indigo-700"
                                          )}
                                        >
                                          {u.plan.name}
                                          {u.plan.isTrial ? " · dùng thử" : ""}
                                        </span>
                                        <p
                                          className={cn(
                                            "mt-1 text-xs",
                                            expired
                                              ? "font-medium text-rose-600"
                                              : "text-muted-foreground"
                                          )}
                                        >
                                          {end
                                            ? `${expired ? "Hết hạn" : "Đến"} ${end.toLocaleDateString("vi-VN")}`
                                            : "Vô thời hạn"}
                                        </p>
                                      </>
                                    );
                                  })()
                                ) : (
                                  <span className="text-sm text-muted-foreground">—</span>
                                )}
                              </TableCell>
                              <TableCell className="whitespace-nowrap text-sm">
                                {u.paidTotal > 0 ? (
                                  <>
                                    <p className="font-semibold tabular-nums">
                                      {formatVND(u.paidTotal)}
                                    </p>
                                    <p className="text-xs text-muted-foreground">
                                      {formatCount(u.paidCount)} lần thanh toán
                                    </p>
                                  </>
                                ) : (
                                  <span className="text-muted-foreground">Chưa thu</span>
                                )}
                              </TableCell>
                              <TableCell className="whitespace-nowrap text-sm text-muted-foreground">
                                {u.lastActiveAt ? formatDateTime(u.lastActiveAt) : "—"}
                              </TableCell>
                              <TableCell>
                                <span
                                  className={cn(
                                    "inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold",
                                    care.className
                                  )}
                                >
                                  {care.label}
                                </span>
                                {u.care && CARE_AUTO_SOURCE_LABEL[u.care.statusSource] && (
                                  <p
                                    className="mt-1 text-[11px] text-muted-foreground"
                                    title={CARE_AUTO_SOURCE_LABEL[u.care.statusSource]}
                                  >
                                    Tự động · {formatDateTime(u.care.statusChangedAt)}
                                  </p>
                                )}
                                {u.care?.note && (
                                  <p
                                    className="mt-1 max-w-[180px] truncate text-xs text-muted-foreground"
                                    title={u.care.note}
                                  >
                                    {u.care.note}
                                  </p>
                                )}
                              </TableCell>
                              <TableCell className="whitespace-nowrap text-sm">
                                {u.care?.assignee?.fullName ?? (
                                  <span className="text-muted-foreground">—</span>
                                )}
                              </TableCell>
                              <TableCell className="text-right">
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={() => setCareFor(u)}
                                >
                                  <HeartHandshake className="size-4" />
                                  Chăm sóc
                                </Button>
                              </TableCell>
                            </TableRow>
                          );
                        })}
                      </TableBody>
                    </Table>
                    <div className="flex items-center justify-between border-t px-4 py-3 text-sm text-muted-foreground">
                      <span>
                        {formatCount(users.total)} khách hàng · trang {users.page}/
                        {pageCount(users.total, users.pageSize)}
                      </span>
                      <div className="flex gap-2">
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={page <= 1 || loading}
                          onClick={() => setPage((p) => p - 1)}
                        >
                          Trước
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={
                            page >= pageCount(users.total, users.pageSize) || loading
                          }
                          onClick={() => setPage((p) => p + 1)}
                        >
                          Sau
                        </Button>
                      </div>
                    </div>
                  </>
                ) : null}
              </CardContent>
            </Card>
          </>
        ) : tab === "leads" ? (
          <>
            {/* Lọc theo trạng thái lead */}
            <div className="flex flex-wrap items-center gap-1 rounded-lg border border-slate-200/80 bg-card p-1">
              {([["", "Tất cả"]] as [string, string][])
                .concat(LEAD_STATUSES.map((s) => [s, LEAD_STATUS_META[s].label]))
                .map(([value, label]) => (
                  <button
                    key={value || "all"}
                    type="button"
                    onClick={() => {
                      setLeadFilter(value as "" | ConsultLeadStatus);
                      setLeadPage(1);
                    }}
                    className={cn(
                      "rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                      leadFilter === value
                        ? "bg-primary text-primary-foreground shadow-sm"
                        : "text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                    )}
                  >
                    {label}
                  </button>
                ))}
            </div>

            <Card>
              <CardContent className="p-0">
                {loading && !leads ? (
                  <p className="py-10 text-center text-sm text-muted-foreground">
                    Đang tải dữ liệu…
                  </p>
                ) : leads && leads.leads.length === 0 ? (
                  <p className="py-10 text-center text-sm text-muted-foreground">
                    Chưa có lead nào khớp bộ lọc — form &quot;Đăng ký tư vấn&quot;
                    trên landing sẽ đổ về đây.
                  </p>
                ) : leads ? (
                  <>
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Gửi lúc</TableHead>
                          <TableHead>Khách</TableHead>
                          <TableHead>Liên hệ</TableHead>
                          <TableHead>Nguồn</TableHead>
                          <TableHead>Tài khoản / Gói</TableHead>
                          <TableHead>Trạng thái</TableHead>
                          <TableHead>Phụ trách</TableHead>
                          <TableHead className="text-right">Xử lý</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {leads.leads.map((l) => {
                          const meta = LEAD_STATUS_META[l.status];
                          return (
                            <TableRow key={l.id}>
                              <TableCell className="whitespace-nowrap text-sm text-muted-foreground">
                                {formatDateTime(l.createdAt)}
                              </TableCell>
                              <TableCell>
                                <p className="text-sm">{l.name}</p>
                              </TableCell>
                              <TableCell className="text-sm">
                                {l.email}
                                <p className="font-mono text-xs text-muted-foreground">
                                  {l.phone}
                                </p>
                              </TableCell>
                              <TableCell className="whitespace-nowrap text-sm text-muted-foreground">
                                {LEAD_SOURCE_LABEL[l.source] ?? l.source}
                              </TableCell>
                              <TableCell className="whitespace-nowrap text-sm">
                                {/* Gói ở đây là gói THẬT đang dùng (match email/SĐT) —
                                    lead hỏi Enterprise nhưng chốt Pro thì hiện Pro. */}
                                {l.account ? (
                                  <>
                                    <span className="inline-flex items-center rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700">
                                      {l.account.planName ?? "Đã đăng ký"}
                                      {l.account.isTrial ? " (dùng thử)" : ""}
                                    </span>
                                    <p className="mt-1 text-xs text-muted-foreground">
                                      {l.account.fullName}
                                    </p>
                                  </>
                                ) : (
                                  <span className="text-muted-foreground">
                                    Chưa đăng ký
                                  </span>
                                )}
                              </TableCell>
                              <TableCell>
                                <span
                                  className={cn(
                                    "inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold",
                                    meta.className
                                  )}
                                >
                                  {meta.label}
                                </span>
                                {l.note && (
                                  <p
                                    className="mt-1 max-w-[180px] truncate text-xs text-muted-foreground"
                                    title={l.note}
                                  >
                                    {l.note}
                                  </p>
                                )}
                              </TableCell>
                              <TableCell className="whitespace-nowrap text-sm">
                                {l.assignee?.fullName ?? (
                                  <span className="text-muted-foreground">—</span>
                                )}
                              </TableCell>
                              <TableCell className="text-right">
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={() => setLeadFor(l)}
                                >
                                  <PhoneCall className="size-4" />
                                  Xử lý
                                </Button>
                              </TableCell>
                            </TableRow>
                          );
                        })}
                      </TableBody>
                    </Table>
                    <div className="flex items-center justify-between border-t px-4 py-3 text-sm text-muted-foreground">
                      <span>
                        {formatCount(leads.total)} lead · trang {leads.page}/
                        {pageCount(leads.total, leads.pageSize)}
                      </span>
                      <div className="flex gap-2">
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={leadPage <= 1 || loading}
                          onClick={() => setLeadPage((p) => p - 1)}
                        >
                          Trước
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={
                            leadPage >= pageCount(leads.total, leads.pageSize) ||
                            loading
                          }
                          onClick={() => setLeadPage((p) => p + 1)}
                        >
                          Sau
                        </Button>
                      </div>
                    </div>
                  </>
                ) : null}
              </CardContent>
            </Card>
          </>
        ) : tab === "upgrade" ? (
          <Card>
            <CardContent className="p-0">
              {loading && !upgrade ? (
                <p className="py-10 text-center text-sm text-muted-foreground">
                  Đang tải dữ liệu…
                </p>
              ) : upgrade && upgrade.requests.length === 0 ? (
                <p className="py-10 text-center text-sm text-muted-foreground">
                  Không có yêu cầu mua gói nào đang chờ — khách bấm &quot;Đăng ký mua&quot; hoặc
                  &quot;Đăng ký tư vấn&quot; ở trang Gói dịch vụ sẽ đổ về đây.
                </p>
              ) : upgrade ? (
                <>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Gửi lúc</TableHead>
                        <TableHead>Khách hàng</TableHead>
                        <TableHead>SĐT để lại</TableHead>
                        <TableHead>Muốn mua</TableHead>
                        <TableHead className="text-right">Giá niêm yết</TableHead>
                        <TableHead className="text-right">Thao tác</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {upgrade.requests.map((r) => {
                        const waited = waitedLabel(r.createdAt);
                        // Ưu tiên số khách ĐỂ LẠI lúc gửi; không có thì số trong hồ sơ.
                        const phone = r.contactPhone ?? r.user.phone;
                        return (
                          <TableRow key={r.id}>
                            <TableCell className="whitespace-nowrap text-sm text-muted-foreground">
                              {formatDateTime(r.createdAt)}
                              <p
                                className={cn(
                                  "text-xs",
                                  waited.late ? "font-semibold text-rose-600" : "text-muted-foreground"
                                )}
                              >
                                {waited.text}
                              </p>
                            </TableCell>
                            {/* Tên / email dài: cắt + tooltip để bảng không cuộn ngang ở màn 1280 */}
                            <TableCell className="max-w-[15rem]">
                              <p className="truncate text-sm" title={r.user.fullName}>
                                {r.user.fullName}
                              </p>
                              <p
                                className="truncate text-xs text-muted-foreground"
                                title={r.user.email ?? undefined}
                              >
                                {r.user.email ?? "—"}
                              </p>
                            </TableCell>
                            <TableCell className="whitespace-nowrap">
                              {phone ? (
                                <>
                                  <a
                                    href={`tel:${phone}`}
                                    className="font-mono text-sm font-semibold text-primary hover:underline"
                                  >
                                    {phone}
                                  </a>
                                  {!looksLikeVnPhone(phone) && (
                                    <p className="text-xs text-amber-700">
                                      {phoneDigitCount(phone)} chữ số, dễ gõ nhầm
                                    </p>
                                  )}
                                </>
                              ) : (
                                <span className="text-sm text-muted-foreground">chưa có SĐT</span>
                              )}
                            </TableCell>
                            <TableCell className="whitespace-nowrap text-sm">
                              {r.planName}
                              <p className="text-xs text-muted-foreground">
                                {r.listedPrice === 0 ? "Tư vấn" : `Kỳ ${CYCLE_LABEL[r.cycle]}`}
                              </p>
                            </TableCell>
                            <TableCell className="whitespace-nowrap text-right text-sm font-semibold tabular-nums">
                              {r.listedPrice === 0 ? (
                                <span className="font-normal text-muted-foreground">Báo giá riêng</span>
                              ) : (
                                formatVND(r.listedPrice)
                              )}
                            </TableCell>
                            <TableCell className="text-right">
                              <div className="flex justify-end gap-2">
                                {/* Ghi nhận thanh toán GIỮ ở trang Gói dịch vụ (khu kế toán) —
                                    nút này chỉ dẫn sang và mở sẵn hộp với gói + kỳ khách chọn. */}
                                <Button
                                  variant="outline"
                                  size="sm"
                                  nativeButton={false}
                                  title="Mở hộp Ghi nhận thanh toán ở trang Gói dịch vụ, điền sẵn gói + kỳ khách chọn"
                                  render={<Link href={`/admin/plans?request=${r.id}`} />}
                                >
                                  <CircleDollarSign className="size-4" />
                                  Ghi nhận
                                </Button>
                                <Button
                                  variant="outline"
                                  size="sm"
                                  disabled={cancellingId === r.id}
                                  onClick={() => handleCancelUpgrade(r.id)}
                                >
                                  Hủy
                                </Button>
                              </div>
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                  <div className="border-t px-4 py-3 text-sm text-muted-foreground">
                    {formatCount(upgrade.pendingCount)} yêu cầu đang chờ · chờ lâu nhất ở trên cùng ·
                    tiền về thì Ghi nhận thanh toán, yêu cầu tự đóng
                  </div>
                </>
              ) : null}
            </CardContent>
          </Card>
        ) : (
          <>
            {/* Yêu cầu hỗ trợ từ khách đã đăng nhập — lọc theo trạng thái */}
            <div className="flex flex-wrap items-center gap-1 rounded-lg border border-slate-200/80 bg-card p-1">
              {([["", "Tất cả"]] as [string, string][])
                .concat(SUPPORT_STATUSES.map((s) => [s, SUPPORT_STATUS_META[s].label]))
                .map(([value, label]) => (
                  <button
                    key={value || "all"}
                    type="button"
                    onClick={() => {
                      setSupportFilter(value as "" | SupportRequestStatus);
                      setSupportPage(1);
                    }}
                    className={cn(
                      "rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                      supportFilter === value
                        ? "bg-primary text-primary-foreground shadow-sm"
                        : "text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                    )}
                  >
                    {label}
                  </button>
                ))}
            </div>

            <Card>
              <CardContent className="p-0">
                {loading && !support ? (
                  <p className="py-10 text-center text-sm text-muted-foreground">
                    Đang tải dữ liệu…
                  </p>
                ) : support && support.requests.length === 0 ? (
                  <p className="py-10 text-center text-sm text-muted-foreground">
                    Chưa có yêu cầu nào khớp bộ lọc — khách bấm &quot;Gửi yêu cầu hỗ
                    trợ&quot; trong app sẽ đổ về đây.
                  </p>
                ) : support ? (
                  <>
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Gửi lúc</TableHead>
                          <TableHead>Shop</TableHead>
                          <TableHead>Nội dung</TableHead>
                          <TableHead>Liên hệ</TableHead>
                          <TableHead>Gói</TableHead>
                          <TableHead>Trạng thái</TableHead>
                          <TableHead>Phụ trách</TableHead>
                          <TableHead className="text-right">Xử lý</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {support.requests.map((r) => {
                          const meta = SUPPORT_STATUS_META[r.status];
                          return (
                            <TableRow key={r.id}>
                              <TableCell className="whitespace-nowrap text-sm text-muted-foreground">
                                {formatDateTime(r.createdAt)}
                              </TableCell>
                              <TableCell>
                                <p className="text-sm">{r.account.fullName}</p>
                                {r.requesterName !== r.account.fullName && (
                                  <p className="text-xs text-muted-foreground">
                                    gửi bởi {r.requesterName}
                                  </p>
                                )}
                              </TableCell>
                              <TableCell>
                                <p
                                  className="max-w-[320px] truncate text-sm"
                                  title={r.content}
                                >
                                  {r.content}
                                </p>
                                {r.reply && (
                                  <p
                                    className="mt-0.5 max-w-[320px] truncate text-xs text-emerald-700"
                                    title={r.reply}
                                  >
                                    ↩ {r.reply}
                                  </p>
                                )}
                              </TableCell>
                              <TableCell className="text-sm">
                                {r.account.email ?? "—"}
                                <p className="font-mono text-xs text-muted-foreground">
                                  {r.phone ?? r.account.phone ?? "chưa có SĐT"}
                                </p>
                              </TableCell>
                              <TableCell className="whitespace-nowrap text-sm">
                                {r.account.planName ? (
                                  <span className="inline-flex items-center rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700">
                                    {r.account.planName}
                                    {r.account.isTrial ? " (dùng thử)" : ""}
                                  </span>
                                ) : (
                                  <span className="text-muted-foreground">—</span>
                                )}
                                <p className="mt-1 text-xs text-muted-foreground">
                                  {formatCount(r.account.channelCount)} gian
                                </p>
                              </TableCell>
                              <TableCell>
                                <span
                                  className={cn(
                                    "inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold",
                                    meta.className
                                  )}
                                >
                                  {meta.label}
                                </span>
                                {r.note && (
                                  <p
                                    className="mt-1 max-w-[180px] truncate text-xs text-muted-foreground"
                                    title={r.note}
                                  >
                                    {r.note}
                                  </p>
                                )}
                              </TableCell>
                              <TableCell className="whitespace-nowrap text-sm">
                                {r.assignee?.fullName ?? (
                                  <span className="text-muted-foreground">—</span>
                                )}
                              </TableCell>
                              <TableCell className="text-right">
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={() => setSupportFor(r)}
                                >
                                  <LifeBuoy className="size-4" />
                                  Xử lý
                                </Button>
                              </TableCell>
                            </TableRow>
                          );
                        })}
                      </TableBody>
                    </Table>
                    <div className="flex items-center justify-between border-t px-4 py-3 text-sm text-muted-foreground">
                      <span>
                        {formatCount(support.total)} yêu cầu · trang {support.page}/
                        {pageCount(support.total, support.pageSize)}
                      </span>
                      <div className="flex gap-2">
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={supportPage <= 1 || loading}
                          onClick={() => setSupportPage((p) => p - 1)}
                        >
                          Trước
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={
                            supportPage >= pageCount(support.total, support.pageSize) ||
                            loading
                          }
                          onClick={() => setSupportPage((p) => p + 1)}
                        >
                          Sau
                        </Button>
                      </div>
                    </div>
                  </>
                ) : null}
              </CardContent>
            </Card>
          </>
        )}
      </div>

      {supportFor && (
        <SupportDialog
          request={supportFor}
          members={data?.members ?? []}
          open={true}
          onOpenChange={(o) => {
            if (!o) setSupportFor(null);
          }}
          onSaved={reload}
        />
      )}
      {careFor && (
        <CareDialog
          customer={careFor}
          members={data?.members ?? []}
          open={true}
          onOpenChange={(o) => {
            if (!o) setCareFor(null);
          }}
          onSaved={reload}
        />
      )}
      {leadFor && (
        <LeadDialog
          lead={leadFor}
          members={data?.members ?? []}
          open={true}
          onOpenChange={(o) => {
            if (!o) setLeadFor(null);
          }}
          onSaved={reload}
        />
      )}
    </AppShell>
  );
}
