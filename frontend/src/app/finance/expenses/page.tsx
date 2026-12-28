"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Receipt, Repeat, Scale, Search, Trash2, TrendingDown, TrendingUp, X } from "lucide-react";

import { LoadError, StaleDataNotice } from "@/components/shared/load-error";
import { AccessDenied } from "@/components/shared/access-denied";
import { can } from "@/lib/permissions";
import { AppShell } from "@/components/shell/app-shell";
import { DashboardCard } from "@/components/dashboard/dashboard-card";
import {
  ALL_CHANNELS,
  ChannelFilter,
  type ChannelFilterValue,
} from "@/components/shared/channel-filter";
import { DateRangePicker } from "@/components/shared/date-range-picker";
import { Refreshing } from "@/components/shared/refreshing";
import { defaultRange, type DateRange } from "@/lib/date-range";
import { Button } from "@/components/ui/button";
import { Money } from "@/components/ui/money";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { AddTxnDialog } from "@/components/finance/add-txn-dialog";
import { RecurringExpensesTab } from "@/components/finance/recurring-expenses-tab";
import { PageHeaderBand, PageTabs } from "@/components/ui/page-tabs";
import {
  ApiError,
  deleteExpense,
  fetchChannels,
  fetchExpenses,
  fetchShopRecurringExpenses,
  getStoredUser,
  getToken,
  type ExpenseType,
  type FundSourceType,
  type OperatingExpense,
} from "@/lib/api";
import { qk } from "@/lib/query-keys";
import { useApiQuery, useInvalidate } from "@/lib/use-api-query";
import { CHANNEL_META } from "@/lib/channel-meta";
import { cn } from "@/lib/utils";
import { formatVND, formatDateTime } from "@/lib/format";
import { matchesKeyword } from "@/lib/text";
import { PRODUCT_NAME_CLAMP } from "@/lib/typography";

const TYPE_META: Record<ExpenseType, { label: string; className: string }> = {
  FIXED: { label: "Cố định", className: "bg-blue-50 text-blue-700 border-blue-200" },
  VARIABLE: { label: "Biến đổi", className: "bg-amber-50 text-amber-700 border-amber-200" },
};
const SOURCE_LABEL: Record<FundSourceType, string> = {
  PLATFORM_WALLET: "Ví sàn",
  BANK_ACCOUNT: "Ngân hàng",
};

/** Nhãn nguồn tiền của một dòng thu/chi (gian + túi tiền).
 *  null fundChannel = KHOẢN CHUNG (cấp sàn nếu có fundPlatform, không thì toàn
 *  shop) — trả null để render badge riêng theo mức chung. */
function fundLabel(e: OperatingExpense): string | null {
  if (!e.fundShopName || !e.fundSource) return null;
  return `${e.fundShopName} — ${SOURCE_LABEL[e.fundSource]}`;
}

/** Lọc theo cột "Loại": thu / chi, và chi tách tiếp Cố định · Biến đổi. */
type TxnFilter = "ALL" | "INCOME" | "EXPENSE" | "FIXED" | "VARIABLE";

function matchesKind(e: OperatingExpense, kind: TxnFilter): boolean {
  if (kind === "ALL") return true;
  if (kind === "INCOME" || kind === "EXPENSE") return e.direction === kind;
  return e.direction === "EXPENSE" && e.type === kind;
}

/** Lọc sàn / gian theo ĐÚNG luật của báo cáo: chọn sàn = các gian của sàn đó + khoản chung
 *  cấp sàn; chọn gian = chỉ khoản gắn gian đó. Khoản chung toàn shop chỉ hiện ở "Tất cả sàn". */
function matchesChannel(e: OperatingExpense, f: ChannelFilterValue): boolean {
  if (f.channelId) return e.fundChannelId === f.channelId;
  if (f.channelName) return (e.fundChannelName ?? e.fundPlatform) === f.channelName;
  return true;
}
/** "entries" = các khoản thu chi đã ghi · "recurring" = luật chi phí định kỳ (máy tự ghi). */
type PageTab = "entries" | "recurring";

