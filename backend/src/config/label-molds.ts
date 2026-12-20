// ============================================================
// SỔ KHUÔN TEM — vùng hàng hóa trên vận đơn của từng sàn (docs/CHU-THICH-VAN-DON-KHAO-SAT.md
// mục 5.4, 10). Chú thích của Hubsell chỉ được vẽ TRONG khung `zone`; mọi thứ ngoài khung
// (mã vạch, QR, mã phân tuyến, địa chỉ, tiền thu) không đụng tới.
//
// Khuôn tem THẬT đo bằng scripts/label-shape-probe.ts trên phiếu thật (docs mục 10.18, đo 09/12)
// rồi mới thêm dòng vào đây; khuôn của TEM MẪU (services/fulfillment/fake-label-pdf.ts) mang
// `sampleOnly`. Vận đơn không khớp khuôn nào → in nguyên phiếu sàn.
//
// ⚠️ Tem Shopee KHÁC NHAU THEO HÃNG VẬN CHUYỂN (ô "Nội dung hàng" của SPX và của GHN lệch nhau
// 16 pt, mã QR nằm chỗ khác) → khuôn Shopee phải ghi `carriers`; hãng chưa đo thì KHÔNG có khuôn.
//
// Thêm một sàn / hãng / loại phiếu = thêm MỘT dòng ở LABEL_MOLDS, không sửa chỗ khác.
// ============================================================

import { ChannelName } from "@prisma/client";
import type { PrintLayout } from "../services/label-print/template/schema";

/** Hình chữ nhật trên trang, pt, gốc ở góc DƯỚI-TRÁI (hệ tọa độ PDF). */
export interface MoldRect {
  left: number;
  bottom: number;
  right: number;
  top: number;
}

export interface MoldCompact {
  keep: { from: MoldRect; to: { left: number; bottom: number }; scale?: number }[];
  lines?: { x1: number; y1: number; x2: number; y2: number }[];
  zone: MoldRect;
}

/**
 * MẪU KHUYẾT: xóa trắng một phần tem của sàn (`cover`), đặt lại vài mảnh cần giữ (`keep` — vd dòng
 * tiền thu) + nét kẻ (`lines`), rồi lấy chỗ đó làm KHUNG GHI CHÚ `notes` (lời nhắn người mua, ghi chú
 * shop, dòng nhắn). Bảng sản phẩm vẫn in ở `zone` của khuôn. Chỉ áp khi đơn CÓ ghi chú / dòng nhắn.
 */
export interface MoldTrim {
  cover: MoldRect[];
  keep: MoldCompact["keep"];
  lines?: MoldCompact["lines"];
  notes: MoldRect;
  /**
   * Khung ghi chú KHUYẾT GÓC trên-trái (pt): phần `width` × `height` ở góc trên-trái của `notes` là một ô của tem
   * được GIỮ (mã QR nhỏ trên tem TikTok) — khung ghi chú ôm quanh ô đó thành hình chữ L, chữ né sang phải.
   */
  notch?: { width: number; height: number };
  /**
   * Khung CHÍNH (bảng sản phẩm) khi mẫu khuyết này được áp — dùng khi khung ghi chú ăn vào khung chính của
   * khuôn (TikTok khuyết 2: ô ghi chú kéo xuống phần phiếu đóng gói). Bỏ trống = `zone` của khuôn.
   */
  zone?: MoldRect;
  /**
   * Khung ghi chú nhận gì: "all" (mặc định) = ghi chú người mua + ghi chú shop + dòng nhắn của shop;
   * "notes" = chỉ hai loại ghi chú, dòng nhắn vẫn ở đáy `zone` (khung hẹp, dòng nhắn sẽ chiếm hết chỗ).
   */
  takes?: "all" | "notes";
}

