"use client";

import * as React from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

import { SupplierPicker, supplierChoiceToParams, type SupplierChoice } from "@/components/products/suppliers/supplier-picker";
import { Button } from "@/components/ui/button";
import { CurrencyInput } from "@/components/ui/currency-input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { apiErrorMessage, recordSupplierOpeningDebt } from "@/lib/api";
import { formatVND } from "@/lib/format";
import { newCartId } from "@/lib/pos-cart";
import { qk } from "@/lib/query-keys";
import { TEXT_SUB } from "@/lib/typography";
import { useInvalidate } from "@/lib/use-api-query";

/** Trần một khoản nợ đầu kỳ (đ) — cùng trần với một lần trả tiền nhà cung cấp ở máy chủ. */
const AMOUNT_MAX = 10_000_000_000;

/** Hôm nay theo lịch máy, dạng yyyy-MM-dd cho ô ngày. */
function todayInput(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/**
 * GHI NỢ ĐẦU KỲ NHÀ CUNG CẤP (06/12/2026, docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 43): shop đã nợ nhà cung cấp từ
 * TRƯỚC khi dùng Hubsell (chuyển từ phần mềm khác / sổ giấy sang). Mỗi lần ghi là một khoản riêng có số DK-…, trả dần
 * bằng hộp trả tiền sẵn có; một nhà ghi được nhiều khoản (mỗi hóa đơn cũ một khoản). Không cộng tồn kho, không đổi
 * giá vốn. Nhà cung cấp chưa có trong danh bạ thì gõ tên — máy chủ tạo luôn khi ghi.
 * Mỗi lần mở hộp sinh một khóa chống bấm đúp; lỗi mạng rồi bấm lại vẫn dùng khóa đó nên không ghi trùng.
 */
export function SupplierOpeningDebtDialog({
  open,
  debtById,
  onDone,
  onClose,
}: {
  open: boolean;
  /** Còn nợ hiện tại của từng nhà cung cấp — để nói trước "sau khi ghi, shop nợ bao nhiêu". */
  debtById: Map<string, number>;
  onDone: (supplierId: string) => void;
  onClose: () => void;
}) {
  const invalidate = useInvalidate();
  const [supplier, setSupplier] = React.useState<SupplierChoice | null>(null);
  const [amount, setAmount] = React.useState("");
  const [date, setDate] = React.useState(todayInput());
  const [note, setNote] = React.useState("");
  const [clientRef, setClientRef] = React.useState("");
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    setSupplier(null);
    setAmount("");
    setDate(todayInput());
    setNote("");
    setError(null);
    setClientRef(newCartId());
  }, [open]);

  const value = amount === "" ? 0 : Number(amount);
  const supplierName = supplier?.name.trim() ?? "";
  const over = value > AMOUNT_MAX;
  const valid = supplierName !== "" && value > 0 && !over && date !== "" && date <= todayInput();
  const before = supplier?.id ? (debtById.get(supplier.id) ?? 0) : 0;

  async function save() {
    if (!valid || saving) return;
    setSaving(true);
    setError(null);
    try {
      const r = await recordSupplierOpeningDebt({
        ...supplierChoiceToParams(supplier),
        amount: value,
        date,
        note: note.trim() || undefined,
        clientRef,
      });
      toast.success(
        r.replayed
          ? "Lần bấm trước đã ghi rồi — không ghi thêm."
          : `Đã ghi nợ đầu kỳ ${r.voucher.code}. Shop đang nợ ${r.supplier.name} ${formatVND(r.supplierDebt)}.`
      );
      await invalidate(qk.stockVouchersAll(), qk.suppliersAll());
      onDone(r.supplier.id);
      onClose();
    } catch (err) {
      setError(apiErrorMessage(err, "Chưa ghi được. Bấm lại — hệ thống không ghi trùng."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !saving && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Ghi nợ đầu kỳ nhà cung cấp</DialogTitle>
          <DialogDescription>Số shop đã nợ nhà cung cấp từ trước khi dùng Hubsell. Không cộng tồn kho, không đổi giá vốn.</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          {/* Câu "nhà cung cấp mới" của ô chọn nằm tuyệt đối dưới ô → chừa sẵn một dòng để không đè ô Số tiền. */}
          <div className="grid gap-1.5 pb-5">
            <Label htmlFor="supplier-opening-supplier">Nhà cung cấp</Label>
            <SupplierPicker
              id="supplier-opening-supplier"
              value={supplier}
              onChange={setSupplier}
              disabled={saving}
              newHint="Nhà cung cấp mới — sẽ lưu vào danh bạ khi ghi."
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="supplier-opening-amount">Số tiền đang nợ</Label>
            <CurrencyInput
              id="supplier-opening-amount"
              value={amount}
              onValueChange={setAmount}
              onFocus={(e) => e.currentTarget.select()}
              placeholder="0"
              disabled={saving}
              aria-invalid={over}
              className="h-10 text-right text-lg font-semibold tabular-nums md:text-lg"
            />
            {over ? (
              <p className="text-xs text-red-500">Một khoản tối đa {formatVND(AMOUNT_MAX)} — khoản lớn hơn thì tách làm nhiều lần ghi.</p>
            ) : (
              value > 0 && supplierName !== "" && <p className={TEXT_SUB}>Sau khi ghi, shop nợ nhà cung cấp này {formatVND(before + value)}.</p>
            )}
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="supplier-opening-date">Ngày phát sinh</Label>
            <Input
              id="supplier-opening-date"
              type="date"
              value={date}
              max={todayInput()}
              onChange={(e) => setDate(e.target.value)}
              disabled={saving}
              className="w-44"
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="supplier-opening-note">Ghi chú (không bắt buộc)</Label>
            <Input
              id="supplier-opening-note"
              value={note}
              onChange={(e) => setNote(e.target.value.slice(0, 200))}
              disabled={saving}
              autoComplete="off"
              placeholder="Vd: hóa đơn 0123 ngày 15/11, nợ từ sổ giấy"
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
              Ghi nợ đầu kỳ
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
