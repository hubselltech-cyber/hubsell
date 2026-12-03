"use client";

import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, Loader2, Printer, Repeat2, Undo2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { CopyIconButton } from "@/components/ui/copy-icon-button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { PosEInvoiceNote } from "@/components/pos/sales/pos-einvoice-note";
import { PosReturnForm } from "@/components/pos/sales/pos-return-form";
import { PosSaleReturns, returnMoneyText } from "@/components/pos/sales/pos-sale-returns";
import { ApiError, apiErrorMessage, cancelPosSale, fetchPosSale, type PosReturn, type PosSale } from "@/lib/api";
import { formatDateTime, formatNumber, formatVND } from "@/lib/format";
import { qk } from "@/lib/query-keys";
import { TEXT_SUB } from "@/lib/typography";
import { cn } from "@/lib/utils";

/** Lý do hủy hay gặp ở quầy — bấm là điền, vẫn sửa / gõ thêm được. */
const CANCEL_REASONS = ["Khách đổi ý", "Nhập nhầm hàng", "Nhập nhầm giá", "Lập trùng hóa đơn"];
const CANCEL_REASON_MAX = 200;

function Row({ label, value, strong, tone }: { label: React.ReactNode; value: React.ReactNode; strong?: boolean; tone?: "bad" }) {
  return (
    <>
      <dt className={cn("min-w-0", strong ? "font-medium text-slate-900" : "text-slate-700")}>{label}</dt>
      <dd className={cn("text-right tabular-nums", strong ? "text-base font-bold" : "", tone === "bad" ? "text-red-500" : "text-slate-900")}>{value}</dd>
    </>
  );
}

type Mode = "view" | "cancelling" | "returning";

/** Nhãn dòng "Ghi nợ": nợ của hóa đơn này đã đi đâu (khách trả, trừ do trả hàng) và còn bao nhiêu. */
function debtLabel(sale: PosSale, debtReturned: number): string {
  if (sale.cancelledAt != null) return "Ghi nợ lúc bán (đã xóa khi hủy)";
  if (sale.debtRemaining === null) return "Ghi nợ";
  const collected = sale.debtCollected ?? 0;
  if (sale.debtRemaining === 0 && debtReturned === 0) return "Ghi nợ (khách đã trả hết)";
  const parts = [
    collected > 0 ? `đã trả ${formatNumber(collected)}` : null,
    debtReturned > 0 ? `trừ do trả hàng ${formatNumber(debtReturned)}` : null,
  ].filter(Boolean);
  if (parts.length === 0) return "Ghi nợ (chưa trả)";
  return `Ghi nợ (${parts.join(", ")}, ${sale.debtRemaining === 0 ? "hết nợ" : `còn ${formatNumber(sale.debtRemaining)}`})`;
}

/**
 * HỘP CHI TIẾT MỘT HÓA ĐƠN QUẦY (màn Lịch sử, lát 1c): dòng hàng, tiền đã trả theo từng hình thức, phần ghi nợ,
 * dòng thu ngân sửa giá tay; các việc làm được từ đây — In phiếu, Sao chép thành hóa đơn mới, Trả hàng, Hủy hóa đơn.
 *
 * TRẢ HÀNG (lát 3, mục 26): trả một phần hoặc trả hết, nhiều lần; mỗi lần ra một phiếu trả in được. Hóa đơn đã có
 * phiếu trả thì KHÔNG hủy được nữa (hai lối cùng trả tiền, cùng cộng tồn — chỉ được đi một lối) → muốn bỏ hẳn thì
 * trả nốt phần còn lại. Sau khi ghi phiếu trả có nút "Bán hàng đổi": mở hóa đơn mới gắn sẵn khách ở màn bán.
 *
 * HỦY (bắt buộc lý do): trước khi bấm, hộp nói RÕ TỪNG SỐ sẽ xảy ra — hàng về kho, trả lại khách bao nhiêu tiền mặt /
 * chuyển khoản (gồm cả tiền nợ khách đã trả cho hóa đơn này), xóa bao nhiêu nợ. Ai được hủy do máy chủ quyết
 * (`cancelDenied`): chủ shop bất kỳ lúc nào, người bán chỉ hóa đơn của mình trong ngày.
 */
