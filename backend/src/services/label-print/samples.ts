// ============================================================
// BỘ ĐƠN MẪU CỐ ĐỊNH (docs/CHU-THICH-VAN-DON-KHAO-SAT.md mục 10.6) — dùng cho test, cho
// script dựng tệp soi bằng mắt (scripts/label-print-samples.ts) và cho dãy nút "đơn mẫu"
// trên màn Tùy chỉnh phiếu in. Dữ liệu GIẢ, không lấy từ gian nào.
// ============================================================

import { compactLocation, type FactLine, type OrderFacts } from "./order-facts";

export interface PrintSample {
  key: string;
  title: string;
  /** Soi gì ở ca này. */
  hint: string;
  facts: OrderFacts;
}

const CATALOG: [sku: string, variant: string, name: string][] = [
  ["AT01-DEN-L", "Đen, L", "Áo thun nam cổ tròn cotton form rộng"],
  ["QS07-BE-30", "Be, 30", "Quần short kaki túi hộp ống rộng"],
  ["TAT-C5", "Combo 5 đôi", "Tất cổ ngắn khử mùi"],
  ["TL-NAU-110", "Nâu, 110 cm", "Thắt lưng da khóa tự động"],
  ["MU-DEN", "Đen", "Mũ lưỡi trai trơn"],
  ["AK02-XAM-M", "Xám, M", "Áo khoác gió 2 lớp chống nước"],
  ["QJ03-DEN-L", "Đen, L", "Quần jogger nỉ bo gấu"],
  ["PL05-TRG-XL", "Trắng, XL", "Áo polo cá sấu"],
  ["TUI-M1", "Mini", "Túi đeo chéo canvas"],
  ["VI-D2", "Nâu bò", "Ví da gập đôi"],
  ["KB-01", "Đỏ đô", "Khăn bandana họa tiết"],
  ["DG-PQ", "1 đôi", "Dây giày phản quang"],
];
const QTY = [2, 1, 3, 1, 1, 1, 2, 1, 1, 1, 4, 1];

function line(i: number, over: Partial<FactLine> = {}): FactLine {
  const [sku, variant, name] = CATALOG[i % CATALOG.length];
  const round = Math.floor(i / CATALOG.length);
  return {
    sku: round > 0 ? `${sku}-${round + 1}` : sku,
    // SKU cấp sản phẩm của đơn mẫu = đoạn đầu của SKU phân loại ("AT01-DEN-L" → "AT01").
    itemSku: sku.split("-")[0],
    variant,
    name,
    quantity: QTY[i % QTY.length],
    location: null,
    ...over,
  };
}

const lines = (n: number): FactLine[] => Array.from({ length: n }, (_, i) => line(i));

const PRINTED_AT = new Date("2026-12-09T14:05:00.000Z"); // 21:05 giờ Việt Nam

function facts(code: string, rows: FactLine[], over: Partial<OrderFacts> = {}): OrderFacts {
  return {
    orderCode: `MAU${code}2612090001`,
    trackingCode: `SPXVN06${code.charCodeAt(0)}000123`,
    lines: rows,
    totalQuantity: rows.reduce((s, l) => s + l.quantity, 0),
    buyerNote: null,
    sellerNote: null,
    isExpress: false,
    printedAt: PRINTED_AT,
    ...over,
  };
}

const LONG_NAME =
  "Bộ quần áo thể thao nam nữ mùa hè chất liệu thun lạnh co giãn bốn chiều thấm hút mồ hôi nhanh khô " +
  "phối viền phản quang chạy bộ tập gym đá bóng cầu lông mặc nhà đi chơi đều đẹp hàng chính hãng";
const LONG_NOTE =
  "Shop ơi giao giờ hành chính giúp em, gọi trước khi giao khoảng 15 phút vì nhà trong ngõ sâu khó tìm. " +
  "Nếu em không nghe máy thì gửi ở quán tạp hóa đầu ngõ, nói là hàng của Hạnh. Áo em lấy đúng màu be nhạt " +
  "như ảnh thứ ba chứ đừng lấy be đậm nhé, lần trước nhận nhầm màu rồi. Gói kỹ giúp em vì đi tỉnh xa, cảm ơn shop nhiều ạ.";

