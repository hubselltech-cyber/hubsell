"use client";

import * as React from "react";
import { Loader2, Minus, Plus } from "lucide-react";

import { PosEInvoiceNote } from "@/components/pos/sales/pos-einvoice-note";
import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Segmented } from "@/components/ui/segmented";
import { ApiError, apiErrorMessage, createPosReturn, type PosReturn, type PosSale } from "@/lib/api";
import { formatNumber, formatVND } from "@/lib/format";
import { newCartId } from "@/lib/pos-cart";
import { previewReturn, splitReturnMoney } from "@/lib/pos-return";
import { TEXT_SUB } from "@/lib/typography";
import { cn } from "@/lib/utils";

/** Lý do trả hay gặp ở quầy — bấm là điền, vẫn sửa / gõ thêm được. */
const RETURN_REASONS = ["Khách đổi ý", "Sai cỡ / sai màu", "Hàng lỗi", "Bán nhầm hàng"];
const RETURN_REASON_MAX = 200;

/** Mã lỗi nghĩa là hóa đơn trên màn hình đã cũ (máy khác vừa thu nợ / trả hàng / hủy) → phải đọc lại hóa đơn. */
const STALE_CODES = new Set(["RETURN_VALUE_MISMATCH", "REFUND_MISMATCH", "OVER_QUANTITY", "SALE_CANCELLED", "UNKNOWN_LINE"]);

/**
 * PHIẾU TRẢ HÀNG của một hóa đơn quầy (lát 3, docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 26) — nằm TRONG hộp chi tiết
 * hóa đơn. Thu ngân chọn số lượng trả từng món; màn hình nói RÕ TỪNG SỐ trước khi bấm: giá trị hàng trả (đã chia
 * giảm giá của hóa đơn), bao nhiêu trừ vào nợ còn lại của chính hóa đơn, bao nhiêu trả lại khách và bằng gì.
 * Máy chủ tính lại hai số đó; lệch thì từ chối và hộp tự đọc lại hóa đơn — không bao giờ trả tiền theo số đã cũ.
 */