export function PosSaleDialog({
  orderId,
  copying,
  onClose,
  onPrint,
  onPrintReturn,
  onCopy,
  onExchange,
  onChanged,
}: {
  orderId: string | null;
  copying: boolean;
  onClose: () => void;
  onPrint: (sale: PosSale) => void;
  onPrintReturn: (ret: PosReturn, sale: PosSale) => void;
  onCopy: (sale: PosSale) => void;
  /** "Bán hàng đổi": mở hóa đơn mới gắn sẵn khách của hóa đơn này ở màn bán. */
  onExchange: (sale: PosSale, ret: PosReturn) => void;
  /** Hóa đơn vừa bị hủy hoặc vừa có phiếu trả — nơi gọi đọc lại lịch sử, tổng kết, tồn kho, công nợ. */
  onChanged: () => void;
}) {
  const queryClient = useQueryClient();
  const [shownId, setShownId] = React.useState<string | null>(orderId);
  if (orderId !== null && orderId !== shownId) setShownId(orderId);
  const query = useQuery({
    queryKey: qk.posSale(shownId ?? ""),
    queryFn: () => fetchPosSale(shownId!),
    enabled: orderId !== null,
    staleTime: 5_000,
    retry: false,
  });
  const sale = query.data?.sale.orderId === shownId ? query.data.sale : null;
  const returns = sale ? (query.data?.returns ?? []) : [];
  const cancelDenied = query.data?.cancelDenied ?? null;
  const returnDenied = query.data?.returnDenied ?? null;

  const [mode, setMode] = React.useState<Mode>("view");
  const [reason, setReason] = React.useState("");
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  /** Phiếu trả vừa ghi ở lần mở hộp này — hiện dải báo kèm In phiếu trả / Bán hàng đổi. */
  const [lastReturn, setLastReturn] = React.useState<PosReturn | null>(null);
  React.useEffect(() => {
    setMode("view");
    setReason("");
    setError(null);
    setLastReturn(null);
  }, [orderId]);
  const cancelling = mode === "cancelling";
  const returning = mode === "returning";

  const edits = new Map((sale?.priceEdits ?? []).map((e) => [e.productId, e]));
  const cancelled = sale?.cancelledAt != null;
  const debtCollected = sale?.debtCollected ?? 0;
  const debtRemaining = sale?.debtRemaining ?? 0;
  const hasReturns = (sale?.returnedQuantity ?? 0) > 0;
  const canReturnMore = sale != null && !cancelled && sale.totalQuantity - sale.returnedQuantity > 0;
  const debtReturned = returns.reduce((sum, r) => sum + r.debtReduced, 0);
  const justReturned = lastReturn && sale && lastReturn.saleOrderId === sale.orderId ? lastReturn : null;

  async function confirmCancel() {
    if (!sale || reason.trim().length < 2 || saving) return;
    setSaving(true);
    setError(null);
    try {
      const res = await cancelPosSale(sale.orderId, reason.trim());
      if (res.alreadyCancelled) {
        toast.info(`Hóa đơn ${sale.code} đã được hủy từ trước.`);
      } else {
        const r = res.refunded;
        const parts = [
          r && r.cash > 0 ? `trả lại tiền mặt ${formatVND(r.cash)}` : null,
          r && r.transfer > 0 ? `hoàn chuyển khoản ${formatVND(r.transfer)}` : null,
          r && r.debtCleared > 0 ? `xóa nợ ${formatVND(r.debtCleared)}` : null,
        ].filter(Boolean);
        toast.success(`Đã hủy ${sale.code}. Hàng đã về kho${parts.length ? ` · ${parts.join(" · ")}` : ""}.`);
      }
      setMode("view");
      onChanged();
      void query.refetch();
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 503
          ? "Máy chủ đang bận — hóa đơn CHƯA hủy. Bấm lại, hệ thống không hủy hai lần."
          : apiErrorMessage(err, "Chưa hủy được hóa đơn.")
      );
    } finally {
      setSaving(false);
    }
  }

  function onReturned(result: { ret: PosReturn; sale: PosSale; returns: PosReturn[]; replayed: boolean }) {
    // Hiện ngay số mới (không chờ đọc lại), rồi đọc lại để lấy cả quyền hủy / trả theo trạng thái mới.
    queryClient.setQueryData<Awaited<ReturnType<typeof fetchPosSale>>>(qk.posSale(result.sale.orderId), (old) =>
      old ? { ...old, sale: result.sale, returns: result.returns } : old
    );
    setLastReturn(result.ret);
    setMode("view");
    if (result.replayed) toast.info(`Phiếu trả hàng ${result.ret.code} đã được ghi từ trước.`);
    else toast.success(`Đã ghi phiếu trả ${result.ret.code}. Hàng đã về kho · ${returnMoneyText(result.ret)}.`);
    onChanged();
    void query.refetch();
  }

  return (
    <Dialog open={orderId !== null} onOpenChange={(next) => !next && !saving && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2">
            <span>Hóa đơn</span>
            {sale && (
              <>
                <span className="font-mono">{sale.code}</span>
                <CopyIconButton value={sale.code} what="mã hóa đơn" />
                {cancelled && <span className="rounded-full bg-red-50 px-2 py-0.5 text-xs font-medium text-red-600">Đã hủy</span>}
                {hasReturns && (
                  <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-700">
                    {canReturnMore ? "Trả một phần" : "Đã trả hết"}
                  </span>
                )}
              </>
            )}
          </DialogTitle>
          <DialogDescription>
            {sale
              ? [
                  formatDateTime(sale.createdAt),
                  sale.cashierName ? `Người bán: ${sale.cashierName}` : null,
                  sale.customerName ? `Khách: ${[sale.customerName, sale.customerPhone].filter(Boolean).join(" · ")}` : "Khách lẻ",
                ]
                  .filter(Boolean)
                  .join(" — ")
              : query.error
                ? apiErrorMessage(query.error, "Chưa mở được hóa đơn.")
                : "Đang mở hóa đơn…"}
          </DialogDescription>
        </DialogHeader>

        {sale && mode === "view" && (
          <div className="-mx-4 grid max-h-[calc(100dvh-13rem)] grid-cols-[minmax(0,1fr)] gap-3 overflow-y-auto px-4">
            {justReturned && (
              <div className="flex flex-wrap items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900" data-testid="pos-return-done">
                <p className="min-w-0 flex-1 basis-64">
                  Đã ghi phiếu trả <span className="font-mono text-xs">{justReturned.code}</span> — {returnMoneyText(justReturned)}.
                </p>
                <Button size="sm" variant="outline" onClick={() => onPrintReturn(justReturned, sale)}>
                  <Printer className="size-3.5" />
                  In phiếu trả
                </Button>
                <Button size="sm" onClick={() => onExchange(sale, justReturned)} title="Khách lấy món khác: mở hóa đơn mới gắn sẵn khách này ở màn bán">
                  <Repeat2 className="size-3.5" />
                  Bán hàng đổi
                </Button>
              </div>
            )}
            <PosEInvoiceNote sale={sale} when="view" />
            {cancelled && (
              <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
                Hủy lúc {formatDateTime(sale.cancelledAt!)} — lý do: <span className="font-medium">{sale.cancelReason ?? "không ghi"}</span>. Hàng đã về kho, tiền đã
                ghi trả lại.
              </p>
            )}
            <ul className="-mx-4 max-h-[min(16rem,36dvh)] divide-y overflow-y-auto border-y">
              {sale.lines.map((l, i) => {
                const edit = l.productId ? edits.get(l.productId) : undefined;
                const title = l.name;
                return (
                  <li key={`${l.skuCode}-${i}`} className="flex items-center gap-3 px-4 py-2">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm text-slate-900" title={title}>
                        {title}
                      </span>
                      <span className={cn(TEXT_SUB, "block truncate")}>
                        <span className="font-mono">{l.skuCode}</span> · {formatNumber(l.quantity)} × {formatNumber(l.price)}
                        {l.returnedQuantity > 0 && <span className="ml-1.5 text-amber-700">· đã trả {formatNumber(l.returnedQuantity)}</span>}
                        {edit && (
                          <span className="ml-1.5 text-amber-700" title="Thu ngân sửa giá tay ở hóa đơn này">
                            (giá niêm yết {formatNumber(edit.listPrice)})
                          </span>
                        )}
                      </span>
                    </span>
                    <span className="shrink-0 text-sm font-medium tabular-nums text-slate-900">{formatVND(l.amount)}</span>
                  </li>
                );
              })}
            </ul>

            <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 text-sm">
              <Row label={`Tổng tiền hàng (${formatNumber(sale.totalQuantity)} món)`} value={formatVND(sale.subtotal)} />
              {sale.discount > 0 && <Row label="Giảm giá" value={`− ${formatVND(sale.discount)}`} />}
              <Row label="Khách cần trả" value={formatVND(sale.total)} strong />
              {sale.cashAmount > 0 && (
                <Row
                  label={sale.changeDue > 0 ? `Tiền mặt (đưa ${formatNumber(sale.cashTendered)}, thừa ${formatNumber(sale.changeDue)})` : "Tiền mặt"}
                  value={formatVND(sale.cashAmount)}
                />
              )}
              {sale.transferAmount > 0 && <Row label="Chuyển khoản" value={formatVND(sale.transferAmount)} />}
              {sale.debtAmount > 0 && (
                <Row
                  label={debtLabel(sale, debtReturned)}
                  value={formatVND(sale.debtAmount)}
                  tone={cancelled || debtRemaining === 0 ? undefined : "bad"}
                />
              )}
              {hasReturns && (
                <>
                  <Row label={`Khách đã trả hàng (${formatNumber(sale.returnedQuantity)} món)`} value={`− ${formatVND(sale.returnedAmount)}`} />
                  <Row label="Giá trị hóa đơn sau trả hàng" value={formatVND(sale.total - sale.returnedAmount)} strong />
                </>
              )}
            </dl>
            {sale.note && <p className="text-sm text-slate-700">Ghi chú: {sale.note}</p>}
            <PosSaleReturns returns={returns} onPrint={(ret) => onPrintReturn(ret, sale)} />
          </div>
        )}

        {sale && returning && (
          <PosReturnForm key={sale.orderId} sale={sale} onBack={() => setMode("view")} onDone={onReturned} onStale={() => void query.refetch()} />
        )}

        {sale && cancelling && (
          <form
            className="grid grid-cols-[minmax(0,1fr)] gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              void confirmCancel();
            }}
          >
            <PosEInvoiceNote sale={sale} when="cancel" />
            <div className="rounded-lg border bg-muted/40 px-3 py-2.5 text-sm">
              <p className="font-medium text-slate-900">Hủy hóa đơn này thì:</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-5 text-slate-700" data-testid="pos-cancel-effects">
                <li>{formatNumber(sale.totalQuantity)} món quay lại tồn kho.</li>
                {sale.cashAmount > 0 && (
                  <li>
                    Trả lại khách <span className="font-medium text-slate-900">{formatVND(sale.cashAmount)}</span> tiền mặt.
                  </li>
                )}
                {sale.transferAmount > 0 && (
                  <li>
                    Hoàn cho khách <span className="font-medium text-slate-900">{formatVND(sale.transferAmount)}</span> đã chuyển khoản (shop tự chuyển lại).
                  </li>
                )}
                {debtCollected > 0 && (
                  <li>
                    Trả lại khách thêm <span className="font-medium text-slate-900">{formatVND(debtCollected)}</span> tiền nợ khách đã trả cho hóa đơn này (theo
                    đúng hình thức lúc thu).
                  </li>
                )}
                {debtRemaining > 0 && (
                  <li>
                    Xóa <span className="font-medium text-slate-900">{formatVND(debtRemaining)}</span> khỏi sổ nợ của {sale.customerName ?? "khách"}.
                  </li>
                )}
                {sale.paidAmount === 0 && debtCollected === 0 && debtRemaining === 0 && <li>Không có tiền nào phải trả lại.</li>}
              </ul>
            </div>
            <div className="grid gap-1.5">
              <label htmlFor="pos-cancel-reason" className="text-sm font-medium text-slate-900">
                Lý do hủy
              </label>
              <div className="flex flex-wrap gap-1.5">
                {CANCEL_REASONS.map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setReason(r)}
                    className={cn(
                      "h-7 rounded-md border px-2 text-xs outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50",
                      reason === r ? "border-primary bg-primary text-primary-foreground" : "bg-background text-slate-700 hover:bg-muted"
                    )}
                  >
                    {r}
                  </button>
                ))}
              </div>
              <Input
                id="pos-cancel-reason"
                value={reason}
                onChange={(e) => setReason(e.target.value.slice(0, CANCEL_REASON_MAX))}
                placeholder="Chọn ở trên hoặc gõ lý do"
                disabled={saving}
                autoComplete="off"
                autoFocus
              />
            </div>
            {error && (
              <p role="alert" className="text-sm text-red-500">
                {error}
              </p>
            )}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setMode("view")} disabled={saving}>
                Không hủy nữa
              </Button>
              <Button type="submit" variant="destructive" disabled={reason.trim().length < 2 || saving}>
                {saving && <Loader2 className="size-4 animate-spin" />}
                Hủy hóa đơn
              </Button>
            </DialogFooter>
          </form>
        )}

        {sale && mode === "view" && (
          <DialogFooter>
            {/* Mép trái: Hủy (chỉ khi chưa có phiếu trả) hoặc lời nói vì sao không làm được — hủy và trả cùng một luật quyền. */}
            {!cancelled &&
              (hasReturns ? (
                <span className={cn(TEXT_SUB, "sm:mr-auto sm:max-w-56 sm:self-center")}>
                  {canReturnMore ? (returnDenied ?? "Đã có phiếu trả nên không hủy được — trả nốt phần còn lại nếu cần.") : "Khách đã trả hết hàng của hóa đơn này."}
                </span>
              ) : cancelDenied ? (
                <span className={cn(TEXT_SUB, "sm:mr-auto sm:max-w-56 sm:self-center")}>{cancelDenied}</span>
              ) : (
                <Button variant="destructive" className="sm:mr-auto" onClick={() => setMode("cancelling")} data-testid="pos-sale-cancel">
                  Hủy hóa đơn
                </Button>
              ))}
            {canReturnMore && !returnDenied && (
              <Button variant="outline" onClick={() => setMode("returning")} data-testid="pos-sale-return">
                <Undo2 className="size-4" />
                Trả hàng
              </Button>
            )}
            <Button variant="outline" onClick={() => onCopy(sale)} disabled={copying} title="Mở một hóa đơn mới có sẵn các món này ở màn bán">
              {copying ? <Loader2 className="size-4 animate-spin" /> : <Copy className="size-4" />}
              Sao chép thành hóa đơn mới
            </Button>
            <Button onClick={() => onPrint(sale)}>
              <Printer className="size-4" />
              In phiếu
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
