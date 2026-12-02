"use client";

import * as React from "react";
import { QRCodeSVG } from "qrcode.react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { PosBank } from "@/lib/api";
import { formatVND } from "@/lib/format";
import { TEXT_SUB } from "@/lib/typography";
import { buildVietQr, vietQrBankName } from "@/lib/vietqr";

/** Chuỗi VietQR, hoặc null khi tài khoản đã lưu không dựng được mã (không để hộp vỡ giữa lúc bán). */
export function tryBuildVietQr(bank: PosBank, amount: number, content: string): string | null {
  try {
    return buildVietQr({ bankBin: bank.bankBin, accountNumber: bank.bankAccountNumber, amount, content });
  } catch {
    return null;
  }
}

/** Khung trắng quanh mã QR — nền tối cũng phải giữ nền trắng thì máy ảnh điện thoại mới đọc được. */
export function QrFrame({ value, size = 216 }: { value: string; size?: number }) {
  return (
    <div className="mx-auto w-fit rounded-xl border bg-white p-3">
      <QRCodeSVG value={value} size={size} level="M" bgColor="#ffffff" fgColor="#000000" />
    </div>
  );
}

/**
 * HỘP MÃ QR CHUYỂN KHOẢN (docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 5): mã dựng ngay tại máy, có sẵn số tiền +
 * nội dung của hóa đơn. Lát 1 CHƯA tự đối chiếu với ngân hàng — thu ngân nhìn tiền về rồi bấm "Đã nhận đủ tiền";
 * chỉ lúc đó hóa đơn mới được lập.
 */
export function PosTransferDialog({
  open,
  bank,
  amount,
  content,
  submitting,
  onConfirm,
  onClose,
}: {
  open: boolean;
  bank: PosBank | null;
  /** Số tiền khách cần chuyển (đ). */
  amount: number;
  /** Nội dung chuyển khoản của hóa đơn này. */
  content: string;
  submitting: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const qr = React.useMemo(() => (open && bank && amount > 0 ? tryBuildVietQr(bank, amount, content) : null), [open, bank, amount, content]);

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !submitting && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Khách quét mã để chuyển khoản</DialogTitle>
          <DialogDescription>Số tiền và nội dung đã có sẵn trong mã — khách chỉ cần quét và xác nhận.</DialogDescription>
        </DialogHeader>

        {bank && qr ? (
          <div className="space-y-3">
            <QrFrame value={qr} />
            <p className="text-center text-3xl font-bold tabular-nums text-slate-900">{formatVND(amount)}</p>
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
              <dt className="text-slate-500">Ngân hàng</dt>
              <dd className="truncate text-right text-slate-900">{vietQrBankName(bank.bankBin)}</dd>
              <dt className="text-slate-500">Số tài khoản</dt>
              <dd className="truncate text-right font-mono text-slate-900">{bank.bankAccountNumber}</dd>
              <dt className="text-slate-500">Chủ tài khoản</dt>
              <dd className="truncate text-right text-slate-900" title={bank.bankAccountName}>
                {bank.bankAccountName}
              </dd>
              <dt className="text-slate-500">Nội dung</dt>
              <dd className="truncate text-right font-mono text-slate-900">{content}</dd>
            </dl>
            <p className={TEXT_SUB}>
              Hubsell chưa tự đối chiếu với ngân hàng. Xem tiền đã về tài khoản rồi mới bấm “Đã nhận đủ tiền” — lúc đó hóa đơn mới được lập.
            </p>
          </div>
        ) : (
          <p className="text-sm text-red-500">
            Không dựng được mã QR từ tài khoản đã lưu. Nhờ chủ shop kiểm lại tài khoản nhận tiền; trong lúc chờ, đọc số tài khoản cho khách
            rồi bấm “Đã nhận đủ tiền” khi tiền về.
          </p>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={submitting}>
            Quay lại giỏ
          </Button>
          <Button onClick={onConfirm} disabled={submitting} autoFocus>
            Đã nhận đủ tiền
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
