// ============================================================
// BÁN TẠI QUẦY — "VIỆC ĐƯỢC LÀM" của người đang đăng nhập (03/12/2026, docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md
// mục 31.3 b + 32).
//
// Màn hình (web, app mobile) VẼ nút theo khối này thay vì tự suy từ vai. Hôm nay khối tính từ đúng hai luật đang
// chạy ở máy chủ: đã qua cổng lá `warehouse.pos` + là chủ shop hay nhân viên. Sau này tách lá quyền con thì chỉ
// đổi hàm này (và hộp tick quyền trên web) — app mobile không phải build lại.
//
// ⚠️ Đây chỉ là phần NHÌN THẤY. Nơi chặn thật vẫn là từng service: cashierScope, cancelDeniedReason,
// returnDeniedReason (services/pos-sale.ts, services/pos-return.ts) và các đường gác OWNER_ONLY ở routes/pos.ts.
// Đổi luật ở đó thì đổi ở đây cho khớp — test pos-access.test.ts ghim từng dòng.
// ============================================================

export interface PosCan {
  /** Lập hóa đơn. */
  sell: boolean;
  /** Sửa đơn giá của một dòng lúc bán (máy chủ ghi lại ở `priceEdits`). */
  editPrice: boolean;
  /** Hủy hóa đơn CỦA MÌNH trong đúng ngày bán. */
  cancelOwnToday: boolean;
  /** Hủy mọi hóa đơn, bất kỳ lúc nào. */
  cancelAny: boolean;
  /** Nhận trả hàng cho hóa đơn CỦA MÌNH trong đúng ngày bán. */
  refundOwnToday: boolean;
  /** Nhận trả hàng cho mọi hóa đơn, bất kỳ lúc nào. */
  refundAny: boolean;
  /** Thấy hóa đơn + tổng kết của mọi người bán (không có = chỉ thấy phần của mình). */
  viewAllSales: boolean;
  /** Thấy dải Tổng kết hôm nay (trong phạm vi được thấy). */
  viewSummary: boolean;
  /** Mở ca, kết ca + đếm két cho chính mình. */
  shift: boolean;
  /** Thu nợ của khách ngay tại quầy. */
  collectDebt: boolean;
  /** Bật quầy, tài khoản nhận chuyển khoản, đầu phiếu. */
  settings: boolean;
}

/** `isOwner` = chủ shop (ADMIN). Người gọi đã qua cổng `warehouse.pos`. */
export function posCanOf(actor: { isOwner: boolean }): PosCan {
  const owner = actor.isOwner;
  return {
    sell: true,
    editPrice: true,
    cancelOwnToday: true,
    cancelAny: owner,
    refundOwnToday: true,
    refundAny: owner,
    viewAllSales: owner,
    viewSummary: true,
    shift: true,
    collectDebt: true,
    settings: owner,
  };
}
