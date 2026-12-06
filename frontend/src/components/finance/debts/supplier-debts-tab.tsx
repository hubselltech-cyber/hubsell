"use client";

import * as React from "react";
import Link from "next/link";
import { ChevronDown, ChevronRight, Plus, Search, X } from "lucide-react";

import { SupplierOpeningDebtDialog } from "@/components/finance/debts/supplier-opening-debt-dialog";
import { SupplierPaymentDialog } from "@/components/products/suppliers/supplier-payment-dialog";
import { Refreshing } from "@/components/shared/refreshing";
import { TablePager, useStoredPageSize } from "@/components/shared/table-pager";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Money } from "@/components/ui/money";
import { fetchStockVouchers, fetchSuppliers, type SupplierRow } from "@/lib/api";
import { formatDateTime, formatNumber } from "@/lib/format";
import { sliceForPage } from "@/lib/paging";
import { qk } from "@/lib/query-keys";
import { TEXT_SUB } from "@/lib/typography";
import { useApiQuery } from "@/lib/use-api-query";
import { cn } from "@/lib/utils";

/** Số phiếu còn nợ hiện dưới một nhà cung cấp; nhiều hơn thì dẫn sang tab Phiếu kho của Tổng kho. Mức tự chọn. */
const VOUCHER_PAGE = 20;
const PAGE_SIZE_KEY = "hubsell_debt_suppliers_page_size";

/**
 * TAB "NHÀ CUNG CẤP" của màn Công nợ (lát 2, docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 24). KHÔNG có sổ mới: đọc
 * lại đúng số "Còn nợ" đã có trên phiếu nhập (docs/QUAN-LY-KHO-TAI-CAU-TRUC.md mục 8) và gom vào một chỗ dễ thấy —
 * mỗi nhà cung cấp một dòng, bấm mở ra các phiếu nhập còn nợ, "Trả tiền" ngay trên từng phiếu bằng chính hộp trả
 * tiền của Tổng kho. Số liệu vì thế luôn khớp tab Nhà cung cấp / Phiếu kho bên Tổng kho.
 * Tiền trả nhà cung cấp KHÔNG vào Báo cáo dòng tiền (đã nằm trong giá vốn hàng bán) — anh Trung chốt 08/11.
 * Danh sách nhà cung cấp về một lần (đường sẵn có của Tổng kho) → bảng cắt trang 20 / 50 / 100 ngay trên trình duyệt.
 *
 * 06/12/2026 (mục 43): nút "Ghi nợ đầu kỳ" cho khoản nợ có từ TRƯỚC khi shop dùng Hubsell. Khoản đó là một chứng từ
 * không có dòng hàng (kind OPENING_DEBT, số DK-…) nằm chung bảng với phiếu nhập → hiện ngay dưới nhà cung cấp, cạnh
 * các phiếu nhập còn nợ, và trả bằng đúng hộp trả tiền. Không cộng tồn, không đổi giá vốn.
 */