export function PosReturnForm({
  sale,
  onBack,
  onDone,
  onStale,
}: {
  sale: PosSale;
  onBack: () => void;
  onDone: (result: { ret: PosReturn; sale: PosSale; returns: PosReturn[]; replayed: boolean }) => void;
  /** Hóa đơn trên màn hình đã cũ — nơi gọi đọc lại từ máy chủ. */
  onStale: () => void;
}) {
  // Một khóa chống bấm đúp cho cả lần mở hộp này: bấm lại sau lỗi mạng không sinh phiếu thứ hai.
  const [clientRef] = React.useState(() => newCartId());
  const [picks, setPicks] = React.useState<Record<string, number>>({});
  const [reason, setReason] = React.useState("");
  const [method, setMethod] = React.useState<"CASH" | "TRANSFER">("CASH");
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const returnable = sale.lines.filter((l) => l.quantity - l.returnedQuantity > 0);
  const preview = previewReturn(sale.lines, sale.discount, picks);
  const money = splitReturnMoney(preview.goodsValue, sale.debtRemaining ?? 0, sale.paidNet ?? sale.paidAmount);
  const allPicked = returnable.every((l) => (picks[l.orderItemId] ?? 0) === l.quantity - l.returnedQuantity);

  const setPick = (orderItemId: string, max: number, next: number) =>
    setPicks((old) => ({ ...old, [orderItemId]: Math.min(max, Math.max(0, Number.isFinite(next) ? Math.trunc(next) : 0)) }));

  async function submit() {
    if (preview.totalQuantity === 0 || reason.trim().length < 2 || saving) return;
    setSaving(true);
    setError(null);
    try {
      onDone(
        await createPosReturn(sale.orderId, {
          clientRef,
          lines: preview.lines.map((l) => ({ orderItemId: l.orderItemId, quantity: l.quantity })),
          reason: reason.trim(),
          refundMethod: method,
          expectedGoodsValue: preview.goodsValue,
          expectedRefund: money.refund,
        })
      );
    } catch (err) {
      const stale = err instanceof ApiError && typeof err.code === "string" && STALE_CODES.has(err.code);
      setError(
        err instanceof ApiError && err.status === 503
          ? "Máy chủ đang bận — phiếu trả hàng CHƯA được ghi. Bấm lại, hệ thống không ghi hai lần."
          : stale
            ? `${apiErrorMessage(err, "Hóa đơn vừa thay đổi.")} Số liệu bên dưới đã được đọc lại — kiểm lại rồi bấm lần nữa.`
            : apiErrorMessage(err, "Chưa ghi được phiếu trả hàng.")
      );
      if (stale) {
        setPicks({});
        onStale();
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      className="grid grid-cols-[minmax(0,1fr)] gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
      data-testid="pos-return-form"
    >
      <PosEInvoiceNote sale={sale} when="return" />
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-medium text-slate-900">Khách trả lại món nào, bao nhiêu?</p>
        <button
          type="button"
          className="rounded-md text-sm text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
          onClick={() => setPicks(allPicked ? {} : Object.fromEntries(returnable.map((l) => [l.orderItemId, l.quantity - l.returnedQuantity])))}
        >
          {allPicked ? "Bỏ chọn hết" : "Trả hết phần còn lại"}
        </button>
      </div>

      <ul className="-mx-4 max-h-[min(15rem,32dvh)] divide-y overflow-y-auto border-y">
        {returnable.map((l) => {
          const max = l.quantity - l.returnedQuantity;
          const picked = picks[l.orderItemId] ?? 0;
          const title = l.name;
          return (
            <li key={l.orderItemId} className="flex items-center gap-3 px-4 py-2">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm text-slate-900" title={title}>
                  {title}
                </span>
                <span className={cn(TEXT_SUB, "block truncate")}>
                  <span className="font-mono">{l.skuCode}</span> · đã mua {formatNumber(l.quantity)}
                  {l.returnedQuantity > 0 && ` · đã trả ${formatNumber(l.returnedQuantity)}`} · còn trả được {formatNumber(max)}
                </span>
              </span>
              <span className="flex shrink-0 items-center gap-1">
                <Button type="button" variant="outline" size="icon-sm" aria-label={`Bớt một ${title}`} disabled={picked <= 0 || saving} onClick={() => setPick(l.orderItemId, max, picked - 1)}>
                  <Minus className="size-3.5" />
                </Button>
                <Input
                  className="h-8 w-14 px-1 text-center tabular-nums"
                  inputMode="numeric"
                  aria-label={`Số lượng trả của ${title}`}
                  value={picked === 0 ? "" : String(picked)}
                  placeholder="0"
                  disabled={saving}
                  onChange={(e) => setPick(l.orderItemId, max, Number(e.target.value.replace(/\D/g, "") || 0))}
                />
                <Button type="button" variant="outline" size="icon-sm" aria-label={`Thêm một ${title}`} disabled={picked >= max || saving} onClick={() => setPick(l.orderItemId, max, picked + 1)}>
                  <Plus className="size-3.5" />
                </Button>
              </span>
            </li>
          );
        })}
      </ul>

      <div className="rounded-lg border bg-muted/40 px-3 py-2.5 text-sm" data-testid="pos-return-effects">
        {preview.totalQuantity === 0 ? (
          <p className="text-slate-700">Chọn số lượng trả ở trên để xem số tiền.</p>
        ) : (
          <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1">
            <dt className="text-slate-700">
              Giá trị hàng trả ({formatNumber(preview.totalQuantity)} món{sale.discount > 0 ? ", đã chia giảm giá của hóa đơn" : ""})
            </dt>
            <dd className="text-right tabular-nums text-slate-900">{formatVND(preview.goodsValue)}</dd>
            {money.debtReduced > 0 && (
              <>
                <dt className="text-slate-700">Trừ vào nợ của hóa đơn này (đang còn {formatNumber(sale.debtRemaining ?? 0)})</dt>
                <dd className="text-right tabular-nums text-slate-900">− {formatVND(money.debtReduced)}</dd>
              </>
            )}
            {money.notRefunded > 0 && (
              <>
                <dt className="text-slate-700">Phần nợ đã được điều chỉnh giảm trước đó (không có tiền để trả lại)</dt>
                <dd className="text-right tabular-nums text-slate-900">− {formatVND(money.notRefunded)}</dd>
              </>
            )}
            <dt className="font-medium text-slate-900">Trả lại khách</dt>
            <dd className="text-right text-base font-bold tabular-nums text-slate-900">{formatVND(money.refund)}</dd>
          </dl>
        )}
        <p className={cn(TEXT_SUB, "mt-1.5")}>Hàng trả được cộng lại tồn kho ngay. Hàng hỏng không bán lại được thì lập phiếu xuất ở Tổng kho sau.</p>
      </div>

      {money.refund > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-slate-700">Trả lại khách bằng</span>
          <Segmented<"CASH" | "TRANSFER">
            ariaLabel="Hình thức trả lại tiền"
            value={method}
            onChange={setMethod}
            items={[
              { key: "CASH", label: "Tiền mặt" },
              { key: "TRANSFER", label: "Chuyển khoản" },
            ]}
          />
          {method === "TRANSFER" && <span className={TEXT_SUB}>Shop tự chuyển lại cho khách.</span>}
        </div>
      )}

      <div className="grid gap-1.5">
        <label htmlFor="pos-return-reason" className="text-sm font-medium text-slate-900">
          Lý do trả hàng
        </label>
        <div className="flex flex-wrap gap-1.5">
          {RETURN_REASONS.map((r) => (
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
          id="pos-return-reason"
          value={reason}
          onChange={(e) => setReason(e.target.value.slice(0, RETURN_REASON_MAX))}
          placeholder="Chọn ở trên hoặc gõ lý do"
          disabled={saving}
          autoComplete="off"
        />
      </div>

      {error && (
        <p role="alert" className="text-sm text-red-500">
          {error}
        </p>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onBack} disabled={saving}>
          Không trả nữa
        </Button>
        <Button type="submit" disabled={preview.totalQuantity === 0 || reason.trim().length < 2 || saving} data-testid="pos-return-submit">
          {saving && <Loader2 className="size-4 animate-spin" />}
          {money.refund > 0 ? `Ghi phiếu trả — trả khách ${formatVND(money.refund)}` : "Ghi phiếu trả hàng"}
        </Button>
      </DialogFooter>
    </form>
  );
}
