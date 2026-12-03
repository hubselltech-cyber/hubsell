"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { keepPreviousData, useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Loader2, Search, Settings2, X } from "lucide-react";
import { toast } from "sonner";

import { PosPrintDialog, usePosPrint } from "@/components/pos/pos-print-dialog";
import { PosDaySummaryBand } from "@/components/pos/sales/pos-day-summary";
import { PosSaleDialog } from "@/components/pos/sales/pos-sale-dialog";
import { PosShiftsTab } from "@/components/pos/sales/pos-shifts-tab";
import { AccessDenied } from "@/components/shared/access-denied";
import { Refreshing } from "@/components/shared/refreshing";
import { Button, buttonVariants } from "@/components/ui/button";
import { CopyIconButton } from "@/components/ui/copy-icon-button";
import { Input } from "@/components/ui/input";
import { Money } from "@/components/ui/money";
import { PageHeaderBand, PageTabs } from "@/components/ui/page-tabs";
import { Segmented } from "@/components/ui/segmented";
import {
  apiErrorMessage,
  fetchPosContext,
  fetchPosCustomer,
  fetchPosSaleCopy,
  fetchPosSales,
  fetchPosSummary,
  getStoredUser,
  type PosContext,
  type PosReturn,
  type PosSale,
  type PosSaleHeader,
} from "@/lib/api";
import { formatNumber } from "@/lib/format";
import { cartForExchange, cartFromSale, type PosCart } from "@/lib/pos-cart";
import { loadPosCarts, openCartWith, POS_MAX_CARTS, pushPosFlash, savePosCarts } from "@/lib/pos-held-store";
import { qk } from "@/lib/query-keys";
import { TEXT_SUB } from "@/lib/typography";
import { useApiQuery } from "@/lib/use-api-query";
import { cn } from "@/lib/utils";

// ============================================================
// LỊCH SỬ BÁN TẠI QUẦY — /pos/sales (lát 1c, 03/12/2026, docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 23).
//
// Hai tab (tab nằm trên địa chỉ: ?tab=shifts):
//  · HÓA ĐƠN — (1) dải TỔNG KẾT HÔM NAY, in được; (2) bảng hóa đơn, mặc định chỉ hôm nay, tìm theo mã; (3) bấm một
//    dòng → hộp chi tiết để in lại / sao chép / trả hàng / hủy (trả hàng + đổi hàng: lát 3, mục 26).
//  · CA BÁN HÀNG — mở ca, kết ca + đếm két, bảng các ca (lát 3, mục 27) — components/pos/sales/pos-shifts-tab.tsx.
// Người bán chỉ thấy hóa đơn và tổng kết CỦA MÌNH; chủ shop thấy cả quầy (máy chủ quyết).
// Bảng xếp theo giờ lập, mới nhất trước, tải thêm theo con trỏ ("Xem thêm") — không đếm tổng, không sắp theo cột:
// sắp theo cột trên dữ liệu mới tải một phần sẽ cho thứ tự sai.
// ============================================================

type Scope = "today" | "all";
type Tab = "invoices" | "shifts";

const timeOf = (iso: string) => new Date(iso).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" });
const dayOf = (iso: string) => new Date(iso).toLocaleDateString("vi-VN", { day: "2-digit", month: "2-digit", year: "numeric" });

