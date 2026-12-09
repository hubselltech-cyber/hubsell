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

/** Số dòng tối đa shop tự xuống dòng trong dòng nhắn (chân tem SPX cao 24,6 pt chứa được 3 dòng chữ cỡ 6 — chỗ hẹp nhất). */
export const SHOP_MESSAGE_LINES = 3;

/**
 * Bỏ đường liên kết, gộp khoảng trắng TRONG từng dòng, giữ chỗ shop tự xuống dòng (tối đa
 * SHOP_MESSAGE_LINES dòng, dòng thừa nối vào dòng cuối), cắt còn SHOP_MESSAGE_MAX ký tự.
 */
export function cleanShopMessage(raw: string): string {
  const lines = raw
    .replace(LINK, " ")
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter(Boolean);
  const kept = lines.length > SHOP_MESSAGE_LINES ? [...lines.slice(0, SHOP_MESSAGE_LINES - 1), lines.slice(SHOP_MESSAGE_LINES - 1).join(" ")] : lines;
  return [...kept.join("\n")].slice(0, SHOP_MESSAGE_MAX).join("").trim();
}
