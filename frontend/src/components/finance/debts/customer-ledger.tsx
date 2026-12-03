"use client";

import * as React from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Pencil, Undo2 } from "lucide-react";

import { DebtCollectDialog } from "@/components/finance/debts/debt-collect-dialog";
import { DebtCustomerFormDialog, DebtDocDialog, DebtVoidDialog, type DebtDocMode } from "@/components/finance/debts/debt-dialogs";
import { Refreshing } from "@/components/shared/refreshing";
import { TablePager, useStoredPageSize } from "@/components/shared/table-pager";
import { Button } from "@/components/ui/button";
import { Money } from "@/components/ui/money";
import { apiErrorMessage, collectDebt, fetchDebtEntries, type DebtCustomer, type DebtEntry } from "@/lib/api";
import { formatDateTime } from "@/lib/format";
import { qk } from "@/lib/query-keys";
import { TEXT_SUB } from "@/lib/typography";
import { cn } from "@/lib/utils";

const METHOD_LABEL = { CASH: "tiền mặt", TRANSFER: "chuyển khoản" } as const;

/** Tên loại dòng sổ nợ, viết cho chủ shop đọc. */
function kindLabel(e: DebtEntry): string {
  switch (e.kind) {
    case "SALE":
      return "Bán nợ";
    case "OPENING":
      return "Nợ đầu kỳ";
    case "ADJUST":
      return e.amount >= 0 ? "Điều chỉnh tăng" : "Điều chỉnh giảm";
    case "PAYMENT":
      return e.method ? `Thu nợ (${METHOD_LABEL[e.method]})` : "Thu nợ";
    case "SALE_CANCEL":
      return "Hủy hóa đơn";
    case "SALE_RETURN":
      return "Khách trả hàng";
    case "PAYMENT_VOID":
      return "Hủy lần thu";
  }
}

/**
 * SỔ NỢ CỦA MỘT KHÁCH (lát 2, docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 24) — mới nhất trước. Mỗi dòng: ngày · loại
 * · chứng từ / ghi chú · tăng · giảm · số dư sau dòng đó. Chứng từ tăng nợ (bán nợ, đầu kỳ, điều chỉnh tăng) hiện
 * thêm "còn nợ" của riêng nó: tiền thu tự trừ vào chứng từ CŨ NHẤT trước.
 * Sổ chỉ ghi thêm: sai thì Điều chỉnh / Hủy lần thu, không sửa dòng cũ.
 * Phân trang 20 / 50 / 100 dòng mỗi trang; ghi thêm một dòng (thu nợ, điều chỉnh…) thì về trang 1 để thấy dòng mới.
 */
const PAGE_SIZE_KEY = "hubsell_debt_ledger_page_size";