export interface LabelMold {
  key: string;
  platform: ChannelName;
  /** Cỡ trang khuôn này áp cho (pt). */
  page: { width: number; height: number };
  /** Khung vùng hàng hóa, pt, gốc ở góc DƯỚI-TRÁI của trang (hệ tọa độ PDF). */
  zone: MoldRect;
  /**
   * Phủ trắng THÊM trước khi vẽ `zone` (cùng hệ tọa độ): phần phiếu của sàn rộng hơn khung Hubsell — vd phiếu
   * đóng gói TikTok chạy tới sát lề giấy, còn khung Hubsell kẻ THẲNG MÉP với khung tem phía trên cho gọn.
   */
  wipe?: MoldRect[];
  /** Bỏ các trang sau trang đầu (phần tràn của bảng sản phẩm sàn — tem TikTok kèm phiếu đóng gói). */
  dropExtraPages: boolean;
  /**
   * Kiểu "Chèn đuôi phiếu": khung ở ĐUÔI tờ vận đơn (cùng hệ tọa độ với `zone`). Bỏ trống = tem
   * này chưa đo đuôi → in theo `zone`. Tem TikTok không cần: `zone` của nó vốn đã là đuôi phiếu.
   */
  tail?: MoldRect;
  /**
   * Kiểu "Rút gọn": dựng TRANG MỚI cùng khổ và SẮP LẠI tem cho gọn — các mảnh `keep` của tem sàn
   * (mã vạch, người nhận, tiền thu, mã phân tuyến, QR…) được đặt ở chỗ mới `to` (mảnh chữ có thể thu
   * nhỏ bằng `scale`; mã vạch / QR luôn giữ 1:1), `lines` là nét kẻ Hubsell vẽ thêm cho liền khung,
   * rồi in chú thích vào `zone`. Bỏ trống = chưa đo → in theo `zone` của kiểu Chuẩn.
   */
  compact?: MoldCompact;
  /**
   * ĐUÔI tờ phiếu dành cho DÒNG NHẮN của shop khi in kiểu Chuẩn (anh Trung 10/12/2026: dòng nhắn nên
   * chèn xuống đuôi tờ phiếu, xuống dòng được). Có → dòng nhắn in ở đây, không nằm trong `zone`;
   * chỉ phủ khi shop CÓ dòng nhắn. Bỏ trống → dòng nhắn nằm ở đáy `zone`.
   */
  footer?: MoldRect;
  /** Mẫu khuyết (xem MoldTrim). Kiểu nào chưa bật thì ghi vào `trialLayouts`. */
  trims?: { trim1?: MoldTrim; trim2?: MoldTrim };
  /** `footer` đã điền số nhưng CHƯA bật trên khuôn này (chưa vẽ thử trên tem thật) — đường in bỏ qua, chỉ script đo dùng. */
  footerTrial?: boolean;
  /**
   * Kiểu ĐÃ ĐIỀN SỐ nhưng CHƯA BẬT trên khuôn này: đường in coi như chưa có (in theo Chuẩn), chỉ
   * script đo dùng để vẽ thử lên tem thật. Cùng ý với `trial` nhưng cho từng kiểu mẫu.
   */
  trialLayouts?: PrintLayout[];
  /**
   * Chỉ áp cho đơn của các hãng vận chuyển này — so ĐÚNG TÊN (bỏ dấu, bỏ khoảng trắng, chữ thường:
   * "SPX Express" không khớp "SPX Express - Trong Ngày"). Bỏ trống = mọi hãng của sàn.
   */
  carriers?: string[];
  /**
   * "contains": tên hãng của đơn chỉ cần CHỨA một tên trong `carriers` (cùng cách so). Dùng cho TikTok — đơn ghi
   * "loại giao · hãng" ("Standard shipping · J&T Express"), còn tem khác nhau theo HÃNG chứ không theo loại giao.
   * Bỏ trống = so đúng tên.
   */
  carrierMatch?: "contains";
  /**
   * Khuôn ĐÃ ĐO nhưng CHƯA BẬT: đường in bỏ qua, chỉ script đo dùng để soi khuôn trên tem thật
   * (có cắt ngang dòng chữ / mã vạch nào không) trước khi bật.
   */
  trial?: boolean;
  /** Khuôn của tem mẫu: chỉ dùng với sàn giả lập trên máy dev và trong test. */
  sampleOnly: boolean;
}

/**
 * CÔNG TẮC THEO SÀN. Sàn nào cảnh báo việc in thêm lên vận đơn thì đặt false ở đây: mọi gian
 * của sàn đó quay về in nguyên phiếu sàn ngay ở lượt in kế tiếp, không phải sửa mẫu của khách.
 */
export const PLATFORM_ANNOTATE: Record<ChannelName, boolean> = {
  SHOPEE: true,
  TIKTOK: true,
  LAZADA: true,
  OFFLINE: false,
};

/**
 * MẪU "CHỈ IN GHI CHÚ" (anh Trung 10/12/2026: "chú thích của shop và của khách hàng nên là một mẫu riêng… chỉ có
 * một nút bật" · "Làm cho Shopee thôi"): shop KHÔNG bật tùy chỉnh phiếu in thì đơn của các sàn dưới đây vẫn được in
 * lời nhắn người mua + ghi chú của shop ở CHÂN TEM (khuôn có `footer`), phần còn lại của tem giữ nguyên.
 * Gỡ một sàn khỏi danh sách = tắt mẫu này cho cả sàn đó ngay lượt in kế tiếp, không phải sửa mẫu của khách.
 */
export const NOTES_ONLY_PLATFORMS: ChannelName[] = [ChannelName.SHOPEE];

/**
 * MẪU CHUẨN GIỮ NGUYÊN Ô HÀNG HÓA CỦA SÀN (anh Trung 10/12/2026: "Nếu đã dùng mẫu tem chuẩn của Shopee thì mình không
 * sửa phần gì cả. Chỉ chèn thêm vào đuôi… Không sửa tên, SKU, số lượng, vẫn để theo phong cách tem chuẩn"): với các sàn
 * dưới đây, kiểu mẫu "inside" (Chuẩn) KHÔNG viết gì vào ô hàng hóa — bảng sản phẩm, dấu số món, hỏa tốc, giờ in không in;
 * chỉ ghi chú của đơn + dòng nhắn của shop được chèn ở CHÂN TEM (khuôn có `footer`). Khuôn không có chân tem → in nguyên
 * phiếu sàn. Hai mẫu khuyết (`trim1` / `trim2`) không thuộc luật này (anh chọn "Chỉ mẫu Chuẩn") — kể cả với tem của hãng
 * CHƯA đo ô ghi chú riêng: shop đã chọn mẫu có bảng sản phẩm thì bảng in vào ô hàng hóa `zone` (molds/resolve.ts writesGoodsBox).
 */
