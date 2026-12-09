// ============================================================
// LUẬT NỘI DUNG do shop tự gõ lên vận đơn. TikTok Shop (Trung tâm nhà bán, bài
// 6091769578129169, đọc 09/12/2026): nhãn chỉ gồm thông tin liên quan đến đơn; cấm siêu liên
// kết, mã QR, thông tin liên hệ của cửa hàng trên nền tảng khác. Áp CHUNG mọi sàn cho đơn giản.
// Ở đây chỉ chặn thứ máy nhận ra chắc chắn: đường liên kết.
// ============================================================

export const SHOP_MESSAGE_MAX = 120;

/** http(s)://…, www.…, hoặc tên miền trần kiểu "shop.vn/abc". */
const LINK = /\b(?:https?:\/\/|www\.)\S+|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|vn|net|org|io|me|shop|store|link|ly|gg|co)\b(?:\/\S*)?/gi;

export function hasLink(text: string): boolean {
  LINK.lastIndex = 0;
  return LINK.test(text);
}

/** Gộp khoảng trắng, bỏ đường liên kết, cắt còn SHOP_MESSAGE_MAX ký tự. */
export function cleanShopMessage(raw: string): string {
  const text = raw.replace(LINK, " ").replace(/\s+/g, " ").trim();
  return [...text].slice(0, SHOP_MESSAGE_MAX).join("").trim();
}