export function CustomerLedger({ customerId, onBack }: { customerId: string; onBack: () => void }) {
  const queryClient = useQueryClient();
  const [pageSize, setPageSize] = useStoredPageSize(PAGE_SIZE_KEY);
  const [page, setPage] = React.useState(1);
  const changePageSize = React.useCallback(
    (n: number) => {
      setPageSize(n);
      setPage(1);
    },
    [setPageSize]
  );
  const query = useQuery({
    queryKey: qk.debtEntriesPage(customerId, page, pageSize),
    queryFn: ({ signal }) => fetchDebtEntries(customerId, { page, pageSize }, signal),
    staleTime: 5_000,
    placeholderData: keepPreviousData,
  });
  const data = query.data;
  const customer: DebtCustomer | undefined = data?.customer;
  const entries = data?.entries ?? [];

  const [collecting, setCollecting] = React.useState(false);
  const [docMode, setDocMode] = React.useState<DebtDocMode | null>(null);
  const [editing, setEditing] = React.useState(false);
  const [voiding, setVoiding] = React.useState<DebtEntry | null>(null);

  const refresh = React.useCallback(
    () => {
      // Dòng vừa ghi là dòng mới nhất → về trang 1 để thấy nó.
      setPage(1);
      void queryClient.invalidateQueries({ queryKey: qk.debtEntries(customerId) });
      void queryClient.invalidateQueries({ queryKey: qk.debtCustomersAll() });
      // Màn bán đang mở ở tab khác đọc lại số nợ của khách này.
      void queryClient.invalidateQueries({ queryKey: qk.posCustomer(customerId) });
      void queryClient.invalidateQueries({ queryKey: qk.posCustomersAll() });
    },
    [queryClient, customerId]
  );

  if (!customer) {
    return (
      <div className="space-y-3">
        <Button variant="outline" onClick={onBack}>
          <ArrowLeft className="size-4" />
          Tất cả khách
        </Button>
        <p className="py-8 text-center text-sm text-muted-foreground" role="status">
          {query.error ? apiErrorMessage(query.error, "Chưa mở được sổ nợ của khách này.") : "Đang mở sổ nợ…"}
        </p>
      </div>
    );
  }

  const owing = customer.debtBalance > 0;

  return (
    <div className="space-y-3" data-testid="debt-ledger">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <Button variant="outline" onClick={onBack} className="shrink-0">
            <ArrowLeft className="size-4" />
            Tất cả khách
          </Button>
          <div className="min-w-0">
            <p className="flex min-w-0 items-center gap-1.5">
              <span className="truncate text-base font-semibold text-slate-900" title={customer.name}>
                {customer.name}
              </span>
              <button
                type="button"
                onClick={() => setEditing(true)}
                aria-label="Sửa thông tin khách"
                title="Sửa tên, số điện thoại, ghi chú"
                className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <Pencil className="size-3.5" />
              </button>
            </p>
            <p className={cn(TEXT_SUB, "truncate")} title={[customer.phone, customer.note].filter(Boolean).join(" · ")}>
              {[customer.phone ?? "Chưa có số điện thoại", customer.note].filter(Boolean).join(" · ")}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="mr-2 text-sm text-slate-700">
            Đang nợ{" "}
            <span className={cn("text-xl font-bold tabular-nums", owing ? "text-red-500" : "text-slate-500")} data-testid="debt-balance">
              <Money value={customer.debtBalance} />
            </span>
          </span>
          <Button variant="outline" onClick={() => setDocMode("OPENING")} title="Số khách đã nợ từ trước khi dùng Hubsell">
            Ghi nợ đầu kỳ
          </Button>
          <Button variant="outline" onClick={() => setDocMode("ADJUST")} title="Sửa một số ghi nhầm — bắt buộc lý do">
            Điều chỉnh
          </Button>
          <Button onClick={() => setCollecting(true)} disabled={!owing}>
            Thu nợ
          </Button>
        </div>
      </div>

      <div className="overflow-hidden rounded-lg border bg-card">
        {entries.length === 0 ? (
          <div className="space-y-1 py-8 text-center text-sm text-muted-foreground">
            <p>Khách này chưa có dòng nợ nào.</p>
            <p className={TEXT_SUB}>Bán hàng trả thiếu ở màn Bán tại quầy sẽ tự ghi vào đây; nợ cũ từ sổ giấy thì bấm “Ghi nợ đầu kỳ”.</p>
          </div>
        ) : (
          <Refreshing active={query.isPlaceholderData}>
            <div className="max-h-[calc(100dvh-12rem)] overflow-auto">
              <table className="w-full min-w-[920px] table-fixed text-sm">
                <thead className="sticky top-0 z-10 bg-card">
                  <tr className={cn(TEXT_SUB, "border-b text-left")}>
                    <th className="w-36 px-3 py-2.5 font-medium">Ngày</th>
                    <th className="w-44 px-2 py-2.5 font-medium">Loại</th>
                    <th className="px-2 py-2.5 font-medium">Chứng từ · ghi chú</th>
                    <th className="w-32 px-2 py-2.5 text-right font-medium">Tăng nợ</th>
                    <th className="w-32 px-2 py-2.5 text-right font-medium">Giảm nợ</th>
                    <th className="w-32 px-2 py-2.5 text-right font-medium" title="Số nợ của khách ngay sau dòng này">
                      Số dư nợ
                    </th>
                    <th className="w-12 px-2 py-2.5" />
                  </tr>
                </thead>
                <tbody>
                  {entries.map((e) => {
                    const voided = e.voidedAt !== null;
                    // Ghi chú máy tự ghi chỉ nhắc lại loại dòng + mã đã đứng ngay trước ("Bán nợ — hóa đơn HD-…", "Hủy hóa đơn
                    // HD-…") → bỏ cho gọn. Ghi chú có thêm tin (vd "… — trả lại khách 100.000 đ đã thu nợ") thì GIỮ nguyên.
                    const note = e.saleCode && (e.note === `Bán nợ — hóa đơn ${e.saleCode}` || e.note === `Hủy hóa đơn ${e.saleCode}`) ? null : e.note;
                    const detail = [e.saleCode, note].filter(Boolean).join(" · ");
                    return (
                      <tr key={e.id} className={cn("border-t align-top", voided && "text-slate-500")}>
                        <td className="px-3 py-2.5 text-xs tabular-nums text-slate-700">{formatDateTime(e.occurredAt)}</td>
                        <td className="px-2 py-2.5">
                          <span className={cn(voided && "line-through")}>{kindLabel(e)}</span>
                          {voided && <span className="ml-1.5 rounded-full bg-muted px-1.5 py-px text-xs text-slate-500">đã hủy</span>}
                          {e.amount > 0 && e.remaining > 0 && e.remaining !== e.amount && (
                            <span className={cn(TEXT_SUB, "block tabular-nums")}>
                              còn nợ <Money value={e.remaining} />
                            </span>
                          )}
                          {e.amount > 0 && e.remaining === 0 && (
                            <span className={cn(TEXT_SUB, "block")}>
                              {/* Hóa đơn bán nợ đã HỦY: còn nợ về 0 do xóa nợ, không phải khách trả — máy chủ gắn cờ theo từng dòng. */}
                              {e.kind === "SALE" && e.saleCancelled ? "hóa đơn đã hủy" : "đã trả hết"}
                            </span>
                          )}
                        </td>
                        <td className="px-2 py-2.5">
                          <span className="block truncate" title={detail || undefined}>
                            {e.saleCode && <span className="font-mono text-xs text-slate-900">{e.saleCode}</span>}
                            {e.saleCode && note ? " · " : ""}
                            {note}
                            {!detail && <span className="text-muted-foreground">—</span>}
                          </span>
                          {e.createdByName && <span className={cn(TEXT_SUB, "block truncate")}>Người ghi: {e.createdByName}</span>}
                        </td>
                        <td className="px-2 py-2.5 text-right tabular-nums">
                          {e.amount > 0 ? <Money value={e.amount} /> : <span className="text-muted-foreground">—</span>}
                        </td>
                        <td className={cn("px-2 py-2.5 text-right tabular-nums", e.amount < 0 && !voided && "text-emerald-600", voided && "line-through")}>
                          {e.amount < 0 ? <Money value={-e.amount} /> : <span className="text-muted-foreground">—</span>}
                        </td>
                        <td className="px-2 py-2.5 text-right font-medium tabular-nums text-slate-900">
                          <Money value={e.balanceAfter} />
                        </td>
                        <td className="px-2 py-2 text-right">
                          {e.kind === "PAYMENT" && !voided && (
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              onClick={() => setVoiding(e)}
                              aria-label="Hủy lần thu này"
                              title="Hủy lần thu này (ghi nhầm)"
                            >
                              <Undo2 className="size-4" />
                            </Button>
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

      {data && entries.length > 0 && (
        <TablePager
          page={data.page}
          pageCount={data.pageCount}
          pageSize={pageSize}
          total={data.total}
          totalCapped={data.totalCapped}
          unit="dòng"
          busy={query.isFetching}
          onPage={setPage}
          onPageSize={changePageSize}
        />
      )}

      <DebtCollectDialog
        target={collecting ? { id: customer.id, name: customer.name, phone: customer.phone, debtBalance: customer.debtBalance } : null}
        bank={null}
        collect={collectDebt}
        onDone={refresh}
        onClose={() => setCollecting(false)}
      />
      <DebtDocDialog mode={docMode} customer={customer} onDone={refresh} onClose={() => setDocMode(null)} />
      <DebtVoidDialog entry={voiding} onDone={refresh} onClose={() => setVoiding(null)} />
      <DebtCustomerFormDialog open={editing} customer={customer} onSaved={() => refresh()} onClose={() => setEditing(false)} />
    </div>
  );
}
