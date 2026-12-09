// ============================================================
// SỔ KHUÔN TEM — vùng hàng hóa trên vận đơn của từng sàn (docs/CHU-THICH-VAN-DON-KHAO-SAT.md
// mục 5.4, 10). Chú thích của Hubsell chỉ được vẽ TRONG khung `zone`; mọi thứ ngoài khung
// (mã vạch, QR, mã phân tuyến, địa chỉ, tiền thu) không đụng tới.
//
// ⚠️ Hiện CHỈ có khuôn của TEM MẪU (services/fulfillment/fake-label-pdf.ts, `sampleOnly`).
// Khuôn tem THẬT chưa có: phải đo bằng scripts/label-shape-probe.ts trên phiếu thật rồi mới
// thêm dòng vào đây. Vận đơn không khớp khuôn nào → in nguyên phiếu sàn.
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
];
