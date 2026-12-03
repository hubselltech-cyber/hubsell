import { toQR } from "toqr";

/**
 * MA TRẬN MÃ QR của một chuỗi, đổi sẵn thành nét vẽ SVG (lát B1 Bán tại quầy trên app, 03/12/2026). Thuần — không
 * import React Native; phần vẽ ở components/pos/QrCode.tsx. Bộ dựng mã là gói `toqr` (thuần JS, không mã native —
 * đi được qua cập nhật từ xa), mức sửa lỗi M như hộp chuyển khoản của web.
 */

/** Viền trắng quanh mã, tính bằng số ô — chuẩn QR yêu cầu 4 ô để máy ảnh tách được mã khỏi nền. */
export const QR_QUIET = 4;

export interface QrPath {
  /** Số ô mỗi cạnh của mã (chưa tính viền trắng). */
  size: number;
  /** Cạnh của khung vẽ = `size` + hai bên viền trắng; dùng làm viewBox. */
  side: number;
  /** Nét vẽ mọi ô ĐEN, đã dời vào trong viền trắng. */
  path: string;
}

/**
 * null khi chuỗi không dựng được mã (quá dài) — người gọi hiện câu báo thay cho mã, không để màn vỡ giữa lúc bán.
 * Các ô đen liền nhau trên một hàng gộp thành MỘT thanh ngang để nét vẽ ngắn (mã VietQR ~45 × 45 ô).
 */
export function qrPath(value: string): QrPath | null {
  try {
    // Mức sửa lỗi M = 0 (toqr khai bằng `const enum`, không import được khi isolatedModules).
    const cells = toQR(value, 0);
    const size = Math.round(Math.sqrt(cells.length));
    if (size < 21 || size * size !== cells.length) return null;
    let path = "";
    for (let y = 0; y < size; y++) {
      let x = 0;
      while (x < size) {
        if (!cells[y * size + x]) {
          x++;
          continue;
        }
        let run = 1;
        while (x + run < size && cells[y * size + x + run]) run++;
        path += `M${x + QR_QUIET} ${y + QR_QUIET}h${run}v1h-${run}z`;
        x += run;
      }
    }
    return { size, side: size + QR_QUIET * 2, path };
  } catch {
    return null;
  }
}
