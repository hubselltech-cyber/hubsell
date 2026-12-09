// ============================================================
// LỆNH VẼ — kết quả của bước dàn trang. Tọa độ tính bằng pt, gốc ở góc TRÊN-TRÁI của khung,
// trục y hướng XUỐNG (cùng chiều SVG / màn hình). Máy chủ đổi lệnh thành PDF (paint-pdf.ts);
// web và app vẽ khung xem trước từ CHÍNH danh sách này → một nguồn, không ai chép luật.
// ============================================================

export type Ink = "black" | "white" | "gray";

export type DrawOp =
  | { op: "rect"; x: number; y: number; w: number; h: number; fill?: Ink; stroke?: number }
  /** `y` là đường chân chữ. Chữ đã được cắt cho vừa — nơi vẽ không đo lại. */
  | { op: "text"; x: number; y: number; text: string; size: number; bold: boolean; ink: Ink }
  | { op: "line"; x1: number; y1: number; x2: number; y2: number; width: number; ink: Ink };

export interface Frame {
  width: number;
  height: number;
}

export interface Composed {
  frame: Frame;
  ops: DrawOp[];
  /** Bảng nhặt hàng không vừa khung dù đã co chữ + chia hai cột → phải in tờ kèm cho đơn này. */
  overflow: boolean;
  /** Cách bảng được xếp (null = không có bảng hoặc bảng tràn). */
  table: { columns: 1 | 2; size: number; rows: number } | null;
  /** Có ghi chú bị cắt bằng "…" vì hết chỗ. */
  truncatedNotes: boolean;
  /** Nội dung phụ bị bỏ vì hết chỗ (vd giờ in). */
  dropped: string[];
}
