/**
 * ĐÍCH ĐẾN CỦA MỘT THÔNG BÁO trên app (25/10/2026, bản 1.4.1).
 *
 * Bản ghi Notification chỉ mang `link` = đường dẫn WEB mà backend ghi cho chuông
 * web (/orders?search=…, /ads/tiktok/campaign?id=…, /ads/shopee?channelId=…).
 * App KHÔNG nhảy theo chuỗi đó trực tiếp mà đọc thành một ĐÍCH CÓ KIỂU
 * (NotificationTarget) rồi mới đổi sang màn ở notification-links.ts. Tách hai
 * bước vì:
 *   1. bảng "link web → đích" là TypeScript thuần, test bằng node không cần
 *      React Native (notification-target.test.ts = bảng rà mọi link backend ghi);
 *   2. màn app đổi tên / đổi tham số chỉ sửa một chỗ (notification-links.ts);
 *   3. cùng một link nhưng LOẠI thông báo khác nhau tới chỗ khác nhau — Trợ lý
 *      đã loại video (tiktok-ads-auto) → tab Lịch sử có mã video + lý do; nhận
 *      định chiến dịch → tab Video.
 * Trả null = app không có màn cho việc đó (hóa đơn, gian hàng, KOC) — dòng chỉ
 * để đọc, màn Thông báo ghi "Xem trên máy tính".
 *
 * Tệp này cố ý KHÔNG import gì để chạy được dưới node --test.
 */

export type AdsPlatformTarget = "shopee" | "lazada" | "tiktok";

export type NotificationTarget =
  /** Tab Đơn hàng, lọc sẵn theo mã / trạng thái / khách xin hủy. */
  | {
      kind: "orders";
      search?: string;
      status?: "SHIPPING";
      cancelRequested?: boolean;
      /** Mở thẳng hộp Chi tiết của đơn có mã = `search` (thông báo đơn bị hủy ngang, 12/11/2026). */
      openOrder?: boolean;
    }
  /** Tab Kho: Tồn kho (hết hàng, sắp hết) hoặc Đơn hoàn. */
  | { kind: "warehouse"; tab: "stock" | "returns" }
  /** Trang Tài chính của pager Trang chủ (đơn lỗ, sai phí, chênh phí ship, báo cáo). */
  | { kind: "finance" }
  /** Trang Quảng cáo của pager Trang chủ: chọn sẵn sàn / gian / mở thẳng chiến dịch. */
  | {
      kind: "ads";
      platform: AdsPlatformTarget;
      channelId?: string;
      /** campaign_id của sàn (AdsCampaignDto.campaignId) — mở hộp chi tiết khi danh sách về. */
      campaignId?: string;
      /** Cảnh báo gom nhiều chiến dịch → mở tab Cần xử lý. */
      needsAction?: boolean;
    }
  /** Màn Video của một chiến dịch GMV Max TikTok (route /tiktok-campaign). */
  | { kind: "tiktok_campaign"; id: string; tab: "videos" | "history" }
  /** Trợ lý Hubsell với câu hỏi gửi sẵn (báo cáo tuần). */
  | { kind: "assistant"; prompt: string }
  /** Gói dịch vụ (chỉ iOS có màn mua). */
  | { kind: "plan" }
  /** Link ngoài (Seller Center) — mở trình duyệt. */
  | { kind: "external"; url: string };

export interface NotificationLike {
  /** Type kỹ thuật backend ghi (tiktok-ads-auto, ops-alert:stockout…). */
  type: string;
  link: string | null | undefined;
  /** Tiêu đề — chỉ dùng để đọc mã đơn của thông báo hủy CŨ (link chưa kèm mã). */
  title?: string | null;
}

/**
 * MÃ ĐƠN mà thông báo nói tới (để hiện nút sao chép và mở đúng đơn); null = thông báo
 * không gắn với một đơn cụ thể. Nguồn: `?search=` trên link /orders và /warehouse/returns.
 * Riêng thông báo "đã hủy đơn đã chuẩn bị hàng <mã>" ghi trước 12/11/2026 cho kiện đã bàn
 * giao có link trơn /warehouse/returns → đọc mã ở cuối tiêu đề (câu do backend mình ghi,
 * integrations/cancel-request.ts orderCancelledMessage).
 */
export function notificationOrderCode(n: NotificationLike): string | null {
  const link = (n.link ?? "").trim();
  if (link && !/^https?:\/\//i.test(link)) {
    const [rawPath, rawQuery = ""] = link.split("?");
    if (rawPath.startsWith("/orders") || rawPath.startsWith("/warehouse/returns") || rawPath.startsWith("/returns")) {
      const code = new URLSearchParams(rawQuery).get("search")?.trim();
      if (code) return code;
    }
  }
  if (n.type === "order_cancelled") {
    const m = /đơn đã chuẩn bị hàng\s+(\S+)\s*$/.exec((n.title ?? "").trim());
    if (m) return m[1];
  }
  return null;
}

function str(v: string | null): string | undefined {
  return v ? v : undefined;
}

/**
 * Đọc link web + type → đích có kiểu. Bảng ánh xạ theo đúng những link backend
 * đang ghi (rà 25/10/2026, xem notification-target.test.ts); link lạ cùng họ
 * (/orders/…, /ads/…) vẫn về màn gần nhất để không "chết" khi backend thêm trang.
 */
