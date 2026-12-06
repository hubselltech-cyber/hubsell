"use client";

import { useState } from "react";
import { ChevronLeft, ChevronRight, HandCoins, Pencil, Printer, Search, X } from "lucide-react";

import { SupplierPaymentDialog, VoucherPayStatus } from "@/components/products/suppliers/supplier-payment-dialog";
import { VoucherEditDialog } from "@/components/products/suppliers/voucher-edit-dialog";
import { DateRangePicker } from "@/components/shared/date-range-picker";
import { Refreshing } from "@/components/shared/refreshing";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Money } from "@/components/ui/money";
import { NativeSelect } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { fetchStockVouchers, getStoredUser, stockVoucherPrintUrl, type StockVoucherType } from "@/lib/api";
import type { DateRange } from "@/lib/date-range";
import { formatDateTime, formatNumber } from "@/lib/format";
import { canSeeFinancials } from "@/lib/permissions";
import { qk } from "@/lib/query-keys";
import { TEXT_SUB } from "@/lib/typography";
import { useApiQuery } from "@/lib/use-api-query";
import { cn } from "@/lib/utils";

/**
 * TAB "PHIẾU KHO" của Tổng kho (05/11/2026, docs/QUAN-LY-KHO-TAI-CAU-TRUC.md mục 4): mỗi lần ghi
 * Phiếu nhiều mã là một chứng từ có số (PN-/PX-yyMMdd-XXXX), tra lại và in lại được. Khác tab
 * Nhật ký kho (từng bút toán): đây là cấp PHIẾU — kế toán hỏi "phiếu số mấy, ai lập, bao nhiêu
 * tiền" thì vào đây. In = mở bản A4 ở tab mới (in trong trình duyệt, không PDF backend).
 *
 * 05/11 (mục 5): thêm cột Nhà cung cấp (phiếu nhập), lọc theo một nhà cung cấp khi đi từ tab Nhà cung
 * cấp sang (`supplierFilter`), và nút sửa nhà cung cấp / giá nhập trên phiếu nhập cho người thấy tài chính.
 * 08/11 (mục 8, công nợ NCC bản hẹp): cột Thanh toán (Đã trả đủ / Còn nợ X / Chưa ghi), chip lọc "Còn nợ NCC"
 * có số đếm, nút Ghi trả tiền mở hộp thanh toán từng phiếu. Chỉ người thấy tài chính.
 * 06/12 (công nợ mục 43): khoản NỢ ĐẦU KỲ nhà cung cấp (kind OPENING_DEBT, số DK-…) nằm chung danh sách để chip
 * "Còn nợ NCC" đếm bao nhiêu thì bảng hiện bấy nhiêu — nhãn loại riêng, không có số mã / số lượng, không sửa, không
 * in; bấm dòng mở hộp trả tiền. Máy chủ chỉ trả các khoản này cho người thấy tài chính.
 */

type TypeFilter = "" | StockVoucherType;
const TYPE_CHIPS: { key: TypeFilter; label: string }[] = [
  { key: "", label: "Tất cả" },
  { key: "IMPORT", label: "Phiếu nhập" },
  { key: "EXPORT", label: "Phiếu xuất" },
];
const TYPE_META: Record<StockVoucherType, { label: string; className: string }> = {
  IMPORT: { label: "Nhập kho", className: "border-emerald-200 bg-emerald-50 text-emerald-700" },
  EXPORT: { label: "Xuất kho", className: "border-rose-200 bg-rose-50 text-rose-700" },
};
const OPENING_DEBT_META = { label: "Nợ đầu kỳ", className: "border-slate-300 bg-slate-100 text-slate-700" };
const PAGE_SIZES = [20, 50, 100];

function dayStartIso(d: Date) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x.toISOString();
}
function dayEndIso(d: Date) {
  const x = new Date(d);
  x.setHours(23, 59, 59, 999);
  return x.toISOString();
}

export function openVoucherPrint(id: string) {
  window.open(stockVoucherPrintUrl(id), "_blank", "noopener");
}

