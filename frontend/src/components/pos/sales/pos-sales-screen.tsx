"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { keepPreviousData, useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Loader2, Printer, Search, Settings2, X } from "lucide-react";
import { toast } from "sonner";

import { PosPrintDialog, usePosPrint } from "@/components/pos/pos-print-dialog";
import { PosSaleDialog } from "@/components/pos/sales/pos-sale-dialog";
import { AccessDenied } from "@/components/shared/access-denied";
import { Refreshing } from "@/components/shared/refreshing";
import { Button, buttonVariants } from "@/components/ui/button";
import { CopyIconButton } from "@/components/ui/copy-icon-button";
import { Input } from "@/components/ui/input";
import { Money } from "@/components/ui/money";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Segmented } from "@/components/ui/segmented";
import {
  apiErrorMessage,
  fetchPosContext,
  fetchPosSaleCopy,
  fetchPosSales,
  fetchPosSummary,
  getStoredUser,
  type PosContext,
  type PosDaySummary,
  type PosSale,
  type PosSaleHeader,
} from "@/lib/api";
import { formatNumber, formatVND } from "@/lib/format";
import { cartFromSale } from "@/lib/pos-cart";
import { loadPosCarts, openCartWith, POS_MAX_CARTS, pushPosFlash, savePosCarts } from "@/lib/pos-held-store";
import { qk } from "@/lib/query-keys";
import { TEXT_SUB } from "@/lib/typography";
import { useApiQuery } from "@/lib/use-api-query";
import { cn } from "@/lib/utils";

// ============================================================
// LỊCH SỬ BÁN TẠI QUẦY — /pos/sales (lát 1c, 03/12/2026, docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 23).
//
// Ba thứ trên một trang: (1) dải TỔNG KẾT HÔM NAY — số để thu ngân giao ca, in được; (2) bảng hóa đơn, mặc định chỉ
// hôm nay, tìm theo mã; (3) bấm một dòng → hộp chi tiết để in lại / sao chép / hủy.
// Người bán chỉ thấy hóa đơn và tổng kết CỦA MÌNH; chủ shop thấy cả quầy (máy chủ quyết).
// Bảng xếp theo giờ lập, mới nhất trước, tải thêm theo con trỏ ("Xem thêm") — không đếm tổng, không sắp theo cột:
// sắp theo cột trên dữ liệu mới tải một phần sẽ cho thứ tự sai.
// ============================================================

type Scope = "today" | "all";

const timeOf = (iso: string) => new Date(iso).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" });
const dayOf = (iso: string) => new Date(iso).toLocaleDateString("vi-VN", { day: "2-digit", month: "2-digit", year: "numeric" });

function Stat({ label, value, sub, tone }: { label: string; value: React.ReactNode; sub?: React.ReactNode; tone?: "bad" }) {
  return (
    <div className="min-w-0">
      <p className={cn(TEXT_SUB, "truncate")}>{label}</p>
      <p className={cn("truncate text-lg font-semibold tabular-nums", tone === "bad" ? "text-red-500" : "text-slate-900")}>{value}</p>
      {sub && <p className={cn(TEXT_SUB, "truncate tabular-nums")}>{sub}</p>}
    </div>
  );
}

