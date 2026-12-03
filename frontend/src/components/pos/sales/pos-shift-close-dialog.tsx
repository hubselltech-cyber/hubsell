"use client";

import * as React from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { CurrencyInput } from "@/components/ui/currency-input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { ApiError, apiErrorMessage, closePosShift, type PosShift } from "@/lib/api";
import { formatDateTime, formatVND } from "@/lib/format";
import { expectedShiftCash, shiftDifference, shiftVerdict } from "@/lib/pos-shift";
import { TEXT_SUB } from "@/lib/typography";
import { cn } from "@/lib/utils";

const NOTE_MAX = 200;

function Line({ label, value, strong }: { label: React.ReactNode; value: React.ReactNode; strong?: boolean }) {
  return (
    <>
      <dt className={cn("min-w-0", strong ? "font-medium text-slate-900" : "text-slate-700")}>{label}</dt>
      <dd className={cn("text-right tabular-nums text-slate-900", strong && "text-base font-bold")}>{value}</dd>
    </>
  );
}

/**
 * HỘP KẾT CA + ĐẾM KÉT (lát 3, docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 27). Người bán khai tiền đã lấy ra khỏi két
 * trong ca (nếu có) và tiền mặt đếm được; hộp hiện "tiền mặt theo sổ" và chênh lệch NGAY khi gõ, trước khi bấm.
 * Máy chủ tính lại số theo sổ lúc chốt: vừa có hóa đơn / thu nợ / trả hàng chen vào thì từ chối (EXPECTED_CHANGED),
 * hộp đọc lại ca và người bán đếm lại theo số mới — không bao giờ chốt một con số chưa ai nhìn.
 * Lệch két KHÔNG chặn kết ca: ghi nhận chênh lệch + ghi chú, chủ shop xem lại ở bảng ca.
 */
