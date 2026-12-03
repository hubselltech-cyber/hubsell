"use client";

import * as React from "react";
import { Loader2, StickyNote } from "lucide-react";

import { Button } from "@/components/ui/button";
import { CurrencyInput } from "@/components/ui/currency-input";
import { Input } from "@/components/ui/input";
import { Segmented } from "@/components/ui/segmented";
import { formatNumber, formatVND } from "@/lib/format";
import {
  cashSuggestions,
  POS_NOTE_MAX,
  type PosCart,
  type PosCartTotals,
  type PosPayMethod,
  type PosPaymentView,
} from "@/lib/pos-cart";
import { TEXT_SUB } from "@/lib/typography";
import { cn } from "@/lib/utils";

function Kbd({ children }: { children: React.ReactNode }) {
  return <kbd className="rounded border bg-muted px-1 py-px font-mono text-[10px] font-normal text-muted-foreground">{children}</kbd>;
}

const MONEY_INPUT = "h-8 w-36 text-right font-medium tabular-nums md:text-sm";

/**
 * id của hai ô mà phím tắt nhảy tới (F2 khách đưa, F6 giảm giá). Dùng id chứ không dùng ref: CurrencyInput giữ ref
 * riêng của nó để đặt lại con trỏ khi chấm hàng nghìn.
 */
export const POS_CASH_INPUT_ID = "pos-cash";
export const POS_DISCOUNT_INPUT_ID = "pos-discount";

/**
 * KHỐI THANH TOÁN — chân cố định của cột hóa đơn (docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 5, 15 điểm 15–17):
 * số món + Ghi chú · Giảm giá (F6) · KHÁCH CẦN TRẢ · phương thức · Khách đưa (F2) + gợi ý mệnh giá · Tiền thừa /
 * Còn thiếu · nút Thanh toán (F9). Không làm tròn tự động. Khách lẻ đưa thiếu thì nút mờ (kèm lối "Chọn khách để
 * ghi nợ"); hóa đơn CÓ KHÁCH đưa thiếu thì phần thiếu thành "Ghi nợ" và nút đổi chữ nói rõ số nợ (lát 2).
 * Khối này chỉ HIỆN và báo thay đổi lên — mọi phép tính nằm ở lib/pos-cart.
 *
 * CHIỀU CAO là thứ quý nhất ở đây: khối này đứng dưới danh sách hàng của hóa đơn, cao thêm 30 px là mất một phần
 * ba dòng hàng trên màn 1366×768. Vì vậy "Tổng tiền hàng" KHÔNG có dòng riêng — chưa giảm giá thì nó bằng đúng
 * "Khách cần trả"; có giảm giá thì hiện thành dòng nhỏ "tổng hàng − giảm" ngay dưới số cần trả.
 */
