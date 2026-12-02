// Chạy (từ thư mục frontend):
//   node --import ../backend/node_modules/tsx/dist/loader.mjs --test "src/lib/__tests__/*.test.ts"
// MÃ QR CHUYỂN KHOẢN dựng trong trình duyệt (lát 1b, 03/12/2026): chuỗi phải đúng khuôn TLV + CRC, sai một ký tự
// là app ngân hàng báo "mã không hợp lệ" ngay tại quầy.
import assert from "node:assert/strict";
import { test } from "node:test";

import { buildVietQr, crc16ccitt, posTransferContent, VIETQR_BANKS, vietQrBankName, vietQrSafeContent } from "../vietqr";

/** Tách chuỗi TLV một tầng thành bảng mã → giá trị; ném lỗi nếu độ dài khai không khớp. */
function parseTlv(text: string): Map<string, string> {
  const out = new Map<string, string>();
  let i = 0;
  while (i < text.length) {
    const id = text.slice(i, i + 2);
    const len = Number(text.slice(i + 2, i + 4));
    assert.ok(Number.isInteger(len), `độ dài của trường ${id}`);
    const value = text.slice(i + 4, i + 4 + len);
    assert.equal(value.length, len, `trường ${id} thiếu ký tự`);
    out.set(id, value);
    i += 4 + len;
  }
  return out;
}

test("CRC16-CCITT-FALSE: giá trị kiểm chuẩn", () => {
  assert.equal(crc16ccitt("123456789"), "29B1");
  assert.equal(crc16ccitt(""), "FFFF");
  assert.equal(crc16ccitt("A"), "B915");
});

test("chuỗi VietQR: đủ trường, đúng độ dài từng tầng, CRC khớp", () => {
  const qr = buildVietQr({ bankBin: "970436", accountNumber: "0123456789", amount: 186_000, content: "HD1A2B3C4D" });
  assert.equal(
    qr.slice(0, -4),
    "000201" + "010212" + "38540010A00000072701240006970436011001234567890208QRIBFTTA" + "5303704" + "5406186000" + "5802VN" + "62140810HD1A2B3C4D" + "6304"
  );
  assert.equal(qr.slice(-4), crc16ccitt(qr.slice(0, -4)));

  const top = parseTlv(qr);
  assert.deepEqual([...top.keys()], ["00", "01", "38", "53", "54", "58", "62", "63"]);
  const merchant = parseTlv(top.get("38")!);
  assert.equal(merchant.get("00"), "A000000727");
  assert.equal(merchant.get("02"), "QRIBFTTA");
  const beneficiary = parseTlv(merchant.get("01")!);
  assert.equal(beneficiary.get("00"), "970436");
  assert.equal(beneficiary.get("01"), "0123456789");
  assert.equal(parseTlv(top.get("62")!).get("08"), "HD1A2B3C4D");
});

test("số tài khoản dài nhất (19) và số tiền lớn vẫn đúng độ dài", () => {
  const qr = buildVietQr({ bankBin: "970422", accountNumber: "1".repeat(19), amount: 9_999_999_999, content: "" });
  const top = parseTlv(qr);
  assert.equal(top.get("54"), "9999999999");
  assert.equal(top.has("62"), false);
  assert.equal(parseTlv(parseTlv(top.get("38")!).get("01")!).get("01"), "1".repeat(19));
});

test("đầu vào sai hình dạng → ném lỗi, không dựng mã sai", () => {
  const ok = { bankBin: "970436", accountNumber: "0123456789", amount: 1000, content: "x" };
  assert.throws(() => buildVietQr({ ...ok, bankBin: "97043" }));
  assert.throws(() => buildVietQr({ ...ok, accountNumber: "12 34" }));
  assert.throws(() => buildVietQr({ ...ok, accountNumber: "1".repeat(20) }));
  assert.throws(() => buildVietQr({ ...ok, amount: 0 }));
  assert.throws(() => buildVietQr({ ...ok, amount: 10.5 }));
});

test("nội dung chuyển khoản: bỏ dấu, bỏ ký tự lạ, cắt 25 ký tự", () => {
  assert.equal(vietQrSafeContent("  Thanh toán  đơn #12/Đà-Nẵng "), "Thanh toan don 12DaNang");
  assert.equal(vietQrSafeContent("A".repeat(40)).length, 25);
  assert.equal(posTransferContent("3f2a9c1e-77b0-4d2e-9a10-000000000000"), "HD3F2A9C1E");
  assert.equal(posTransferContent("ab_cd-ef12"), "HDABCDEF12");
});

test("bảng ngân hàng: BIN 6 số, không trùng; tra tên", () => {
  const bins = VIETQR_BANKS.map((b) => b.bin);
  assert.equal(new Set(bins).size, bins.length);
  for (const b of VIETQR_BANKS) assert.match(b.bin, /^\d{6}$/);
  assert.equal(vietQrBankName("970436"), "Vietcombank");
  assert.equal(vietQrBankName("000000"), "Ngân hàng 000000");
});
