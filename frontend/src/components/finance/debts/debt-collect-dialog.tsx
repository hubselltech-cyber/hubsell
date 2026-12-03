"use client";

import * as React from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

import { QrFrame, tryBuildVietQr } from "@/components/pos/pos-transfer-dialog";
import { Button } from "@/components/ui/button";
import { CurrencyInput } from "@/components/ui/currency-input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Segmented } from "@/components/ui/segmented";
import { ApiError, apiErrorMessage, type DebtCollectInput, type DebtMethod, type DebtWriteResult, type PosBank } from "@/lib/api";
import { formatVND } from "@/lib/format";
import { newCartId } from "@/lib/pos-cart";
import { collectTransferContent } from "@/lib/pos-print";
import { TEXT_SUB } from "@/lib/typography";

/** Khách đang được thu nợ — đủ để hộp hiện tên và số nợ. */
export interface DebtCollectTarget {
  id: string;
  name: string;
  phone: string | null;
  debtBalance: number;
}

/**
 * HỘP THU NỢ — dùng chung cho màn Bán tại quầy (thu ngân) và màn Công nợ (kế toán); hai nơi gọi hai địa chỉ máy
 * chủ khác nhau nên hàm gọi truyền vào qua `collect`.
 *
 * Luật (docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 24): không thu quá số đang nợ (không có "tiền trả trước");
 * tiền thu tự trừ vào chứng từ nợ CŨ NHẤT trước. Mỗi lần mở hộp có một khóa chống bấm đúp — bấm lại sau khi rớt
 * mạng không ghi hai lần.
 */
export function DebtCollectDialog({
  target,
  bank,
  collect,
  onDone,
  onClose,
}: {
  target: DebtCollectTarget | null;
  /** Tài khoản nhận tiền của quầy để vẽ mã QR; null = không hiện mã. */
  bank: PosBank | null;
  collect: (customerId: string, input: DebtCollectInput) => Promise<DebtWriteResult>;
  onDone: (result: DebtWriteResult) => void;
  onClose: () => void;
}) {
  const [shown, setShown] = React.useState<DebtCollectTarget | null>(target);
  const [amount, setAmount] = React.useState("");
  const [method, setMethod] = React.useState<DebtMethod>("CASH");
  const [note, setNote] = React.useState("");
  const [clientRef, setClientRef] = React.useState("");
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  /** Số nợ mới nhất hộp biết (máy chủ báo lại khi thu quá). */
  const [balance, setBalance] = React.useState(0);

  const targetId = target?.id ?? null;
  React.useEffect(() => {
    if (!target) return;
    setShown(target);
    setBalance(target.debtBalance);
    setAmount(target.debtBalance > 0 ? String(target.debtBalance) : "");
    setMethod("CASH");
    setNote("");
    setError(null);
    setClientRef(newCartId());
  }, [targetId]); // eslint-disable-line react-hooks/exhaustive-deps

  const value = amount === "" ? 0 : Number(amount);
  const over = value > balance;
  const valid = value > 0 && !over;
  const qr = method === "TRANSFER" && bank && valid ? tryBuildVietQr(bank, value, collectTransferContent(clientRef)) : null;

  async function submit() {
    if (!shown || !valid || saving) return;
    setSaving(true);
    setError(null);
    try {
      const result = await collect(shown.id, { amount: value, method, note: note.trim() || null, clientRef });
      const collected = Math.abs(result.entry.amount);
      if (result.replayed && collected !== value) {
        toast.info(`Lần bấm trước đã ghi thu ${formatVND(collected)} — không ghi thêm lần nữa.`);
      } else {
        toast.success(
          result.customer.debtBalance > 0
            ? `Đã thu ${formatVND(collected)} của ${shown.name}. Còn nợ ${formatVND(result.customer.debtBalance)}.`
            : `Đã thu ${formatVND(collected)} của ${shown.name}. Khách hết nợ.`
        );
      }
      onDone(result);
      onClose();
    } catch (err) {
      if (err instanceof ApiError && err.code === "OVER_BALANCE") {
        const max = Number(err.body?.maxAmount ?? 0);
        setBalance(max);
        setAmount(max > 0 ? String(max) : "");
        setError(max > 0 ? `Khách chỉ còn nợ ${formatVND(max)} (vừa có lần thu khác). Đã sửa số tiền — kiểm lại rồi bấm ghi nhận.` : "Khách đã hết nợ.");
      } else {
        setError(apiErrorMessage(err, "Chưa ghi được lần thu. Bấm lại — hệ thống không ghi trùng."));
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={target !== null} onOpenChange={(next) => !next && !saving && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Thu nợ</DialogTitle>
          <DialogDescription>
            <span className="font-medium text-slate-900">{shown?.name}</span>
            {shown?.phone ? ` · ${shown.phone}` : ""} — đang nợ <span className="font-medium text-slate-900">{formatVND(balance)}</span>
          </DialogDescription>
        </DialogHeader>

        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <div className="grid gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="debt-collect-amount">Số tiền thu</Label>
              {balance > 0 && value !== balance && (
                <button type="button" onClick={() => setAmount(String(balance))} className="text-xs font-medium text-slate-900 underline underline-offset-4">
                  Thu hết {formatVND(balance)}
                </button>
              )}
            </div>
            <CurrencyInput
              id="debt-collect-amount"
              value={amount}
              onValueChange={setAmount}
              onFocus={(e) => e.currentTarget.select()}
              placeholder="0"
              disabled={saving}
              autoFocus
              aria-invalid={over}
              className="h-10 text-right text-lg font-semibold tabular-nums md:text-lg"
            />
            {over ? (
              <p className="text-xs text-red-500">Lớn hơn số khách đang nợ ({formatVND(balance)}).</p>
            ) : (
              valid && <p className={TEXT_SUB}>Sau lần thu này khách còn nợ {formatVND(balance - value)}.</p>
            )}
          </div>

          <Segmented<DebtMethod>
            ariaLabel="Hình thức thu"
            value={method}
            onChange={setMethod}
            items={[
              { key: "CASH", label: "Tiền mặt" },
              { key: "TRANSFER", label: "Chuyển khoản" },
            ]}
            className="flex w-full [&>button]:flex-1 [&>button]:justify-center"
          />

          {qr && (
            <div className="space-y-1.5 rounded-xl border bg-muted/40 p-3">
              <QrFrame value={qr} size={148} />
              <p className="text-center text-sm text-slate-700">
                Khách quét để chuyển <span className="font-medium text-slate-900">{formatVND(value)}</span>. Xem tiền đã về rồi mới bấm ghi nhận.
              </p>
            </div>
          )}

          <div className="grid gap-1.5">
            <Label htmlFor="debt-collect-note">Ghi chú (không bắt buộc)</Label>
            <Input id="debt-collect-note" value={note} onChange={(e) => setNote(e.target.value.slice(0, 300))} disabled={saving} autoComplete="off" />
          </div>

          {error && (
            <p role="alert" className="text-sm text-red-500">
              {error}
            </p>
          )}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
              Hủy
            </Button>
            <Button type="submit" disabled={!valid || saving}>
              {saving && <Loader2 className="size-4 animate-spin" />}
              {valid ? `Ghi nhận đã thu ${formatVND(value)}` : "Ghi nhận đã thu"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
