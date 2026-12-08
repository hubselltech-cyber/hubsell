// ============================================================
// CÂU LỖI TIẾNG VIỆT cho lệnh GHI quảng cáo lên sàn + luật chặn lệnh đổi mục
// tiêu ROAS theo trạng thái chiến dịch (08/12/2026).
//
// Vì sao có tệp này: 25/11 một khách bấm "Nâng lên 4,6x" trên chiến dịch ĐANG
// TẠM DỪNG, Shopee trả `error_server: Something wrong. Please try later.` và sổ
// hành động hiện nguyên câu tiếng Anh → khách tưởng Hubsell hỏng.
//
// Căn cứ (đo prod 08/12, 28 lệnh change_roas_target từ 30/09):
//   · 4 lệnh FAILED đều rơi vào chiến dịch không chạy, cùng mã error_server.
//   · Một gian bấm lúc chiến dịch tạm dừng → FAILED; bấm Bật lại trong Hubsell
//     rồi bấm lại sau 11 phút → SUCCESS. Cùng chiến dịch, cùng mục tiêu.
//   · 24/09: change_budget trên chiến dịch đã tạm dừng cũng trả error_server.
//
// NGUYÊN TẮC — đừng phá khi sửa:
//   1. Sổ AdsActionLog.error GIỮ NGUYÊN VĂN mã sàn. isAdsWriteRateLimited,
//      executor và việc tra khiếu nại đều đọc chuỗi gốc đó. Tệp này chỉ đổi
//      câu ở MÉP HIỂN THỊ (API trả về, thẻ Trung tâm điều hành).
//   2. Chỉ dịch mã đã có căn cứ trong docs / đã gặp thật. Mã lạ → câu chung
//      kèm nguyên văn của sàn, không đoán nghĩa.
//   3. Câu nào cũng kèm "(mã sàn: …)" để ảnh chụp của khách vẫn tra được.
//   4. Lỗi không mang mã sàn (câu của Hubsell, lỗi mạng, Lazada) → trả nguyên.
// THUẦN: không DB, không gọi sàn — vitest đánh thẳng.
// ============================================================

/**
 * Trạng thái chiến dịch mà sàn KHÔNG nhận lệnh đổi mục tiêu ROAS.
 * `scheduled` (chưa tới ngày chạy) và trạng thái lạ CHƯA có căn cứ → không chặn,
 * cứ gửi lên sàn; sàn từ chối thì khách đọc câu tiếng Việt ở dưới.
 */
const ROAS_TARGET_BLOCK: Record<string, string> = {
  paused:
    "Chiến dịch đang tạm dừng — Shopee chỉ nhận lệnh đổi mục tiêu ROAS khi chiến dịch đang chạy. Bật lại chiến dịch rồi đổi mục tiêu. Nếu vừa bật lại trên Seller Center, bấm Làm mới trước.",
  ended: "Chiến dịch đã kết thúc — không đổi mục tiêu ROAS được nữa.",
  closed: "Chiến dịch đã đóng trên Shopee — không đổi mục tiêu ROAS được nữa.",
  deleted: "Chiến dịch đã xóa trên Shopee — không đổi mục tiêu ROAS được nữa.",
};

/**
 * Lý do KHÔNG gửi được lệnh đổi mục tiêu ROAS theo trạng thái chiến dịch đang
 * lưu; null = gửi được. Một nguồn cho cả máy chủ (chặn trước khi gọi sàn) lẫn
 * giao diện (làm mờ nút + hiện đúng câu này).
 */
export function roasTargetWriteBlock(status: string | null | undefined): string | null {
  return ROAS_TARGET_BLOCK[String(status ?? "")] ?? null;
}

/** Mã sàn → câu tiếng Việt. Chỉ mã có căn cứ (docs edit_manual_product_ads / đã gặp thật). */
const SHOPEE_ADS_ERROR_TEXT: Record<string, string> = {
  error_server:
    "Shopee chưa nhận lệnh và không nêu lý do. Thường gặp khi chiến dịch không ở trạng thái đang chạy, hoặc sàn đang bận. Kiểm tra trạng thái chiến dịch rồi thử lại sau ít phút.",
  "ads.edit.invalid_action":
    "Shopee không cho làm thao tác này ở trạng thái hiện tại của chiến dịch. Bấm Làm mới để xem trạng thái mới nhất.",
  "ads.campaign.error_daily_budget_range": "Ngân sách ngày nằm ngoài khoảng Shopee cho phép.",
  ads_invalid_roas_target: "Mục tiêu ROAS nằm ngoài khoảng Shopee cho phép.",
  "ads.shop.in_holiday_mode": "Gian đang bật chế độ tạm nghỉ trên Shopee nên sàn không nhận lệnh quảng cáo.",
  error_auth: "Shopee báo quyền truy cập quảng cáo của gian không còn hiệu lực. Kết nối lại Hubsell Ads rồi thử lại.",
  error_permission: "Shopee báo gian chưa cấp quyền quảng cáo cho Hubsell. Kết nối lại Hubsell Ads rồi thử lại.",
  error_param: "Shopee báo dữ liệu gửi lên không hợp lệ.",
};

const RATE_LIMIT_TEXT = "Shopee đang giới hạn số lệnh gửi lên. Thử lại sau ít phút.";

/**
 * "mã: lời sàn" (dạng executor ghi sổ) hoặc chỉ riêng mã. Mã sàn chỉ gồm chữ
 * thường, số, dấu chấm, gạch dưới và phải có `.` hoặc `_`. Bắt buộc dấu hai chấm
 * ngay sau mã để câu lỗi mạng kiểu "fetch failed" không bị nhận nhầm là mã sàn.
 */
const MARKETPLACE_CODE = /^([a-z][a-z0-9_.]*[a-z0-9])(?::\s*([\s\S]*))?$/;

/**
 * Đổi lỗi ghi quảng cáo (nguyên văn trong sổ, dạng "mã: lời sàn") thành câu
 * tiếng Việt cho người đọc. Không nhận ra mã sàn → trả nguyên chuỗi vào.
 */
export function adsWriteErrorText(error: string | null | undefined): string | null {
  if (error == null) return null;
  const raw = String(error).trim();
  if (!raw) return null;
  const m = MARKETPLACE_CODE.exec(raw);
  if (!m) return raw;
  const code = m[1];
  if (!/[._]/.test(code)) return raw;
  const marketplaceMessage = (m[2] ?? "").trim();
  if (/rate[_.]limit/.test(code)) return `${RATE_LIMIT_TEXT} (mã sàn: ${code})`;
  const known = SHOPEE_ADS_ERROR_TEXT[code];
  if (known) return `${known} (mã sàn: ${code})`;
  return marketplaceMessage
    ? `Sàn từ chối lệnh, lời của sàn: "${marketplaceMessage}" (mã sàn: ${code})`
    : `Sàn từ chối lệnh, không kèm lý do (mã sàn: ${code})`;
}
