// GHI CHÚ CỦA ĐƠN DO SÀN TRẢ — lời nhắn người mua + ghi chú người bán (09/12/2026,
// docs/CHU-THICH-VAN-DON-KHAO-SAT.md mục 10.12). Hàm thuần, dùng chung cho ba sàn để một
// luật ghi duy nhất:
//   · sàn KHÔNG trả trường (undefined) → không đụng cột;
//   · lời nhắn người mua: chỉ ghi khi sàn có chữ — không xóa bằng rỗng (sàn che / bỏ dữ liệu
//     người mua ở đơn cũ thì ghi chú đã lưu vẫn còn);
//   · ghi chú người bán: người bán sửa / xóa trên sàn thì theo đúng sàn (ghi chú cũ in lên
//     vận đơn là sai việc).

/** Trần số ký tự lưu cho một ghi chú. Em tự chọn 500: dài hơn nữa không in nổi lên tem A6. */
export const ORDER_NOTE_MAX = 500;

/** Chữ sạch để lưu: bỏ ký tự điều khiển, gộp khoảng trắng, giữ xuống dòng, cắt trần. Rỗng → null. */
export function cleanOrderNote(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const text = raw
    .replace(/\r\n?/g, "\n")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0009\u000B-\u001F\u007F​-‍﻿]/g, " ")
    .split("\n")
    .map((line) => line.replace(/[  ]+/g, " ").trim())
    .filter(Boolean)
    .join("\n");
  if (!text) return null;
  const chars = [...text];
  return chars.length > ORDER_NOTE_MAX ? `${chars.slice(0, ORDER_NOTE_MAX - 1).join("").trimEnd()}…` : text;
}

/**
 * Giá trị cần ghi cho lời nhắn NGƯỜI MUA; `undefined` = không ghi gì.
 * `always` = SYNC_WRITE_ALWAYS (ghi lại dù không đổi).
 */
export function buyerNoteChange(existing: string | null, incoming: unknown, always = false): string | undefined {
  const next = cleanOrderNote(incoming);
  if (next === null) return undefined;
  return always || next !== existing ? next : undefined;
}

/** Giá trị cần ghi cho ghi chú NGƯỜI BÁN; `undefined` = không ghi gì, `null` = xóa theo sàn. */
export function sellerNoteChange(
  existing: string | null,
  incoming: unknown,
  always = false
): string | null | undefined {
  if (incoming === undefined) return undefined;
  const next = cleanOrderNote(incoming);
  return always || next !== existing ? next : undefined;
}

/** Hai cột ghi chú cho lệnh TẠO đơn — chỉ gồm cột có chữ. */
export function orderNoteCreateFields(buyer: unknown, seller: unknown): { buyerNote?: string; sellerNote?: string } {
  const buyerNote = cleanOrderNote(buyer);
  const sellerNote = cleanOrderNote(seller);
  return { ...(buyerNote ? { buyerNote } : {}), ...(sellerNote ? { sellerNote } : {}) };
}