export function PosSalesScreen() {
  const router = useRouter();
  const pathname = usePathname();
  const tab: Tab = useSearchParams().get("tab") === "shifts" ? "shifts" : "invoices";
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
    enabled: ctx !== undefined && tab === "invoices",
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

  const summaryQuery = useApiQuery({
    queryKey: qk.posSummary(),
    queryFn: fetchPosSummary,
    enabled: ctx !== undefined && tab === "invoices",
    staleTime: 10_000,
  });
  const print = usePosPrint(ctx?.store, ctx?.bank ?? null);
  const [printOpen, setPrintOpen] = React.useState(false);
  const [openId, setOpenId] = React.useState<string | null>(null);
  const [copying, setCopying] = React.useState(false);

  /** Đặt một giỏ dựng sẵn vào màn bán rồi chuyển sang đó. false = không mở được (đã báo lý do cho thu ngân). */
  function openCartAtPos(cart: PosCart, flash: Parameters<typeof pushPosFlash>[1], what: string): boolean {
    const userId = getStoredUser()?.id ?? "anon";
    const next = openCartWith(loadPosCarts(window.localStorage, userId), cart);
    if (!next) {
      toast.error(`Màn bán đang mở ${POS_MAX_CARTS} hóa đơn — thanh toán hoặc bỏ bớt rồi ${what} lại.`);
      return false;
    }
    if (!savePosCarts(window.localStorage, userId, next)) {
      toast.error(`Trình duyệt không lưu được giỏ xuống máy (ổ đầy hoặc chế độ ẩn danh) nên chưa ${what} được.`);
      return false;
    }
    pushPosFlash(window.sessionStorage, flash);
    router.push("/pos");
    return true;
  }

  async function copyToNewInvoice(sale: PosSale) {
    if (copying) return;
    setCopying(true);
    try {
      const copy = await fetchPosSaleCopy(sale.orderId);
      if (copy.lines.length === 0) {
        toast.error("Các món của hóa đơn này đều đã bị xóa hoặc tắt bán — không còn gì để sao chép.");
        return;
      }
      openCartAtPos(
        cartFromSale(copy),
        copy.missing.length > 0
          ? {
              tone: "warn",
              text: `Đã sao chép từ ${copy.code}, trừ ${copy.missing.length} món đã bị xóa hoặc tắt bán (${copy.missing
                .slice(0, 3)
                .map((m) => m.name)
                .join(", ")}${copy.missing.length > 3 ? "…" : ""}). Kiểm lại giỏ rồi thanh toán.`,
            }
          : { tone: "ok", text: `Đã sao chép từ ${copy.code} — giữ đúng giá đã bán. Kiểm lại giỏ rồi thanh toán.` },
        "sao chép"
      );
    } catch (err) {
      toast.error(apiErrorMessage(err, "Chưa sao chép được hóa đơn."));
    } finally {
      setCopying(false);
    }
  }

  /**
   * "Bán hàng đổi" sau một phiếu trả: mở hóa đơn MỚI gắn sẵn khách của hóa đơn cũ + ghi chú trỏ về hai chứng từ.
   * Sổ sách là hai chứng từ rời (phiếu trả: tiền ra — hóa đơn mới: tiền vào); thu ngân tự bù trừ tiền trên tay.
   */
  async function startExchange(sale: PosSale, ret: PosReturn) {
    if (copying) return;
    setCopying(true);
    try {
      // Số nợ hiện tại của khách (vừa đổi do trả hàng). Không đọc được thì vẫn mở hóa đơn — màn bán tự đọc lại.
      const customer = sale.customerId
        ? await fetchPosCustomer(sale.customerId)
            .then((r) => ({ id: r.customer.id, name: r.customer.name, phone: r.customer.phone, debtBalance: r.customer.debtBalance }))
            .catch(() => (sale.customerName ? { id: sale.customerId!, name: sale.customerName, phone: sale.customerPhone, debtBalance: 0 } : null))
        : null;
      const refund = ret.refundCash + ret.refundTransfer;
      openCartAtPos(
        cartForExchange({ saleCode: sale.code, returnCode: ret.code, customer }),
        {
          tone: "ok",
          text: `Bán hàng đổi cho ${sale.code}: chọn món khách lấy rồi thanh toán như một hóa đơn mới.${
            refund > 0 ? ` Phiếu trả ${ret.code} đã ghi trả lại khách ${formatNumber(refund)} đ — bù trừ với tiền hóa đơn này khi thu.` : ""
          }`,
        },
        "mở hóa đơn đổi"
      );
    } finally {
      setCopying(false);
    }
  }

  /** Hóa đơn vừa bị hủy / vừa có phiếu trả: hàng về kho, tiền ra, nợ của khách đổi → mọi màn liên quan đọc lại. */
  function refreshAfterChange() {
    void queryClient.invalidateQueries({ queryKey: qk.posSalesAll() });
    void queryClient.invalidateQueries({ queryKey: qk.posSummary() });
    void queryClient.invalidateQueries({ queryKey: qk.posShiftsAll() });
    void queryClient.invalidateQueries({ queryKey: qk.posGroupsAll() });
    void queryClient.invalidateQueries({ queryKey: qk.posVariantsAll() });
    void queryClient.invalidateQueries({ queryKey: ["pos", "customer"] });
    void queryClient.invalidateQueries({ queryKey: qk.posCustomersAll() });
    void queryClient.invalidateQueries({ queryKey: ["debts"] });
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
      <PageHeaderBand>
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
        <PageTabs<Tab>
          ariaLabel="Lịch sử bán tại quầy"
          className="mt-2 border-b-0"
          tabs={[
            { key: "invoices", label: "Hóa đơn" },
            { key: "shifts", label: "Ca bán hàng" },
          ]}
          value={tab}
          onChange={(t) => router.replace(t === "shifts" ? `${pathname}?tab=shifts` : pathname)}
        />
      </PageHeaderBand>

      {tab === "shifts" && <PosShiftsTab isOwner={ctx.isOwner} onPrint={print.printShift} />}

      {tab === "invoices" && (
        <>
          <PosDaySummaryBand summary={summaryQuery.data} mine={mine} onPrint={() => summaryQuery.data && print.printSummary(summaryQuery.data, scopeLabel)} />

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
                        const returned = s.returnedQuantity > 0;
                        return (
                          <tr
                            key={s.orderId}
                            className={cn("cursor-pointer border-t align-middle hover:bg-muted/40", cancelled && "text-slate-500")}
                            onClick={() => setOpenId(s.orderId)}
                            title="Xem chi tiết · in lại · sao chép · trả hàng · hủy"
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
                              {returned && (
                                <span
                                  className="ml-1.5 whitespace-nowrap rounded-full bg-amber-50 px-2 py-px text-xs font-medium text-amber-700"
                                  title={`Khách đã trả ${formatNumber(s.returnedQuantity)} / ${formatNumber(s.totalQuantity)} món — ${formatNumber(s.returnedAmount)} đ`}
                                >
                                  {s.returnedQuantity >= s.totalQuantity ? "Đã trả hết" : "Trả một phần"}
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
        </>
      )}

      <PosSaleDialog
        orderId={openId}
        copying={copying}
        onClose={() => setOpenId(null)}
        onPrint={print.printSale}
        onPrintReturn={print.printReturn}
        onCopy={(sale) => void copyToNewInvoice(sale)}
        onExchange={(sale, ret) => void startExchange(sale, ret)}
        onChanged={refreshAfterChange}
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