function DaySummary({ summary, mine, onPrint }: { summary: PosDaySummary | undefined; mine: boolean; onPrint: () => void }) {
  return (
    <section aria-label="Tổng kết hôm nay" className="rounded-lg border bg-card px-4 py-3" data-testid="pos-day-summary">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-slate-900">
          Tổng kết hôm nay
          {mine && <span className="ml-2 font-normal text-slate-500">— hóa đơn của bạn</span>}
        </h2>
        <Button variant="outline" size="sm" onClick={onPrint} disabled={!summary}>
          <Printer className="size-3.5" />
          In tổng kết
        </Button>
      </div>
      {summary ? (
        <div className="mt-2 grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3 xl:grid-cols-6">
          <Stat label="Hóa đơn" value={formatNumber(summary.saleCount)} />
          <Stat label="Doanh thu" value={<Money value={summary.revenue} />} />
          <Stat
            label="Thu tiền mặt"
            value={<Money value={summary.cash} />}
            sub={summary.collected > 0 ? "gồm cả tiền thu nợ" : undefined}
          />
          <Stat label="Thu chuyển khoản" value={<Money value={summary.transfer} />} />
          <Stat
            label="Khách ghi nợ"
            value={<Money value={summary.debt} />}
            sub={summary.collected > 0 ? `Thu nợ cũ: ${formatVND(summary.collected)}` : undefined}
            tone={summary.debt > 0 ? "bad" : undefined}
          />
          <div className="min-w-0">
            <p className={cn(TEXT_SUB, "truncate")}>Đã hủy</p>
            {summary.cancelledCount > 0 ? (
              <Popover>
                <PopoverTrigger
                  className="rounded-md text-lg font-semibold tabular-nums text-slate-900 underline decoration-dotted underline-offset-4 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                  title="Xem hóa đơn đã hủy và lý do"
                >
                  {formatNumber(summary.cancelledCount)} hóa đơn
                </PopoverTrigger>
                <PopoverContent align="end" className="w-80">
                  <p className="text-sm font-medium text-slate-900">Hóa đơn đã hủy hôm nay</p>
                  <ul className="max-h-64 divide-y overflow-y-auto">
                    {summary.cancelled.map((c) => (
                      <li key={c.orderId} className="py-1.5">
                        <div className="flex items-baseline justify-between gap-3">
                          <span className="font-mono text-xs text-slate-900">{c.code}</span>
                          <span className="tabular-nums text-slate-900">{formatVND(c.total)}</span>
                        </div>
                        <p className={TEXT_SUB}>
                          Lý do: {c.cancelReason ?? "không ghi"}
                          {c.cashierName ? ` · ${c.cashierName}` : ""}
                        </p>
                      </li>
                    ))}
                  </ul>
                  {summary.cancelledCount > summary.cancelled.length && (
                    <p className={TEXT_SUB}>Còn {formatNumber(summary.cancelledCount - summary.cancelled.length)} hóa đơn hủy khác — xem ở bảng bên dưới.</p>
                  )}
                </PopoverContent>
              </Popover>
            ) : (
              <p className="text-lg font-semibold tabular-nums text-slate-500">0</p>
            )}
          </div>
        </div>
      ) : (
        <p className="mt-2 text-sm text-muted-foreground">Đang tính…</p>
      )}
    </section>
  );
}

