// ============================================================
// PHÍ VƯỢT TRẦN ĐƠN — "TÍNH THẲNG" cho MỌI gói (anh Trung chốt 11/11/2026), đếm theo
// CHU KỲ THÁNG CỦA GÓI (anh Trung chốt 29/11/2026).
//
// Câu hỏi của khách: "Lỡ đang dùng mà vượt thì sao?" → vẫn dùng đủ mọi tính năng tới hết
// chu kỳ; phần vượt tính theo đúng đơn giá của gói đang dùng (giá 1 THÁNG ÷ trần đơn — anh:
// "gói 300 đơn là 99K vậy vượt là tính 99K/300 × số đơn vượt"). KHÔNG có nấc vượt tối đa,
// KHÔNG có trần phí (anh: "Chốt tính thẳng" — đừng thêm lại).
//
// ★ 29/11/2026 — bỏ tháng dương lịch. Khách mua gói 10.000 đơn ngày 20/11 thấy trần tháng
// 11 chỉ còn 3.528 (trần × phần tháng được phủ) và hỏi vì sao. Anh Trung: "Khách mua từ
// ngày nào thì tính từ ngày đó… cứ đếm số đơn từ [ngày mua] là 0 đơn. Tới [hết chu kỳ]
// khách không dùng hết thì kệ khách; dùng hết sớm thì kệ để khách dùng hết chu kỳ, sau đó
// tới hạn (sau ngày hết hạn 1 ngày) khóa tính năng và thông báo khách trả tiền vượt rồi mới
// dùng tiếp — mua 1 tháng hay nhiều tháng thì cứ vượt đơn là phải trả ngay khi hết chu kỳ
// tháng." ⛔ Đừng quay lại chia trần theo tháng dương lịch / hạn "mùng 5 tháng sau".
//
// Luật của MỘT CHU KỲ (cycleRowsSql — một câu SQL cho cả tạm tính lẫn chốt, nên số khách
// thấy trong chu kỳ không thể lệch phiếu):
//   - chỉ xét các KỲ ĐÃ TRẢ TIỀN (package_payments kind PLAN). Kỳ 1 tháng = một chu kỳ
//     [periodStart, periodEnd). Kỳ 3/6/12 tháng chia thành các chu kỳ tháng tính từ ngày
//     mua: [periodStart + k tháng, periodStart + (k+1) tháng), chu kỳ cuối kết ở periodEnd;
//   - mỗi chu kỳ được TRỌN trần đơn của gói, đếm lại từ 0; đếm mọi đơn phát sinh trên sàn
//     trong chu kỳ, kể cả đơn hủy, không tính đơn bán tại quầy;
//   - đổi gói giữa chu kỳ (kỳ mới bắt đầu từ ngày thu tiền, đè lên kỳ cũ): chu kỳ đang chạy
//     kết thúc tại lúc đổi; nếu gói mới có trần CAO HƠN thì đoạn đã chạy được tính theo trần
//     + đơn giá gói mới (giữ lời đã nói với khách: nâng gói thì số đơn gói mới áp ngay);
//     hạ gói thì đoạn đã chạy vẫn hưởng trần cũ. Gói mới đếm lại từ 0;
//   - phí = max(0, đơn − trần) × đơn giá, làm tròn tới đồng;
//   - chốt khi chu kỳ kết thúc; hạn trả = kết thúc chu kỳ + 1 ngày (OVERAGE_GRACE_HOURS),
//     quá hạn còn chưa trả thì khóa tính năng nâng cao tới khi trả.
// Dùng thử (chưa trả tiền) không có kỳ nào → không có phí vượt; luật khóa mềm cũ giữ.
//
// Thiết kế + các quyết định: docs/GOI-VUOT-TRAN-TINH-THEO-DON-GIA-GOI.md (mục 11).
// ============================================================

import { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma";

/**
 * Gói THƯỜNG bắt đầu tính phí vượt từ tháng này. Ban đầu đặt 12/2026 (em tự chọn 11/11/2026
 * để báo trước khách đang trả tiền); anh Trung chốt 21/11/2026: "áp dụng luôn cách tính thêm
 * tiền cho tất cả các thuê bao đã trả tiền đi, sao phải đợi sang tháng 12" → 11/2026.
 */
export const OVERAGE_START_MONTH = "2026-11";

/**
 * Tháng ĐẦU TIÊN thuộc diện tính phí vượt (11/2026 = tháng Enterprise tự phục vụ lên sóng
 * và khách được báo rõ phần vượt lúc mua). Không bao giờ tính lùi về trước — khách của các
 * tháng đó chưa từng được báo luật này. Từ 29/11/2026 mốc này áp cho CHU KỲ: chỉ chu kỳ BẮT
 * ĐẦU từ 00:00 01/11/2026 giờ VN mới có thể có phiếu (chu kỳ bắt đầu trong tháng 10 mà kết
 * thúc trong tháng 11 thì bỏ — có lợi cho khách).
 */
export const OVERAGE_FIRST_MONTH = "2026-11";

/**
 * Hạn trả phần vượt: số giờ kể từ lúc chu kỳ kết thúc; quá mốc này còn chưa trả thì khóa
 * (anh Trung chốt 29/11/2026: "tới hạn 21/11 (sau ngày hết hạn 1 ngày) khóa tính năng").
 * Một chỗ duy nhất — /me trả số này cho mọi câu chữ ở FE.
 */
export const OVERAGE_GRACE_HOURS = 24;

/**
 * Phiếu ra TRỄ (worker ngừng) thì khách vẫn có ít nhất chừng này giờ kể từ lúc phiếu ra —
 * không ai bị khóa cùng lúc nhận phiếu. Em tự chọn 12 giờ (29/11/2026), anh chưa phán.
 */
export const OVERAGE_LATE_FLOOR_HOURS = 12;

/**
 * Worker chốt nhìn lùi chừng này ngày: chu kỳ đã kết thúc lâu hơn mà chưa có phiếu (worker
 * tắt hơn 45 ngày) thì bỏ, không truy thu. Em tự chọn — chỉ để câu chốt mỗi giờ không quét
 * cả lịch sử chứng từ.
 */
export const OVERAGE_CLOSE_LOOKBACK_DAYS = 45;

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const VN_OFFSET_MS = 7 * HOUR_MS;

/** Câu thông báo phần vượt dùng cho chuông (FE có bản riêng đọc cùng số từ /me). */
export function overageNoticeText(unitPrice: number | null): string {
  const price = unitPrice != null ? `${unitPrice.toLocaleString("vi-VN")} ₫` : "theo giá gói";
  return `Vượt số đơn của gói: tính ${price} cho mỗi đơn vượt, thanh toán khi hết chu kỳ (hạn 1 ngày). Trong chu kỳ mọi tính năng vẫn dùng bình thường.`;
}

/** Date → chuỗi 'yyyy-MM-dd HH:mm:ss.SSS' UTC cho cột TIMESTAMP(3) không múi giờ: ép kiểu từ
 *  chuỗi nên không phụ thuộc múi giờ phiên DB (Date gắn thẳng sẽ thành timestamptz). */
function ts(d: Date): string {
  return d.toISOString().replace("T", " ").replace("Z", "");
}

/** "yyyy-MM" theo giờ Việt Nam. */
export function vnMonthKey(d: Date): string {
  const vn = new Date(d.getTime() + VN_OFFSET_MS);
  return `${vn.getUTCFullYear()}-${String(vn.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** Hai đầu tháng "yyyy-MM" theo giờ VN, trả về Date UTC chuẩn: [start, end). */
export function vnMonthBounds(month: string): { start: Date; end: Date } {
  const [y, m] = month.split("-").map(Number);
  if (!y || !m || m < 1 || m > 12) throw new Error(`Tháng không hợp lệ: ${month}`);
  return {
    start: new Date(Date.UTC(y, m - 1, 1) - VN_OFFSET_MS),
    end: new Date(Date.UTC(y, m, 1) - VN_OFFSET_MS),
  };
}

/** "20/11" theo giờ VN. */
function vnDayMonth(d: Date): string {
  const vn = new Date(d.getTime() + VN_OFFSET_MS);
  return `${String(vn.getUTCDate()).padStart(2, "0")}/${String(vn.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** "20/11–20/12" (giờ VN) — tên một chu kỳ trong câu chữ gửi khách / sổ quỹ. */
export function cycleLabel(start: Date, end: Date): string {
  return `${vnDayMonth(start)}–${vnDayMonth(end)}`;
}

/** "10:00 21/11" (giờ VN) — mốc hạn trả in cho khách. */
export function vnDueLabel(d: Date): string {
  const vn = new Date(d.getTime() + VN_OFFSET_MS);
  return `${String(vn.getUTCHours()).padStart(2, "0")}:${String(vn.getUTCMinutes()).padStart(2, "0")} ${vnDayMonth(d)}`;
}

/**
 * Mốc KHÓA của phiếu một chu kỳ: kết thúc chu kỳ + OVERAGE_GRACE_HOURS. Phiếu chốt trễ
 * (worker ngừng) thì lùi tới lúc phiếu ra + OVERAGE_LATE_FLOOR_HOURS. Câu INSERT chốt tính
 * cùng công thức bằng SQL — hàm này để test và để đọc.
 */
export function overageDueAt(cycleEnd: Date, createdAt: Date = new Date(0)): Date {
  const standard = cycleEnd.getTime() + OVERAGE_GRACE_HOURS * HOUR_MS;
  const lateFloor = createdAt.getTime() + OVERAGE_LATE_FLOOR_HOURS * HOUR_MS;
  return new Date(Math.max(standard, lateFloor));
}

type PlanForOverage = {
  priceMonthly: Prisma.Decimal | number;
  maxOrdersPerMonth: number | null;
  minOrdersPerMonth: number | null;
  pricePerOrder?: Prisma.Decimal | number | null;
};

/**
 * Đơn giá vượt ₫/đơn của một gói = giá 1 tháng ÷ trần đơn. Gói tính theo đơn: ĐƠN GIÁ VƯỢT
 * riêng (cột pricePerOrder), không có thì giá tháng ÷ mức tối thiểu (Enterprise 1.300.000 ÷
 * 20.000 = 65 ₫ — đó là giá MUA, không phải giá vượt).
 * ★ 18/12/2026 anh Trung: Enterprise vượt 70 ₫ (mua vẫn 65 ₫/đơn) — vượt cùng giá với mua thì
 * shop 40.000 đơn cứ mua mức 20.000 rồi để vượt, chẳng mất gì. Đổi ở HQ ô "Đơn giá vượt".
 * `floor` = SÀN đơn giá (em đề xuất, anh "Làm theo đề xuất"): gói thường nào ra thấp hơn đơn
 * giá vượt của gói tính theo đơn thì lấy giá đó — từ 18/12 Scale 59,95 → 70 và Business
 * 69,9 → 70 (anh chốt "Scale theo lên 70"), để mua Scale rồi cứ để vượt không rẻ hơn mua
 * Enterprise đúng số đơn. Kỳ đã bán giữ đơn giá chụp trên chứng từ. Bỏ sàn: floor = null.
 * null = gói không có trần đơn hoặc giá 0 → không có phí vượt.
 */
export function overageUnitPrice(plan: PlanForOverage, floor: number | null): number | null {
  const perOrder = plan.minOrdersPerMonth != null && plan.minOrdersPerMonth > 0;
  const cap = perOrder ? plan.minOrdersPerMonth : plan.maxOrdersPerMonth;
  const monthly = Number(plan.priceMonthly);
  if (perOrder && plan.pricePerOrder != null && Number(plan.pricePerOrder) > 0) {
    return Number(plan.pricePerOrder);
  }
  if (!cap || cap <= 0 || !(monthly > 0)) return null;
  const raw = Math.round((monthly / cap) * 100) / 100;
  return floor != null && raw < floor ? floor : raw;
}

/**
 * Đơn thứ bao nhiêu trong chu kỳ thì tiền vượt bằng mức chênh lên gói trên — mốc báo khách
 * "từ đây nâng gói rẻ hơn" và báo sale gọi. Chỉ là mốc BÁO, không chặn, không đổi cách
 * tính tiền (anh chốt tính thẳng). null = không có gói trên / gói trên không đắt hơn.
 */
export function upgradeBreakEvenOrder(
  cap: number,
  unitPrice: number,
  priceMonthly: number,
  nextPriceMonthly: number | null
): number | null {
  if (nextPriceMonthly == null || !(nextPriceMonthly > priceMonthly) || !(unitPrice > 0)) return null;
  return cap + Math.floor((nextPriceMonthly - priceMonthly) / unitPrice);
}

/** Sàn đơn giá vượt của gói thường = đơn giá vượt của gói tính theo đơn (Enterprise 70 ₫ từ 18/12/2026). */
export async function overageFloorPrice(): Promise<number | null> {
  const p = await prisma.servicePlan.findFirst({
    where: { minOrdersPerMonth: { not: null }, pricePerOrder: { not: null } },
    orderBy: { tier: "asc" },
    select: { pricePerOrder: true },
  });
  return p?.pricePerOrder != null ? Number(p.pricePerOrder) : null;
}

export interface CycleOverageRow {
  ownerId: string;
  planCode: string;
  planName: string;
  /** Hai đầu chu kỳ [cycleStart, cycleEnd). */
  cycleStart: Date;
  cycleEnd: Date;
  /** Trần đơn của chu kỳ (trọn trần gói; đổi lên gói cao hơn giữa chu kỳ thì trần gói mới). */
  orderCap: number;
  ordersCounted: number;
  overOrders: number;
  unitPrice: number;
  amount: number;
}

/**
 * Phép tính phí vượt theo CHU KỲ — hai chế độ dùng CHUNG một câu:
 *   · "current": chu kỳ đang chứa thời điểm `at` (tạm tính cho khách xem);
 *   · "close":   mọi chu kỳ đã kết thúc tính tới `at` mà chưa có phiếu (lượt chốt).
 * `ownerId` = chỉ một chủ shop; bỏ trống = mọi chủ (chỉ lượt chốt dùng).
 *
 * Tên bảng/cột: User / Channel / Order không @@map (PascalCase), bảng gói có @@map.
 * Đếm đơn đi bằng chỉ mục Order(channelId, createdAt) qua LATERAL — và CHỈ cho các chu kỳ
 * đã lọt mọi điều kiện (một chủ shop khi tạm tính; các chu kỳ vừa kết thúc khi chốt).
 * Chứng từ lọc bằng chỉ mục package_payments(kind, periodEnd).
 */
function cycleRowsSql(opts: {
  mode: "current" | "close";
  at: Date;
  floor: number | null;
  ownerId?: string;
  /** Chặn đầu trên khi đếm đơn của chu kỳ đang chạy (chỉ test / xem lại). */
  countUntil?: Date;
  /**
   * false = chỉ lấy HAI ĐẦU + TRẦN + ĐƠN GIÁ của chu kỳ, KHÔNG đếm đơn (`ordersCounted` = 0): câu khi đó chỉ đọc bảng
   * chứng từ và bảng gói, không chạm bảng "Order". Dùng cho đường request của trạng thái gói (lát B3, cycleWindowFor).
   */
  withCount?: boolean;
}): Prisma.Sql {
  const floor = opts.floor ?? 0;
  const at = ts(opts.at);
  const firstCycleStart = ts(vnMonthBounds(OVERAGE_FIRST_MONTH).start);
  // Chứng từ cần đọc: kỳ còn phủ `at` (tạm tính) / kỳ kết thúc trong khoảng nhìn lùi (chốt).
  // Kỳ ĐÈ lên một kỳ như thế (đổi gói) luôn kết thúc muộn hơn nên cũng nằm trong tập này.
  const payLower =
    opts.mode === "current" ? at : ts(new Date(opts.at.getTime() - OVERAGE_CLOSE_LOOKBACK_DAYS * DAY_MS));
  const ownerFilter = opts.ownerId ? Prisma.sql`AND pp."userId" = ${opts.ownerId}` : Prisma.empty;
  const cycleFilter =
    opts.mode === "current"
      ? Prisma.sql`c_start <= ${at}::timestamp AND c_end > ${at}::timestamp`
      : Prisma.sql`c_end <= ${at}::timestamp AND c_end > ${payLower}::timestamp
          -- Chu kỳ đã chốt là cuối cùng: không chốt chu kỳ nào chồng lên một phiếu đã có
          -- (kể cả phiếu tháng dương lịch đời trước và chu kỳ bị đổi mốc do HQ ghi lùi ngày).
          AND NOT EXISTS (
            SELECT 1 FROM "plan_overage_charges" c
            WHERE c."ownerId" = owner_id AND c."cycleStart" < c_end AND c."cycleEnd" > c_start
          )`;
  const countUpper =
    opts.countUntil != null
      ? Prisma.sql`LEAST(cy.c_end, ${ts(opts.countUntil)}::timestamp)`
      : Prisma.sql`cy.c_end`;

  // Phần đếm đơn — MỘT định nghĩa cho tạm tính, chốt phiếu và lượt đếm của worker (services/plan-usage.ts).
  const countedBody =
    opts.withCount === false
      ? Prisma.sql`SELECT cy.*, 0::int AS orders_counted FROM picked cy`
      : Prisma.sql`
      SELECT cy.*, oc.n::int AS orders_counted
      FROM picked cy
      CROSS JOIN LATERAL (
        SELECT COUNT(*) AS n
        FROM "Order" o
        JOIN "Channel" ch ON ch."id" = o."channelId"
        WHERE ch."userId" = cy.owner_id
          -- Đơn bán tại quầy (gian OFFLINE) KHÔNG tính (anh Trung chốt 11/11/2026: "Không
          -- tính") — cùng lý với trần số gian: không đồng bộ, không ăn hạn mức API của sàn.
          AND ch."channelName" <> 'OFFLINE'
          AND o."createdAt" >= cy.c_start
          AND o."createdAt" < ${countUpper}
      ) oc`;

  return Prisma.sql`
    WITH pays AS (
      -- Mỗi kỳ đã trả: trần + đơn giá (chụp lúc mua, khoản cũ thì đọc bảng giá hiện hành).
      SELECT
        pp."userId" AS owner_id,
        pp."planCode" AS plan_code,
        pp."planName" AS plan_name,
        pp."periodStart" AS ps,
        pp."periodEnd" AS pe,
        (CASE pp."cycle"::text WHEN 'QUARTERLY' THEN 3 WHEN 'SEMIANNUAL' THEN 6 WHEN 'YEARLY' THEN 12 ELSE 1 END) AS months,
        COALESCE(pp."orderCap", pp."committedOrders", sp."minOrdersPerMonth", sp."maxOrdersPerMonth") AS cap,
        COALESCE(
          pp."overageUnitPrice",
          CASE
            WHEN sp."minOrdersPerMonth" IS NOT NULL AND sp."pricePerOrder" IS NOT NULL THEN sp."pricePerOrder"
            WHEN COALESCE(sp."minOrdersPerMonth", sp."maxOrdersPerMonth") > 0 AND sp."priceMonthly" > 0
              THEN GREATEST(ROUND(sp."priceMonthly" / COALESCE(sp."minOrdersPerMonth", sp."maxOrdersPerMonth"), 2), ${floor}::numeric)
          END
        ) AS unit_price,
        -- Gói tính theo đơn: CHỈ kỳ có ghi số đơn đã chọn (mua từ khi tự phục vụ lên sóng,
        -- khách đã đọc câu báo phần vượt); khoản HQ ghi tay kiểu cũ (không có số) thì không.
        (CASE WHEN sp."minOrdersPerMonth" IS NOT NULL THEN pp."committedOrders" IS NOT NULL ELSE TRUE END) AS chargeable
      FROM "package_payments" pp
      LEFT JOIN "service_plans" sp ON sp."code" = pp."planCode"
      WHERE pp."kind" = 'PLAN'
        AND pp."periodEnd" > ${payLower}::timestamp
        AND pp."periodEnd" > pp."periodStart"
        ${ownerFilter}
    ),
    seq AS (
      -- Kỳ kế tiếp của cùng chủ shop: bắt đầu TRƯỚC khi chu kỳ này kết thúc = đổi gói giữa chừng.
      SELECT
        p.*,
        LEAD(p.ps) OVER w AS next_ps,
        LEAD(p.cap) OVER w AS next_cap,
        LEAD(p.unit_price) OVER w AS next_unit,
        LEAD(p.plan_code) OVER w AS next_code,
        LEAD(p.plan_name) OVER w AS next_name
      FROM pays p
      WINDOW w AS (PARTITION BY p.owner_id ORDER BY p.ps, p.pe)
    ),
    split AS (
      -- Chu kỳ tháng tính từ ngày mua; chu kỳ cuối kết đúng periodEnd của chứng từ.
      SELECT
        s.*,
        s.ps + make_interval(months => k) AS c_start,
        (CASE WHEN k = s.months - 1 THEN s.pe ELSE s.ps + make_interval(months => k + 1) END) AS natural_end
      FROM seq s
      CROSS JOIN LATERAL generate_series(0, s.months - 1) AS k
      WHERE s.chargeable AND s.cap IS NOT NULL AND s.cap > 0 AND s.unit_price IS NOT NULL AND s.unit_price > 0
    ),
    cyc AS (
      SELECT
        owner_id,
        c_start,
        LEAST(natural_end, COALESCE(next_ps, natural_end)) AS c_end,
        -- Bị kỳ mới cắt VÀ gói mới trần cao hơn → đoạn đã chạy tính theo gói mới.
        (next_ps IS NOT NULL AND next_ps < natural_end AND next_cap IS NOT NULL AND next_cap > cap
          AND next_unit IS NOT NULL AND next_unit > 0) AS boosted,
        plan_code, plan_name, cap, unit_price, next_code, next_name, next_cap, next_unit
      FROM split
    ),
    picked AS (
      SELECT
        owner_id, c_start, c_end,
        (CASE WHEN boosted THEN next_code ELSE plan_code END) AS plan_code,
        (CASE WHEN boosted THEN next_name ELSE plan_name END) AS plan_name,
        (CASE WHEN boosted THEN next_cap ELSE cap END)::int AS cycle_cap,
        (CASE WHEN boosted THEN next_unit ELSE unit_price END) AS unit_price
      FROM cyc
      WHERE c_start < c_end
        AND c_start >= ${firstCycleStart}::timestamp
        AND ${cycleFilter}
    ),
    counted AS (${countedBody}
    )
    SELECT
      owner_id AS "ownerId",
      plan_code AS "planCode",
      plan_name AS "planName",
      c_start AS "cycleStart",
      c_end AS "cycleEnd",
      cycle_cap AS "orderCap",
      orders_counted AS "ordersCounted",
      GREATEST(orders_counted - cycle_cap, 0) AS "overOrders",
      unit_price::float8 AS "unitPrice",
      ROUND(GREATEST(orders_counted - cycle_cap, 0) * unit_price)::float8 AS "amount"
    FROM counted
  `;
}

/**
 * Tạm tính phí vượt của MỘT chủ shop cho chu kỳ ĐANG CHẠY (chu kỳ chứa `at`, mặc định bây
 * giờ). null = lúc đó không nằm trong kỳ đã trả tiền nào thuộc diện tính phí vượt.
 * KHÔNG chặn đầu trên khi đếm đơn theo đồng hồ máy chủ: đồng hồ Node và đồng hồ DB lệch nhau
 * vài chục mili giây là đơn vừa về bị bỏ sót (đã dẫm ở test 11/11/2026) — đơn thật không có
 * createdAt ở tương lai. `countUntil` chỉ dành cho test / xem lại.
 */
export async function cycleOverageFor(
  ownerId: string,
  opts: { at?: Date; countUntil?: Date } = {}
): Promise<CycleOverageRow | null> {
  const floor = await overageFloorPrice();
  const rows = await prisma.$queryRaw<CycleOverageRow[]>(
    Prisma.sql`${cycleRowsSql({ mode: "current", at: opts.at ?? new Date(), floor, ownerId, countUntil: opts.countUntil })}
      ORDER BY "cycleStart" DESC LIMIT 1`
  );
  return rows[0] ?? null;
}

/**
 * CHU KỲ ĐANG CHẠY của một chủ shop, KHÔNG đếm đơn (lát B3 — đường request của trạng thái gói): hai đầu chu kỳ, trần,
 * đơn giá lấy từ ĐÚNG câu của cycleOverageFor nhưng bỏ phần đọc bảng "Order" (`ordersCounted` / `overOrders` /
 * `amount` trả 0). Số đơn do worker đếm rồi ghi lên dòng thuê bao; ghép lại bằng cycleOverageWith.
 * null = lúc đó không nằm trong kỳ đã trả tiền nào thuộc diện tính phí vượt.
 */
export async function cycleWindowFor(ownerId: string, opts: { at?: Date } = {}): Promise<CycleOverageRow | null> {
  const floor = await overageFloorPrice();
  const rows = await prisma.$queryRaw<CycleOverageRow[]>(
    Prisma.sql`${cycleWindowSql(ownerId, opts.at ?? new Date(), floor)}
      ORDER BY "cycleStart" DESC LIMIT 1`
  );
  return rows[0] ?? null;
}

/** Câu của cycleWindowFor — tách ra để test khóa "không chạm bảng Order". */
export function cycleWindowSql(ownerId: string, at: Date, floor: number | null): Prisma.Sql {
  return cycleRowsSql({ mode: "current", at, floor, ownerId, withCount: false });
}

/**
 * Tiền vượt của `over` đơn với đơn giá `unitPrice` (tối đa 2 chữ số thập phân), làm tròn tới đồng như
 * `ROUND(over * unit_price)` kiểu numeric của câu SQL: tính bằng số nguyên (xu) để không dính sai số dấu phẩy động.
 */
export function overageAmount(over: number, unitPrice: number): number {
  if (!(over > 0) || !(unitPrice > 0)) return 0;
  const cents = over * Math.round(unitPrice * 100);
  return Math.floor((cents + 50) / 100);
}

/** Ghép chu kỳ (cycleWindowFor) với số đơn đã đếm sẵn → cùng hình với kết quả của cycleOverageFor. */
export function cycleOverageWith(window: CycleOverageRow, ordersCounted: number): CycleOverageRow {
  const overOrders = Math.max(ordersCounted - window.orderCap, 0);
  return { ...window, ordersCounted, overOrders, amount: overageAmount(overOrders, window.unitPrice) };
}

export type ClosedCycleCharge = CycleOverageRow & { id: string; dueAt: Date };

/**
 * CHỐT phí vượt cho mọi chu kỳ ĐÃ KẾT THÚC (tính tới `now`) chưa có phiếu — MỘT câu
 * INSERT … SELECT, không vòng for, chạy lại vô hại (unique ownerId + cycleStart, ON CONFLICT
 * DO NOTHING). Chu kỳ không vượt cũng được một dòng status NONE (đánh dấu đã chốt + giữ số
 * đối chiếu) để lượt sau không đếm đơn của nó lần nữa. Trả về các phiếu OPEN vừa sinh.
 */
export async function closeCycleOverage(
  now: Date = new Date(),
  /** Chỉ chốt cho một chủ shop (HQ chốt tay / test) — bỏ trống = mọi chủ. */
  onlyOwnerId?: string
): Promise<{ created: number; open: ClosedCycleCharge[] }> {
  const floor = await overageFloorPrice();
  const rows = await prisma.$queryRaw<Array<ClosedCycleCharge & { status: string }>>(Prisma.sql`
    INSERT INTO "plan_overage_charges"
      ("id", "ownerId", "month", "cycleStart", "cycleEnd", "planCode", "planName", "orderCap",
       "ordersCounted", "overOrders", "unitPrice", "amount", "status", "dueAt", "createdAt", "updatedAt")
    SELECT
      gen_random_uuid()::text, r."ownerId",
      -- "month" = tháng giờ VN của lúc chu kỳ KẾT THÚC (lúc phiếu ra) — mã chuyển khoản VUOTmmyy.
      to_char(r."cycleEnd" + interval '7 hours', 'YYYY-MM'),
      r."cycleStart", r."cycleEnd", r."planCode", r."planName", r."orderCap",
      r."ordersCounted", r."overOrders", r."unitPrice", r."amount",
      (CASE WHEN r."amount" > 0 THEN 'OPEN' ELSE 'NONE' END)::"PlanOverageStatus",
      GREATEST(
        r."cycleEnd" + make_interval(hours => ${OVERAGE_GRACE_HOURS}::int),
        ${ts(now)}::timestamp + make_interval(hours => ${OVERAGE_LATE_FLOOR_HOURS}::int)
      ),
      ${ts(now)}::timestamp, ${ts(now)}::timestamp
    FROM (${cycleRowsSql({ mode: "close", at: now, floor, ownerId: onlyOwnerId })}) r
    ON CONFLICT ("ownerId", "cycleStart") DO NOTHING
    RETURNING "id", "ownerId", "planCode", "planName", "cycleStart", "cycleEnd", "orderCap",
      "ordersCounted", "overOrders", "unitPrice"::float8 AS "unitPrice", "amount"::float8 AS "amount",
      "status"::text AS "status", "dueAt"
  `);
  return { created: rows.length, open: rows.filter((r) => r.status === "OPEN") };
}
