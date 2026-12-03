"use client";

import * as React from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { CurrencyInput } from "@/components/ui/currency-input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Segmented } from "@/components/ui/segmented";
import {
  ApiError,
  apiErrorMessage,
  createDebtCustomer,
  recordDebtDoc,
  updateDebtCustomer,
  voidDebtPayment,
  type DebtCustomer,
  type DebtEntry,
  type DebtWriteResult,
} from "@/lib/api";
import { formatDateTime, formatVND } from "@/lib/format";
import { newCartId } from "@/lib/pos-cart";
import { TEXT_SUB } from "@/lib/typography";

// Các hộp NHẬP LIỆU của màn Công nợ (lát 2, docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 24). Sổ nợ chỉ GHI THÊM:
// không có nút sửa / xóa một dòng đã ghi — ghi nhầm thì "Điều chỉnh" (kèm lý do) hoặc "Hủy lần thu".

/** Hôm nay theo lịch máy, dạng yyyy-MM-dd cho ô ngày. */
function todayInput(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Thêm / sửa thông tin một khách. `customer` null = thêm mới. */
export function DebtCustomerFormDialog({
  open,
  customer,
  onSaved,
  onClose,
}: {
  open: boolean;
  customer: DebtCustomer | null;
  onSaved: (customer: DebtCustomer) => void;
  onClose: () => void;
}) {
  const [name, setName] = React.useState("");
  const [phone, setPhone] = React.useState("");
  const [note, setNote] = React.useState("");
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    setName(customer?.name ?? "");
    setPhone(customer?.phone ?? "");
    setNote(customer?.note ?? "");
    setError(null);
  }, [open, customer]);

  async function save() {
    if (!name.trim() || saving) return;
    setSaving(true);
    setError(null);
    try {
      const input = { name: name.trim(), phone: phone.trim() || null, note: note.trim() || null };
      const res = customer ? await updateDebtCustomer(customer.id, input) : await createDebtCustomer(input);
      toast.success(customer ? "Đã lưu thông tin khách." : `Đã thêm khách ${res.customer.name}.`);
      onSaved(res.customer);
      onClose();
    } catch (err) {
      if (err instanceof ApiError && err.code === "PHONE_EXISTS") {
        const other = err.body?.customer as DebtCustomer | undefined;
        setError(other ? `Số điện thoại này đã thuộc về khách “${other.name}”. Mỗi số chỉ gắn cho một khách.` : err.message);
      } else {
        setError(apiErrorMessage(err, "Chưa lưu được."));
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !saving && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{customer ? "Sửa thông tin khách" : "Thêm khách hàng"}</DialogTitle>
          <DialogDescription>Chỉ cần tên. Số điện thoại giúp thu ngân tìm khách nhanh ở màn bán.</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <div className="grid gap-1.5">
            <Label htmlFor="debt-customer-name">Tên khách</Label>
            <Input id="debt-customer-name" value={name} onChange={(e) => setName(e.target.value.slice(0, 120))} disabled={saving} autoComplete="off" autoFocus />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="debt-customer-phone">Số điện thoại</Label>
            <Input
              id="debt-customer-phone"
              value={phone}
              onChange={(e) => setPhone(e.target.value.slice(0, 20))}
              disabled={saving}
              inputMode="tel"
              autoComplete="off"
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="debt-customer-note">Ghi chú</Label>
            <Input id="debt-customer-note" value={note} onChange={(e) => setNote(e.target.value.slice(0, 300))} disabled={saving} autoComplete="off" />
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
            <Button type="submit" disabled={!name.trim() || saving}>
              {saving && <Loader2 className="size-4 animate-spin" />}
              Lưu
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export type DebtDocMode = "OPENING" | "ADJUST";

/**
 * NỢ ĐẦU KỲ (khách đã nợ từ trước khi dùng Hubsell) hoặc ĐIỀU CHỈNH (sửa một số ghi nhầm — bắt buộc lý do).
 * Điều chỉnh giảm không được quá số đang nợ (máy chủ chặn).
 */
export function DebtDocDialog({
  mode,
  customer,
  onDone,
  onClose,
}: {
  mode: DebtDocMode | null;
  customer: DebtCustomer;
  onDone: (result: DebtWriteResult) => void;
  onClose: () => void;
}) {
  const [shown, setShown] = React.useState<DebtDocMode>(mode ?? "OPENING");
  const [amount, setAmount] = React.useState("");
  const [direction, setDirection] = React.useState<"UP" | "DOWN">("UP");
  const [date, setDate] = React.useState(todayInput());
  const [note, setNote] = React.useState("");
  const [clientRef, setClientRef] = React.useState("");
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!mode) return;
    setShown(mode);
    setAmount("");
    setDirection("UP");
    setDate(todayInput());
    setNote("");
    setError(null);
    setClientRef(newCartId());
  }, [mode]);

  const value = amount === "" ? 0 : Number(amount);
  const adjust = shown === "ADJUST";
  const down = adjust && direction === "DOWN";
  const over = down && value > customer.debtBalance;
  const valid = value > 0 && !over && (!adjust || note.trim().length >= 2) && date !== "" && date <= todayInput();
  const after = customer.debtBalance + (down ? -value : value);

  async function save() {
    if (!valid || saving) return;
    setSaving(true);
    setError(null);
    try {
      const result = await recordDebtDoc(customer.id, {
        kind: shown,
        amount: value,
        ...(adjust ? { direction } : {}),
        date,
        note: note.trim() || null,
        clientRef,
      });
      toast.success(
        result.replayed
          ? "Lần bấm trước đã ghi rồi — không ghi thêm."
          : `${adjust ? "Đã điều chỉnh" : "Đã ghi nợ đầu kỳ"}. ${customer.name} đang nợ ${formatVND(result.customer.debtBalance)}.`
      );
      onDone(result);
      onClose();
    } catch (err) {
      setError(apiErrorMessage(err, "Chưa ghi được. Bấm lại — hệ thống không ghi trùng."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={mode !== null} onOpenChange={(next) => !next && !saving && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{adjust ? "Điều chỉnh công nợ" : "Ghi nợ đầu kỳ"}</DialogTitle>
          <DialogDescription>
            <span className="font-medium text-slate-900">{customer.name}</span> — đang nợ{" "}
            <span className="font-medium text-slate-900">{formatVND(customer.debtBalance)}</span>.{" "}
            {adjust
              ? "Dùng khi sổ ghi sai (không phải khách trả tiền — khách trả thì bấm Thu nợ)."
              : "Số khách đã nợ từ trước khi shop dùng Hubsell."}
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          {adjust && (
            <Segmented<"UP" | "DOWN">
              ariaLabel="Chiều điều chỉnh"
              value={direction}
              onChange={setDirection}
              items={[
                { key: "UP", label: "Tăng nợ" },
                { key: "DOWN", label: "Giảm nợ" },
              ]}
              className="flex w-full [&>button]:flex-1 [&>button]:justify-center"
            />
          )}
          <div className="grid gap-1.5">
            <Label htmlFor="debt-doc-amount">Số tiền</Label>
            <CurrencyInput
              id="debt-doc-amount"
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
              <p className="text-xs text-red-500">Không giảm quá số khách đang nợ ({formatVND(customer.debtBalance)}).</p>
            ) : (
              value > 0 && <p className={TEXT_SUB}>Sau khi ghi, khách nợ {formatVND(after)}.</p>
            )}
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="debt-doc-date">Ngày phát sinh</Label>
            <Input id="debt-doc-date" type="date" value={date} max={todayInput()} onChange={(e) => setDate(e.target.value)} disabled={saving} className="w-44" />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="debt-doc-note">{adjust ? "Lý do (bắt buộc)" : "Ghi chú (không bắt buộc)"}</Label>
            <Input
              id="debt-doc-note"
              value={note}
              onChange={(e) => setNote(e.target.value.slice(0, 300))}
              disabled={saving}
              autoComplete="off"
              placeholder={adjust ? "Vd: ghi nhầm số tiền hóa đơn ngày 01/12" : "Vd: nợ từ sổ giấy tháng 11"}
            />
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
              {adjust ? "Ghi điều chỉnh" : "Ghi nợ đầu kỳ"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** HỦY MỘT LẦN THU ghi nhầm: số nợ quay lại như trước lần thu đó. Bắt buộc lý do; dòng thu cũ vẫn nằm trong sổ (gạch đi). */
export function DebtVoidDialog({
  entry,
  onDone,
  onClose,
}: {
  entry: DebtEntry | null;
  onDone: (result: DebtWriteResult) => void;
  onClose: () => void;
}) {
  const [shown, setShown] = React.useState<DebtEntry | null>(entry);
  if (entry !== null && entry !== shown) setShown(entry);
  const [reason, setReason] = React.useState("");
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const entryId = entry?.id ?? null;
  React.useEffect(() => {
    setReason("");
    setError(null);
  }, [entryId]);

  async function confirm() {
    if (!shown || reason.trim().length < 2 || saving) return;
    setSaving(true);
    setError(null);
    try {
      const result = await voidDebtPayment(shown.id, reason.trim());
      toast.success(`Đã hủy lần thu ${formatVND(Math.abs(shown.amount))}. Khách đang nợ ${formatVND(result.customer.debtBalance)}.`);
      onDone(result);
      onClose();
    } catch (err) {
      setError(apiErrorMessage(err, "Chưa hủy được lần thu."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={entry !== null} onOpenChange={(next) => !next && !saving && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Hủy lần thu này?</DialogTitle>
          <DialogDescription>
            Lần thu <span className="font-medium text-slate-900">{formatVND(Math.abs(shown?.amount ?? 0))}</span>
            {shown ? ` lúc ${formatDateTime(shown.occurredAt)}` : ""} sẽ bị hủy: số nợ của khách tăng lại đúng ngần đó, và sổ quỹ quầy ghi một dòng trả lại
            tiền.
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void confirm();
          }}
        >
          <div className="grid gap-1.5">
            <Label htmlFor="debt-void-reason">Lý do</Label>
            <Input
              id="debt-void-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value.slice(0, 200))}
              disabled={saving}
              autoComplete="off"
              autoFocus
              placeholder="Vd: ghi nhầm khách, nhập sai số tiền"
            />
          </div>
          {error && (
            <p role="alert" className="text-sm text-red-500">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
              Không hủy nữa
            </Button>
            <Button type="submit" variant="destructive" disabled={reason.trim().length < 2 || saving}>
              {saving && <Loader2 className="size-4 animate-spin" />}
              Hủy lần thu
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