export function StockVoucherTable({
  showLocation = false,
  supplierFilter = null,
  onClearSupplierFilter,
}: {
  showLocation?: boolean;
  /** Đang xem phiếu của MỘT nhà cung cấp (bấm từ tab Nhà cung cấp). Đổi nhà → cha đổi `key` để về trang 1. */
  supplierFilter?: { id: string; name: string } | null;
  onClearSupplierFilter?: () => void;
}) {
  const seesCost = canSeeFinancials(getStoredUser());
  const [editId, setEditId] = useState<string | null>(null);
  const [payId, setPayId] = useState<string | null>(null);
  const [onlyDebt, setOnlyDebt] = useState(false);
  const [range, setRange] = useState<DateRange | null>(null);
  const [type, setType] = useState<TypeFilter>("");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);

  const params = {
    type: type || undefined,
    q: search || undefined,
    from: range ? dayStartIso(range.from) : undefined,
    to: range ? dayEndIso(range.to) : undefined,
    page,
    pageSize,
    supplierId: supplierFilter?.id,
    debt: seesCost && onlyDebt ? true : undefined,
  };
  const vq = useApiQuery({ queryKey: qk.stockVouchers(params), queryFn: () => fetchStockVouchers(params) });
  const rows = vq.data?.items ?? [];
  const pageCount = vq.data?.pageCount ?? 0;
  const loading = vq.refreshing;
  const debtSummary = vq.data?.debtSummary ?? null;
  const filtersActive = Boolean(range || type || search || supplierFilter || onlyDebt);

  function submitSearch(e: React.FormEvent) {
    e.preventDefault();
    setPage(1);
    setSearch(searchInput.trim());
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {TYPE_CHIPS.map((c) => (
            <button
              key={c.key || "all"}
              type="button"
              aria-pressed={type === c.key}
              onClick={() => {
                setType(c.key);
                setPage(1);
              }}
              className={cn(
                "rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                type === c.key ? "border-primary bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:bg-muted hover:text-foreground"
              )}
            >
              {c.label}
            </button>
          ))}
          {seesCost && (debtSummary?.voucherCount || onlyDebt) ? (
            <button
              type="button"
              aria-pressed={onlyDebt}
              title="Chỉ phiếu nhập còn nợ nhà cung cấp"
              onClick={() => {
                setOnlyDebt((v) => !v);
                setPage(1);
              }}
              className={cn(
                "rounded-full border px-3 py-1 text-xs font-medium tabular-nums transition-colors",
                onlyDebt ? "border-amber-600 bg-amber-600 text-white" : "border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100"
              )}
            >
              Còn nợ NCC · {formatNumber(debtSummary?.voucherCount ?? 0)}
            </button>
          ) : null}
          {supplierFilter && (
            <span className="inline-flex max-w-xs items-center gap-1 rounded-full border border-primary/40 bg-primary/5 py-1 pl-3 pr-1.5 text-xs font-medium">
              <span className="truncate" title={supplierFilter.name}>
                Nhà cung cấp: {supplierFilter.name}
              </span>
              <button
                type="button"
                aria-label="Bỏ lọc nhà cung cấp"
                className="rounded-full p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                onClick={onClearSupplierFilter}
              >
                <X className="size-3.5" />
              </button>
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <form onSubmit={submitSearch} className="relative">
            <Search className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input className="h-8 w-64 pl-8 text-sm" placeholder="Tìm số phiếu, lý do, nhà cung cấp…" value={searchInput} onChange={(e) => setSearchInput(e.target.value)} />
          </form>
          <DateRangePicker
            allowAll
            value={range}
            onChange={(r) => {
              setRange(r);
              setPage(1);
            }}
            disabled={loading}
          />
        </div>
      </div>

      <div className="overflow-hidden rounded-lg border bg-card">
        {vq.error ? (
          <p className="py-8 text-center text-sm text-amber-700">{vq.error}</p>
        ) : vq.loading ? (
          <p className="py-8 text-center text-sm text-muted-foreground">Đang tải phiếu kho…</p>
        ) : rows.length === 0 ? (
          <div className="space-y-1 py-8 text-center text-sm text-muted-foreground">
            <p>{filtersActive ? "Không có phiếu nào khớp bộ lọc." : "Chưa có phiếu kho nào."}</p>
            {!filtersActive && (
              <p className={TEXT_SUB}>
                Lập ở Nhập – Xuất – Kiểm kê › Phiếu nhiều mã. Mỗi lần ghi là một số phiếu, in được ngay và in lại ở đây. Nhập / xuất nhanh
                từng SKU trên bảng không lập phiếu.
              </p>
            )}
          </div>
        ) : (
          <Refreshing active={loading}>
            <div className="max-h-[calc(100dvh-16rem)] overflow-auto">
              <Table>
                <TableHeader className="sticky top-0 z-10 bg-card">
                  <TableRow>
                    <TableHead className="w-40">Số phiếu</TableHead>
                    <TableHead className="w-36">Thời gian</TableHead>
                    <TableHead className="w-28">Loại</TableHead>
                    <TableHead>Lý do</TableHead>
                    <TableHead className="w-40">Nhà cung cấp</TableHead>
                    {showLocation && <TableHead className="w-32">Vị trí</TableHead>}
                    <TableHead className="w-20 text-right">Số mã</TableHead>
                    <TableHead className="w-24 text-right">Số lượng</TableHead>
                    {seesCost && (
                      <TableHead className="w-32 text-right" title="Σ số lượng × đơn giá. Phiếu nhập: đơn giá = giá nhập ghi trên dòng; dòng chưa ghi lấy giá vốn mặc định lúc lập">
                        Giá trị
                      </TableHead>
                    )}
                    {seesCost && (
                      <TableHead className="w-36" title="Công nợ nhà cung cấp theo phiếu nhập: đã trả đủ, còn nợ bao nhiêu, hay chưa ghi">
                        Thanh toán
                      </TableHead>
                    )}
                    <TableHead className="w-36">Người lập</TableHead>
                    <TableHead className={seesCost ? "w-32" : "w-24"} />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((r) => {
                    const opening = r.kind === "OPENING_DEBT";
                    const meta = opening ? OPENING_DEBT_META : TYPE_META[r.type];
                    return (
                      <TableRow key={r.id} className="cursor-pointer" onClick={() => (opening ? setPayId(r.id) : openVoucherPrint(r.id))}>
                        <TableCell className="font-mono text-xs font-medium text-foreground">{r.code}</TableCell>
                        <TableCell className="text-xs text-muted-foreground tabular-nums">{formatDateTime(r.createdAt)}</TableCell>
                        <TableCell>
                          <span className={cn("inline-flex rounded-full border px-2 py-0.5 text-xs font-medium", meta.className)}>{meta.label}</span>
                        </TableCell>
                        <TableCell className="max-w-[28rem] truncate text-sm" title={r.reason}>
                          {r.reason}
                        </TableCell>
                        <TableCell className="max-w-40 truncate text-sm" title={r.supplierName ?? undefined}>
                          {r.supplierName ?? <span className="text-muted-foreground">—</span>}
                        </TableCell>
                        {showLocation && <TableCell className="text-sm text-muted-foreground">{r.locationName ?? "—"}</TableCell>}
                        <TableCell className="text-right tabular-nums">{opening ? <span className="text-muted-foreground">—</span> : formatNumber(r.lineCount)}</TableCell>
                        <TableCell className="text-right font-medium tabular-nums">
                          {opening ? <span className="font-normal text-muted-foreground">—</span> : formatNumber(r.totalQuantity)}
                        </TableCell>
                        {seesCost && (
                          <TableCell className="text-right tabular-nums">{r.totalCost != null ? <Money value={r.totalCost} /> : "—"}</TableCell>
                        )}
                        {seesCost && (
                          <TableCell>
                            <VoucherPayStatus type={r.type} supplierId={r.supplierId} paidAmount={r.paidAmount} debt={r.debt} />
                          </TableCell>
                        )}
                        <TableCell className="text-sm text-muted-foreground">{r.createdByName ?? "—"}</TableCell>
                        <TableCell className="whitespace-nowrap text-right">
                          {seesCost && r.type === "IMPORT" && r.supplierId && (
                            <Button
                              variant="ghost"
                              size="sm"
                              className={cn("h-8 w-8 p-0", r.debt != null && r.debt > 0 && "text-amber-700 hover:text-amber-800")}
                              title={`Ghi trả tiền nhà cung cấp cho ${r.code}`}
                              aria-label={`Ghi trả tiền nhà cung cấp cho ${opening ? "khoản nợ đầu kỳ" : "phiếu"} ${r.code}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                setPayId(r.id);
                              }}
                            >
                              <HandCoins className="size-4" />
                            </Button>
                          )}
                          {seesCost && r.type === "IMPORT" && !opening && (
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-8 w-8 p-0"
                              title={`Sửa nhà cung cấp / giá nhập của ${r.code}`}
                              aria-label={`Sửa nhà cung cấp và giá nhập của phiếu ${r.code}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                setEditId(r.id);
                              }}
                            >
                              <Pencil className="size-4" />
                            </Button>
                          )}
                          {!opening && (
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-8 w-8 p-0"
                              title={`In phiếu ${r.code}`}
                              aria-label={`In phiếu ${r.code}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                openVoucherPrint(r.id);
                              }}
                            >
                              <Printer className="size-4" />
                            </Button>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          </Refreshing>
        )}
      </div>

      {rows.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <NativeSelect
              className="w-20"
              aria-label="Số dòng mỗi trang"
              value={String(pageSize)}
              onChange={(e) => {
                setPageSize(Number(e.target.value));
                setPage(1);
              }}
            >
              {PAGE_SIZES.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </NativeSelect>
            <span className="text-sm text-muted-foreground">
              phiếu/trang · {formatNumber(vq.data?.total ?? 0)} phiếu · trang {page}/{Math.max(1, pageCount)}
            </span>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" disabled={page <= 1 || loading} onClick={() => setPage((p) => p - 1)}>
              <ChevronLeft className="size-4" />
              Trang trước
            </Button>
            <Button variant="outline" size="sm" disabled={page >= pageCount || loading} onClick={() => setPage((p) => p + 1)}>
              Trang sau
              <ChevronRight className="size-4" />
            </Button>
          </div>
        </div>
      )}

      <VoucherEditDialog
        voucherId={editId}
        onOpenChange={(o) => {
          if (!o) setEditId(null);
        }}
      />
      <SupplierPaymentDialog
        voucherId={payId}
        onOpenChange={(o) => {
          if (!o) setPayId(null);
        }}
      />
    </div>
  );
}
