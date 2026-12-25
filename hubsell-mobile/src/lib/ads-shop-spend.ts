// ============================================================
// CHI PHÍ QUẢNG CÁO CẤP GIAN ở ô Chi phí của màn Quảng cáo Shopee (25/12/2026,
// docs/ADS-NHIP-CANH-BAO.md mục 16.3). Bảng chiến dịch chỉ có chiến dịch SẢN PHẨM; GMV Max
// cả gian và Chiến dịch Nhóm chưa thêm theo id thì Shopee không liệt kê, Hubsell chỉ thấy
// tổng chi cấp gian (bảng AdSpend → summary.adSpendTotal). Thẻ Chi phí trước đây hiện số
// cộng chiến dịch nên thấp hơn số Shopee báo (ca khách: 361.527 đ so với 458.506 đ).
//
// Bản chép của frontend/src/lib/ads-shop-spend.ts cho màn Quảng cáo của app — sửa thì sửa cả hai.
// ============================================================

export interface AdsSpendPair {
  /** Tổng chi của các chiến dịch Hubsell đọc được trong khoảng đang xem. */
  spend: number;
  /** Tổng chi cấp gian sàn báo cùng khoảng; thiếu (máy chủ cũ) = không có số đối chiếu. */
  adSpendTotal?: number | null;
}

/**
 * Tiền quảng cáo NGOÀI bảng chiến dịch = chi cấp gian − tổng chi các chiến dịch. Chỉ nhận khi
 * chênh ≥ 1 % tổng chi VÀ ≥ 10.000 đ: lệch nhỏ hơn thường do hai lượt đồng bộ chưa cùng mốc
 * (ngưỡng có từ dòng ghi chú cuối trang, giữ nguyên). Chi cấp gian thấp hơn tổng chiến dịch
 * (số cấp gian của hôm nay về sau) → 0, thẻ giữ số chiến dịch.
 */
export function outsideCampaignSpend(s: AdsSpendPair): number {
  const total = s.adSpendTotal ?? 0;
  const gap = Math.round(total - s.spend);
  if (total <= 0 || gap < 10_000 || gap < total * 0.01) return 0;
  return gap;
}

/**
 * Số hiện ở thẻ Chi phí: có tiền ngoài bảng chiến dịch → số cấp gian (khớp Shopee), kèm phần
 * ngoài bảng để ghi chú; không thì số cộng chiến dịch như cũ. `total − outside` luôn = `spend`
 * khi outside > 0 (cùng làm tròn), nên hai phần khách cộng lại đúng bằng số trên thẻ.
 */
export function shopAdsSpend(s: AdsSpendPair): { total: number; outside: number } {
  const outside = outsideCampaignSpend(s);
  return outside > 0 ? { total: Math.round(s.spend) + outside, outside } : { total: s.spend, outside: 0 };
}
