"use client";

import * as React from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Search, X } from "lucide-react";

import { DebtCollectDialog, type DebtCollectTarget } from "@/components/finance/debts/debt-collect-dialog";
import { DebtCustomerFormDialog } from "@/components/finance/debts/debt-dialogs";
import { Refreshing } from "@/components/shared/refreshing";
import { TablePager, useStoredPageSize } from "@/components/shared/table-pager";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Money } from "@/components/ui/money";
import { apiErrorMessage, collectDebt, fetchDebtCustomers } from "@/lib/api";
import { formatDateTime, formatNumber } from "@/lib/format";
import { qk } from "@/lib/query-keys";
import { TEXT_SUB } from "@/lib/typography";
import { cn } from "@/lib/utils";

type Filter = "owing" | "all";

/**
 * TAB "KHÁCH HÀNG" của màn Công nợ (lát 2, docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 24). Mặc định chỉ khách ĐANG NỢ,
 * nợ nhiều nhất đứng đầu (máy chủ sắp) — đúng thứ chủ shop mở màn này để xem. Hai số đầu màn: bao nhiêu khách đang
 * nợ, tổng phải thu. Bấm một dòng → sổ nợ của khách; nút "Thu nợ" ngay trên dòng cho việc làm nhiều nhất.
 * Phân trang 20 / 50 / 100 khách mỗi trang (máy chủ đếm + cắt trang), nhớ lựa chọn theo trình duyệt.
 */
const PAGE_SIZE_KEY = "hubsell_debt_customers_page_size";

