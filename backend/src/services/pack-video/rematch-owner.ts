// ============================================================
// GẮN VIDEO CŨ VÀO ĐƠN cho tài khoản vừa mở Hubsell (Hubsell Packing lát 2, 27/12/2026).
// Thiết kế: kho hubsell-packing, docs/LAT-2-THIET-KE.md mục 4.
//
// Tài khoản chỉ quay video không có gian nên MỌI video của họ đều chưa có đơn. Khi họ mở Hubsell và nối gian, đơn (kể cả
// đơn lịch sử) về dần; việc ở đây là dò lại các video đó theo mã vận đơn và gắn vào đúng đơn. Pha "khớp lại sớm" của lượt
// dọn (retention.ts → rematchEarly) chỉ xét video quay 1 / 3 / 7 ngày trước nên không phủ được ca này.
//
// Luật (mục 17 của THIET-KE.md):
//   · việc NỀN, chạy ở worker theo nhịp (workers/packing-rematch.ts) — không chạy trong request nối gian, không chạy trong
//     request Mở Hubsell;
//   · THEO LÔ: đọc theo khóa (recordedDate, id) trong phạm vi MỘT chủ shop, tra đơn theo lô (matchOrdersByTrackingCodes),
//     ghi một câu UPDATE cho mỗi lô — đúng hàm và đúng câu của rematchEarly;
//   · CÓ TIẾN ĐỘ: mỗi lượt ghi vào dòng packing_conversions của chủ shop (lượt gần nhất, đã quét, đã gắn, còn lại);
//   · mỗi lượt có trần số lô; còn dư thì lượt sau quét tiếp từ con trỏ (maintenance_jobs, khóa theo chủ shop), hết vòng
//     thì quay lại đầu — video hôm trước chưa khớp vì đơn chưa về sẽ được thử lại.
// Gắn được đơn thì GỠ hạn "không có đơn" để lượt gán hạn tính lại theo đơn; luật "không xóa sớm hơn ngày quay + 40" cho
// video quay trước lúc mở Hubsell nằm ở pha gán hạn (retention.ts → keepUntilOf).
// ============================================================

import { Prisma } from "@prisma/client";
import { addDays, RETENTION_DAYS, vnDateKey } from "../../lib/pack-video-retention";
// Làn kết nối riêng của Packing (lib/prisma.ts, lát S2) cho bảng video; bảng packing_conversions thuộc bể chính.
import { prisma as corePrisma, prismaPacking as prisma } from "../../lib/prisma";
import { matchOrdersByTrackingCodes } from "./order-match";

/** Cỡ lô và số lô tối đa mỗi lượt cho MỘT chủ shop. SỐ TỰ CHỌN: 5 × 200 = 1.000 video mỗi lượt, mỗi lô 1–2 câu tra đơn. */
export const REMATCH_OWNER_BATCH = 200;
export const REMATCH_OWNER_MAX_BATCHES = 5;

const cursorKey = (ownerId: string) => `pack-rematch-owner:${ownerId}`;
const dateKey = (d: Date) => d.toISOString().slice(0, 10);

export interface RematchOwnerReport {
  scanned: number;
  matched: number;
  /** Số video đang lưu chưa có đơn của chủ shop SAU lượt này. */
  left: number;
  /** true = đã quét hết một vòng (con trỏ về đầu); false = chạm trần lô, lượt sau quét tiếp. */
  wrapped: boolean;
}

interface Row {
  recordedDate: Date;
  id: string;
  kind: string;
  trackingCode: string;
}

/**
 * Một lượt quét cho một chủ shop. Người gọi đã biết chủ shop này có gian (không có gian thì không có đơn để khớp).
 * Không ném vì dữ liệu: mã không khớp đơn nào thì bỏ qua, lượt sau thử lại.
 */
