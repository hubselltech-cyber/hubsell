// ============================================================
// BỘ LỌC "ĐƠN VỊ VẬN CHUYỂN" của Đối soát đơn hoàn (23/12/2026,
// docs/DOI-SOAT-DON-HOAN-HANG-LOAT-VA-THAT-THU.md mục 22).
//
// Shop đối soát kiện hoàn với TỪNG hãng (đòi kiện quá hạn, khiếu nại bưu cục) nên cần gom đơn hoàn theo
// hãng. Lọc theo cột `Order.carrier` — đúng cái cột "Vận chuyển" của bảng đang hiện, không gọi sàn.
//
// Luật của các con số:
//   · Chọn hãng = thu hẹp CẢ TRANG như ô lọc gian: số trên thẻ, số trên chip, danh sách cùng theo hãng.
//   · `carrierCounts[hãng]` = số dòng bảng hiện khi bấm hãng đó — đếm trong thẻ + chip + ô tìm + kỳ đang bật,
//     BỎ chính lọc hãng. Khóa ALL = dòng "mọi hãng" (gồm cả đơn chưa rõ hãng).
//   · Đơn chưa rõ hãng (`carrier` NULL) có dòng riêng (khóa NONE) để đi từng hãng không sót đơn nào.
//
// Không thêm câu truy vấn nào: route đã có một câu gom theo tình trạng kho và một lượt đọc đơn Chờ hàng về,
// chỉ thêm CHIỀU hãng vào hai lượt đó rồi cộng ô ở đây.
//
// ------------------------------------------------------------
// HÃNG CHIỀU HOÀN (24/12/2026, mục 23 cùng tài liệu)
//
// Kiện khách trả về hay đi hãng KHÁC hãng chiều giao: mẫu production 24/12/2026 (~1.860 đơn có mã hoàn) —
// khoảng 14 % kiện trả của TikTok đi Viettel Post trong khi chiều giao là J&T; Shopee giao GHN thì kiện trả
// đi SPX. Shop đòi kiện với hãng đang CẦM kiện hoàn, nên có ô lọc thứ hai theo hãng chiều hoàn.
//
//   · `Order.returnCarrier`: ghi cùng lúc với mã vận đơn hoàn (ba tệp returns-sync) bằng returnLegCarrierOf —
//     tên hãng sàn trả trước (TikTok `return_provider_name`), không có / không nhận ra thì theo DẠNG MÃ.
//   · effectiveReturnCarrier: hãng chiều hoàn dùng để lọc + hiện. Kiện GIAO THẤT BẠI quay đầu không có mã
//     hoàn riêng (cùng kiện, cùng hãng) → lùi về hãng chiều giao. Khách chưa gửi kiện → null ("Chưa rõ hãng").
// ============================================================

import { Carrier, Prisma } from "@prisma/client";
import { CANCELLED_AFTER_SHIP } from "../integrations/cancelled-after-ship";
import { carrierFromName } from "../services/shipping";

/** Dòng "mọi hãng" của ô lọc. */
export const RETURN_CARRIER_ALL = "ALL";
/** Dòng "chưa rõ hãng" — đơn có `carrier` NULL. */
export const RETURN_CARRIER_NONE = "NONE";

export type ReturnCarrierFilter = Carrier | typeof RETURN_CARRIER_NONE;

/** Đọc `?carrier=`; giá trị lạ coi như không lọc. */
export function parseReturnCarrier(raw: unknown): ReturnCarrierFilter | null {
  if (raw === RETURN_CARRIER_NONE) return RETURN_CARRIER_NONE;
  return (Object.values(Carrier) as unknown[]).includes(raw) ? (raw as Carrier) : null;
}

/** Điều kiện Prisma của bộ lọc; null = không lọc. */
export function returnCarrierWhere(filter: ReturnCarrierFilter | null): Prisma.OrderWhereInput {
  if (!filter) return {};
  return { carrier: filter === RETURN_CARRIER_NONE ? null : filter };
}

/** Một đơn (hãng `carrier`) có lọt qua bộ lọc không — bản thuần của returnCarrierWhere. */
export function matchesReturnCarrier(filter: ReturnCarrierFilter | null, carrier: Carrier | null): boolean {
  if (!filter) return true;
  return filter === RETURN_CARRIER_NONE ? carrier === null : carrier === filter;
}

/** Bảng đếm rỗng: ALL + NONE + mọi mã hãng (hãng không có đơn = 0). */
function emptyCounts(): Record<string, number> {
  const counts: Record<string, number> = { [RETURN_CARRIER_ALL]: 0, [RETURN_CARRIER_NONE]: 0 };
  for (const carrier of Object.values(Carrier)) counts[carrier] = 0;
  return counts;
}

