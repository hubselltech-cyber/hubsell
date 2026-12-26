import { getTiktokAuthUrl } from "@/lib/api";

/**
 * MỞ TRANG ỦY QUYỀN TIKTOK SHOP — một chỗ cho mọi màn cần đưa khách sang TikTok rồi quay về Hubsell
 * (trang nhận kết quả: app/channels/tiktok/callback).
 *
 * `reconnectChannelId` = luồng KẾT NỐI LẠI đúng một gian đang có: gian đích được nhớ trong sessionStorage
 * để trang nhận kết quả gửi kèm, máy chủ đối chiếu mã gian trước khi ghi token mới. Bỏ trống = nối gian mới.
 * Hai khóa dưới đây trang nhận kết quả đọc đúng tên này.
 */
const OAUTH_STATE_KEY = "tiktok_oauth_state";
const RECONNECT_KEY = "tiktok_reconnect_channel_id";

export async function startTiktokAuthorize(reconnectChannelId?: string): Promise<void> {
  const { url, state } = await getTiktokAuthUrl();
  // State để trang nhận kết quả đối chiếu (chống giả mạo yêu cầu) sau khi TikTok trả về.
  sessionStorage.setItem(OAUTH_STATE_KEY, state);
  if (reconnectChannelId) sessionStorage.setItem(RECONNECT_KEY, reconnectChannelId);
  else sessionStorage.removeItem(RECONNECT_KEY);
  window.location.assign(url);
}