export const TAIL_ONLY_INSIDE: ChannelName[] = [ChannelName.SHOPEE];

const A6 = { width: 297.64, height: 419.53 };

// ── Shopee · SPX Express: hai kiểu mẫu ngoài "Chuẩn" — số ĐO 10/12/2026 trên tem thật của 3 gian
//    (PROBE_DUMP, bản 7623400c; bố cục giống hệt nhau ở cả ba): logo Shopee L28,4 B385,4 R114,5
//    T412,3 · logo SPX L35,2 B354,0 R111,5 T382,4 · mã vạch L136,9 B385,4 R282,8 T413,1 · "Mã vận
//    đơn" chân chữ 371,9 · "Mã đơn hàng" 359,2 · nét kẻ 352,1 · Từ (x từ 11,3) / Đến (x từ 151,3):
//    chân chữ 344,2 → 311,3 · nét kẻ 279,5 · mã phân tuyến chân chữ 260,4 (cỡ 17,2) · ô hàng hóa
//    251,8 … 102,2 · dưới QR: mã phụ 165,4 + 153,5 (cỡ 12), "Ngày đặt hàng:" 137,8, ngày 122,8, giờ
//    110,8 · đuôi: "Tiền thu Người nhận:" 93,6 · ô chữ ký x 148,5…282,4, y 50,6…89,5 · SỐ TIỀN THU
//    chân chữ 58,5 (cỡ 17,2, canh giữa x ≈ 77,8) · "Chỉ dẫn giao hàng" 41,2 · nét kẻ 31,1 · ba
//    dòng chân tem 24,0 / 15,8 / 6,8 · viền ngoài 5,0 … 415,7, x 8,6 … 289,1.
/**
 * Chân tem SPX Express — chỗ in GHI CHÚ của đơn + DÒNG NHẮN của shop: dưới nét kẻ 31,1, chỉ phủ ba dòng
 * chân tem của hãng (chân chữ 24,0 / 15,8 / 6,8 — tuyển dụng, tổng đài). GIỮ dòng "Chỉ dẫn giao
 * hàng" (chân chữ 41,2) vì đó là chỉ dẫn cho người giao. Cao 24,6 pt: 2 dòng cỡ 8, hoặc 3 dòng cỡ 6.
 */
const SPX_FOOTER: MoldRect = { left: 9.7, bottom: 5.8, right: 287.3, top: 30.4 };

/** Đuôi phiếu: DƯỚI ô chữ ký (đáy ô 50,6) và dưới số tiền thu — che dòng "Chỉ dẫn giao hàng" + chân tem của hãng. */
const SPX_TAIL: MoldRect = { left: 9.7, bottom: 5.8, right: 287.3, top: 49.5 };
/**
 * Rút gọn — tem sắp lại (anh Trung 10/12: "làm phải đẹp tí, chỉ ẩn bớt đi thì ý nghĩa gì", kèm hình mẫu):
 *   dải đầu (logo, mã vạch, mã vận đơn)             giữ nguyên chỗ
 *   hàng 2: Đến (dời sang trái) | ngày đặt (thu 75%) | QR + mã phụ (dời lên)
 *           Tiền thu Người nhận + số tiền (dời lên dưới ô Đến)
 *   hàng 3: mã phân tuyến (dời lên 29 pt)
 *   còn lại (217 pt × trọn bề ngang): sản phẩm cần nhặt.
 * BỎ: ô Từ (người gửi), danh sách hàng + dòng lưu ý của sàn, khối lượng, ô chữ ký, chỉ dẫn giao hàng, chân tem.
 */
const SPX_COMPACT: MoldCompact = {
  keep: [
    { from: { left: 0, bottom: 351.7, right: 297, top: 419 }, to: { left: 0, bottom: 351.7 } },
    { from: { left: 149.4, bottom: 280.2, right: 287.4, top: 351.7 }, to: { left: 10, bottom: 280.2 } },
    { from: { left: 211.5, bottom: 150.5, right: 290, top: 251.4 }, to: { left: 211.5, bottom: 250.8 } },
    { from: { left: 212, bottom: 107.5, right: 288, top: 146.5 }, to: { left: 151, bottom: 316 }, scale: 0.75 },
    { from: { left: 10.5, bottom: 90.5, right: 100, top: 101.5 }, to: { left: 10.5, bottom: 268.5 } },
    { from: { left: 10.5, bottom: 55.5, right: 147.3, top: 77.5 }, to: { left: 10.5, bottom: 251.6 } },
    { from: { left: 0, bottom: 252.3, right: 297, top: 279.9 }, to: { left: 0, bottom: 223.1 } },
  ],
  lines: [
    { x1: 9.2, y1: 250.7, x2: 9.2, y2: 351.7 },
    { x1: 149.3, y1: 250.7, x2: 149.3, y2: 351.7 },
    { x1: 210.6, y1: 250.7, x2: 210.6, y2: 351.7 },
    { x1: 9.2, y1: 280.2, x2: 149.3, y2: 280.2 },
  ],
  zone: { left: 9.2, bottom: 5.4, right: 288.6, top: 223.1 },
};

