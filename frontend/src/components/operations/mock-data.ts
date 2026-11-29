/**
 * TRỢ LÝ VẬN HÀNH — KIỂU + NHÃN DÙNG CHUNG
 *
 * Nhãn sàn và nhãn phân loại đánh giá (trang Phản hồi đánh giá), kiểu ngữ cảnh
 * sản phẩm cho Trợ lý Chat. Các màn /operations-assistant/* đọc dữ liệu thật qua
 * API; tệp này chỉ còn kiểu và nhãn hiển thị, không chứa dữ liệu mẫu.
 */

export type OpsChannel = "SHOPEE" | "TIKTOK" | "LAZADA";

/** Nhãn + màu badge kênh — tông nhạt để không phá quy tắc tiết chế màu. */
export const CHANNEL_META: Record<
  OpsChannel,
  { label: string; badgeClass: string }
> = {
  SHOPEE: {
    label: "Shopee",
    badgeClass: "border-orange-200 bg-orange-50 text-orange-700",
  },
  TIKTOK: {
    label: "TikTok Shop",
    badgeClass: "border-slate-300 bg-slate-100 text-slate-700",
  },
  LAZADA: {
    label: "Lazada",
    badgeClass: "border-blue-200 bg-blue-50 text-blue-700",
  },
};

/**
 * Tra meta kênh AN TOÀN: dữ liệu thật có thể trả tên kênh ngoài dự kiến —
 * truy cập thẳng CHANNEL_META[x] khi x lạ sẽ undefined rồi vỡ ở .label.
 * Mọi chỗ render badge kênh phải đi qua hàm này thay vì index trực tiếp.
 */
export function channelMeta(channel: string): { label: string; badgeClass: string } {
  return (
    CHANNEL_META[channel as OpsChannel] ?? {
      label: channel || "Kênh khác",
      badgeClass: "border-slate-200 bg-slate-50 text-slate-600",
    }
  );
}

/**
 * Nhãn phân loại lỗi do AI gắn sau khi phân tích nội dung đánh giá.
 */
export type ReviewTag = "SHIPPING" | "DAMAGED" | "QUALITY" | "SATISFIED";

export const REVIEW_TAG_META: Record<
  ReviewTag,
  { label: string; badgeClass: string }
> = {
  SHIPPING: {
    label: "Vận chuyển",
    badgeClass: "border-amber-200 bg-amber-50 text-amber-700",
  },
  DAMAGED: {
    label: "Hàng vỡ/móp",
    badgeClass: "border-red-200 bg-red-50 text-red-600",
  },
  QUALITY: {
    label: "Chất lượng SP",
    badgeClass: "border-violet-200 bg-violet-50 text-violet-700",
  },
  SATISFIED: {
    label: "Hài lòng",
    badgeClass: "border-emerald-200 bg-emerald-50 text-emerald-700",
  },
};

// ─────────────────────────────────────────────────────────────────────────────
// SẢN PHẨM & TỒN KHO — NGỮ CẢNH CHO AI COPILOT
//
// Hợp đồng dữ liệu chuẩn bị cho DB thật: sizeChart/material/care dự kiến là
// cột JSON + text trên bảng Product (kho vật lý — KHÔNG phải ChannelProduct,
// vì thông số vật lý là thuộc tính của hàng trong kho, dùng chung mọi sàn);
// variants.stock đọc từ tồn kho vật lý hiện có. Đây chính là khối dữ liệu sẽ
// được NẠP THẲNG vào prompt AI (Context Injection) khi sinh gợi ý trả lời.
// ─────────────────────────────────────────────────────────────────────────────

/** Một dòng bảng quy đổi size: khoảng chiều cao/cân nặng phù hợp. */
export interface SizeRow {
  size: string;
  /** [min, max] chiều cao cm */
  heightCm: [number, number];
  /** [min, max] cân nặng kg */
  weightKg: [number, number];
}

/**
 * Một biến thể màu × size kèm HAI nguồn tồn:
 * - stockQuantity: Kho vật lý Hubsell (bảng inventory hiện có)
 * - channelStock: tồn ĐANG TREO TRÊN SÀN của gian hàng khách chat (đọc từ
 *   ChannelProduct / API sàn) — với shop KHÔNG bật đồng bộ kho, đây mới là
 *   số khách bấm mua được, hai số hoàn toàn có thể lệch nhau.
 */
export interface ProductVariant {
  color: string;
  size: string;
  stockQuantity: number;
  channelStock: number;
}

/** Nguồn tồn kho AI Copilot dùng để tư vấn khách. */
export type StockSource = "CHANNEL" | "PHYSICAL";

/**
 * Cấu hình của seller (sau này lưu theo user/shop trong DB, đặt cạnh các cờ
 * cấu hình chung): AI đọc nguồn tồn nào khi trả lời khách. Mặc định CHANNEL —
 * tư vấn theo số sàn để không bao giờ báo "hết hàng" trong khi trên sàn khách
 * vẫn bấm mua được; shop nào đồng bộ kho chuẩn thì chuyển PHYSICAL.
 */
export const MOCK_STOCK_SOURCE_PREFERENCE: StockSource = "CHANNEL";

export interface MockProductInfo {
  sku: string;
  name: string;
  /** Class gradient cho ô ảnh giữ chỗ (khi KHÔNG có ảnh thật từ sàn/kho). */
  imageClass: string;
  /** Ảnh thật từ sàn/kho — có URL thì widget render <img>, không thì icon. */
  imageUrl?: string | null;
  /** Link xem/đặt hàng trên sàn — nguồn cho nút "Gửi thẻ sản phẩm". */
  productUrl?: string | null;
  /** Giá niêm yết (VND) hiện trên thẻ sản phẩm gửi khách. */
  price?: number | null;
  /** item_id phía sàn — có là gửi được thẻ SP chuẩn Shopee. */
  itemId?: string | null;
  /** Sàn NGUỒN của link/itemId — nhãn link phải theo trường này, cấm lấy theo
   *  sàn của hội thoại (từng sinh "trên Shopee tại: lazada.vn/..."). */
  sourceChannel?: OpsChannel | null;
  /** Tổng tồn kho vật lý THẬT: undefined = mock (tự cộng từ variants);
   *  null = SKU chưa liên kết kho → widget hiện "—" thay vì 0 giả. */
  physicalTotal?: number | null;
  /** Tổng tồn TRÊN SÀN thật: undefined = mock (tự cộng từ variants);
   *  null = không đọc được tồn sàn → widget hiện "—" thay vì 0 giả. */
  channelTotal?: number | null;
  /** Chất liệu — dữ liệu thật ưu tiên đọc từ thuộc tính TRÊN SÀN; rỗng = sàn
   *  lẫn kho đều chưa khai (widget ẩn dòng, không hiện "Chưa cấu hình"). */
  material: string;
  /** Hướng dẫn bảo quản — AI hay cần khi khách hỏi cách giặt/vệ sinh. */
  care: string;
  /** Mô tả sản phẩm TỪ SÀN — ngữ cảnh chính cho AI Copilot thật. */
  description?: string | null;
  /** Thuộc tính seller khai TRÊN SÀN (Xuất xứ, kiểu dáng…) ngoài Chất liệu. */
  attributes?: { name: string; value: string }[] | null;
  sizeChart: SizeRow[];
  variants: ProductVariant[];
}