export function PosSalesScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const ctxQuery = useApiQuery({ queryKey: qk.posContext(), queryFn: fetchPosContext, staleTime: 60_000 });
  const ctx = ctxQuery.data;

  const [scope, setScope] = React.useState<Scope>("today");
  const [codeInput, setCodeInput] = React.useState("");
  const [code, setCode] = React.useState("");
  React.useEffect(() => {
    const t = window.setTimeout(() => setCode(codeInput.trim()), 300);
    return () => window.clearTimeout(t);
  }, [codeInput]);
  // Đang tìm theo mã thì tìm trên MỌI ngày: khách cầm phiếu cũ quay lại, thu ngân không phải nhớ đổi bộ lọc.
  const today = scope === "today" && code === "";

  const sales = useInfiniteQuery({
    queryKey: qk.posSales(today, code),
    queryFn: ({ pageParam, signal }) => fetchPosSales({ cursor: pageParam, code, today }, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: ctx !== undefined,
    staleTime: 10_000,
    placeholderData: keepPreviousData,
  });
  const rows = React.useMemo(() => {
    const seen = new Set<string>();
    const out: PosSaleHeader[] = [];
    for (const page of sales.data?.pages ?? []) {
      for (const s of page.sales) {
        if (seen.has(s.orderId)) continue;
        seen.add(s.orderId);
        out.push(s);
      }
    }
    return out;
  }, [sales.data]);

  const summaryQuery = useApiQuery({ queryKey: qk.posSummary(), queryFn: fetchPosSummary, enabled: ctx !== undefined, staleTime: 10_000 });
  const print = usePosPrint(ctx?.store, ctx?.bank ?? null);
  const [printOpen, setPrintOpen] = React.useState(false);
  const [openId, setOpenId] = React.useState<string | null>(null);
  const [copying, setCopying] = React.useState(false);

  async function copyToNewInvoice(sale: PosSale) {
    if (copying) return;
    setCopying(true);
    try {
      const copy = await fetchPosSaleCopy(sale.orderId);
      if (copy.lines.length === 0) {
        toast.error("Các món của hóa đơn này đều đã bị xóa hoặc tắt bán — không còn gì để sao chép.");
        return;
      }
      const userId = getStoredUser()?.id ?? "anon";
      const next = openCartWith(loadPosCarts(window.localStorage, userId), cartFromSale(copy));
      if (!next) {
        toast.error(`Màn bán đang mở ${POS_MAX_CARTS} hóa đơn — thanh toán hoặc bỏ bớt rồi sao chép lại.`);
        return;
      }
      if (!savePosCarts(window.localStorage, userId, next)) {
        toast.error("Trình duyệt không lưu được giỏ xuống máy (ổ đầy hoặc chế độ ẩn danh) nên chưa sao chép được.");
        return;
      }
      pushPosFlash(
        window.sessionStorage,
        copy.missing.length > 0
          ? {
              tone: "warn",
              text: `Đã sao chép từ ${copy.code}, trừ ${copy.missing.length} món đã bị xóa hoặc tắt bán (${copy.missing
                .slice(0, 3)
                .map((m) => m.name)
                .join(", ")}${copy.missing.length > 3 ? "…" : ""}). Kiểm lại giỏ rồi thanh toán.`,
            }
          : { tone: "ok", text: `Đã sao chép từ ${copy.code} — giữ đúng giá đã bán. Kiểm lại giỏ rồi thanh toán.` }
      );
      router.push("/pos");
    } catch (err) {
      toast.error(apiErrorMessage(err, "Chưa sao chép được hóa đơn."));
    } finally {
      setCopying(false);
    }
  }

  if (ctxQuery.denied) return <AccessDenied />;
  if (!ctx) {
    return (
      <p className="py-10 text-center text-sm text-muted-foreground" role="status">
        {ctxQuery.error ?? "Đang mở lịch sử…"}
      </p>
    );
  }

  const mine = !ctx.isOwner;
  const scopeLabel = mine ? `Hóa đơn của ${ctx.cashierName ?? "người bán"}` : "Cả quầy";
  const listError = sales.error ? apiErrorMessage(sales.error, "Chưa tải được lịch sử.") : null;

  return (
    <div className="space-y-4 pb-10">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link href="/pos" className={cn(buttonVariants({ variant: "outline" }))}>
          <ArrowLeft className="size-4" />
          Về màn bán
        </Link>
        <Button variant="outline" onClick={() => setPrintOpen(true)} title="Khổ giấy, tự in, tên cửa hàng trên phiếu">
          <Settings2 className="size-4" />
          Cài đặt in
        </Button>
      </div>

      <DaySummary summary={summaryQuery.data} mine={mine} onPrint={() => summaryQuery.data && print.printSummary(summaryQuery.data, scopeLabel)} />

      <div className="flex flex-wrap items-center justify-between gap-2">
        <Segmented<Scope>
          ariaLabel="Khoảng thời gian"
          value={scope}
          onChange={setScope}
          items={[
            { key: "today", label: "Hôm nay" },
            { key: "all", label: "Tất cả" },
          ]}
        />
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            className="h-8 w-64 pl-8 pr-8 text-sm"
            placeholder="Tìm mã hóa đơn (mọi ngày)…"
            aria-label="Tìm theo mã hóa đơn"
            value={codeInput}
            onChange={(e) => setCodeInput(e.target.value.slice(0, 40))}
            autoComplete="off"
            spellCheck={false}
          />
          {codeInput && (
            <button
              type="button"
              aria-label="Xóa từ khóa"
              className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              onClick={() => setCodeInput("")}
            >
              <X className="size-4" />
            </button>
          )}
        </div>
      </div>

      <div className="overflow-hidden rounded-lg border bg-card">
        {listError && rows.length === 0 ? (
          <p className="py-8 text-center text-sm text-amber-700">{listError}</p>
        ) : sales.isPending ? (
          <p className="py-8 text-center text-sm text-muted-foreground">Đang tải hóa đơn…</p>
        ) : rows.length === 0 ? (
          <div className="space-y-1 py-8 text-center text-sm text-muted-foreground">
            <p>{code ? `Không có hóa đơn nào mang mã chứa “${code}”.` : today ? "Hôm nay chưa có hóa đơn nào." : "Chưa có hóa đơn nào."}</p>
            {today && !code && <p className={TEXT_SUB}>Bấm “Tất cả” để xem các ngày trước.</p>}
          </div>
        ) : (
          <Refreshing active={sales.isPlaceholderData}>
            <div className="max-h-[calc(100dvh-9rem)] overflow-auto">
              <table className="w-full min-w-[860px] table-fixed text-sm" data-testid="pos-sales-table">
                <thead className="sticky top-0 z-10 bg-card">
                  <tr className={cn(TEXT_SUB, "border-b text-left")}>
                    <th className="w-52 px-3 py-2.5 font-medium">Mã hóa đơn</th>
                    <th className="w-32 px-2 py-2.5 font-medium">Giờ lập</th>
                    <th className="px-2 py-2.5 font-medium">Khách</th>
                    {!mine && <th className="w-40 px-2 py-2.5 font-medium">Người bán</th>}
                    <th className="w-20 px-2 py-2.5 text-right font-medium">Số món</th>
                    <th className="w-32 px-2 py-2.5 text-right font-medium">Tổng tiền</th>
                    <th className="w-32 px-3 py-2.5 text-right font-medium">Ghi nợ</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((s) => {
                    const cancelled = s.cancelledAt !== null;
                    return (
                      <tr
                        key={s.orderId}
                        className={cn("cursor-pointer border-t align-middle hover:bg-muted/40", cancelled && "text-slate-500")}
                        onClick={() => setOpenId(s.orderId)}
                        title="Xem chi tiết · in lại · sao chép · hủy"
                      >
                        <td className="px-3 py-2.5">
                          <span className="flex min-w-0 items-center gap-1.5">
                            {/* Mã luôn hiện ĐỦ (là thứ khách đọc qua điện thoại / tra lại) — nhãn "Đã hủy" nằm ở cột giờ. */}
                            <span className={cn("whitespace-nowrap font-mono text-xs", cancelled ? "line-through" : "text-slate-900")}>{s.code}</span>
                            <CopyIconButton value={s.code} what="mã hóa đơn" />
                          </span>
                        </td>
                        <td className="px-2 py-2.5 tabular-nums">
                          {timeOf(s.createdAt)}
                          {cancelled && (
                            <span
                              className="ml-1.5 whitespace-nowrap rounded-full bg-red-50 px-2 py-px text-xs font-medium text-red-600"
                              title={`Lý do: ${s.cancelReason ?? "không ghi"}`}
                            >
                              Đã hủy
                            </span>
                          )}
                          {!today && <span className={cn(TEXT_SUB, "block")}>{dayOf(s.createdAt)}</span>}
                        </td>
                        <td className="px-2 py-2.5">
                          {s.customerName ? (
                            <span className="block truncate" title={[s.customerName, s.customerPhone].filter(Boolean).join(" · ")}>
                              {s.customerName}
                              {s.customerPhone && <span className="ml-1.5 tabular-nums text-slate-500">{s.customerPhone}</span>}
                            </span>
                          ) : (
                            <span className="text-slate-500">Khách lẻ</span>
                          )}
                        </td>
                        {!mine && (
                          <td className="px-2 py-2.5">
                            <span className="block truncate" title={s.cashierName ?? undefined}>
                              {s.cashierName ?? "—"}
                            </span>
                          </td>
                        )}
                        <td className="px-2 py-2.5 text-right tabular-nums">{formatNumber(s.totalQuantity)}</td>
                        <td className={cn("px-2 py-2.5 text-right font-medium tabular-nums", cancelled && "line-through")}>
                          <Money value={s.total} />
                        </td>
                        <td className="px-3 py-2.5 text-right tabular-nums">
                          {s.debtAmount > 0 ? (
                            <span className={cn(cancelled ? "line-through" : "font-medium text-red-500")}>
                              <Money value={s.debtAmount} />
                            </span>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Refreshing>
        )}
      </div>

      {sales.hasNextPage && (
        <div className="flex justify-center">
          <Button variant="outline" onClick={() => void sales.fetchNextPage()} disabled={sales.isFetchingNextPage}>
            {sales.isFetchingNextPage && <Loader2 className="size-4 animate-spin" />}
            Xem thêm hóa đơn cũ hơn
          </Button>
        </div>
      )}

      <PosSaleDialog
        orderId={openId}
        copying={copying}
        onClose={() => setOpenId(null)}
        onPrint={print.printSale}
        onCopy={(sale) => void copyToNewInvoice(sale)}
        onCancelled={() => {
          void queryClient.invalidateQueries({ queryKey: qk.posSalesAll() });
          void queryClient.invalidateQueries({ queryKey: qk.posSummary() });
          // Hàng về kho + nợ của khách đổi → màn bán và màn Công nợ đọc lại.
          void queryClient.invalidateQueries({ queryKey: qk.posGroupsAll() });
          void queryClient.invalidateQueries({ queryKey: qk.posVariantsAll() });
          void queryClient.invalidateQueries({ queryKey: ["pos", "customer"] });
          void queryClient.invalidateQueries({ queryKey: qk.posCustomersAll() });
          void queryClient.invalidateQueries({ queryKey: ["debts"] });
        }}
      />
      <PosPrintDialog
        open={printOpen}
        prefs={print.prefs}
        store={ctx.store}
        isOwner={ctx.isOwner}
        onPrefs={print.updatePrefs}
        onStoreSaved={(next) => queryClient.setQueryData<PosContext>(qk.posContext(), (old) => (old ? { ...old, store: next } : old))}
        onClose={() => setPrintOpen(false)}
      />
      {print.portal}
    </div>
  );
}