export function SupplierDebtsTab() {
  const [searchInput, setSearchInput] = React.useState("");
  const [openId, setOpenId] = React.useState<string | null>(null);
  const [payingVoucher, setPayingVoucher] = React.useState<string | null>(null);
  const [openingOpen, setOpeningOpen] = React.useState(false);

  const q = useApiQuery({ queryKey: qk.suppliers({}), queryFn: () => fetchSuppliers({}) });
  const data = q.data;
  const needle = searchInput.trim().toLowerCase();
  const rows = React.useMemo(
    () =>
      (data?.items ?? [])
        .filter((s) => (s.debt ?? 0) > 0)
        .filter((s) => !needle || s.name.toLowerCase().includes(needle) || (s.phone ?? "").includes(needle))
        .sort((a, b) => (b.debt ?? 0) - (a.debt ?? 0) || a.name.localeCompare(b.name, "vi")),
    [data, needle]
  );
  const owingCount = React.useMemo(() => (data?.items ?? []).filter((s) => (s.debt ?? 0) > 0).length, [data]);
  const debtById = React.useMemo(() => new Map((data?.items ?? []).map((s) => [s.id, s.debt ?? 0])), [data]);
  const canWrite = Boolean(data) && !data?.costHidden;

  const [pageSize, setPageSize] = useStoredPageSize(PAGE_SIZE_KEY);
  const [page, setPage] = React.useState(1);
  const scopeKey = `${needle}|${pageSize}`;
  const [lastScope, setLastScope] = React.useState(scopeKey);
  if (lastScope !== scopeKey) {
    setLastScope(scopeKey);
    setPage(1);
  }
  const paged = React.useMemo(() => sliceForPage(rows, page, pageSize), [rows, page, pageSize]);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-wrap items-baseline gap-x-8 gap-y-1">
          <p className="text-sm text-slate-700">
            Tổng phải trả{" "}
            <span className="ml-1 text-2xl font-bold tabular-nums text-slate-900" data-testid="supplier-debt-total">
              {data ? <Money value={data.totalDebt ?? 0} /> : "…"}
            </span>
          </p>
          <p className="text-sm text-slate-700">
            Nhà cung cấp còn nợ <span className="ml-1 text-lg font-semibold tabular-nums text-slate-900">{data ? formatNumber(owingCount) : "…"}</span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              className="h-8 w-64 pl-8 pr-8 text-sm"
              placeholder="Tìm nhà cung cấp…"
              aria-label="Tìm nhà cung cấp"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value.slice(0, 60))}
              autoComplete="off"
            />
            {searchInput && (
              <button
                type="button"
                aria-label="Xóa từ khóa"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                onClick={() => setSearchInput("")}
              >
                <X className="size-4" />
              </button>
            )}
          </div>
          {canWrite && (
            <Button size="sm" className="h-8" onClick={() => setOpeningOpen(true)} title="Ghi khoản nợ nhà cung cấp có từ trước khi dùng Hubsell">
              <Plus className="size-4" />
              Ghi nợ đầu kỳ
            </Button>
          )}
        </div>
      </div>

      <div className="overflow-hidden rounded-lg border bg-card">
        {q.error ? (
          <p className="py-8 text-center text-sm text-amber-700">{q.error}</p>
        ) : q.loading ? (
          <p className="py-8 text-center text-sm text-muted-foreground">Đang tải…</p>
        ) : data?.costHidden ? (
          <p className="py-8 text-center text-sm text-muted-foreground">Tài khoản này không được xem số tiền nợ nhà cung cấp.</p>
        ) : rows.length === 0 ? (
          <div className="space-y-1 py-8 text-center text-sm text-muted-foreground">
            <p>{needle ? "Không có nhà cung cấp còn nợ nào khớp từ khóa." : "Không còn nợ nhà cung cấp nào."}</p>
            {!needle && (
              <p className={TEXT_SUB}>
                Nợ phát sinh khi lập phiếu nhập có ghi nhà cung cấp mà chưa trả đủ —{" "}
                <Link href="/products" className="font-medium text-slate-900 underline underline-offset-4">
                  lập phiếu nhập ở Tổng kho
                </Link>
                . Đã nợ nhà cung cấp từ trước khi dùng Hubsell? Bấm <b className="font-medium text-slate-900">Ghi nợ đầu kỳ</b>.
              </p>
            )}
          </div>
        ) : (
          <Refreshing active={q.refreshing && !q.loading}>
            <div className="max-h-[calc(100dvh-12rem)] overflow-auto">
              <table className="w-full min-w-[720px] table-fixed text-sm" data-testid="supplier-debts-table">
                <thead className="sticky top-0 z-10 bg-card">
                  <tr className={cn(TEXT_SUB, "border-b text-left")}>
                    <th className="px-3 py-2.5 font-medium">Nhà cung cấp</th>
                    <th className="w-36 px-2 py-2.5 text-right font-medium" title="Số phiếu nhập và khoản nợ đầu kỳ chưa trả đủ">
                      Khoản còn nợ
                    </th>
                    <th className="w-44 px-3 py-2.5 text-right font-medium" title="Xếp nợ nhiều nhất lên đầu">
                      Còn nợ
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {paged.rows.map((s) => (
                    <SupplierRows key={s.id} supplier={s} open={openId === s.id} onToggle={() => setOpenId((id) => (id === s.id ? null : s.id))} onPay={setPayingVoucher} />
                  ))}
                </tbody>
              </table>
            </div>
          </Refreshing>
        )}
      </div>

      {!q.error && !q.loading && !data?.costHidden && rows.length > 0 && (
        <TablePager page={paged.page} pageCount={paged.pageCount} pageSize={pageSize} total={rows.length} unit="nhà cung cấp" onPage={setPage} onPageSize={setPageSize} />
      )}

      <SupplierPaymentDialog voucherId={payingVoucher} onOpenChange={(open) => !open && setPayingVoucher(null)} />
      <SupplierOpeningDebtDialog
        open={openingOpen}
        debtById={debtById}
        onDone={(supplierId) => {
          // Mở sẵn nhà vừa ghi và bỏ từ khóa đang lọc để khoản mới nằm ngay trước mắt.
          setSearchInput("");
          setOpenId(supplierId);
        }}
        onClose={() => setOpeningOpen(false)}
      />
    </div>
  );
}