export default function FinanceExpensesPage() {
  const router = useRouter();
  const [range, setRange] = useState<DateRange>(defaultRange);
  const [filter, setFilter] = useState<TxnFilter>("ALL");
  const [search, setSearch] = useState("");
  const [channel, setChannel] = useState<ChannelFilterValue>(ALL_CHANNELS);
  const [tab, setTab] = useState<PageTab>("entries");
  const allowed = can(getStoredUser(), "finance.expenses");

  useEffect(() => {
    if (!getToken()) router.replace("/login");
  }, [router]);

  const expensesQ = useApiQuery({
    queryKey: qk.expenses(range),
    queryFn: () => fetchExpenses(range),
    enabled: allowed,
  });
  // Danh sách gian hàng nuôi 2 dialog thêm khoản — cùng ô cache với ChannelFilter.
  const channelsQ = useQuery({
    queryKey: qk.channels(),
    queryFn: () => fetchChannels(),
    staleTime: 5 * 60_000,
    retry: false,
  });
  // Luật chi phí định kỳ — nạp luôn để tab có số đếm; cùng tiền tố khóa "expenses" nên
  // thêm / xóa khoản nào cũng làm mới theo.
  const recurringQ = useApiQuery({
    queryKey: qk.recurringExpenses(),
    queryFn: () => fetchShopRecurringExpenses(),
    enabled: allowed,
  });
  const invalidate = useInvalidate();

  const rows = expensesQ.data ?? [];
  const rules = recurringQ.data ?? [];
  const activeRules = rules.filter((r) => r.status === "ACTIVE").length;
  const channels = channelsQ.data ?? [];
  const loading = expensesQ.refreshing;
  // Lượt tải hỏng mà chưa có số nào: KHÔNG vẽ ba thẻ tổng (sẽ ra 0 ₫) và câu "Chưa có khoản thu/chi nào" — khách tưởng
  // mất dữ liệu rồi nhập lại. Còn số của lần tải trước thì giữ số đó, báo bằng dải mỏng.
  const loadFailed = Boolean(expensesQ.error) && expensesQ.data === undefined;
  const denied = !allowed || expensesQ.denied;
  const load = () => invalidate(["expenses"]);

  // XOÁ LẠC QUAN (optimistic): dòng biến mất NGAY khi bấm, 3 card tổng tự trừ
  // theo; máy chủ báo lỗi mới trả dòng về chỗ cũ kèm toast — thao tác nhẹ không
  // bắt người dùng ngồi nhìn spinner (Tầng 1 kế hoạch UI).
  const queryClient = useQueryClient();
  const deleteMut = useMutation({
    mutationFn: (e: OperatingExpense) => deleteExpense(e.id),
    onMutate: async (e) => {
      const key = qk.expenses(range);
      // Chặn refetch đang bay đè mất bản cập nhật lạc quan
      await queryClient.cancelQueries({ queryKey: key });
      const prev = queryClient.getQueryData<OperatingExpense[]>(key);
      queryClient.setQueryData<OperatingExpense[]>(key, (old) =>
        old?.filter((r) => r.id !== e.id)
      );
      return { prev, key };
    },
    onError: (err, _e, ctx) => {
      if (ctx?.prev) queryClient.setQueryData(ctx.key, ctx.prev);
      toast.error(
        err instanceof ApiError
          ? `${err.message} — đã hoàn tác`
          : "Không xoá được — đã hoàn tác"
      );
    },
    onSuccess: () => toast.success("Đã xoá khoản thu/chi"),
    // Thành công hay thất bại đều đối chiếu lại với máy chủ cho chắc
    onSettled: () => invalidate(["expenses"]),
  });

  if (denied) {
    return (
      <AppShell>
        <AccessDenied />
      </AppShell>
    );
  }

  // Tìm + lọc sàn / gian / loại — bảng VÀ 3 card đều tính trên tập đã lọc. Lọc ngay trên
  // web: máy chủ vốn trả trọn các khoản trong kỳ, nên gõ tới đâu ra tới đó, không gọi thêm.
  const channelOn = Boolean(channel.channelName);
  const filtering = Boolean(search.trim()) || channelOn || filter !== "ALL";
  const shown = filtering
    ? rows.filter(
        (e) =>
          matchesKind(e, filter) &&
          matchesChannel(e, channel) &&
          matchesKeyword(search, e.name, e.note, e.appliedSku)
      )
    : rows;
  // Khoản chung (không gắn sàn / gian đang chọn) bị bộ lọc sàn giấu đi — nói rõ số lượng,
  // kẻo khách chọn "Shopee" thấy bảng vơi mà không hiểu vì sao.
  const hiddenGeneral = channelOn
    ? rows.filter(
        (e) =>
          !e.fundChannelId &&
          !matchesChannel(e, channel) &&
          (!e.fundPlatform || e.fundPlatform === channel.channelName)
      ).length
    : 0;
  const clearFilters = () => {
    setSearch("");
    setChannel(ALL_CHANNELS);
    setFilter("ALL");
  };
  const totalIncome = shown
    .filter((e) => e.direction === "INCOME")
    .reduce((s, e) => s + Number(e.amount), 0);
  const totalExpense = shown
    .filter((e) => e.direction === "EXPENSE")
    .reduce((s, e) => s + Number(e.amount), 0);
  const net = totalIncome - totalExpense;

  return (
    <AppShell>
      <div className="space-y-6">
        <PageHeaderBand>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <p className="text-sm text-muted-foreground">
              {tab === "entries"
                ? `Thu & chi vận hành của shop (${shown.length} khoản).`
                : "Khoản chi lặp theo lịch — máy tự ghi mỗi ngày, mỗi tháng hoặc mỗi năm."}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              {/* Kỳ xem chỉ có nghĩa với bảng khoản đã ghi (tìm + lọc nằm ngay trên bảng). */}
              {tab === "entries" && (
                <DateRangePicker value={range} onChange={setRange} disabled={loading} />
              )}
              <AddTxnDialog direction="EXPENSE" channels={channels} onAdded={load} visibleRange={range} />
              <AddTxnDialog direction="INCOME" channels={channels} onAdded={load} visibleRange={range} />
            </div>
          </div>
          <PageTabs
            ariaLabel="Khu vực thu chi vận hành"
            className="mt-2 border-b-0"
            tabs={[
              { key: "entries", label: "Thu chi" },
              {
                key: "recurring",
                label: "Chi phí định kỳ",
                count: activeRules,
                countTitle: "Số khoản định kỳ đang chạy",
              },
            ]}
            value={tab}
            onChange={setTab}
          />
        </PageHeaderBand>

        {tab === "recurring" && (
          <RecurringExpensesTab
            rules={rules}
            loading={recurringQ.loading}
            refreshing={recurringQ.refreshing}
          />
        )}

        {/* Tab Thu chi chỉ ẨN chứ không tháo — đổi tab qua lại không nháy bảng. */}
        <div className={cn("space-y-6", tab !== "entries" && "hidden")}>

        {/* 3 card tổng hợp — theo tập đã lọc */}
        {expensesQ.error && !loadFailed && (
          <StaleDataNotice message={expensesQ.error} onRetry={() => void expensesQ.refetch()} retrying={loading} />
        )}
        <Refreshing active={loading} className={cn("grid grid-cols-1 gap-4 sm:grid-cols-3", loadFailed && "hidden")}>
          <DashboardCard
            title="Tổng khoản thu"
            value={<Money value={totalIncome} />}
            icon={TrendingUp}
            tone="positive"
            colorValue
            subtitle="Tiền vào vận hành trong kỳ"
          />
          <DashboardCard
            title="Tổng khoản chi"
            // Lọc ra 0 khoản chi thì hiện "0 ₫", không phải "− 0 ₫".
            value={<Money value={totalExpense} negative={totalExpense > 0} />}
            icon={TrendingDown}
            tone="negative"
            colorValue
            subtitle="Tiền ra vận hành trong kỳ"
          />
          <DashboardCard
            title="Dòng tiền thuần vận hành"
            value={<Money value={Math.abs(net)} negative={net < 0} />}
            icon={Scale}
            tone={net < 0 ? "negative" : "positive"}
            colorValue
            subtitle="Tổng thu − Tổng chi"
          />
        </Refreshing>

        <Card>
          <CardContent className="p-0">
            {/* Thanh tìm + lọc — nằm ngay trên bảng (khách xin 01/12/2026). */}
            <div className="flex flex-wrap items-center gap-2 border-b px-4 py-3">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  className="w-64 pl-8 pr-8"
                  aria-label="Tìm khoản thu chi"
                  placeholder="Tìm nội dung, ghi chú, SKU…"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
                {search && (
                  <button
                    type="button"
                    aria-label="Xóa từ khóa"
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                    onClick={() => setSearch("")}
                  >
                    <X className="size-4" />
                  </button>
                )}
              </div>
              <ChannelFilter value={channel} onChange={setChannel} />
              <NativeSelect
                className="w-44"
                aria-label="Lọc loại thu chi"
                value={filter}
                onChange={(e) => setFilter(e.target.value as TxnFilter)}
              >
                <option value="ALL">Tất cả loại</option>
                <option value="INCOME">Khoản thu</option>
                <option value="EXPENSE">Khoản chi</option>
                <option value="FIXED">Chi cố định</option>
                <option value="VARIABLE">Chi biến đổi</option>
              </NativeSelect>
              {filtering && (
                <Button variant="ghost" size="sm" onClick={clearFilters}>
                  Xóa lọc
                </Button>
              )}
              {hiddenGeneral > 0 && (
                <p className="text-xs text-muted-foreground">
                  Đang ẩn {hiddenGeneral} khoản chung — chọn “Tất cả sàn” để xem.
                </p>
              )}
            </div>
            {/* Lần đầu mới hiện "Đang tải…"; đổi kỳ thì giữ bảng cũ và làm mờ */}
            {loadFailed ? (
              <LoadError message={expensesQ.error!} onRetry={() => void expensesQ.refetch()} retrying={loading} />
            ) : expensesQ.loading ? (
              <p className="py-10 text-center text-sm text-muted-foreground">Đang tải…</p>
            ) : shown.length === 0 && filtering && rows.length > 0 ? (
              <div className="py-10 text-center text-sm text-muted-foreground">
                <Search className="mx-auto mb-2 size-8" />
                Không có khoản nào khớp bộ lọc trong kỳ này.
                <div className="mt-3">
                  <Button variant="outline" size="sm" onClick={clearFilters}>
                    Xóa lọc
                  </Button>
                </div>
              </div>
            ) : shown.length === 0 ? (
              <div className="py-10 text-center text-sm text-muted-foreground">
                <Receipt className="mx-auto mb-2 size-8" />
                Chưa có khoản thu/chi nào. Bấm “Thêm khoản thu” hoặc “Thêm chi phí”.
              </div>
            ) : (
              <Refreshing active={loading}>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Nội dung</TableHead>
                    <TableHead>Loại</TableHead>
                    <TableHead>Nguồn tiền</TableHead>
                    <TableHead className="text-right">Số tiền</TableHead>
                    <TableHead className="text-right">Ngày</TableHead>
                    <TableHead className="text-center">Xoá</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {shown.map((e) => {
                    const income = e.direction === "INCOME";
                    const meta = TYPE_META[e.type];
                    const src = fundLabel(e);
                    return (
                      <TableRow key={e.id}>
                        {/* Cột Nội dung nhận phần bề ngang còn lại và tự co (w-full + max-w-0, sàn 12rem):
                            tên dài không đẩy bảng cuộn ngang ở màn 1280. */}
                        <TableCell className="w-full min-w-48 max-w-0">
                          {/* Nội dung / ghi chú dài: cắt theo chuẩn 26rem + tooltip. */}
                          <p className={PRODUCT_NAME_CLAMP} title={e.name}>
                            {e.name}
                          </p>
                          {e.note && (
                            <p
                              className={cn("text-xs text-muted-foreground", PRODUCT_NAME_CLAMP)}
                              title={e.note}
                            >
                              {e.note}
                            </p>
                          )}
                        </TableCell>
                        <TableCell>
                          {income ? (
                            <span className="inline-flex items-center rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700">
                              Thu
                            </span>
                          ) : (
                            <span
                              className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${meta.className}`}
                            >
                              {meta.label}
                            </span>
                          )}
                          {e.recurringId && (
                            <span
                              className="ml-1 inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs font-medium text-slate-600"
                              title="Khoản do Chi phí định kỳ tự ghi — xem ở tab Chi phí định kỳ"
                            >
                              <Repeat className="size-3" />
                              Định kỳ
                            </span>
                          )}
                          {!income && e.appliedSku && (
                            <span
                              className="mt-0.5 block max-w-40 truncate font-mono text-xs text-primary"
                              title={e.appliedSku}
                            >
                              → {e.appliedSku}
                            </span>
                          )}
                        </TableCell>
                        <TableCell className="text-muted-foreground">
                          {src ? (
                            <span className="block max-w-56 truncate" title={src}>
                              {src}
                            </span>
                          ) : (
                            <span
                              className="inline-flex items-center rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-xs font-medium text-slate-600"
                              title={
                                e.fundPlatform
                                  ? 'Khoản chung của sàn — tính vào báo cáo khi bộ lọc để "Tất cả sàn" hoặc chọn đúng sàn này (tất cả shop)'
                                  : 'Khoản chung toàn shop — chỉ tính vào báo cáo khi bộ lọc để "Tất cả sàn"'
                              }
                            >
                              {e.fundPlatform
                                ? `${CHANNEL_META[e.fundPlatform]?.label ?? e.fundPlatform} — Tất cả shop`
                                : "Tất cả sàn / shop"}
                            </span>
                          )}
                        </TableCell>
                        <TableCell
                          className={cn(
                            "text-right font-semibold",
                            income ? "text-emerald-500" : "text-red-500"
                          )}
                        >
                          {income ? "+ " : "− "}
                          {formatVND(e.amount)}
                        </TableCell>
                        <TableCell className="text-right text-muted-foreground">
                          {formatDateTime(e.expenseDate)}
                        </TableCell>
                        <TableCell className="text-center">
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            className="text-muted-foreground hover:text-red-500"
                            onClick={() => deleteMut.mutate(e)}
                          >
                            <Trash2 className="size-4" />
                          </Button>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
              </Refreshing>
            )}
          </CardContent>
        </Card>
        </div>

        <p className="text-center text-xs text-muted-foreground">
          Hubsell Finance · Thu chi vận hành
        </p>
      </div>
    </AppShell>
  );
}
