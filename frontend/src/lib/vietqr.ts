// ============================================================
// MÃ QR CHUYỂN KHOẢN (VietQR / NAPAS 247) dựng NGAY TRONG TRÌNH DUYỆT (lát 1b, 03/12/2026,
// docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 5 + 22). Không gọi dịch vụ ngoài: số tài khoản của shop không rời máy.
//
// Chuỗi theo khuôn EMVCo "Merchant Presented QR": các trường nối nhau, mỗi trường = mã 2 số + độ dài 2 số + giá trị.
//   00 = "01"                          phiên bản
//   01 = "12"                          mã động (có sẵn số tiền, dùng một lần)
//   38 = { 00 "A000000727"             định danh NAPAS
//          01 { 00 BIN ngân hàng, 01 số tài khoản }
//          02 "QRIBFTTA" }             chuyển nhanh tới TÀI KHOẢN
//   53 = "704"                         VND
//   54 = số tiền
//   58 = "VN"
//   62 = { 08 nội dung chuyển khoản }
//   63 = CRC16-CCITT (đa thức 0x1021, khởi đầu 0xFFFF) của cả chuỗi tính đến hết "6304", 4 chữ số hex VIẾT HOA
//
// ⚠️ Em dựng theo trí nhớ về đặc tả + đối chiếu chuỗi mẫu; CHƯA thử bằng app ngân hàng thật — xem docs mục 22.
// ============================================================

/** Một trường TLV. Giá trị chỉ được là ký tự ASCII (độ dài tính theo ký tự = theo byte). */
function field(id: string, value: string): string {
  if (value.length > 99) throw new Error(`Trường ${id} dài quá 99 ký tự`);
  return `${id}${String(value.length).padStart(2, "0")}${value}`;
}

/** CRC16-CCITT-FALSE, trả 4 chữ số hex viết hoa. Giá trị kiểm chuẩn: "123456789" → "29B1". */
export function crc16ccitt(text: string): string {
  let crc = 0xffff;
  for (let i = 0; i < text.length; i++) {
    crc ^= (text.charCodeAt(i) & 0xff) << 8;
    for (let bit = 0; bit < 8; bit++) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

/** Nội dung chuyển khoản tối đa (đặt ngắn: nhiều app ngân hàng cắt nội dung dài). Mức tự chọn. */
export const VIETQR_CONTENT_MAX = 25;

/** Chỉ giữ chữ không dấu, số và khoảng trắng — ký tự khác làm một số app ngân hàng từ chối mã. */
export function vietQrSafeContent(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .replace(/[^A-Za-z0-9 ]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, VIETQR_CONTENT_MAX);
}

export interface VietQrInput {
  /** Mã BIN 6 số của ngân hàng nhận. */
  bankBin: string;
  accountNumber: string;
  /** Số tiền (đ, số nguyên > 0). */
  amount: number;
  /** Nội dung chuyển khoản. */
  content: string;
}

/** Dựng chuỗi để vẽ mã QR. Ném lỗi khi đầu vào sai hình dạng (màn bán bắt và hiện câu báo thay cho mã). */
export function buildVietQr(input: VietQrInput): string {
  if (!/^\d{6}$/.test(input.bankBin)) throw new Error("Mã ngân hàng không hợp lệ");
  if (!/^[A-Za-z0-9]{4,19}$/.test(input.accountNumber)) throw new Error("Số tài khoản không hợp lệ");
  if (!Number.isInteger(input.amount) || input.amount <= 0) throw new Error("Số tiền không hợp lệ");
  const beneficiary = field("00", input.bankBin) + field("01", input.accountNumber);
  const merchant = field("00", "A000000727") + field("01", beneficiary) + field("02", "QRIBFTTA");
  const content = vietQrSafeContent(input.content);
  const body =
    field("00", "01") +
    field("01", "12") +
    field("38", merchant) +
    field("53", "704") +
    field("54", String(input.amount)) +
    field("58", "VN") +
    (content ? field("62", field("08", content)) : "") +
    "6304";
  return body + crc16ccitt(body);
}

/**
 * Nội dung chuyển khoản của một hóa đơn quầy: "HD" + 8 ký tự đầu của khóa giỏ. Mã hóa đơn thật (HD-yyMMdd-…)
 * chỉ có SAU khi lưu, mà mã QR phải hiện TRƯỚC khi lưu — nên dùng khóa giỏ; phiếu và lịch sử (lát 1c) hiện kèm
 * nội dung này để chủ shop dò sao kê.
 */
export function posTransferContent(cartId: string): string {
  return `HD${cartId.replace(/[^A-Za-z0-9]/g, "").slice(0, 8).toUpperCase()}`;
}

/**
 * Ngân hàng / ví nhận chuyển khoản qua VietQR. Nguồn: danh sách công khai api.vietqr.io/v2/banks, lọc
 * `transferSupported = 1`, chép ngày 03/12/2026 — ngân hàng mới thì thêm một dòng ở đây.
 */
export const VIETQR_BANKS: readonly { bin: string; name: string }[] = [
  { bin: "970436", name: "Vietcombank" },
  { bin: "970415", name: "VietinBank" },
  { bin: "970418", name: "BIDV" },
  { bin: "970405", name: "Agribank" },
  { bin: "970422", name: "MBBank" },
  { bin: "970407", name: "Techcombank" },
  { bin: "970416", name: "ACB" },
  { bin: "970432", name: "VPBank" },
  { bin: "970423", name: "TPBank" },
  { bin: "970403", name: "Sacombank" },
  { bin: "970437", name: "HDBank" },
  { bin: "970441", name: "VIB" },
  { bin: "970443", name: "SHB" },
  { bin: "970448", name: "OCB" },
  { bin: "970426", name: "MSB" },
  { bin: "970431", name: "Eximbank" },
  { bin: "970429", name: "SCB" },
  { bin: "970440", name: "SeABank" },
  { bin: "970449", name: "LPBank" },
  { bin: "970425", name: "ABBANK" },
  { bin: "970428", name: "NamABank" },
  { bin: "970409", name: "BacABank" },
  { bin: "970412", name: "PVcomBank" },
  { bin: "970419", name: "NCB" },
  { bin: "970427", name: "VietABank" },
  { bin: "970433", name: "VietBank" },
  { bin: "970454", name: "VietCapitalBank" },
  { bin: "970452", name: "KienLongBank" },
  { bin: "970430", name: "PGBank" },
  { bin: "970400", name: "SaigonBank" },
  { bin: "970438", name: "BaoVietBank" },
  { bin: "970414", name: "MBV" },
  { bin: "970444", name: "CBBank" },
  { bin: "970446", name: "COOPBANK" },
  { bin: "970424", name: "ShinhanBank" },
  { bin: "970457", name: "Woori" },
  { bin: "970434", name: "IndovinaBank" },
  { bin: "422589", name: "CIMB" },
  { bin: "668888", name: "KBank" },
  { bin: "970462", name: "KookminHN" },
  { bin: "970463", name: "KookminHCM" },
  { bin: "546034", name: "CAKE" },
  { bin: "546035", name: "Ubank" },
  { bin: "963388", name: "Timo" },
  { bin: "971025", name: "MoMo" },
  { bin: "971101", name: "ZaloPay" },
  { bin: "971133", name: "PVcomBank Pay" },
  { bin: "971032", name: "MVAS" },
];

export function vietQrBankName(bin: string): string {
  return VIETQR_BANKS.find((b) => b.bin === bin)?.name ?? `Ngân hàng ${bin}`;
}