export async function rematchOwnerAll(
  ownerId: string,
  deps: { now?: () => Date; batchSize?: number; maxBatches?: number } = {}
): Promise<RematchOwnerReport> {
  const now = (deps.now ?? (() => new Date()))();
  const size = deps.batchSize ?? REMATCH_OWNER_BATCH;
  const maxBatches = deps.maxBatches ?? REMATCH_OWNER_MAX_BATCHES;
  // Video quá trần (ngày quay + 60) đã / sắp bị xóa: không cần xét. Chặn dưới theo ngày quay cũng giữ câu đọc trong vài
  // mảnh tháng gần nhất của bảng chia mảnh.
  const today = vnDateKey(now);
  const oldest = addDays(today, -(RETENTION_DAYS.HARD_CAP + 1));

  const job = await corePrisma.maintenanceJob.findUnique({ where: { key: cursorKey(ownerId) }, select: { cursor: true } });
  let after = parseCursor(job?.cursor ?? null);
  const report: RematchOwnerReport = { scanned: 0, matched: 0, left: 0, wrapped: false };

  for (let batch = 0; batch < maxBatches; batch++) {
    const rows: Row[] = await prisma.$queryRaw<Row[]>(Prisma.sql`
      SELECT v."recordedDate", v."id", v."kind", v."trackingCode"
      FROM "pack_videos" v
      WHERE v."ownerId" = ${ownerId} AND v."status" = 'STORED' AND v."orderId" IS NULL AND v."recordedDate" >= ${oldest}::date
        ${after ? Prisma.sql`AND (v."recordedDate", v."id") > (${after.date}::date, ${after.id})` : Prisma.empty}
      ORDER BY v."recordedDate", v."id"
      LIMIT ${size}`);
    if (rows.length === 0) {
      report.wrapped = true;
      after = null;
      break;
    }
    report.scanned += rows.length;

    const hits: { rd: string; id: string; o: string; c: string; ch: string }[] = [];
    for (const kind of ["PACK", "UNBOX"] as const) {
      const ofKind = rows.filter((r) => (r.kind === "UNBOX" ? "UNBOX" : "PACK") === kind);
      if (ofKind.length === 0) continue;
      const found = await matchOrdersByTrackingCodes(ownerId, ofKind.map((r) => r.trackingCode), kind);
      for (const r of ofKind) {
        const m = found.get(r.trackingCode);
        if (m) hits.push({ rd: dateKey(r.recordedDate), id: r.id, o: m.orderId, c: m.orderCode, ch: m.channelId });
      }
    }
    if (hits.length) {
      // Cùng câu với rematchEarly: gắn đơn + GỠ hạn "không có đơn" — pha gán hạn của lượt dọn sẽ tính lại theo đơn.
      report.matched += await prisma.$executeRaw(Prisma.sql`
        UPDATE "pack_videos" v
        SET "orderId" = x.o, "orderCode" = x.c, "channelId" = x.ch, "deleteAfter" = NULL, "deleteRule" = NULL, "holdReason" = NULL
        FROM unnest(${hits.map((h) => h.rd)}::date[], ${hits.map((h) => h.id)}::text[], ${hits.map((h) => h.o)}::text[],
                    ${hits.map((h) => h.c)}::text[], ${hits.map((h) => h.ch)}::text[]) AS x(rd, id, o, c, ch)
        WHERE v."recordedDate" = x.rd AND v."id" = x.id AND v."ownerId" = ${ownerId} AND v."status" = 'STORED' AND v."orderId" IS NULL`);
    }
    const last = rows[rows.length - 1];
    after = { date: dateKey(last.recordedDate), id: last.id };
    if (rows.length < size) {
      report.wrapped = true;
      after = null;
      break;
    }
  }

  const leftRows = await prisma.$queryRaw<{ n: bigint }[]>(Prisma.sql`
    SELECT COUNT(*)::bigint AS n FROM "pack_videos" v
    WHERE v."ownerId" = ${ownerId} AND v."status" = 'STORED' AND v."orderId" IS NULL AND v."recordedDate" >= ${oldest}::date`);
  report.left = Number(leftRows[0]?.n ?? 0);

  const cursor = after ? `${after.date}|${after.id}` : null;
  await corePrisma.maintenanceJob.upsert({
    where: { key: cursorKey(ownerId) },
    create: { key: cursorKey(ownerId), cursor, processed: report.matched },
    update: { cursor, processed: { increment: report.matched }, updatedAt: now },
  });
  await corePrisma.packingConversion.updateMany({
    where: { ownerId },
    data: {
      rematchLastRunAt: now,
      rematchScanned: { increment: report.scanned },
      rematchMatched: { increment: report.matched },
      rematchLeft: report.left,
      updatedAt: now,
    },
  });
  return report;
}

/** Lượt quét của chủ shop này hỏng giữa chừng: ghi "đã thử lúc này" để nhịp sau xếp họ theo lịch thường. */
export async function markRematchTried(ownerId: string, now: Date = new Date()): Promise<void> {
  await corePrisma.packingConversion.updateMany({ where: { ownerId }, data: { rematchLastRunAt: now, updatedAt: now } });
}

function parseCursor(raw: string | null): { date: string; id: string } | null {
  const m = raw ? /^(\d{4}-\d{2}-\d{2})\|(.+)$/.exec(raw) : null;
  return m ? { date: m[1], id: m[2] } : null;
}

/** Nhịp quét: gian mới nối trong ngần này giờ thì đơn lịch sử còn đang đổ về → quét dày. SỐ TỰ CHỌN. */
export const REMATCH_FRESH_CHANNEL_HOURS = 3;
export const REMATCH_FRESH_EVERY_MIN = 10;
export const REMATCH_IDLE_EVERY_HOURS = 6;

/**
 * Các chủ shop TỚI LƯỢT quét: còn trong cửa sổ gắn video, đã có ít nhất một gian, và lượt gần nhất đã đủ cũ theo nhịp.
 * Một câu trên bảng packing_conversions (vài dòng) + tra bảng gian theo chỉ mục chủ shop. Không móc gì vào mã nối gian.
 * Cột "createdAt" của bảng gian là timestamp KHÔNG múi giờ lưu giờ UTC → so với (now() AT TIME ZONE 'UTC').
 */
export async function ownersDueForRematch(limit = 5): Promise<string[]> {
  const rows = await corePrisma.$queryRaw<{ ownerId: string }[]>(Prisma.sql`
    SELECT c."ownerId"
    FROM "packing_conversions" c
    WHERE c."rematchUntil" > now()
      AND EXISTS (SELECT 1 FROM "Channel" ch WHERE ch."userId" = c."ownerId")
      AND (
        c."rematchLastRunAt" IS NULL
        OR c."rematchLastRunAt" < now() - (
          CASE WHEN EXISTS (
            SELECT 1 FROM "Channel" ch2
            WHERE ch2."userId" = c."ownerId"
              AND ch2."createdAt" > (now() AT TIME ZONE 'UTC') - make_interval(hours => ${REMATCH_FRESH_CHANNEL_HOURS}::int)
          )
          THEN make_interval(mins => ${REMATCH_FRESH_EVERY_MIN}::int)
          ELSE make_interval(hours => ${REMATCH_IDLE_EVERY_HOURS}::int) END
        )
      )
    ORDER BY c."rematchLastRunAt" ASC NULLS FIRST
    LIMIT ${limit}`);
  return rows.map((r) => r.ownerId);
}
