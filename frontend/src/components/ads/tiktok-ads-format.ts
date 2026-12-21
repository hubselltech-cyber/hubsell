// Định dạng số dùng chung cho các trang Quảng cáo TikTok (GMV Max).

/** ROI của TikTok = doanh thu ÷ chi phí quảng cáo (gồm cả đơn tự nhiên); null = chưa tiêu tiền. */
export function formatRoi(v: number | null): string {
  if (v == null) return "—";
  return v.toLocaleString("vi-VN", { maximumFractionDigits: 2 });
}

/**
 * Nơi chủ shop SỬA chiến dịch GMV Max (ROI mục tiêu, ngân sách, bật / tắt). Probe 19/09/2026: chiến dịch tạo từ Seller Center
 * KHÔNG sửa được qua Marketing API (40002 "Shop must belong to a Business Center account"; Ads Manager của tài khoản quảng
 * cáo cũng không liệt kê chúng) → Hubsell chỉ GỢI Ý con số, khách tự sửa ở đây. Mới là trang chủ Seller Center VN — chưa có
 * đường dẫn thẳng tới mục Quảng cáo cửa hàng; có thì thay ở MỘT chỗ này.
 */
export const TIKTOK_SELLER_CENTER_ADS_URL = "https://seller-vn.tiktok.com/";

/** Tỷ lệ sàn trả SẴN phần trăm dạng số trần (1.92 = 1,92%). */
export function formatPct(v: number): string {
  return `${v.toLocaleString("vi-VN", { maximumFractionDigits: 2 })}%`;
}

/**
 * Link mở một video trên TikTok. Phần tên kênh chỉ là "đường đẹp": TikTok tra theo mã video và tự chuyển sang đúng kênh
 * (đã thử 24/10/2026 với `@/video/<mã>` → nhảy về `@<kênh thật>/video/<mã>`), nên chỗ không có tên kênh (tab Lịch sử,
 * oEmbed bị chặn) vẫn mở đúng video.
 */
export function tiktokVideoUrl(videoId: string, author?: string | null): string {
  return `https://www.tiktok.com/@${author ?? ""}/video/${videoId}`;
}

/** Chiến dịch chạy bằng tài khoản quảng cáo ngoại tệ? (vắng / "VND" = tiền Việt) */
export function isForeignCurrency(currency: string | null | undefined): currency is string {
  return !!currency && currency !== "VND";
}

/**
 * Số nguyên tệ kèm mã tiền: 907.84 USD → "907,84 USD". Dùng mã ba chữ, không dùng ký hiệu ($ dùng chung nhiều nước).
 * `minDecimals` 2 cho số tiền đã tiêu (cột thẳng hàng); 0 cho ngân sách khách tự đặt ("600 USD", không phải "600,00 USD").
 */
export function formatForeign(amount: number, currency: string, minDecimals: 0 | 2 = 2): string {
  return `${amount.toLocaleString("vi-VN", { minimumFractionDigits: minDecimals, maximumFractionDigits: 2 })} ${currency}`;
}