function SupplierRows({
  supplier,
  open,
  onToggle,
  onPay,
}: {
  supplier: SupplierRow;
  open: boolean;
  onToggle: () => void;
  onPay: (voucherId: string) => void;
}) {
  const params = { supplierId: supplier.id, debt: true, pageSize: VOUCHER_PAGE };
  const vouchers = useApiQuery({ queryKey: qk.stockVouchers(params), queryFn: () => fetchStockVouchers(params), enabled: open });
  const sub = [supplier.phone, supplier.note].filter(Boolean).join(" · ");
  return (
    <>
      <tr className={cn("cursor-pointer border-t align-middle hover:bg-muted/40", open && "bg-muted/40")} onClick={onToggle} aria-expanded={open}>
        <td className="px-3 py-2.5">
          <span className="flex min-w-0 items-center gap-2">
            {open ? <ChevronDown className="size-4 shrink-0 text-muted-foreground" /> : <ChevronRight className="size-4 shrink-0 text-muted-foreground" />}
            <span className="min-w-0">
              <span className="block truncate font-medium text-slate-900" title={supplier.name}>
                {supplier.name}
              </span>
              {sub && (
                <span className={cn(TEXT_SUB, "block truncate")} title={sub}>
                  {sub}
                </span>
              )}
            </span>
          </span>
        </td>
        <td className="px-2 py-2.5 text-right tabular-nums">{formatNumber(supplier.debtVoucherCount ?? 0)}</td>
        <td className="px-3 py-2.5 text-right font-semibold tabular-nums text-amber-700">
          <Money value={supplier.debt ?? 0} />
        </td>
      </tr>
      {open && (
        <tr className="border-t bg-muted/20">
          <td colSpan={3} className="px-3 py-2 pl-9">
            {vouchers.error ? (
              <p className="py-2 text-sm text-amber-700">{vouchers.error}</p>
            ) : vouchers.loading || !vouchers.data ? (
              <p className="py-2 text-sm text-muted-foreground">Đang tải phiếu…</p>
            ) : vouchers.data.items.length === 0 ? (
              <p className="py-2 text-sm text-muted-foreground">Không còn khoản nào nợ.</p>
            ) : (
              <ul className="divide-y">
                {vouchers.data.items.map((v) => {
                  const opening = v.kind === "OPENING_DEBT";
                  // Ghi chú của khoản nợ đầu kỳ nằm ở "lý do"; không gõ thì máy chủ ghi sẵn "Nợ đầu kỳ" — không lặp lại.
                  const openingNote = opening && v.reason !== "Nợ đầu kỳ" ? v.reason : "";
                  return (
                    <li key={v.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2 text-sm">
                      <span className="w-40 shrink-0 font-mono text-xs text-slate-900">{v.code}</span>
                      <span className={cn(TEXT_SUB, "w-32 shrink-0 tabular-nums")}>
                        {opening ? new Date(v.createdAt).toLocaleDateString("vi-VN", { day: "2-digit", month: "2-digit", year: "numeric" }) : formatDateTime(v.createdAt)}
                      </span>
                      <span className="min-w-0 flex-1 truncate tabular-nums text-slate-700" title={openingNote || undefined}>
                        {opening ? (
                          <>
                            <span className="mr-2 inline-flex rounded-full border border-slate-300 bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">Nợ đầu kỳ</span>
                            <Money value={v.totalCost ?? 0} /> · đã trả <Money value={v.paidAmount ?? 0} />
                            {openingNote && <span className={cn(TEXT_SUB, "ml-2")}>· {openingNote}</span>}
                          </>
                        ) : (
                          <>
                            Giá trị nhập <Money value={v.totalCost ?? 0} /> · đã trả <Money value={v.paidAmount ?? 0} />
                          </>
                        )}
                      </span>
                      <span className="shrink-0 font-medium tabular-nums text-amber-700">
                        Còn nợ <Money value={v.debt ?? 0} />
                      </span>
                      <Button variant="outline" size="sm" onClick={() => onPay(v.id)}>
                        Trả tiền
                      </Button>
                    </li>
                  );
                })}
              </ul>
            )}
            {vouchers.data && vouchers.data.total > vouchers.data.items.length && (
              <p className={cn(TEXT_SUB, "py-1.5")}>
                Đang hiện {formatNumber(vouchers.data.items.length)} / {formatNumber(vouchers.data.total)} khoản còn nợ — xem đủ ở Tổng kho › Phiếu kho, lọc theo nhà
                cung cấp này.
              </p>
            )}
          </td>
        </tr>
      )}
    </>
  );
}