// ── MẪU KHUYẾT — Shopee · SPX Express (anh Trung 10/12, kèm hai hình khoanh). Số theo bảng đo ở trên.
//    Cả hai GIỮ tiền thu: nhãn "Tiền thu Người nhận:" + số tiền được dồn lên MỘT hàng cao 22 pt.
// Đỉnh mảnh nhãn dừng ở 100,8 — cách nét kẻ 102,2 đủ xa để mép cắt không dính bóng nét kẻ.
const SPX_COD_LABEL: MoldRect = { left: 10.5, bottom: 90.5, right: 100, top: 100.8 };
const SPX_COD_AMOUNT: MoldRect = { left: 10.5, bottom: 55.5, right: 147.3, top: 77.5 };
/**
 * Khuyết 1 — "bỏ ô chữ ký": bỏ khối lượng, ô chữ ký, dòng chỉ dẫn giao hàng, chân tem (mọi thứ dưới nét
 * kẻ 102,2 trừ tiền thu). Hàng tiền thu 79,6…101,6; khung ghi chú 277,6 × 72,8 pt.
 */
const SPX_TRIM1: MoldTrim = {
  cover: [{ left: 9.3, bottom: 5.6, right: 288.4, top: 101.6 }],
  keep: [
    { from: SPX_COD_LABEL, to: { left: 10.5, bottom: 85.1 } },
    { from: SPX_COD_AMOUNT, to: { left: 104, bottom: 79.6 } },
  ],
  notes: { left: 9.7, bottom: 5.8, right: 287.3, top: 78.6 },
};
/**
 * Khuyết 2 — bỏ thêm dòng lưu ý của sàn (102,2…128,8) và khối "Ngày đặt hàng" ở cột phải (107,5…146,5).
 * Hàng tiền thu dời lên 108…130; khung ghi chú 277,6 × 101,2 pt. Phần xóa lên tới ĐÚNG đáy ô hàng hóa (131):
 * vẽ thử 10/12 với đỉnh 130,3 để hở 0,7 pt → đơn nhiều món có dòng hàng thấp nhất của sàn (125,8…131,4) ló ra một vệt.
 */
const SPX_TRIM2: MoldTrim = {
  cover: [
    { left: 9.3, bottom: 5.6, right: 288.4, top: 131 },
    { left: 211.3, bottom: 131, right: 288.4, top: 148.6 },
  ],
  keep: [
    { from: SPX_COD_LABEL, to: { left: 10.5, bottom: 113.5 } },
    { from: SPX_COD_AMOUNT, to: { left: 104, bottom: 108 } },
  ],
  lines: [{ x1: 9.2, y1: 130.6, x2: 288.6, y2: 130.6 }],
  notes: { left: 9.7, bottom: 5.8, right: 287.3, top: 107 },
};
// ── Shopee · SPX Instant (hỏa tốc) — số ĐO 20/12/2026 trên 12 tem ĐÃ IN của 4 gian (kho vận đơn, PROBE_SAVED=1; nét kẻ,
//    mã và các dòng chữ đuôi tem trùng nhau tới từng số ở cả bốn gian): viền ngoài x 3,7…291,8, y 8,3…415,3 · nét kẻ
//    ngang 355,1 / 284,8 / 269,0 / 256,3 · hàng tiêu đề "Nội dung hàng" 256,3…269,0 · Ô HÀNG HÓA cột trái x 3,0…211,0,
//    y 98,5…256,3 (dòng hàng của sàn: chân chữ 249,2 rồi cách nhau 7,5, cỡ 7,5) · cột phải từ x = 213,2: mã QR L216,2
//    B181,9 R287,3 T252,2, dưới mã QR (98,5…177,8) để trống · dòng lưu ý của sàn ở đáy ô: chân chữ 115,3 / 108,6 /
//    101,8 (cỡ 6,9 → đỉnh chữ ~121,8) · dưới nét kẻ 98,5: "Tiền thu Người nhận:" chân chữ 88,4 (x 8,5…86,6, cỡ 8,2) ·
//    "Khối lượng tối đa" 90,6 · Ô CHỮ KÝ L141,8 B17,7 R283,9 T86,5 · SỐ TIỀN THU chân chữ 67,4 (cỡ 16,5, canh giữa cột
//    trái) · "Chỉ dẫn giao hàng" chân chữ 10,6 (x 7,1…138,9, cỡ 7,5). Tem KHÔNG có ba dòng quảng cáo ở chân như SPX
//    Express; chỗ trống duy nhất ở đuôi là GÓC DƯỚI-TRÁI: dưới số tiền thu, trên dòng chỉ dẫn, bên trái ô chữ ký.
/**
 * Chân tem SPX Instant — góc dưới-trái (135 × 43 pt): ghi chú của đơn + dòng nhắn của shop khi in kiểu Chuẩn. Không phủ
 * chữ nào của tem: đỉnh 62,5 dưới số tiền thu (chân chữ 67,4, dấu phẩy thòng ~3 pt), đáy 19,6 trên đỉnh dòng "Chỉ dẫn
 * giao hàng" (~18,1), mép phải cách ô chữ ký 1,4 pt.
 */