export const PRINT_SAMPLES: PrintSample[] = [
  { key: "A", title: "1 món", hint: "Không có dấu N MÓN; khung gọn", facts: facts("A", [line(0, { quantity: 1 })]) },
  { key: "B", title: "1 dòng × 5", hint: "Dấu 5 MÓN; ô số lượng đảo màu", facts: facts("B", [line(0, { quantity: 5 })]) },
  { key: "C", title: "3 dòng", hint: "Ca phổ biến", facts: facts("C", lines(3)) },
  { key: "D", title: "8 dòng", hint: "Co chữ, một cột", facts: facts("D", lines(8)) },
  { key: "E", title: "20 dòng", hint: "Chia hai cột (khung hẹp thì tràn)", facts: facts("E", lines(20)) },
  { key: "F", title: "45 dòng", hint: "Tràn → tờ kèm, không cắt dòng nào", facts: facts("F", lines(45)) },
  {
    key: "G",
    title: "Tên rất dài",
    hint: "Tự xuống dòng; SKU in đủ, tên mới được rút",
    facts: facts("G", [
      line(0, {
        sku: "BO-THE-THAO-NAM-NU-MUA-HE-2026-XANH-NAVY-XL",
        itemSku: "BO-THE-THAO-NAM-NU-MUA-HE-2026",
        variant: "Xanh navy, XL, Cổ tròn",
        name: LONG_NAME,
      }),
      line(1, { name: LONG_NAME, quantity: 2 }),
    ]),
  },
  {
    key: "H",
    title: "Thiếu SKU / phân loại",
    hint: "Lùi về phân loại → tên, không có dòng trống",
    facts: facts("H", [
      line(0, { sku: null, itemSku: null }),
      line(1, { variant: null, itemSku: null }),
      line(2, { sku: null, variant: null, itemSku: null }),
    ]),
  },
  {
    key: "I",
    title: "Emoji, chữ Hán",
    hint: "Không ra ô vuông",
    facts: facts("I", [
      line(0, { name: "🔥 Áo thun 新款 cotton 100% ✅ hot trend", variant: "Đen 黑色, L" }),
      line(1, { sku: "QS07✨BE", name: "Quần short 短裤 kaki" }),
    ]),
  },
  {
    key: "K",
    title: "Có ghi chú dài",
    hint: "Ghi chú xuống dòng, cắt … khi hết chỗ",
    facts: facts("K", lines(2), { buyerNote: LONG_NOTE, sellerNote: "Tặng kèm 1 móc khóa, kiểm tra tem trước khi gói" }),
  },
  {
    key: "L",
    title: "Hỏa tốc",
    hint: "Hai dấu cùng hàng không đè nhau",
    facts: facts("L", lines(3), { isExpress: true }),
  },
  {
    key: "M",
    title: "Có vị trí kệ",
    hint: "Cột vị trí canh phải, hai kệ, sổ âm",
    facts: facts("M", [
      line(0, { location: "Kho Bình Tân › Kệ A1 › T2" }),
      line(1, {
        location: compactLocation("Vị trí: Kho Bình Tân › Kệ A1 › T1 ×1\nVị trí: Kho Bình Tân › Kệ B3 › T4 ×2"),
        quantity: 3,
      }),
      line(2, { location: "Kho chính — sổ âm, kiểm lại" }),
    ]),
  },
  {
    key: "N",
    title: "Có quà tặng 0 đ",
    hint: "Dòng quà vẫn nằm trong bảng",
    facts: facts("N", [line(0), line(1), line(8, { sku: "QUA-MOC-KHOA", itemSku: "QUA-MOC-KHOA", variant: null, name: "[Quà tặng] Móc khóa da", quantity: 1 })]),
  },
  {
    // Ghi chú ngắn (ca thường gặp): tem có chỗ ở chân thì ghi chú in ở đó, chữ to — docs mục 10.34.
    key: "O",
    title: "Có ghi chú ngắn",
    hint: "Tem có chân tem: ghi chú in ở đuôi, chữ to",
    facts: facts("O", lines(3), { buyerNote: "Giao giờ hành chính, gọi trước khi giao giúp em", sellerNote: "Tặng kèm 1 móc khóa" }),
  },
];
