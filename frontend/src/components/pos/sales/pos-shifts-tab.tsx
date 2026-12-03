"use client";

import * as React from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Printer } from "lucide-react";
import { toast } from "sonner";

import { PosStat } from "@/components/pos/sales/pos-day-summary";
import { PosShiftCloseDialog } from "@/components/pos/sales/pos-shift-close-dialog";
import { Refreshing } from "@/components/shared/refreshing";
import { TablePager, useStoredPageSize } from "@/components/shared/table-pager";
import { Button } from "@/components/ui/button";
import { CurrencyInput } from "@/components/ui/currency-input";
import { Money } from "@/components/ui/money";
import { apiErrorMessage, fetchPosShiftCurrent, fetchPosShifts, openPosShift, type PosShift } from "@/lib/api";
import { formatDateTime, formatNumber, formatVND } from "@/lib/format";
import { shiftVerdict } from "@/lib/pos-shift";
import { qk } from "@/lib/query-keys";
import { TEXT_SUB } from "@/lib/typography";
import { cn } from "@/lib/utils";

const PAGE_SIZE_KEY = "hubsell_pos_shifts_page_size";

/** "08:12 03/12" — đủ để phân biệt các ca, ngắn để cột Ca không cắt chữ. */
function shortTime(iso: string): string {
  const d = new Date(iso);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${two(d.getHours())}:${two(d.getMinutes())} ${two(d.getDate())}/${two(d.getMonth() + 1)}`;
}
const sameDay = (iso: string, now: Date) => new Date(iso).toDateString() === now.toDateString();

function VerdictText({ difference }: { difference: number }) {
  const v = shiftVerdict(difference);
  if (v.tone === "ok") return <span className="text-emerald-700">Khớp sổ</span>;
  return (
    <span className={cn("font-medium", v.tone === "short" ? "text-red-500" : "text-amber-700")}>
      {v.tone === "short" ? "Thiếu" : "Thừa"} {formatVND(v.amount)}
    </span>
  );
}

/**
 * TAB "CA BÁN HÀNG" của màn Lịch sử bán tại quầy — /pos/sales?tab=shifts (lát 3, 03/12/2026,
 * docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 27).
 *
 * Trên: thẻ CA CỦA BẠN — chưa mở thì một ô tiền đầu ca + nút Bắt đầu ca; đang mở thì số sống của ca + nút Kết ca.
 * Dưới: bảng các ca, mới nhất trước, phân trang 20 / 50 / 100. Người bán chỉ thấy ca của mình; chủ shop thấy mọi ca
 * và kết hộ được ca còn mở. Ca KHÔNG chặn việc bán — không mở ca vẫn lập hóa đơn bình thường.
 * Bảng không sắp theo cột: chỉ có một thứ tự có nghĩa (giờ mở ca), máy chủ phân trang theo đúng thứ tự đó.
 */
export function PosShiftsTab({ isOwner, onPrint }: { isOwner: boolean; onPrint: (shift: PosShift) => void }) {
  const queryClient = useQueryClient();
  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = useStoredPageSize(PAGE_SIZE_KEY);

  const current = useQuery({ queryKey: qk.posShiftCurrent(), queryFn: fetchPosShiftCurrent, staleTime: 5_000 });
  const list = useQuery({
    queryKey: qk.posShifts(page, pageSize),
    queryFn: ({ signal }) => fetchPosShifts({ page, pageSize }, signal),
    staleTime: 5_000,
    placeholderData: keepPreviousData,
  });
  const mineOpen = current.data?.shift ?? null;
  const rows = list.data?.shifts ?? [];
  const refresh = React.useCallback(() => queryClient.invalidateQueries({ queryKey: qk.posShiftsAll() }), [queryClient]);

  const [opening, setOpening] = React.useState("");
  const [starting, setStarting] = React.useState(false);
  async function start() {
    if (starting) return;
    setStarting(true);
    try {
      const res = await openPosShift(Number(opening || 0));
      toast[res.alreadyOpen ? "info" : "success"](res.alreadyOpen ? "Bạn đang có một ca mở sẵn — dùng tiếp ca đó." : "Đã bắt đầu ca.");
      setOpening("");
      setJustClosed(null);
      await refresh();
    } catch (err) {
      toast.error(apiErrorMessage(err, "Chưa mở được ca."));
    } finally {
      setStarting(false);
    }
  }

  // Hộp Kết ca đọc ca theo mã từ dữ liệu đang có → khi đọc lại (EXPECTED_CHANGED) số trong hộp tự đổi theo.
  const [closingId, setClosingId] = React.useState<string | null>(null);
  const closing = closingId === null ? null : mineOpen?.id === closingId ? mineOpen : (rows.find((s) => s.id === closingId && s.closedAt === null) ?? null);
  const [justClosed, setJustClosed] = React.useState<PosShift | null>(null);
  function askClose(id: string) {
    // Mở hộp bằng số mới nhất: có thể vừa bán thêm ở tab khác.
    void refresh();
    setClosingId(id);
  }

  const now = new Date();
  const listError = list.error ? apiErrorMessage(list.error, "Chưa tải được danh sách ca.") : null;

  return (
    <div className="space-y-4">
      <section aria-label="Ca của bạn" className="rounded-lg border bg-card px-4 py-3" data-testid="pos-shift-current">
        {current.isPending ? (
          <p className="text-sm text-muted-foreground">Đang xem ca của bạn…</p>
        ) : current.error ? (
          <p className="text-sm text-amber-700">{apiErrorMessage(current.error, "Chưa xem được ca của bạn.")}</p>
        ) : mineOpen ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-900">
                Ca của bạn
                <span className="ml-2 font-normal text-slate-500">— mở lúc {formatDateTime(mineOpen.openedAt)}</span>
              </h2>
              <Button size="sm" onClick={() => askClose(mineOpen.id)} data-testid="pos-shift-close">
                Kết ca
              </Button>
            </div>
            {!sameDay(mineOpen.openedAt, now) && (
              <p className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                Ca này mở từ hôm trước và chưa kết. Kết ca để tiền của hôm nay không cộng dồn vào ca cũ.
              </p>
            )}
            <div className="mt-2 grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3 xl:grid-cols-6">
              <PosStat label="Tiền đầu ca" value={<Money value={mineOpen.openingCash} />} />
              <PosStat label="Thu tiền mặt" value={<Money value={mineOpen.cashIn} />} sub="bán hàng + thu nợ" />
              <PosStat label="Trả lại khách (tiền mặt)" value={<Money value={mineOpen.cashRefund} />} sub="hủy hóa đơn, trả hàng" />
              <PosStat label="Tiền mặt theo sổ" value={<Money value={mineOpen.expectedCash} />} sub="phải có trong két" />
              <PosStat label="Chuyển khoản" value={<Money value={mineOpen.transferNet} />} sub="không nằm trong két" />
              <PosStat label="Hóa đơn" value={formatNumber(mineOpen.saleCount)} />
            </div>
          </>
        ) : (
          <>
            <h2 className="text-sm font-semibold text-slate-900">Ca của bạn</h2>
            {justClosed ? (
              <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900" data-testid="pos-shift-closed">
                <p className="min-w-0 flex-1 basis-64">
                  Đã kết ca — tiền theo sổ {formatVND(justClosed.expectedCash)}, đếm được {formatVND(justClosed.countedCash ?? 0)}:{" "}
                  <VerdictText difference={justClosed.difference ?? 0} />.
                </p>
                <Button size="sm" variant="outline" onClick={() => onPrint(justClosed)}>
                  <Printer className="size-3.5" />
                  In phiếu kết ca
                </Button>
              </div>
            ) : (
              <p className={cn(TEXT_SUB, "mt-1")}>
                Chưa mở ca. Mở ca để cuối ca so tiền đếm trong két với sổ — không mở ca vẫn bán bình thường.
              </p>
            )}
            <form
              className="mt-3 flex flex-wrap items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void start();
              }}
            >
              <div className="grid gap-1.5">
                <label htmlFor="pos-shift-opening" className="text-sm font-medium text-slate-900">
                  Tiền đầu ca <span className="font-normal text-slate-500">(tiền lẻ có sẵn trong két)</span>
                </label>
                <CurrencyInput id="pos-shift-opening" className="h-9 w-56" value={opening} onValueChange={(d) => setOpening(d.slice(0, 11))} placeholder="0" disabled={starting} />
              </div>
              <Button type="submit" disabled={starting} data-testid="pos-shift-open">
                {starting && <Loader2 className="size-4 animate-spin" />}
                Bắt đầu ca
              </Button>
            </form>
          </>
        )}
      </section>

      <div className="overflow-hidden rounded-lg border bg-card">
        {listError && rows.length === 0 ? (
          <p className="py-8 text-center text-sm text-amber-700">{listError}</p>
        ) : list.isPending ? (
          <p className="py-8 text-center text-sm text-muted-foreground">Đang tải các ca…</p>
        ) : rows.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted-foreground">Chưa có ca nào.</p>
        ) : (
          <Refreshing active={list.isPlaceholderData}>
            <div className="max-h-[calc(100dvh-12rem)] overflow-auto">
              <table className="w-full min-w-[880px] table-fixed text-sm" data-testid="pos-shifts-table">
                <thead className="sticky top-0 z-10 bg-card">
                  <tr className={cn(TEXT_SUB, "border-b text-left")}>
                    <th className="px-3 py-2.5 font-medium">Ca</th>
                    <th className="w-32 px-2 py-2.5 text-right font-medium">Thu tiền mặt</th>
                    <th className="w-28 px-2 py-2.5 text-right font-medium">Chuyển khoản</th>
                    <th className="w-28 px-2 py-2.5 text-right font-medium" title="Tiền đầu ca + thu tiền mặt − trả lại khách − tiền lấy ra khỏi két">
                      Theo sổ
                    </th>
                    <th className="w-28 px-2 py-2.5 text-right font-medium">Đếm được</th>
                    <th className="w-36 px-2 py-2.5 text-right font-medium">Chênh lệch</th>
                    <th className="w-24 px-3 py-2.5" aria-label="Thao tác" />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((s) => {
                    const open = s.closedAt === null;
                    const meta = [isOwner ? (s.cashierName ?? "Người bán") : null, `${formatNumber(s.saleCount)} hóa đơn`, s.note ? `Ghi chú: ${s.note}` : null]
                      .filter(Boolean)
                      .join(" · ");
                    const book = `Đầu ca ${formatVND(s.openingCash)} + thu ${formatVND(s.cashIn)} − trả lại ${formatVND(s.cashRefund)} − lấy ra ${formatVND(s.cashOut)}`;
                    return (
                      <tr key={s.id} className="border-t align-middle">
                        <td className="px-3 py-2.5">
                          <span className="block truncate tabular-nums text-slate-900">
                            {shortTime(s.openedAt)} → {open ? <span className="rounded-full bg-emerald-50 px-2 py-px text-xs font-medium text-emerald-700">Đang mở</span> : shortTime(s.closedAt!)}
                          </span>
                          <span className={cn(TEXT_SUB, "block truncate")} title={meta}>
                            {meta}
                          </span>
                        </td>
                        <td className="px-2 py-2.5 text-right tabular-nums">
                          <Money value={s.cashIn} />
                          {s.cashRefund > 0 && <span className={cn(TEXT_SUB, "block")}>trả lại −{formatNumber(s.cashRefund)}</span>}
                        </td>
                        <td className="px-2 py-2.5 text-right tabular-nums">
                          <Money value={s.transferNet} />
                        </td>
                        <td className="px-2 py-2.5 text-right font-medium tabular-nums" title={book}>
                          <Money value={s.expectedCash} />
                          {s.cashOut > 0 && <span className={cn(TEXT_SUB, "block font-normal")}>lấy ra −{formatNumber(s.cashOut)}</span>}
                        </td>
                        <td className="px-2 py-2.5 text-right tabular-nums">{s.countedCash === null ? <span className="text-muted-foreground">—</span> : <Money value={s.countedCash} />}</td>
                        <td className="px-2 py-2.5 text-right tabular-nums">
                          {s.difference === null ? <span className="text-muted-foreground">—</span> : <VerdictText difference={s.difference} />}
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          {open ? (
                            <Button variant="outline" size="sm" onClick={() => askClose(s.id)}>
                              Kết ca
                            </Button>
                          ) : (
                            <Button variant="ghost" size="icon-sm" aria-label={`In phiếu kết ca ${shortTime(s.openedAt)}`} title="In phiếu kết ca" onClick={() => onPrint(s)}>
                              <Printer className="size-4" />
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

      {list.data && (
        <TablePager
          page={list.data.page}
          pageCount={list.data.pageCount}
          pageSize={pageSize}
          total={list.data.total}
          totalCapped={list.data.totalCapped}
          unit="ca"
          busy={list.isPlaceholderData}
          onPage={setPage}
          onPageSize={(n) => {
            setPageSize(n);
            setPage(1);
          }}
        />
      )}

      <PosShiftCloseDialog
        shift={closing}
        mine={closing !== null && closing.id === mineOpen?.id}
        onClose={() => setClosingId(null)}
        onClosed={(shift) => {
          setClosingId(null);
          // Dải "Đã kết ca" chỉ hiện cho ca của chính mình; ca kết hộ thì báo bằng lời nhắn.
          if (shift.id === mineOpen?.id) setJustClosed(shift);
          else toast.success(`Đã kết ca của ${shift.cashierName ?? "người bán"}.`);
          void refresh();
        }}
        onStale={() => void refresh()}
      />
    </div>
  );
}
