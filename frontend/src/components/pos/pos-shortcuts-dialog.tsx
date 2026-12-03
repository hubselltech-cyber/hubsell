"use client";

import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

/**
 * BẢNG PHÍM TẮT DUY NHẤT của màn Bán tại quầy (docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 15 điểm 24: chốt một lần,
 * đổi phải có lý do rất nặng — thu ngân quen tay). Thêm / đổi phím ở pos-screen.tsx thì sửa bảng này cùng lúc.
 */
export const POS_SHORTCUTS: readonly { keys: string[]; label: string }[] = [
  { keys: ["F3"], label: "Về ô tìm hàng" },
  { keys: ["Enter"], label: "Ở ô tìm: thêm món có đúng mã vừa gõ (hoặc món duy nhất đang hiện)" },
  { keys: ["F2"], label: "Nhập tiền khách đưa" },
  { keys: ["F4"], label: "Chọn khách (để ghi nợ / thu nợ)" },
  { keys: ["F6"], label: "Nhập giảm giá" },
  { keys: ["F9"], label: "Thanh toán" },
  { keys: ["Alt", "N"], label: "Hóa đơn mới (giữ hóa đơn đang dở làm hóa đơn chờ)" },
  { keys: ["Ctrl", "↑ / ↓"], label: "Chọn dòng trong giỏ" },
  { keys: ["+", "−"], label: "Tăng / giảm số lượng dòng đang chọn (khi không đứng trong ô nhập)" },
  { keys: ["Esc"], label: "Xóa ô tìm · đóng hộp đang mở" },
  { keys: ["?"], label: "Mở bảng phím tắt này" },
];

export function PosShortcutsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Phím tắt</DialogTitle>
          <DialogDescription>Máy quét mã vạch dùng được ở mọi lúc — con trỏ đang ở đâu mã cũng vào giỏ.</DialogDescription>
        </DialogHeader>
        <ul className="divide-y text-sm">
          {POS_SHORTCUTS.map((s) => (
            <li key={s.label} className="flex items-center justify-between gap-4 py-2">
              <span className="min-w-0 text-slate-700">{s.label}</span>
              <span className="flex shrink-0 items-center gap-1">
                {s.keys.map((k) => (
                  <kbd key={k} className="rounded border bg-muted px-1.5 py-0.5 font-mono text-xs text-slate-900">
                    {k}
                  </kbd>
                ))}
              </span>
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