const INSTANT_FOOTER: MoldRect = { left: 5.3, bottom: 19.6, right: 140.4, top: 62.5 };
// Hai mảnh tiền thu được giữ khi khuyết (cùng ý với SPX_COD_LABEL / SPX_COD_AMOUNT): nhãn + số tiền dồn lên MỘT hàng.
const INSTANT_COD_LABEL: MoldRect = { left: 7.5, bottom: 85.6, right: 92, top: 97.2 };
const INSTANT_COD_AMOUNT: MoldRect = { left: 5, bottom: 63.6, right: 140.6, top: 81.5 };
/**
 * Khuyết 1 — SPX Instant: bỏ mọi thứ dưới nét kẻ 98,5 trừ tiền thu (khối lượng, ô chữ ký, dòng chỉ dẫn giao hàng).
 * Hàng tiền thu 79,6…97,5; khung ghi chú 285,9 × 69,3 pt.
 */
const INSTANT_TRIM1: MoldTrim = {
  cover: [{ left: 4.4, bottom: 8.9, right: 291.1, top: 97.9 }],
  keep: [
    { from: INSTANT_COD_LABEL, to: { left: 7.5, bottom: 83.5 } },
    { from: INSTANT_COD_AMOUNT, to: { left: 100, bottom: 79.6 } },
  ],
  notes: { left: 4.8, bottom: 9.3, right: 290.7, top: 78.6 },
};
/**
 * Khuyết 2 — SPX Instant: bỏ thêm ba dòng lưu ý của sàn (đáy ô hàng hóa) — phần xóa lên tới ĐÚNG đáy khung bảng (124),
 * kẻ lại một nét ngang ở đó cho ô hàng hóa + ô mã QR kín đáy. Hàng tiền thu 105,2…123,1; khung ghi chú 285,9 × 94,9 pt.
 */
const INSTANT_TRIM2: MoldTrim = {
  cover: [{ left: 4.4, bottom: 8.9, right: 291.1, top: 124 }],
  keep: [
    { from: INSTANT_COD_LABEL, to: { left: 7.5, bottom: 109.1 } },
    { from: INSTANT_COD_AMOUNT, to: { left: 100, bottom: 105.2 } },
  ],
  lines: [{ x1: 3.7, y1: 123.6, x2: 291.8, y2: 123.6 }],
  notes: { left: 4.8, bottom: 9.3, right: 290.7, top: 104.2 },
};
/**
 * TikTok · J&T Express — khung Hubsell kẻ THẲNG MÉP với khung tem (anh Trung 10/12: bố cục phải gọn):
 * hai mép dọc trùng hai mép khung tem (14,5 / 280,5), đỉnh trùng nét kẻ đáy tem (135,7) → tem và bảng nhặt hàng
 * liền thành một khối, không còn khung rộng hơn tem + khe hở 4,7 pt. Phần phiếu đóng gói của sàn rộng hơn
 * (tới sát lề giấy) xóa trắng bằng `wipe`, đỉnh 134,9 = sát dưới nét kẻ đáy tem. Đáy khung 8 pt là số tự chọn.
 */
const TIKTOK_JT_ZONE: MoldRect = { left: 14.5, bottom: 8, right: 280.5, top: 135.7 };
const TIKTOK_JT_WIPE: MoldRect[] = [{ left: 5, bottom: 5, right: 293, top: 134.9 }];
/**
 * Khuyết 1 — TikTok · J&T Express: lấy hai ô bên phải của DẢI ĐÁY TEM (135,7…188,2: ô thông tin giao + ô khối
 * lượng / mã đơn) làm khung ghi chú; GIỮ mã QR nhỏ ở góc trái (L17,4…R59,3). Phần xóa nằm TRONG các nét kẻ của
 * tem (62,4…280,1 × 136,2…187,8), viền khung ghi chú vẽ TRÙNG lên chính các nét đó (61,9 / 280,5 / 135,7 / 188,2)
 * → không sinh nét đôi. Vẽ thử 10/12 trên tem thật với phần xóa này: J&T × Standard shipping 12 tem / 2 gian,
 * Next-day 6, Bulky 6 — đều sạch. Tem hãng "GH…" / "Vi…" có mã QR nhỏ to hơn (R63,6…63,9) → bị cắt, KHÔNG dùng
 * số này (docs mục 10.31).
 */
const TIKTOK_TRIM1: MoldTrim = {
  cover: [{ left: 62.4, bottom: 136.2, right: 280.1, top: 187.8 }],
  keep: [],
  notes: { left: 61.9, bottom: 135.7, right: 280.5, top: 188.2 },
  // Khung chỉ cao 52,5 pt → dành cho ghi chú; dòng nhắn của shop vẫn ở đáy bảng nhặt hàng.
  takes: "notes",
};
/**
 * Khuyết 2 — TikTok · J&T Express: vẫn GIỮ mã QR nhỏ (chưa biết mã đó ai quét → không bỏ). Khung ghi chú hình
 * chữ L ÔM QUANH ô mã QR: hai ô phải của dải đáy tem + một dải ngang trọn bề rộng tem ngay dưới (135,7 → 100);
 * bảng nhặt hàng lùi đỉnh xuống 100, chung nét kẻ với đáy khung ghi chú. Phần xóa thứ nhất kéo qua nét kẻ đáy tem
 * (134,9) để hai phần của chữ L thông nhau; nét đáy dưới ô QR giữ nguyên. Số 100 là số tự chọn.
 */
