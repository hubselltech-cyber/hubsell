// ============================================================
// PHẠM VI (SCOPE) APP TIKTOK — mốc bật thêm quyền và hệ quả với token cũ
//
// TikTok cấp token theo đúng bộ phạm vi app đang bật LÚC gian ủy quyền. Bật
// thêm phạm vi trên Partner Center về sau thì token cũ KHÔNG tự có quyền mới
// (làm mới token cũng không), gian phải đi lại luồng "Kết nối lại gian".
//
// 12/10/2026 14:30 VN: app Hubsell (service 7685556109353699080) bật
// Product Modify (seller.product.write) — quyền mà POST
// /product/202309/products/{id}/inventory/update đòi (lỗi 105005 nếu thiếu).
// Trước mốc này đẩy tồn TikTok chưa bao giờ chạy được trên prod.
//
// 25/12/2026 16:34 VN: bật thêm Promotion Modify ("Sửa đổi khuyến mãi", seller.promotion.write, Scope ID
// 435012) — quyền mà nhóm lệnh /promotion/…/activities (tạo đợt Flash Sale, thêm sản phẩm, dừng đợt) đòi.
// Kiểm lại trên Partner Center 26/12 10:40: vẫn bật, không có gì chờ xét duyệt. Anh Trung 26/12: gian nào
// muốn dùng Flash Sale tự động thì TỰ Kết nối lại — không nhắc hàng loạt, chỉ báo ở đúng màn Flash Sale.
// ============================================================

/** Thời điểm app Hubsell bật phạm vi Product Modify trên Partner Center. */
export const TIKTOK_PRODUCT_WRITE_SCOPE_AT = new Date("2026-10-12T07:30:00.000Z");

/**
 * Gian TikTok có cần ủy quyền lại để ĐẨY TỒN không: token cấp trước mốc bật
 * Product Modify (hoặc chưa ghi mốc — gian nối trước khi có cột authorizedAt)
 * thì thiếu quyền. Sàn khác luôn false.
 */
export function tiktokNeedsReauthForStockPush(channel: ScopedChannel): boolean {
  return authorizedBefore(channel, TIKTOK_PRODUCT_WRITE_SCOPE_AT);
}

/**
 * Thời điểm app Hubsell bật phạm vi Promotion Modify. Bật lúc 16:34 giờ Việt Nam; mốc lấy 16:35 — gian ủy
 * quyền đúng trong phút đó bị coi là token cũ (hỏi Kết nối lại thừa một lần) còn hơn coi nhầm là có quyền.
 */
export const TIKTOK_PROMOTION_WRITE_SCOPE_AT = new Date("2026-12-25T09:35:00.000Z");

/**
 * Gian TikTok có cần ủy quyền lại để TẠO FLASH SALE không: token cấp trước mốc bật Promotion Modify (hoặc
 * chưa ghi mốc) thì thiếu quyền, sàn trả mã 105005. Sàn khác luôn false.
 */
export function tiktokNeedsReauthForPromotion(channel: ScopedChannel): boolean {
  return authorizedBefore(channel, TIKTOK_PROMOTION_WRITE_SCOPE_AT);
}

interface ScopedChannel {
  channelName: string;
  authorizedAt: Date | null;
}

function authorizedBefore(channel: ScopedChannel, scopeAt: Date): boolean {
  if (channel.channelName !== "TIKTOK") return false;
  if (!channel.authorizedAt) return true;
  return channel.authorizedAt.getTime() < scopeAt.getTime();
}
