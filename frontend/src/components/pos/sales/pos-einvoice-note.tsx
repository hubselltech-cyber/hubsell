import type { PosSale } from "@/lib/api";

/**
 * LỜI NHẮC "hóa đơn quầy này đã xuất hóa đơn điện tử" (lát 3, docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 28).
 * Chủ shop xuất tay được hóa đơn điện tử cho đơn quầy ở Hóa đơn & Thuế; hủy / trả hàng ở quầy thì KHÔNG tự lập hóa
 * đơn điều chỉnh (hóa đơn điện tử cho quầy là lát 4, chưa làm). Chỉ nhắc, không chặn: "cảnh báo, không khóa cứng".
 * Hóa đơn quầy ĐÃ HỦY vẫn nhắc: hóa đơn điện tử không mất theo — đây là lúc chủ shop cần thấy lời nhắc nhất.
 */
export function PosEInvoiceNote({ sale, when }: { sale: PosSale; when: "view" | "cancel" | "return" }) {
  const inv = sale.eInvoice;
  if (!inv) return null;
  const number = [inv.invoiceSeries, inv.invoiceNo].filter(Boolean).join(" · số ");
  const fix = "chủ shop lập hóa đơn điều chỉnh ở Hóa đơn & Thuế → Lịch sử.";
  const text =
    sale.cancelledAt != null
      ? `Hủy ở quầy KHÔNG tự hủy hay điều chỉnh hóa đơn điện tử — nếu chưa làm thì ${fix}`
      : when === "view"
        ? `Nếu hủy hoặc trả hàng, hóa đơn điện tử KHÔNG tự điều chỉnh — ${fix}`
        : when === "cancel"
          ? `Hủy ở đây KHÔNG tự hủy hay điều chỉnh hóa đơn điện tử — ${fix}`
          : `Trả hàng ở đây KHÔNG tự điều chỉnh hóa đơn điện tử — ${fix}`;
  return (
    <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900" data-testid="pos-einvoice-note">
      Hóa đơn này đã xuất hóa đơn điện tử{number ? ` (${number})` : ""}. {text}
    </p>
  );
}