const TIKTOK_TRIM2: MoldTrim = {
  cover: [{ left: 62.4, bottom: 134.9, right: 280.1, top: 187.8 }],
  keep: [],
  notes: { left: 14.5, bottom: 100, right: 280.5, top: 188.2 },
  notch: { width: 47.4, height: 52.5 },
  zone: { left: 14.5, bottom: 8, right: 280.5, top: 100 },
};

export const LABEL_MOLDS: LabelMold[] = [
  // ── Tem mẫu (sàn giả lập trên máy dev, test, xem trước) — ĐỨNG TRƯỚC khuôn thật để nơi nào
  //    cho dùng tem mẫu thì luôn gặp khuôn mẫu trước; production in thật bỏ qua cả ba. ────────
  {
    key: "sample-tiktok-packing-slip",
    platform: ChannelName.TIKTOK,
    page: A6,
    // Bảng sản phẩm của sàn: từ FAKE_TIKTOK_TABLE_TOP xuống lề đáy — vốn đã là đuôi phiếu.
    // Tem TikTok mẫu vẽ theo số đo tem J&T thật → dùng đúng khung của khuôn `tiktok-jt`.
    zone: TIKTOK_JT_ZONE,
    wipe: TIKTOK_JT_WIPE,
    trims: { trim1: TIKTOK_TRIM1, trim2: TIKTOK_TRIM2 },
    // Tem TikTok thật có nửa trên khác nhau theo hãng (đo 10/12) → chưa có kiểu Rút gọn.
    dropExtraPages: true,
    sampleOnly: true,
  },
  {
    // Tem mẫu Shopee vẽ theo ĐÚNG số đo tem SPX Express thật (docs mục 10.18) → khung của tem
    // mẫu = khung của khuôn thật `shopee-spx-express`, tờ xem trước ra đúng cỡ khách sẽ in.
    key: "sample-shopee-spx",
    platform: ChannelName.SHOPEE,
    page: A6,
    zone: { left: 10.5, bottom: 131, right: 210.5, top: 251 },
    tail: SPX_TAIL,
    compact: SPX_COMPACT,
    footer: SPX_FOOTER,
    trims: { trim1: SPX_TRIM1, trim2: SPX_TRIM2 },
    dropExtraPages: false,
    sampleOnly: true,
  },
  {
    // Tem Lazada thật là ẢNH, mới gặp 1 đơn → tem mẫu vẫn là bố cục minh họa chung.
    key: "sample-lazada-content-box",
    platform: ChannelName.LAZADA,
    page: A6,
    // Ô "Nội dung hàng": FAKE_CONTENT_BOX_TOP, cao FAKE_CONTENT_BOX_HEIGHT.
    zone: { left: 8, bottom: 113.53, right: 289.64, top: 209.53 },
    dropExtraPages: false,
    sampleOnly: true,
  },
  // ── Tem thật (docs mục 10.18, 10.31–10.33, 10.37–10.39) ────────────────────────────────────
  //    TRÌNH TỰ BẮT BUỘC cho khuôn / kiểu mới: điền số đo với `trial: true` (hoặc `trialLayouts`) → push →
  //    VẼ THỬ trên tem thật bằng script (PROBE_RENDER=1): viền khung đúng tọa độ, trang không xoay, không trùm
  //    mã vạch / QR, không cắt nét kẻ → anh đồng ý mới gỡ cờ.
  {
    // TikTok · J&T Express (≈ 90 % đơn TikTok, đo 10/12: Standard shipping, Next-day delivery, Bulky cùng một bố
    // cục dải đáy tem). ĐỨNG TRƯỚC khuôn TikTok chung. Khung kẻ thẳng mép với khung tem (TIKTOK_JT_ZONE) + hai mẫu
    // khuyết. Vẽ thử 30 tem thật: docs mục 10.32.
    key: "tiktok-jt",
    platform: ChannelName.TIKTOK,
    page: { width: 298, height: 420 },
    zone: TIKTOK_JT_ZONE,
    wipe: TIKTOK_JT_WIPE,
    trims: { trim1: TIKTOK_TRIM1, trim2: TIKTOK_TRIM2 },
    dropExtraPages: true,
    carriers: ["J&T Express"],
    carrierMatch: "contains",
    sampleOnly: false,
  },
  {
    // Tem TikTok kèm phiếu đóng gói — MỌI HÃNG còn lại. 18 đơn / 4 gian / J&T, hãng tên "GH…", Viettel × Standard,
    // Next-day, Bulky: tiêu đề bảng sản phẩm luôn ở cùng độ cao (đỉnh chữ 122,4 pt), phần tem phía trên
    // kết thúc ở 134,2–138,8 pt (đo trên tem trần SHIPPING_LABEL của cùng kiện). Khung phủ TRỌN
    // phiếu đóng gói của sàn (dòng "In transit by", bảng, Order ID, mã nhỏ ở chân) tới sát lề.
    // Không có mẫu khuyết: dải đáy tem của hãng "GH…" / "Vi…" khác J&T (mã QR nhỏ to hơn), chưa đo đủ.
    key: "tiktok-packing-slip",
    platform: ChannelName.TIKTOK,
    page: { width: 298, height: 420 },
    zone: { left: 5, bottom: 5, right: 293, top: 131 },
    dropExtraPages: true,
    sampleOnly: false,
  },
  {
    // Shopee — SPX Express. 12 đơn / 2 gian (1 và 3 món): ô "Nội dung hàng" nằm giữa hai nét kẻ
    // 102,2 và 251,8 pt; mã QR ở góc phải ô (từ x = 214,7 pt), dòng lưu ý của sàn ở đáy ô (bốn
    // dòng chữ 6 pt, dòng trên cùng ở 122,8 → đỉnh chữ ~128,8 pt). Khung chỉ lấy CỘT TRÁI, phía
    // trên dòng lưu ý. Soi 20 tem / 3 gian (10/12): đơn nhiều món có dòng hàng của sàn xuống tới
    // 133,3 pt → đáy khung 131 để phủ trọn, không để dòng hàng của sàn ló ra dưới khung.
    key: "shopee-spx-express",
    platform: ChannelName.SHOPEE,
    page: { width: 297.1, height: 419 },
    zone: { left: 10.5, bottom: 131, right: 210.5, top: 251 },
    // "Chèn đuôi phiếu" / "Rút gọn": số đo thật, vẽ thử 24 tem thật đạt (docs mục 10.22). BẬT 10/12/2026
    // (anh Trung: "bật lên đi… Không cần phải đo lại"). Tắt lại: thêm `trialLayouts: ["tail", "compact"]`.
    tail: SPX_TAIL,
    compact: SPX_COMPACT,
    // Mẫu khuyết (ô ghi chú riêng, giữ tiền thu) — vẽ thử 32 tem thật: docs mục 10.28–10.29.
    trims: { trim1: SPX_TRIM1, trim2: SPX_TRIM2 },
    // Chân tem cho ghi chú của đơn + dòng nhắn — vẽ thử: docs mục 10.24, 10.36.
    footer: SPX_FOOTER,
    dropExtraPages: false,
    // "SPX Express - Trong Ngày": tem TRÙNG tem SPX Express tới từng số (docs mục 10.37–10.38) → dùng chung khuôn
    // này (anh Trung 10/12: "không khác thì dùng 1 khuôn thôi").
    carriers: ["SPX Express", "SPX Express - Trong Ngày"],
    sampleOnly: false,
  },
  {
    // Shopee — Điểm nhận hàng. 14 tem / 4 gian (17/12, bản lưu tem đã in): trùng nhau tới từng số. Đuôi tem giống SPX
    // nhưng dời lên 3 pt: nét kẻ 34,1 … viền dưới 5,0 (x 7 … 289), ba dòng quảng cáo của hãng chân chữ 26,3 / 18,8 /
    // 9,8 → chân tem cho ghi chú. GIỮ dòng "Chỉ dẫn giao hàng" (45,0 / 39,0). Vẽ thử 14 / 14 đạt: docs mục 10.49.
    // `zone` (ô hàng hóa giữa hai nét kẻ 103,7 và 257,8, QR từ x = 215): dùng khi shop chọn mẫu có bảng sản phẩm (hai mẫu
    // ô ghi chú, Rút gọn) — bảng vào `zone`, ghi chú + dòng nhắn vẫn ở chân tem. Chưa có ô ghi chú riêng / Rút gọn.
    key: "shopee-pickup-point",
    platform: ChannelName.SHOPEE,
    page: { width: 297.1, height: 419 },
    zone: { left: 8, bottom: 132, right: 210, top: 257 },
    footer: { left: 7.9, bottom: 5.8, right: 288.4, top: 33.3 },
    dropExtraPages: false,
    carriers: ["Điểm nhận hàng"],
    sampleOnly: false,
  },
  {
    // Shopee — SPX Instant (HỎA TỐC; 330 đơn / 39 gian trong 5 ngày tới 20/12 — hãng Shopee đông đơn nhất chưa có
    // khuôn). Số đo ở khối chú thích phía trên. Khung bảng = CỘT TRÁI ô hàng hóa, phía trên ba dòng lưu ý của sàn. Dòng
    // hàng đầu của sàn nằm SÁT nét kẻ trên (chân chữ 249,2, nét kẻ 256,3 — gần hơn tem SPX Express 1,2 pt) và có dòng
    // dài tới x = 210,5 sát nét kẻ dọc 211,0 (2 / 12 tem) → đỉnh 255,9 và mép phải 210,6: viền khung 0,8 pt của Hubsell
    // CHỒNG lên chính hai nét kẻ đó, không để dấu thanh / mẩu chữ của sàn ló ra ngoài khung. Mép trái cách viền 0,8 pt;
    // đáy 124 = cách đỉnh dòng lưu ý ~2,2 pt và thấp hơn mọi dòng hàng sàn in được (dòng thứ 17 chân chữ 129,2; dòng
    // thứ 18 sẽ đè lên dòng lưu ý nên sàn không in tới). Vẽ thử 20/12 trên 12 tem / 4 gian: nhật ký mục 10.52.
    // Chưa có Chèn đuôi phiếu (đuôi tem không có dải ngang trống) và Rút gọn — shop chọn Rút gọn thì in bảng vào ô hàng hóa.
    key: "shopee-spx-instant",
    platform: ChannelName.SHOPEE,
    page: { width: 297.1, height: 419 },
    zone: { left: 4.5, bottom: 124, right: 210.6, top: 255.9 },
    trims: { trim1: INSTANT_TRIM1, trim2: INSTANT_TRIM2 },
    footer: INSTANT_FOOTER,
    dropExtraPages: false,
    // "SPX Instant - Hỏa Tốc - Ưu Tiên" (2 đơn / 1 gian trong 5 ngày): MỘT tem đo được 20/12, mọi nét kẻ, mã và dòng chữ
    // đuôi tem trùng tem SPX Instant tới từng số → dùng chung khuôn (như SPX Express - Trong Ngày với SPX Express).
    carriers: ["SPX Instant", "SPX Instant - Hỏa Tốc - Ưu Tiên"],
    sampleOnly: false,
  },
  {
    // Shopee — Giao Hàng Nhanh. Đo 4 đơn / 1 gian (đều 1 món): ô nằm giữa hai nét kẻ 79,0 và
    // 268,3 pt; cột phải bắt đầu ở x = 208 pt (QR từ 211,7 pt); dòng lưu ý của sàn có đỉnh chữ
    // 99 pt → đáy khung 101,5 (cùng khoảng hở với khuôn SPX). Soi 17 tem / 3 gian (10/12).
    // "GHN - Hàng Cồng Kềnh" có đáy ô khác → khuôn riêng `shopee-ghn-bulky`.
    // ⚠ Ba khuôn Shopee KHÔNG có chân tem (khuôn này + hai khuôn dưới): khi Shopee còn ở TAIL_ONLY_INSIDE thì mẫu
    // Chuẩn / Chèn đuôi phiếu in nguyên phiếu sàn với đơn của ba hãng này. `zone` dùng khi shop chọn mẫu CÓ BẢNG SẢN PHẨM
    // (hai mẫu ô ghi chú, Rút gọn — molds/resolve.ts writesGoodsBox, từ 20/12/2026): bảng + ghi chú + dòng nhắn in vào `zone`.
    key: "shopee-ghn",
    platform: ChannelName.SHOPEE,
    page: { width: 297.1, height: 419 },
    zone: { left: 9, bottom: 101.5, right: 206.5, top: 267.5 },
    dropExtraPages: false,
    carriers: ["Giao Hàng Nhanh"],
    sampleOnly: false,
  },
  // ── Hai hãng Shopee đo 10/12 (docs mục 10.37), vẽ thử trên tem thật: docs mục 10.38. Chưa gặp đơn nhiều món thật.
  {
    // Shopee — GHN - Hàng Cồng Kềnh (hãng Shopee chưa có khuôn đông đơn nhất: 69 đơn / 11 gian trong 3 ngày).
    // Đo 6 tem / 1 gian (1–2 món): nửa trên giống tem Giao Hàng Nhanh (nét kẻ đỉnh ô 268,3, QR L211,7 B205,8 R282,8
    // T264,9, cột phải từ x = 208) nhưng đáy ô ở 98,5 và dòng lưu ý của sàn có BA dòng (chân chữ 122,8 / 115,3 /
    // 108,6, dòng trên cùng cỡ 7,5 → đỉnh chữ ~130,3) → đáy khung 132,8, cùng khoảng hở 2,5 pt với khuôn GHN.
    // Khung thấp hơn khuôn GHN 31 pt (197,5 × 134,7 pt). Tem không có chỗ trống ở chân → chưa có chân tem / mẫu khuyết.
    key: "shopee-ghn-bulky",
    platform: ChannelName.SHOPEE,
    page: { width: 297.1, height: 419 },
    zone: { left: 9, bottom: 132.8, right: 206.5, top: 267.5 },
    dropExtraPages: false,
    carriers: ["GHN - Hàng Cồng Kềnh"],
    sampleOnly: false,
  },
  {
    // Shopee — Viettel Post. Đo 3 tem / 1 gian (đều 2 món) — ÍT SỐ NHẤT trong các khuôn: ô hàng hóa giữa hai nét
    // kẻ 94,7 và 249,6 (x = 6,7 … 289,5), QR L214,7 B190,1 R287,3 T246,2, nét kẻ cột phải bắt đầu ở x = 213,2,
    // dòng lưu ý của sàn ba dòng (chân chữ 116,1 / 109,3 / 102,6, cỡ 6,9 → đỉnh chữ ~123,0). Khung: cách nét kẻ
    // trên / mép trái 0,8 pt, cách mốc cột phải 1,5 pt, cách đỉnh dòng lưu ý 2,5 pt (cùng các khoảng hở của hai
    // khuôn SPX / GHN). Mép TRÁI và PHẢI suy từ đầu mút nét kẻ ngang (script chưa in nét kẻ dọc, vẽ thử cũng chỉ
    // soi nét kẻ ngang); viền phải cách mã QR 3,0 pt — sát nhất trong các khuôn.
    key: "shopee-viettel-post",
    platform: ChannelName.SHOPEE,
    page: { width: 297.1, height: 419 },
    zone: { left: 7.5, bottom: 125.5, right: 211.7, top: 248.8 },
    dropExtraPages: false,
    carriers: ["Viettel Post"],
    sampleOnly: false,
  },
];
