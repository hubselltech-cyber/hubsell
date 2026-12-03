"use client";

import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { Copy, Loader2, Printer } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { CopyIconButton } from "@/components/ui/copy-icon-button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { ApiError, apiErrorMessage, cancelPosSale, fetchPosSale, type PosSale } from "@/lib/api";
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

/**
 * HỘP CHI TIẾT MỘT HÓA ĐƠN QUẦY (màn Lịch sử, lát 1c): dòng hàng, tiền đã trả theo từng hình thức, phần ghi nợ,
 * dòng thu ngân sửa giá tay; ba việc làm được từ đây — In phiếu, Sao chép thành hóa đơn mới, Hủy hóa đơn.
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
  onCopy,
  onCancelled,
}: {
  orderId: string | null;
  copying: boolean;
  onClose: () => void;
  onPrint: (sale: PosSale) => void;
  onCopy: (sale: PosSale) => void;
  onCancelled: () => void;
}) {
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
  const cancelDenied = query.data?.cancelDenied ?? null;

  const [cancelling, setCancelling] = React.useState(false);
  const [reason, setReason] = React.useState("");
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  React.useEffect(() => {
    setCancelling(false);
    setReason("");
    setError(null);
  }, [orderId]);

  const edits = new Map((sale?.priceEdits ?? []).map((e) => [e.productId, e]));
  const cancelled = sale?.cancelledAt != null;
  const debtCollected = sale?.debtCollected ?? 0;
  const debtRemaining = sale?.debtRemaining ?? 0;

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
      setCancelling(false);
      onCancelled();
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

  return (
    <Dialog open={orderId !== null} onOpenChange={(next) => !next && !saving && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2">
            <span>Hóa đơn</span>
            {sale && (
              <>
                <span className="font-mono">{sale.code}</span>
                <CopyIconButton value={sale.code} what="mã hóa đơn" />
                {cancelled && <span className="rounded-full bg-red-50 px-2 py-0.5 text-xs font-medium text-red-600">Đã hủy</span>}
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

        {sale && !cancelling && (
          <div className="grid gap-3">
            {cancelled && (
              <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900">
                Hủy lúc {formatDateTime(sale.cancelledAt!)} — lý do: <span className="font-medium">{sale.cancelReason ?? "không ghi"}</span>. Hàng đã về kho, tiền đã
                ghi trả lại.
              </p>
            )}
            <ul className="-mx-4 max-h-[min(16rem,36dvh)] divide-y overflow-y-auto border-y">
              {sale.lines.map((l, i) => {
                const edit = l.productId ? edits.get(l.productId) : undefined;
                const title = l.variantName ? `${l.name} - ${l.variantName}` : l.name;
                return (
                  <li key={`${l.skuCode}-${i}`} className="flex items-center gap-3 px-4 py-2">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm text-slate-900" title={title}>
                        {title}
                      </span>
                      <span className={cn(TEXT_SUB, "block truncate")}>
                        <span className="font-mono">{l.skuCode}</span> · {formatNumber(l.quantity)} × {formatNumber(l.price)}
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
                  label={
                    cancelled
                      ? "Ghi nợ lúc bán (đã xóa khi hủy)"
                      : sale.debtRemaining === null
                        ? "Ghi nợ"
                        : debtRemaining === 0
                          ? "Ghi nợ (khách đã trả hết)"
                          : debtCollected > 0
                            ? `Ghi nợ (đã trả ${formatNumber(debtCollected)}, còn ${formatNumber(debtRemaining)})`
                            : "Ghi nợ (chưa trả)"
                  }
                  value={formatVND(sale.debtAmount)}
                  tone={cancelled || debtRemaining === 0 ? undefined : "bad"}
                />
              )}
            </dl>
            {sale.note && <p className="text-sm text-slate-700">Ghi chú: {sale.note}</p>}
          </div>
        )}

        {sale && cancelling && (
          <form
            className="grid gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              void confirmCancel();
            }}
          >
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
              <Button type="button" variant="outline" onClick={() => setCancelling(false)} disabled={saving}>
                Không hủy nữa
              </Button>
              <Button type="submit" variant="destructive" disabled={reason.trim().length < 2 || saving}>
                {saving && <Loader2 className="size-4 animate-spin" />}
                Hủy hóa đơn
              </Button>
            </DialogFooter>
          </form>
        )}

        {sale && !cancelling && (
          <DialogFooter>
            {!cancelled &&
              (cancelDenied ? (
                <span className={cn(TEXT_SUB, "sm:mr-auto sm:max-w-56 sm:self-center")}>{cancelDenied}</span>
              ) : (
                <Button variant="destructive" className="sm:mr-auto" onClick={() => setCancelling(true)} data-testid="pos-sale-cancel">
                  Hủy hóa đơn
                </Button>
              ))}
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
