// ============================================================
// NỘI DUNG của một khối chú thích — thứ các khối (blocks/) trả về và bộ dàn trang
// (compose.ts) xếp vào khung. Thuần dữ liệu: chưa có tọa độ, chưa có phông.
// ============================================================

/** Dấu nổi ở hàng đầu khung: "5 MÓN", "HỎA TỐC". */
export interface BadgeContent {
  type: "badge";
  text: string;
  /** Chữ rút gọn, dùng khi hàng dấu không đủ chỗ. */
  short?: string;
  /** solid = đảo màu (nền đen chữ trắng); outline = viền. */
  style: "solid" | "outline";
  /**
   * Dấu SỐ MÓN: ở khung kiểu "strip" / "panel" được tách khỏi hàng dấu và vẽ thành Ô SỐ LỚN
   * (số to, đơn vị nhỏ bên dưới). Khung kiểu "stack" vẫn vẽ như một dấu thường bằng `text`.
   */
  big?: { value: string; unit: string };
}

/** Chữ nhỏ canh phải cùng hàng với dấu (giờ in). Hết chỗ thì bỏ, không đẩy dòng. */
export interface AsideContent {
  type: "aside";
  text: string;
}

/** Một dòng đóng khung, đậm (dòng nhắn của shop). */
export interface LineContent {
  type: "line";
  text: string;
}

export interface TableRow {
  quantity: number;
  /** Các mẩu chữ theo thứ tự in (tên → phân loại → SKU in đậm). `role` để bộ xếp dòng biết cái nào được rút ngắn. */
  parts: { role: "name" | "variant" | "sku"; text: string; bold: boolean }[];
  /** Vị trí kệ — canh phải, cắt từ ĐẦU (giữ đoạn cuối là ngăn cụ thể nhất). */
  location: string | null;
}

export interface TableContent {
  type: "table";
  rows: TableRow[];
  totalQuantity: number;
}

/** Ghi chú có nhãn ("Khách nhắn:"), xuống dòng được. */
export interface NoteContent {
  type: "note";
  label: string;
  text: string;
}

export type BlockContent = BadgeContent | AsideContent | LineContent | TableContent | NoteContent;
