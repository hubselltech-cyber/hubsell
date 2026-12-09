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

export interface LabelMold {
  key: string;
  platform: ChannelName;
  /** Cỡ trang khuôn này áp cho (pt). */
  page: { width: number; height: number };
  /** Khung vùng hàng hóa, pt, gốc ở góc DƯỚI-TRÁI của trang (hệ tọa độ PDF). */
  zone: { left: number; bottom: number; right: number; top: number };
  /** Bỏ các trang sau trang đầu (phần tràn của bảng sản phẩm sàn — tem TikTok kèm phiếu đóng gói). */
  dropExtraPages: boolean;
  /**
   * Chỉ áp cho đơn của các hãng vận chuyển này — so ĐÚNG TÊN (bỏ dấu, bỏ khoảng trắng, chữ thường:
   * "SPX Express" không khớp "SPX Express - Trong Ngày"). Bỏ trống = mọi hãng của sàn.
   */
  carriers?: string[];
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

const A6 = { width: 297.64, height: 419.53 };

export const LABEL_MOLDS: LabelMold[] = [
  // ── Tem mẫu (sàn giả lập trên máy dev, test, xem trước) — ĐỨNG TRƯỚC khuôn thật để nơi nào
  //    cho dùng tem mẫu thì luôn gặp khuôn mẫu trước; production in thật bỏ qua cả ba. ────────
  {
    key: "sample-tiktok-packing-slip",
    platform: ChannelName.TIKTOK,
    page: A6,
    // Bảng sản phẩm của sàn: từ FAKE_TIKTOK_TABLE_TOP xuống lề đáy.
    zone: { left: 8, bottom: 8, right: 289.64, top: 132 },
    dropExtraPages: true,
    sampleOnly: true,
  },
  {
    key: "sample-shopee-content-box",
    platform: ChannelName.SHOPEE,
    page: A6,
    // Ô "Nội dung hàng": FAKE_CONTENT_BOX_TOP, cao FAKE_CONTENT_BOX_HEIGHT.
    zone: { left: 8, bottom: 113.53, right: 289.64, top: 209.53 },
    dropExtraPages: false,
    sampleOnly: true,
  },
  {
    key: "sample-lazada-content-box",
    platform: ChannelName.LAZADA,
    page: A6,
    zone: { left: 8, bottom: 113.53, right: 289.64, top: 209.53 },
    dropExtraPages: false,
    sampleOnly: true,
  },
  // ── Tem thật, đo 09/12, BẬT 10/12 (docs mục 10.18) ────────────────────────────────────────
  //    Trước khi bật, mỗi khuôn đã được soi + VẼ THỬ trên tem thật bằng script (khuôn ghi
  //    `trial: true`, chạy PROBE_RENDER=1): viền khung vẽ ra đúng tọa độ, trang không xoay,
  //    không trùm mã vạch / QR, không cắt nét kẻ. Khuôn mới cũng phải đi đúng trình tự đó.
  {
    // Tem TikTok kèm phiếu đóng gói. 18 đơn / 4 gian / J&T, hãng tên "GH…", Viettel × Standard, Next-day,
    // Bulky: tiêu đề bảng sản phẩm luôn ở cùng độ cao (đỉnh chữ 122,4 pt), phần tem phía trên
    // kết thúc ở 134,2–138,8 pt (đo trên tem trần SHIPPING_LABEL của cùng kiện). Khung phủ TRỌN
    // phiếu đóng gói của sàn (dòng "In transit by", bảng, Order ID, mã nhỏ ở chân) tới sát lề.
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
    dropExtraPages: false,
    carriers: ["SPX Express"],
    sampleOnly: false,
  },
  {
    // Shopee — Giao Hàng Nhanh. Đo 4 đơn / 1 gian (đều 1 món): ô nằm giữa hai nét kẻ 79,0 và
    // 268,3 pt; cột phải bắt đầu ở x = 208 pt (QR từ 211,7 pt); dòng lưu ý của sàn có đỉnh chữ
    // 99 pt → đáy khung 101,5 (cùng khoảng hở với khuôn SPX). Soi 17 tem / 3 gian (10/12).
    // "GHN - Hàng Cồng Kềnh" có đáy ô khác (98,5 pt, mới đo 2 đơn) → chưa có khuôn.
    key: "shopee-ghn",
    platform: ChannelName.SHOPEE,
    page: { width: 297.1, height: 419 },
    zone: { left: 9, bottom: 101.5, right: 206.5, top: 267.5 },
    dropExtraPages: false,
    carriers: ["Giao Hàng Nhanh"],
    sampleOnly: false,
  },
];