export function PosShiftCloseDialog({
  shift,
  mine,
  onClose,
  onClosed,
  onStale,
}: {
  /** Ca đang kết (số sống); null = hộp đóng. */
  shift: PosShift | null;
  /** Ca của chính người đang đăng nhập (false = chủ shop kết hộ). */
  mine: boolean;
  onClose: () => void;
  onClosed: (shift: PosShift) => void;
  /** Số của ca trên màn hình đã cũ — nơi gọi đọc lại ca từ máy chủ. */
  onStale: () => void;
}) {
  // Giữ ca vừa hiện để hộp không trắng nội dung trong lúc chạy hiệu ứng đóng.
  const [shown, setShown] = React.useState<PosShift | null>(shift);
  if (shift !== null && shift !== shown) setShown(shift);
  const shiftId = shift?.id ?? null;

  const [cashOut, setCashOut] = React.useState("");
  const [counted, setCounted] = React.useState("");
  const [note, setNote] = React.useState("");
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  React.useEffect(() => {
    setCashOut("");
    setCounted("");
    setNote("");
    setError(null);
  }, [shiftId]);

  const expected = shown ? expectedShiftCash(shown, Number(cashOut || 0)) : 0;
  const verdict = counted === "" ? null : shiftVerdict(shiftDifference(Number(counted), expected));

  async function submit() {
    if (!shown || counted === "" || saving) return;
    setSaving(true);
    setError(null);
    try {
      const res = await closePosShift(shown.id, {
        countedCash: Number(counted),
        cashOut: Number(cashOut || 0),
        note: note.trim() || null,
        expectedCash: expected,
      });
      if (res.alreadyClosed) toast.info("Ca này đã được kết từ trước — số đã chốt không đổi.");
      onClosed(res.shift);
    } catch (err) {
      if (err instanceof ApiError && err.code === "EXPECTED_CHANGED") {
        setError("Tiền mặt theo sổ vừa thay đổi vì có hóa đơn, thu nợ hoặc trả hàng mới. Số ở trên đã được đọc lại — đếm lại két rồi bấm Kết ca lần nữa.");
        onStale();
      } else {
        setError(
          err instanceof ApiError && err.status === 503 ? "Máy chủ đang bận — ca CHƯA được kết. Bấm lại." : apiErrorMessage(err, "Chưa kết được ca.")
        );
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={shift !== null} onOpenChange={(next) => !next && !saving && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{mine ? "Kết ca" : `Kết ca của ${shown?.cashierName ?? "người bán"}`}</DialogTitle>
          <DialogDescription>
            {shown ? `Ca mở lúc ${formatDateTime(shown.openedAt)}. Đếm tiền mặt trong két rồi nhập vào đây.` : "Đang mở ca…"}
          </DialogDescription>
        </DialogHeader>
        {shown && (
          <form
            className="grid grid-cols-[minmax(0,1fr)] gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
            data-testid="pos-shift-close-form"
          >
            <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 text-sm">
              <Line label="Tiền đầu ca" value={formatVND(shown.openingCash)} />
              <Line label="Thu tiền mặt trong ca (bán hàng + thu nợ)" value={`+ ${formatVND(shown.cashIn)}`} />
              {shown.cashRefund > 0 && <Line label="Trả lại khách bằng tiền mặt (hủy hóa đơn, trả hàng)" value={`− ${formatVND(shown.cashRefund)}`} />}
            </dl>

            <div className="grid gap-1.5">
              <label htmlFor="pos-shift-cash-out" className="text-sm font-medium text-slate-900">
                Tiền đã lấy ra khỏi két trong ca <span className="font-normal text-slate-500">(nộp chủ, chi lặt vặt — không có thì bỏ trống)</span>
              </label>
              <CurrencyInput id="pos-shift-cash-out" value={cashOut} onValueChange={(d) => setCashOut(d.slice(0, 11))} placeholder="0" disabled={saving} />
            </div>

            <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 rounded-lg border bg-muted/40 px-3 py-2 text-sm">
              <Line label="Tiền mặt theo sổ" value={<span data-testid="pos-shift-expected">{formatVND(expected)}</span>} strong />
            </dl>

            <div className="grid gap-1.5">
              <label htmlFor="pos-shift-counted" className="text-sm font-medium text-slate-900">
                Tiền mặt đếm được trong két
              </label>
              <CurrencyInput id="pos-shift-counted" value={counted} onValueChange={(d) => setCounted(d.slice(0, 11))} placeholder="Nhập số tiền đếm được" disabled={saving} autoFocus />
              <p
                className={cn(
                  "text-sm",
                  verdict === null ? "text-slate-500" : verdict.tone === "ok" ? "font-medium text-emerald-700" : verdict.tone === "short" ? "font-medium text-red-500" : "font-medium text-amber-700"
                )}
                data-testid="pos-shift-verdict"
              >
                {verdict === null
                  ? "Nhập số tiền đếm được để xem chênh lệch."
                  : verdict.tone === "ok"
                    ? "Khớp sổ."
                    : verdict.tone === "short"
                      ? `Thiếu ${formatVND(verdict.amount)} so với sổ.`
                      : `Thừa ${formatVND(verdict.amount)} so với sổ.`}
              </p>
            </div>

            <div className="grid gap-1.5">
              <label htmlFor="pos-shift-note" className="text-sm font-medium text-slate-900">
                Ghi chú <span className="font-normal text-slate-500">(không bắt buộc)</span>
              </label>
              <Input
                id="pos-shift-note"
                value={note}
                onChange={(e) => setNote(e.target.value.slice(0, NOTE_MAX))}
                placeholder={verdict && verdict.tone !== "ok" ? "Vì sao lệch két?" : "Vd: đã nộp tiền cho chủ"}
                disabled={saving}
                autoComplete="off"
              />
              <p className={TEXT_SUB}>Lệch két vẫn kết ca được — số chênh lệch và ghi chú được lưu lại. Kết ca rồi không sửa được số.</p>
            </div>

            {error && (
              <p role="alert" className="text-sm text-red-500">
                {error}
              </p>
            )}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
                Chưa kết
              </Button>
              <Button type="submit" disabled={counted === "" || saving} data-testid="pos-shift-close-submit">
                {saving && <Loader2 className="size-4 animate-spin" />}
                Kết ca
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