export function CustomerDebtsTab({ onOpen }: { onOpen: (customerId: string) => void }) {
  const queryClient = useQueryClient();
  const [filter, setFilter] = React.useState<Filter>("owing");
  const [searchInput, setSearchInput] = React.useState("");
  const [search, setSearch] = React.useState("");
  React.useEffect(() => {
    const t = window.setTimeout(() => setSearch(searchInput.trim()), 300);
    return () => window.clearTimeout(t);
  }, [searchInput]);

  const [pageSize, setPageSize] = useStoredPageSize(PAGE_SIZE_KEY);
  const [page, setPage] = React.useState(1);
  // Đổi bộ lọc / từ khóa / số dòng mỗi trang → về trang 1 (đặt lại ngay trong lượt vẽ, không qua effect).
  const scopeKey = `${filter}|${search}|${pageSize}`;
  const [lastScope, setLastScope] = React.useState(scopeKey);
  if (lastScope !== scopeKey) {
    setLastScope(scopeKey);
    setPage(1);
  }

  const query = useQuery({
    queryKey: qk.debtCustomers(filter, search, page, pageSize),
    queryFn: ({ signal }) => fetchDebtCustomers({ q: search, filter, page, pageSize }, signal),
    staleTime: 10_000,
    placeholderData: keepPreviousData,
  });
  const data = query.data;
  const rows = data?.customers ?? [];
  const totals = data?.totals ?? null;

  const [collecting, setCollecting] = React.useState<DebtCollectTarget | null>(null);
  const [adding, setAdding] = React.useState(false);

  const refresh = React.useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ["debts"] });
    void queryClient.invalidateQueries({ queryKey: ["pos", "customer"] });
    void queryClient.invalidateQueries({ queryKey: qk.posCustomersAll() });
  }, [queryClient]);

  const chips: { key: Filter; label: string; count: number | null }[] = [
    { key: "owing", label: "Đang nợ", count: totals ? totals.owingCount : null },
    { key: "all", label: "Tất cả khách", count: totals ? totals.customerCount : null },
  ];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-wrap items-baseline gap-x-8 gap-y-1">
          <p className="text-sm text-slate-700">
            Tổng phải thu{" "}
            <span className="ml-1 text-2xl font-bold tabular-nums text-slate-900" data-testid="debt-total">
              {totals ? <Money value={totals.totalDebt} /> : "…"}
            </span>
          </p>
          <p className="text-sm text-slate-700">
            Khách đang nợ <span className="ml-1 text-lg font-semibold tabular-nums text-slate-900">{totals ? formatNumber(totals.owingCount) : "…"}</span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              className="h-8 w-64 pl-8 pr-8 text-sm"
              placeholder="Tìm tên hoặc số điện thoại…"
              aria-label="Tìm khách"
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
          <Button onClick={() => setAdding(true)}>
            <Plus className="size-4" />
            Thêm khách
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {chips.map((c) => (
          <button
            key={c.key}
            type="button"
            aria-pressed={filter === c.key}
            onClick={() => setFilter(c.key)}
            className={cn(
              "rounded-full border px-3 py-1 text-xs font-medium tabular-nums transition-colors",
              filter === c.key ? "border-primary bg-primary text-primary-foreground" : "bg-card text-slate-700 hover:bg-muted"
            )}
          >
            {c.label}
            {c.count !== null && ` · ${formatNumber(c.count)}`}
          </button>
        ))}
      </div>

      <div className="overflow-hidden rounded-lg border bg-card">
        {query.error && rows.length === 0 ? (
          <p className="py-8 text-center text-sm text-amber-700">{apiErrorMessage(query.error, "Chưa tải được danh sách khách.")}</p>
        ) : query.isPending ? (
          <p className="py-8 text-center text-sm text-muted-foreground">Đang tải…</p>
        ) : rows.length === 0 ? (
          <div className="space-y-1 py-8 text-center text-sm text-muted-foreground">
            <p>{search ? `Không có khách nào khớp “${search}”.` : filter === "owing" ? "Không có khách nào đang nợ." : "Chưa có khách hàng nào."}</p>
            {!search && (
              <p className={TEXT_SUB}>
                Khách được thêm khi thu ngân chọn khách ở màn Bán tại quầy (F4), hoặc bấm “Thêm khách” ở đây để ghi nợ cũ từ sổ giấy.
              </p>
            )}
          </div>
        ) : (
          <Refreshing active={query.isPlaceholderData}>
            <div className="max-h-[calc(100dvh-12rem)] overflow-auto">
              <table className="w-full min-w-[760px] table-fixed text-sm" data-testid="debt-customers-table">
                <thead className="sticky top-0 z-10 bg-card">
                  <tr className={cn(TEXT_SUB, "border-b text-left")}>
                    <th className="px-3 py-2.5 font-medium">Khách hàng</th>
                    <th className="w-40 px-2 py-2.5 text-right font-medium" title="Số khách còn nợ lúc này. Lọc “Đang nợ” xếp nợ nhiều nhất lên đầu">
                      Đang nợ
                    </th>
                    <th className="w-44 px-2 py-2.5 font-medium">Giao dịch gần nhất</th>
                    <th className="w-28 px-3 py-2.5" />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((c) => (
                    <tr
                      key={c.id}
                      className="cursor-pointer border-t align-middle hover:bg-muted/40"
                      onClick={() => onOpen(c.id)}
                      title="Xem sổ nợ của khách này"
                    >
                      <td className="px-3 py-2.5">
                        <span className="block truncate font-medium text-slate-900" title={c.name}>
                          {c.name}
                        </span>
                        <span className={cn(TEXT_SUB, "block truncate tabular-nums")} title={[c.phone, c.note].filter(Boolean).join(" · ") || undefined}>
                          {[c.phone ?? "Chưa có số điện thoại", c.note].filter(Boolean).join(" · ")}
                        </span>
                      </td>
                      <td className="px-2 py-2.5 text-right tabular-nums">
                        {c.debtBalance > 0 ? (
                          <span className="font-semibold text-red-500">
                            <Money value={c.debtBalance} />
                          </span>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </td>
                      <td className="px-2 py-2.5 text-xs tabular-nums text-muted-foreground">{c.lastActivityAt ? formatDateTime(c.lastActivityAt) : "—"}</td>
                      <td className="px-3 py-2.5 text-right">
                        {c.debtBalance > 0 && (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={(e) => {
                              e.stopPropagation();
                              setCollecting({ id: c.id, name: c.name, phone: c.phone, debtBalance: c.debtBalance });
                            }}
                          >
                            Thu nợ
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Refreshing>
        )}
      </div>

      {data && rows.length > 0 && (
        // Trang hiện theo số MÁY CHỦ trả: trang xin vượt quá trang cuối (vừa thu hết nợ của khách ở trang cuối) được
        // kéo về trang cuối, nút Trước / Sau tính từ đó.
        <TablePager
          page={data.page}
          pageCount={data.pageCount}
          pageSize={pageSize}
          total={data.total}
          totalCapped={data.totalCapped}
          unit="khách"
          busy={query.isFetching}
          onPage={setPage}
          onPageSize={setPageSize}
        />
      )}

      <DebtCollectDialog target={collecting} bank={null} collect={collectDebt} onDone={refresh} onClose={() => setCollecting(null)} />
      <DebtCustomerFormDialog
        open={adding}
        customer={null}
        onSaved={(c) => {
          refresh();
          onOpen(c.id);
        }}
        onClose={() => setAdding(false)}
      />
    </div>
  );
}
