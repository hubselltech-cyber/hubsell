import { MessageSquareText, StickyNote } from "lucide-react";

import { cn } from "@/lib/utils";

/**
 * GHI CHÚ CỦA ĐƠN DO SÀN TRẢ (09/12/2026, docs/CHU-THICH-VAN-DON-KHAO-SAT.md mục 10.12):
 * lời nhắn người mua để lại lúc đặt + ghi chú người bán gõ ở trang quản lý của sàn. Nằm ngay
 * dưới cụm sản phẩm của đơn vì người gói hàng đọc hai thứ này cùng lúc.
 *
 * Lời nhắn người mua tối đa 3 dòng, ghi chú của shop 2 dòng (bảng giữ nhịp), rê chuột xem đủ.
 * Cột Sản phẩm ở màn 1280–1440 chỉ rộng ~160px (đo 09/12/2026) nên 2 dòng không đủ cho câu
 * nhắn thường gặp. Đơn không có ghi chú thì không chiếm chỗ. Lời nhắn người mua tô vàng để
 * không bị lướt qua; ghi chú của shop để xám.
 */
function Note({
  label,
  text,
  buyer,
}: {
  label: string;
  text: string;
  buyer?: boolean;
}) {
  const Icon = buyer ? MessageSquareText : StickyNote;
  return (
    <p
      title={text}
      className={cn(
        "flex items-start gap-1.5 rounded-md px-1.5 py-1 text-xs",
        // Không viết biến thể dark: — globals.css đổi cả thang màu trong .dark (bg-amber-50 tự
        // thành hổ phách sẫm, text-slate-700 tự sáng lên).
        buyer ? "bg-amber-50 text-amber-900" : "bg-slate-100 text-slate-700"
      )}
    >
      <Icon className="mt-px size-3.5 shrink-0" aria-hidden />
      <span className={cn("min-w-0 whitespace-pre-line break-words", buyer ? "line-clamp-3" : "line-clamp-2")}>
        <span className="font-semibold">{label}:</span> {text}
      </span>
    </p>
  );
}

export function OrderNotes({ buyerNote, sellerNote }: { buyerNote?: string | null; sellerNote?: string | null }) {
  if (!buyerNote && !sellerNote) return null;
  return (
    <div className="mt-1.5 space-y-1">
      {buyerNote ? <Note label="Khách nhắn" text={buyerNote} buyer /> : null}
      {sellerNote ? <Note label="Shop ghi" text={sellerNote} /> : null}
    </div>
  );
}