export function resolveNotificationTarget(n: NotificationLike): NotificationTarget | null {
  const link = (n.link ?? "").trim();
  if (!link) return null;
  if (/^https?:\/\//i.test(link)) return { kind: "external", url: link };

  // Đơn đã chuẩn bị / đã bàn giao bị hủy ngang: việc của chủ shop là XEM ĐÚNG ĐƠN ĐÓ
  // (rút kiện, đối chiếu) → mở thẳng chi tiết đơn, dù link web trỏ về Đơn hoàn.
  if (n.type === "order_cancelled") {
    const code = notificationOrderCode(n);
    if (code) return { kind: "orders", search: code, openOrder: true };
  }

  const [rawPath, rawQuery = ""] = link.split("?");
  const path = rawPath.replace(/\/+$/, "") || "/";
  const q = new URLSearchParams(rawQuery);

  // Báo cáo tuần: web mở bong bóng Trợ lý với câu hỏi sẵn (/?assistant=…).
  if (path === "/" ) {
    const prompt = q.get("assistant")?.trim();
    return prompt ? { kind: "assistant", prompt } : null;
  }

  // ───────── Đơn hàng ─────────
  if (path.startsWith("/orders")) {
    const t: NotificationTarget = { kind: "orders" };
    const search = q.get("search")?.trim();
    if (search) t.search = search;
    if (q.get("cancelRequested") === "1") t.cancelRequested = true;
    return t;
  }
  if (path.startsWith("/operations-assistant")) {
    // Đơn lỗ sống ở Tài chính; Giao không thành công = đơn còn đang giao.
    if (path.includes("loss-orders")) return { kind: "finance" };
    if (q.get("tab") === "delivery-fail") return { kind: "orders", status: "SHIPPING" };
    return { kind: "orders" };
  }

  // ───────── Kho ─────────
  if (path.startsWith("/warehouse/returns") || path.startsWith("/returns")) {
    return { kind: "warehouse", tab: "returns" };
  }
  if (path.startsWith("/warehouse/shipping-alerts")) return { kind: "finance" }; // chênh phí ship = tiền
  if (path.startsWith("/products") || path.startsWith("/inventory") || path.startsWith("/warehouse")) {
    return { kind: "warehouse", tab: "stock" };
  }

  // ───────── Quảng cáo ─────────
  if (path.startsWith("/ads/tiktok/campaign")) {
    const id = q.get("id")?.trim();
    if (id) {
      return { kind: "tiktok_campaign", id, tab: n.type === "tiktok-ads-auto" ? "history" : "videos" };
    }
    return { kind: "ads", platform: "tiktok" };
  }
  if (path.startsWith("/ads") || path.includes("quang-cao")) {
    const platform: AdsPlatformTarget = path.includes("lazada") ? "lazada" : path.includes("tiktok") ? "tiktok" : "shopee";
    const t: NotificationTarget = { kind: "ads", platform };
    const channelId = str(q.get("channelId"));
    const campaignId = str(q.get("campaign_id") ?? q.get("campaignId"));
    if (channelId) t.channelId = channelId;
    if (campaignId) t.campaignId = campaignId;
    if (q.get("needs_action") === "1") t.needsAction = true;
    return t;
  }

  // ───────── Tài chính ─────────
  if (
    path.startsWith("/finance") ||
    path.startsWith("/cash-flow") ||
    path.startsWith("/reports") ||
    path.startsWith("/dashboard")
  ) {
    return { kind: "finance" };
  }

  // ───────── Tài khoản ─────────
  if (path.startsWith("/settings/plan")) return { kind: "plan" };

  // /channels, /invoicing/*, /koc-marketing/*: app chưa có màn → chỉ đọc.
  return null;
}

// ─────────────────── QUYỀN MỞ ĐÍCH (nhân viên có chuông, 23/11/2026) ───────────────────

/** Chỉ các cờ targetAllowed cần (bản đầy đủ: AppAccess ở lib/permissions.ts). */
type AppAccess = Pick<
  import("./permissions").AppAccess,
  "owner" | "orders" | "stock" | "returns" | "finance" | "adsShopee" | "adsLazada" | "adsTiktok" | "packing"
>;

/**
 * Người này có vào được màn đích không (23/11/2026 — nhân viên cũng có chuông). Không
 * vào được thì dòng chuông thành dòng chỉ để đọc, thay vì mở màn rồi bị cổng quyền
 * đá về tab đầu. Cùng luật với RequireAccess của từng màn.
 */
export function targetAllowed(t: NotificationTarget, access: AppAccess): boolean {
  // Tài khoản Hubsell Packing không có màn nào trong các đích dưới (kể cả Gói dịch vụ / Trợ lý của chủ shop Hubsell).
  if (access.packing) return false;
  switch (t.kind) {
    case "orders":
      return access.orders;
    case "warehouse":
      return t.tab === "returns" ? access.returns : access.stock;
    case "finance":
      return access.finance;
    case "ads":
      return t.platform === "shopee" ? access.adsShopee : t.platform === "lazada" ? access.adsLazada : access.adsTiktok;
    case "tiktok_campaign":
      return access.adsTiktok;
    case "assistant":
    case "plan":
      return access.owner;
    case "external":
      // Link ra ngoài (Seller Center…) đi kèm các mục nối lại gian — việc của chủ shop.
      return access.owner;
  }
}