/** Cộng các đơn (hoặc ô đã gom, `n` đơn mỗi ô) thành số đơn theo từng hãng. */
export function countReturnCarriers(cells: Iterable<{ carrier: Carrier | null; n?: number }>): Record<string, number> {
  const counts = emptyCounts();
  for (const cell of cells) {
    const n = cell.n ?? 1;
    counts[RETURN_CARRIER_ALL] += n;
    counts[cell.carrier ?? RETURN_CARRIER_NONE] += n;
  }
  return counts;
}

// ------------------------------------------------------------
// HÃNG CHIỀU HOÀN
// ------------------------------------------------------------

/**
 * Nhận hãng theo DẠNG MÃ VẬN ĐƠN. null = không nhận ra. Mỗi luật có căn cứ là mã chiều GIAO của đơn mà sàn
 * đã ghi rõ tên hãng (mẫu 1 % bảng đơn production 24/12/2026, ~16.000 đơn có mã):
 *   SPXVN…            SPX            1.371 đơn SPX (17 / 16 / 13 ký tự)
 *   VTPVN…            Viettel Post     185 đơn
 *   VNGH…             GHN              723 đơn (TikTok)
 *   G + 7 chữ / số    GHN             ~150 đơn (Shopee — mã đơn GHN 8 ký tự: GYAMCBBX, GRQHP6WM…)
 *   TTVN…             BEST             353 đơn (TikTok)
 *   8 + 11 chữ số     J&T           12.930 đơn (86…; kiện trả của TikTok là 85…)
 *   E? + 9 số + VN    VNPost            15 đơn (mã bưu chính S10: EA349255004VN)
 * KHÔNG có luật cho LEXVN… (kiện Lazada: cùng dạng mã mà tên hãng là BEST / GHN / Ninja Van) và mã 8 ký tự
 * bắt đầu bằng số (Ahamove / beDelivery — không tách được theo mã).
 */
export function carrierFromTrackingCode(code?: string | null): Carrier | null {
  const s = (code ?? "").trim().toUpperCase();
  if (!s) return null;
  if (s.startsWith("SPXVN")) return Carrier.SPX;
  if (s.startsWith("VTPVN")) return Carrier.VIETTEL_POST;
  if (s.startsWith("VNGH")) return Carrier.GHN;
  if (s.startsWith("TTVN")) return Carrier.BEST;
  if (/^8\d{11}$/.test(s)) return Carrier.JT;
  if (/^E[A-Z]\d{9}VN$/.test(s)) return Carrier.VNPOST;
  if (/^G[A-Z0-9]{7}$/.test(s)) return Carrier.GHN;
  return null;
}

/**
 * Hãng chở kiện khách trả, lúc lượt quét đơn hoàn ghi mã vận đơn hoàn. Tên hãng sàn trả là dữ kiện mạnh nhất;
 * sàn không trả tên (Shopee, Lazada) hoặc tên lạ thì nhận theo dạng mã; có mã mà không nhận ra → "Hãng khác"
 * (vẫn lọc được, không lẫn vào nhóm chưa có mã). Không mã, không tên → null.
 */
export function returnLegCarrierOf(leg: { providerName?: string | null; trackingCode?: string | null }): Carrier | null {
  const byName = carrierFromName(leg.providerName);
  if (byName && byName !== Carrier.KHAC) return byName;
  const byCode = carrierFromTrackingCode(leg.trackingCode);
  if (byCode) return byCode;
  return byName ?? (leg.trackingCode?.trim() ? Carrier.KHAC : null);
}

/** Các cột của đơn đủ để biết hãng chiều hoàn. */
export interface ReturnLegSource {
  carrier: Carrier | null;
  returnCarrier: Carrier | null;
  platformReturnStatus: string | null;
}

/**
 * Hãng đang chở kiện hoàn của một đơn: hãng đã ghi theo mã vận đơn hoàn; kiện GIAO THẤT BẠI quay đầu thì là
 * hãng chiều giao; còn lại (khách chưa gửi kiện, đơn cũ chưa điền bù) → null.
 */
export function effectiveReturnCarrier(o: ReturnLegSource): Carrier | null {
  if (o.returnCarrier) return o.returnCarrier;
  return o.platformReturnStatus === CANCELLED_AFTER_SHIP ? o.carrier : null;
}

/** Điều kiện Prisma của ô lọc hãng CHIỀU HOÀN — bản database của effectiveReturnCarrier; null = không lọc. */
export function returnLegCarrierWhere(filter: ReturnCarrierFilter | null): Prisma.OrderWhereInput {
  if (!filter) return {};
  if (filter === RETURN_CARRIER_NONE) {
    return {
      returnCarrier: null,
      // Viết tường minh nhánh NULL: `NOT (cột = …)` với cột NULL ra NULL theo logic 3 trị của SQL.
      OR: [{ platformReturnStatus: null }, { platformReturnStatus: { not: CANCELLED_AFTER_SHIP } }, { carrier: null }],
    };
  }
  return {
    OR: [{ returnCarrier: filter }, { returnCarrier: null, platformReturnStatus: CANCELLED_AFTER_SHIP, carrier: filter }],
  };
}