export function PosPaymentPanel({
  cart,
  totals,
  payment,
  hasBank,
  isOwner,
  submitting,
  onDiscount,
  onMethod,
  onCash,
  onTransferPart,
  onNote,
  onPay,
  onOpenBank,
  onChooseCustomer,
}: {
  cart: PosCart;
  totals: PosCartTotals;
  payment: PosPaymentView;
  hasBank: boolean;
  isOwner: boolean;
  submitting: boolean;
  onDiscount: (discount: number) => void;
  onMethod: (method: PosPayMethod) => void;
  onCash: (cash: number | null) => void;
  onTransferPart: (transfer: number) => void;
  onNote: (note: string) => void;
  onPay: () => void;
  onOpenBank: () => void;
  /** Mở hộp chọn khách (khách lẻ đang trả thiếu → chọn khách để ghi nợ). */
  onChooseCustomer: () => void;
}) {
  const [noteOpen, setNoteOpen] = React.useState(false);
  // Chuyển sang hóa đơn khác: ô ghi chú mở sẵn nếu hóa đơn đó đã có ghi chú.
  React.useEffect(() => setNoteOpen(cart.note !== ""), [cart.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const empty = totals.lineCount === 0;
  const takesCash = cart.payMethod !== "TRANSFER";
  const takesTransfer = cart.payMethod !== "CASH";
  const suggestions = takesCash && !empty ? cashSuggestions(payment.cashNeeded) : [];

  let result: React.ReactNode = null;
  if (!empty) {
    if (payment.issue === "SHORT") {
      result = (
        <div>
          <ResultRow label="Còn thiếu" value={formatVND(payment.shortBy)} tone="bad" />
          <p className={cn(TEXT_SUB, "text-right")}>
            Khách muốn nợ phần này?{" "}
            <button type="button" onClick={onChooseCustomer} className="font-medium text-slate-900 underline underline-offset-4">
              Chọn khách để ghi nợ (F4)
            </button>
          </p>
        </div>
      );
    } else if (payment.issue === "TRANSFER_OVER") {
      result = <p className="text-sm text-red-500">Phần chuyển khoản đang lớn hơn số khách cần trả.</p>;
    } else if (payment.issue === "TOO_LARGE") {
      result = <p className="text-sm text-red-500">Tổng tiền hàng vượt mức một hóa đơn ghi được — tách thành nhiều hóa đơn.</p>;
    } else if (payment.issue === "MIXED_ONE_SIDED") {
      result = <p className={TEXT_SUB}>Nhập phần khách chuyển khoản (nhỏ hơn số cần trả) — phần còn lại thu tiền mặt.</p>;
    } else if (payment.debt > 0 && payment.issue === null) {
      result = <ResultRow label={`Ghi nợ cho ${cart.customer?.name ?? "khách"}`} value={formatVND(payment.debt)} tone="bad" />;
    } else if (takesCash) {
      result = <ResultRow label="Tiền thừa trả khách" value={formatVND(payment.change)} tone={payment.change > 0 ? "good" : "idle"} />;
    }
  }

  return (
    <div className="shrink-0 space-y-2 border-t bg-card px-3 py-2.5">
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-3 text-sm">
          <span className="flex min-w-0 items-center gap-1.5 text-slate-700">
            <span className="shrink-0 whitespace-nowrap tabular-nums">{empty ? "Chưa có món" : `${formatNumber(totals.totalQuantity)} món`}</span>
            <button
              type="button"
              onClick={() => setNoteOpen((v) => !v)}
              aria-expanded={noteOpen}
              title="Ghi chú cho hóa đơn này"
              className={cn(
                "flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-xs outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50",
                cart.note ? "text-slate-900" : "text-muted-foreground"
              )}
            >
              <StickyNote className="size-3.5" />
              Ghi chú
            </button>
          </span>
          <span className="flex shrink-0 items-center gap-2">
            <label htmlFor={POS_DISCOUNT_INPUT_ID} className="flex items-center gap-1.5 text-slate-700">
              Giảm giá <Kbd>F6</Kbd>
            </label>
            <CurrencyInput
              id={POS_DISCOUNT_INPUT_ID}
              value={cart.discount ? String(cart.discount) : ""}
              onValueChange={(d) => onDiscount(d === "" ? 0 : Number(d))}
              onFocus={(e) => e.currentTarget.select()}
              placeholder="0"
              disabled={empty}
              className={cn(MONEY_INPUT, "w-28")}
            />
          </span>
        </div>
        {noteOpen && (
          <Input
            value={cart.note}
            onChange={(e) => onNote(e.target.value)}
            maxLength={POS_NOTE_MAX}
            placeholder="Ghi chú hóa đơn (không bắt buộc)"
            aria-label="Ghi chú hóa đơn"
            className="h-8"
          />
        )}
      </div>

      <div className="border-t pt-2">
        <div className="flex items-baseline justify-between gap-3">
          <span className="text-sm font-medium text-slate-900">Khách cần trả</span>
          <span className="text-2xl font-bold tabular-nums text-slate-900" data-testid="pos-total">
            {formatVND(totals.total)}
          </span>
        </div>
        {totals.discount > 0 && (
          <p className={cn(TEXT_SUB, "text-right tabular-nums")} data-testid="pos-subtotal">
            Tổng tiền hàng {formatVND(totals.subtotal)} − giảm {formatVND(totals.discount)}
          </p>
        )}
      </div>

      <Segmented<PosPayMethod>
        ariaLabel="Phương thức thanh toán"
        value={cart.payMethod}
        onChange={onMethod}
        items={[
          { key: "CASH", label: "Tiền mặt" },
          { key: "TRANSFER", label: "Chuyển khoản" },
          { key: "MIXED", label: "Kết hợp" },
        ]}
        className="flex w-full [&>button]:flex-1 [&>button]:justify-center [&>button]:px-2"
      />

      {takesTransfer && !hasBank && (
        <p className={TEXT_SUB}>
          Quầy chưa cài tài khoản nhận tiền nên chưa hiện được mã QR cho khách quét.{" "}
          {isOwner ? (
            <button type="button" onClick={onOpenBank} className="font-medium text-slate-900 underline underline-offset-4">
              Cài tài khoản nhận tiền
            </button>
          ) : (
            "Nhờ chủ shop cài ở màn này."
          )}
        </p>
      )}

      {cart.payMethod === "MIXED" && (
        <div className="flex items-center justify-between gap-3 text-sm">
          <label htmlFor="pos-transfer-part" className="text-slate-700">
            Khách chuyển khoản
          </label>
          <CurrencyInput
            id="pos-transfer-part"
            value={cart.transferPart ? String(cart.transferPart) : ""}
            onValueChange={(d) => onTransferPart(d === "" ? 0 : Number(d))}
            onFocus={(e) => e.currentTarget.select()}
            placeholder="0"
            disabled={empty}
            className={MONEY_INPUT}
          />
        </div>
      )}

      {takesCash && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-3 text-sm">
            <label htmlFor={POS_CASH_INPUT_ID} className="flex items-center gap-2 text-slate-700">
              {cart.payMethod === "MIXED" ? "Tiền mặt khách đưa" : "Khách đưa"} <Kbd>F2</Kbd>
            </label>
            <CurrencyInput
              id={POS_CASH_INPUT_ID}
              value={cart.cashTendered === null ? "" : String(cart.cashTendered)}
              onValueChange={(d) => onCash(d === "" ? null : Number(d))}
              onFocus={(e) => e.currentTarget.select()}
              // Bỏ trống = khách đưa đủ: ô hiện mờ đúng số cần thu, thu ngân không phải gõ lại.
              placeholder={empty ? "0" : formatNumber(payment.cashNeeded)}
              disabled={empty}
              className={MONEY_INPUT}
            />
          </div>
          {(suggestions.length > 0 || (cart.customer !== null && !empty && payment.cashNeeded > 0)) && (
            <div className="flex flex-wrap justify-end gap-1.5" aria-label="Gợi ý tiền khách đưa">
              {cart.customer !== null && !empty && payment.cashNeeded > 0 && (
                <button
                  type="button"
                  onClick={() => onCash(0)}
                  title="Khách chưa trả phần tiền mặt — ghi nợ"
                  className={cn(
                    "h-7 rounded-md border px-2 text-xs outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50",
                    cart.cashTendered === 0 ? "border-red-500 bg-red-500 text-white" : "bg-background text-slate-700 hover:bg-muted"
                  )}
                >
                  Nợ lại
                </button>
              )}
              {suggestions.map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => onCash(v)}
                  className={cn(
                    "h-7 rounded-md border px-2 text-xs tabular-nums outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50",
                    cart.cashTendered === v ? "border-primary bg-primary text-primary-foreground" : "bg-background text-slate-700 hover:bg-muted"
                  )}
                >
                  {formatNumber(v)}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {result}

      <Button
        size="lg"
        className="h-11 w-full gap-2 text-base"
        disabled={payment.issue !== null || submitting}
        onClick={onPay}
        data-testid="pos-pay"
      >
        {submitting && <Loader2 className="size-5 animate-spin" />}
        <span className="min-w-0 truncate">{payment.debt > 0 && payment.issue === null ? `Thanh toán · ghi nợ ${formatVND(payment.debt)}` : "Thanh toán"}</span>
        <kbd className="rounded border border-primary-foreground/30 px-1.5 py-px font-mono text-xs font-normal opacity-80">F9</kbd>
      </Button>
    </div>
  );
}

function ResultRow({ label, value, tone }: { label: string; value: string; tone: "good" | "bad" | "idle" }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className={cn("min-w-0 truncate text-sm", tone === "bad" ? "font-medium text-red-500" : "text-slate-700")} title={label}>
        {label}
      </span>
      <span
        data-testid="pos-result"
        className={cn(
          "shrink-0 text-xl font-bold tabular-nums",
          tone === "good" && "text-emerald-500",
          tone === "bad" && "text-red-500",
          tone === "idle" && "text-slate-500"
        )}
      >
        {value}
      </span>
    </div>
  );
}
