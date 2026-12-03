"use client";

import * as React from "react";
import { ArrowRight, Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { PosPriceChange, PosSale } from "@/lib/api";
import { formatNumber, formatVND } from "@/lib/format";
import { TEXT_SUB } from "@/lib/typography";

// Các hộp HỎI LẠI của màn Bán tại quầy. Luật chung (anh Trung: "cảnh báo, không khóa cứng"): nói rõ số cũ → số
// mới, và luôn có lối đi tiếp do thu ngân tự quyết.

/**
 * Giá trị khác-null GẦN NHẤT của một prop. Hộp đóng bằng cách đặt prop về null, nhưng khung còn hiện thêm một
 * nhịp (hiệu ứng đóng) — không có cái này thì chữ trong hộp biến mất trước khung.
 */
function useLast<T>(value: T | null): T | null {
  const [last, setLast] = React.useState<T | null>(value);
  if (value !== null && value !== last) setLast(value);
  return value ?? last;
}

/** Một dòng "sổ không đủ hàng" — từ giỏ (kiểm trước tại máy) hoặc từ máy chủ (INSUFFICIENT_STOCK). */
export interface PosShortRow {
  productId: string;
  name: string;
  skuCode: string;
  quantity: number;
  available: number;
}

/**
 * SỔ KHÔNG ĐỦ HÀNG (R: bán khi sổ hết). Hàng thật có thể vẫn nằm trên kệ (chưa nhập phiếu, kiểm kê lệch) nên
 * không chặn: "Vẫn bán" ghi hóa đơn và để sổ âm, kèm dấu vết cho chủ shop soát.
 */
export function PosOversellDialog({
  rows,
  submitting,
  onConfirm,
  onClose,
}: {
  rows: PosShortRow[] | null;
  submitting: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const shown = useLast(rows) ?? [];
  return (
    <Dialog open={rows !== null} onOpenChange={(open) => !open && !submitting && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Sổ kho không đủ hàng</DialogTitle>
          <DialogDescription>
            Theo sổ, {shown.length === 1 ? "món dưới đây" : `${shown.length} món dưới đây`} không đủ số lượng. Hàng vẫn còn trên kệ thì cứ bán — sổ sẽ
            âm cho tới khi nhập / kiểm kê lại.
          </DialogDescription>
        </DialogHeader>
        <ul className="-mx-4 max-h-[min(18rem,45dvh)] divide-y overflow-y-auto border-y">
          {shown.map((r) => (
            <li key={r.productId} className="flex items-center gap-3 px-4 py-2">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm text-slate-900" title={r.name}>
                  {r.name}
                </span>
                <span className={`${TEXT_SUB} block truncate font-mono`}>{r.skuCode}</span>
              </span>
              <span className="shrink-0 text-right text-sm tabular-nums">
                <span className="block text-slate-900">Bán {formatNumber(r.quantity)}</span>
                <span className={r.available > 0 ? "text-amber-600" : "text-red-500"}>Sổ còn {formatNumber(r.available)}</span>
              </span>
            </li>
          ))}
        </ul>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={submitting}>
            Quay lại giỏ
          </Button>
          <Button onClick={onConfirm} disabled={submitting} autoFocus>
            {submitting && <Loader2 className="size-4 animate-spin" />}
            Vẫn bán
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * GIÁ NIÊM YẾT VỪA ĐỔI trong lúc món nằm trong giỏ (chủ shop sửa giá ở Tổng kho). Hộp nêu giá cũ → giá mới từng
 * món; thu ngân chọn lấy giá mới (tổng tiền đổi — kiểm lại rồi mới thanh toán) hoặc giữ giá đã báo khách.
 */
export function PosPriceChangedDialog({
  changes,
  submitting,
  onAccept,
  onKeep,
  onClose,
}: {
  changes: PosPriceChange[] | null;
  submitting: boolean;
  onAccept: () => void;
  onKeep: () => void;
  onClose: () => void;
}) {
  const shown = useLast(changes) ?? [];
  return (
    <Dialog open={changes !== null} onOpenChange={(open) => !open && !submitting && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Giá bán vừa thay đổi</DialogTitle>
          <DialogDescription>Giá niêm yết của {shown.length === 1 ? "món này" : `${shown.length} món này`} đã đổi sau khi vào giỏ. Hóa đơn chưa được lập.</DialogDescription>
        </DialogHeader>
        <ul className="-mx-4 max-h-[min(18rem,45dvh)] divide-y overflow-y-auto border-y">
          {shown.map((c) => (
            <li key={c.productId} className="flex items-center gap-3 px-4 py-2">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm text-slate-900" title={c.name}>
                  {c.name}
                </span>
                <span className={`${TEXT_SUB} block truncate font-mono`}>{c.skuCode}</span>
              </span>
              <span className="flex shrink-0 items-center gap-1.5 text-sm tabular-nums">
                <span className="text-slate-500 line-through">{formatNumber(c.cartPrice)}</span>
                <ArrowRight className="size-3.5 text-slate-500" />
                <span className="font-semibold text-slate-900">{formatVND(c.currentPrice)}</span>
              </span>
            </li>
          ))}
        </ul>
        <DialogFooter>
          <Button variant="outline" onClick={onKeep} disabled={submitting}>
            {submitting && <Loader2 className="size-4 animate-spin" />}
            Giữ giá cũ, thanh toán
          </Button>
          <Button onClick={onAccept} disabled={submitting} autoFocus>
            Lấy giá mới
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Bấm × trên tab của một hóa đơn còn hàng. */
export function PosDiscardDialog({ quantity, onConfirm, onClose }: { quantity: number | null; onConfirm: () => void; onClose: () => void }) {
  const shown = useLast(quantity) ?? 0;
  return (
    <Dialog open={quantity !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Bỏ hóa đơn này?</DialogTitle>
          <DialogDescription>{formatNumber(shown)} món trong giỏ sẽ bị xóa. Hóa đơn chưa thanh toán nên không ảnh hưởng tồn kho.</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} autoFocus>
            Giữ lại
          </Button>
          <Button variant="destructive" onClick={onConfirm}>
            Bỏ hóa đơn
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Lần bấm Thanh toán TRƯỚC đã lập xong hóa đơn (mạng rớt nên màn không nhận được tin), sau đó giỏ bị sửa rồi bấm
 * lại: máy chủ trả về hóa đơn cũ chứ không lập hóa đơn mới. Nói thẳng để thu ngân không thu tiền hai lần / thiếu.
 */
export function PosReplayedDialog({ sale, onClose }: { sale: PosSale | null; onClose: () => void }) {
  const s = useLast(sale);
  return (
    <Dialog open={sale !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Hóa đơn này đã được lập từ lần bấm trước</DialogTitle>
          <DialogDescription>
            Lần bấm Thanh toán trước đã lưu hóa đơn <span className="font-mono text-foreground">{s?.code}</span> — {formatNumber(s?.totalQuantity ?? 0)} món,{" "}
            <span className="font-medium text-foreground">{formatVND(s?.total ?? 0)}</span> — nhưng màn hình chưa kịp nhận tin. Giỏ đang mở khác hóa đơn đó
            nên được GIỮ LẠI: bỏ những món đã tính ở hóa đơn trên, phần còn lại thanh toán thành hóa đơn mới.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button onClick={onClose} autoFocus>
            Đã hiểu
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Số liệu của một lượt bán nợ để hộp hỏi lại nói đúng từng đồng. */
export interface PosDebtAsk {
  customerName: string;
  total: number;
  /** Khách trả lần này (tiền mặt + chuyển khoản). */
  paid: number;
  debt: number;
  /** Nợ cũ của khách trước hóa đơn này. */
  balanceBefore: number;
}

/**
 * GHI NỢ (lát 2): hóa đơn có khách mà trả thiếu. Hỏi lại MỘT lần trước khi lập — bán nợ là việc chủ ý, không để một
 * lần gõ thiếu số biến thành một khoản nợ. Nêu rõ nợ cũ → tổng nợ sau hóa đơn.
 */
export function PosDebtConfirmDialog({
  ask,
  submitting,
  onConfirm,
  onClose,
}: {
  ask: PosDebtAsk | null;
  submitting: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const a = useLast(ask);
  return (
    <Dialog open={ask !== null} onOpenChange={(open) => !open && !submitting && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Ghi nợ cho {a?.customerName}?</DialogTitle>
          <DialogDescription>Khách trả chưa đủ — phần còn lại được ghi vào sổ nợ của khách.</DialogDescription>
        </DialogHeader>
        <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1.5 text-sm tabular-nums">
          <dt className="text-slate-700">Khách cần trả</dt>
          <dd className="text-right text-slate-900">{formatVND(a?.total ?? 0)}</dd>
          <dt className="text-slate-700">Trả lần này</dt>
          <dd className="text-right text-slate-900">{formatVND(a?.paid ?? 0)}</dd>
          <dt className="font-medium text-slate-900">Ghi nợ hóa đơn này</dt>
          <dd className="text-right text-base font-bold text-red-500" data-testid="pos-debt-ask">
            {formatVND(a?.debt ?? 0)}
          </dd>
          {(a?.balanceBefore ?? 0) > 0 && (
            <>
              <dt className="border-t pt-1.5 text-slate-700">Nợ cũ</dt>
              <dd className="border-t pt-1.5 text-right text-slate-900">{formatVND(a?.balanceBefore ?? 0)}</dd>
              <dt className="text-slate-700">Tổng nợ sau hóa đơn</dt>
              <dd className="text-right font-medium text-slate-900">{formatVND((a?.balanceBefore ?? 0) + (a?.debt ?? 0))}</dd>
            </>
          )}
        </dl>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={submitting}>
            Quay lại giỏ
          </Button>
          <Button onClick={onConfirm} disabled={submitting} autoFocus>
            {submitting && <Loader2 className="size-4 animate-spin" />}
            Ghi nợ và lập hóa đơn
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
