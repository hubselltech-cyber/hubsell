// ============================================================
// MÃ YÊU CẦU TRẢ HÀNG / HOÀN TIỀN CỦA SÀN → MÃ ĐƠN (bảng order_return_codes, 16/12/2026)
//
// Khách cầm mã yêu cầu hoàn trên Seller Center (Shopee return_sn, TikTok return_id, Lazada
// reverse_order_id) đi tìm đơn. Ba luồng đọc yêu cầu hoàn gọi recordReturnCodes() để lưu mã từ dữ
// liệu ĐANG đọc — không thêm lượt gọi sàn nào. Thiết kế + số đo: docs/TIM-MA-YEU-CAU-HOAN-KHAO-SAT.md.
//
//   · Gọi TRƯỚC vòng xử lý từng đơn: vòng đó có nhánh để đơn sang lượt sau và có thể ném lỗi giữa
//     chừng khi sàn quá tải, ghi trong vòng sẽ sót mã.
//   · Không đụng bảng "Order": bảng mã giữ mã đơn, đơn chưa có trên Hubsell vẫn lưu được.
//   · Lưu cả yêu cầu chỉ hoàn tiền và yêu cầu đã hủy — khách vẫn cầm mã đó. Yêu cầu HỦY ĐƠN thì không.
//   · Lỗi ghi mã KHÔNG làm hỏng lượt đồng bộ: hàm tự nuốt và ghi log.
// ============================================================

import { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma";

export interface ReturnCodeEntry {
  /** Mã yêu cầu hoàn của sàn (TikTok / Lazada có thể trả dạng số). */
  code: string | number | null | undefined;
  /** Mã đơn của sàn — đúng giá trị Order.orderCode. */
  orderCode: string | number | null | undefined;
}

/** Số mã mỗi câu ghi (mức tự chọn; đo 100 mã đã có ≈ 5 ms trên DB dev). */
const WRITE_CHUNK = 500;
/**
 * Mã đã ghi thì tiến trình này khỏi gửi lại trong 24 giờ: lượt quét đọc đi đọc lại cùng yêu cầu suốt
 * 7 ngày, gian nhiều thì phần lớn câu ghi là thừa. Chỉ để bớt câu — mất khi khởi động lại là vô hại,
 * trùng mã đã có khóa chính chặn. Có hạn để mã lỡ bị xóa khỏi bảng thì tự được ghi lại.
 */
const REMEMBER_MS = 24 * 60 * 60 * 1000;
/** Trần số mã nhớ trong RAM (mức tự chọn, cỡ vài chục MB); đầy thì bỏ mã nhớ lâu nhất. */
const REMEMBER_MAX = 100_000;

const written = new Map<string, number>();
const memoryKey = (channelId: string, code: string) => `${channelId}|${code}`;

/** Chuẩn hóa mã để lưu và để tìm: bỏ mọi khoảng trắng, viết hoa. Rỗng → null. */
export function normalizeReturnCode(raw: string | number | null | undefined): string | null {
  const code = String(raw ?? "").replace(/\s+/g, "").toUpperCase();
  return code || null;
}

function remember(channelId: string, codes: string[], now: number): void {
  for (const code of codes) {
    const key = memoryKey(channelId, code);
    written.delete(key); // đưa về cuối để trần bỏ đúng mã cũ nhất
    written.set(key, now);
  }
  for (const key of written.keys()) {
    if (written.size <= REMEMBER_MAX) break;
    written.delete(key);
  }
}

/** Chỉ dùng trong test: quên hết mã đã ghi. */
export function forgetWrittenReturnCodes(): void {
  written.clear();
}

/**
 * Lưu mã yêu cầu hoàn của một gian; mã đã có thì bỏ qua. Trả số mã MỚI ghi vào bảng.
 * Không bao giờ ném lỗi.
 */
export async function recordReturnCodes(channelId: string, entries: Iterable<ReturnCodeEntry>): Promise<number> {
  const now = Date.now();
  const fresh = new Map<string, string>();
  for (const e of entries) {
    const code = normalizeReturnCode(e.code);
    const orderCode = String(e.orderCode ?? "").trim();
    if (!code || !orderCode) continue;
    const at = written.get(memoryKey(channelId, code));
    if (at !== undefined && now - at < REMEMBER_MS) continue;
    fresh.set(code, orderCode);
  }
  if (fresh.size === 0) return 0;

  // Xếp theo mã: hai luồng cùng ghi một gian (worker + màn quét kho) luôn chèn cùng thứ tự nên không
  // khóa chéo nhau.
  const codes = [...fresh.keys()].sort();
  let inserted = 0;
  try {
    for (let i = 0; i < codes.length; i += WRITE_CHUNK) {
      const chunk = codes.slice(i, i + WRITE_CHUNK);
      const orderCodes = chunk.map((c) => fresh.get(c)!);
      inserted += await prisma.$executeRaw`
        INSERT INTO "order_return_codes" ("channelId", "code", "orderCode")
        SELECT ${channelId}, u."code", u."orderCode"
        FROM unnest(${chunk}::text[], ${orderCodes}::text[]) AS u("code", "orderCode")
        ON CONFLICT ("channelId", "code") DO NOTHING`;
      remember(channelId, chunk, now);
    }
  } catch (err) {
    console.error(`[Return-codes] Không lưu được mã yêu cầu hoàn của gian ${channelId}:`, (err as Error).message);
  }
  return inserted;
}

// ============================================================
// TÌM ĐƠN BẰNG MÃ YÊU CẦU HOÀN (lát 2, 16/12/2026)
//
// Tra ĐÚNG CẢ MÃ trước, trúng thì nơi gọi lọc theo id đơn THAY cho cụm "có chứa"; trượt thì tìm như cũ.
// ⛔ Không nối bảng mã vào cụm OR của ô tìm: Postgres sẽ quét cả bảng mã (đo ~1,6 giây, docs mục 11.3).
// ============================================================

/**
 * Chuỗi ngắn hơn chừng này thì không tra (mức tự chọn, chỉ để bớt câu thừa): Shopee 15 ký tự, TikTok 19
 * số trên prod 16/12/2026; Lazada chưa thấy mã thật nên để dư.
 */
const SEARCH_MIN_LENGTH = 10;

/** Chuỗi gõ / quét được có thể là mã yêu cầu hoàn → mã đã chuẩn hóa; không thì null (khỏi hỏi database). */
export function returnCodeNeedle(raw: string): string | null {
  const code = normalizeReturnCode(raw);
  return code && code.length >= SEARCH_MIN_LENGTH && /^[A-Z0-9]+$/.test(code) ? code : null;
}

/** Đơn mang mã yêu cầu hoàn này. `channels` = câu con trả cột "id" của các gian được xem. */
export function returnCodeOrdersSql(channels: Prisma.Sql, code: string): Prisma.Sql {
  return Prisma.sql`
    SELECT o."id"
    FROM (${channels}) ch
    JOIN "order_return_codes" r ON r."channelId" = ch."id" AND r."code" = ${code}
    JOIN "Order" o ON o."channelId" = r."channelId" AND o."orderCode" = r."orderCode"`;
}

/**
 * Id các đơn khớp mã yêu cầu hoàn trong các gian được xem. Null = không phải mã yêu cầu hoàn (hoặc đơn
 * chưa có trên Hubsell) → nơi gọi tìm như thường. Trúng thì kèm luôn đơn có MÃ ĐƠN đúng bằng chuỗi đó,
 * để hai loại mã lỡ trùng số không che nhau.
 */
export async function orderIdsByReturnCode(channels: Prisma.Sql, raw: string): Promise<string[] | null> {
  const code = returnCodeNeedle(raw);
  if (!code) return null;
  const hits = await prisma.$queryRaw<{ id: string }[]>(returnCodeOrdersSql(channels, code));
  if (hits.length === 0) return null;
  const sameOrderCode = await prisma.$queryRaw<{ id: string }[]>`
    SELECT o."id"
    FROM (${channels}) ch
    JOIN "Order" o ON o."channelId" = ch."id" AND o."orderCode" = ${code}`;
  return [...new Set([...hits, ...sameOrderCode].map((r) => r.id))];
}
