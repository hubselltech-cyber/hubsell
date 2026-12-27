// ============================================================
// VIDEO ĐÓNG HÀNG — ÁP LUẬT GIỮ / TỰ XÓA lên sổ (lát W5, 18/11/2026, thiết kế mục 19.4)
//
// Hai pha, mỗi pha đọc THEO LÔ THEO KHÓA, không quét bảng đơn, không gọi sàn:
//
//  1. GÁN HẠN — video STORED chưa có hạn (deleteAfter IS NULL): đọc 500 dòng theo khóa chính (recordedDate,
//     id) tiếp từ con trỏ lượt trước (maintenance_jobs), đọc đơn của chúng theo KHÓA CHÍNH, chạy luật thuần
//     (lib/pack-video-retention.ts) rồi ghi:
//       · hạn đã chắc → deleteAfter + deleteRule, MỘT lần (UPDATE có điều kiện "deleteAfter IS NULL");
//       · phải giữ    → holdReason (chỉ ghi khi lý do đổi);
//       · chưa đủ dữ liệu → không ghi gì, lượt sau xét lại.
//  1b. KHỚP LẠI SỚM (26/12/2026) — video STORED chưa khớp đơn, quay cách đây 1 / 3 / 7 ngày, của chủ shop CÓ gian:
//      tra lại mã vận đơn theo lô; khớp được thì gắn đơn + gỡ hạn để pha gán hạn tính theo đơn. Mỗi ngày (giờ VN) một
//      lượt. Trước 26/12 việc khớp lại chỉ xảy ra lúc video tới hạn xóa (ngày quay + 7); luật "không có đơn = 40 ngày"
//      đẩy mốc đó ra ngày 40 nên phải có pha riêng, không thì video quay trước khi đơn kịp về sẽ nằm "Chưa khớp đơn" 40 ngày.
//  2. TỚI HẠN — video STORED có deleteAfter ≤ hôm nay (chỉ mục một phần pack_videos_delete_after_idx): đọc
//     lại đơn, nếu giờ đã có dấu hiệu hoàn thì GỠ hạn (chặn xóa, ghi holdReason). Còn lại:
//       · CHẠY BÓNG (mặc định): KHÔNG xóa gì trên R2, không đổi trạng thái — dòng STORED có deleteAfter đã qua
//         chính là bản ghi "sẽ xóa" để đối chiếu với đơn thật; báo số qua nhật ký.
//       · XÓA THẬT (env PACK_VIDEO_DELETE_ENABLED=1): xóa tệp trên R2 → đánh dấu DELETED. Xóa tệp lỗi thì
//         giữ nguyên dòng, lượt sau thử lại.
//
// Không giữ trạng thái ở biến cấp tệp; con trỏ lượt gán hạn nằm ở database. Mọi lệnh gọi R2 nằm NGOÀI giao
// dịch database (I5). "Đã đối soát" không phải mốc xóa — luật không đọc cột đối soát nào.
// ============================================================

import { Prisma } from "@prisma/client";
import {
  PACK_VIDEO_JANITOR_BATCH,
  PACK_VIDEO_JANITOR_MAX_BATCHES,
  PACK_VIDEO_RULE_RESET_BATCH,
  PACK_VIDEO_RULE_RESET_MAX_BATCHES,
  PACK_VIDEO_PENDING_STALE_DAYS,
  packVideoDeleteEnabled,
} from "../../config/pack-video";
import type { R2Storage } from "../../integrations/r2/client";
import { keyBelongsToOwner } from "../../lib/pack-video-key";
import {
  addDays,
  decideRetention,
  isSeenAnchoredRule,
  RETENTION_DAYS,
  vnDateKey,
  type RetentionDecision,
  type RetentionOrder,
  type RetentionVideo,
} from "../../lib/pack-video-retention";
// Làn kết nối riêng của Packing (lib/prisma.ts, lát S2) — tệp này không nhập bể chính. Ngoại lệ duy nhất đi qua
// hubsellOpenedAtOf (services/packing/convert.ts): một câu theo khóa chính mỗi lô trên bảng packing_conversions (bể chính);
// câu đó hỏng thì cả lô dừng, không xóa gì.
import { prismaPacking as prisma } from "../../lib/prisma";
import { complaintDueOf } from "../../lib/return-complaint-due";
import { hubsellOpenedAtOf } from "../packing/convert";
import { matchOrderByTrackingCode, matchOrdersByTrackingCodes } from "./order-match";

export const ASSIGN_JOB_KEY = "pack-retention-assign";

/**
 * BẢN của bảng luật. Đổi luật (số ngày, thêm nhánh) thì đổi chuỗi này: lượt gán hạn kế tiếp GỠ mọi hạn đã ghi
 * theo bản cũ trên video còn lưu rồi tính lại từ đầu (hạn chỉ ghi một lần nên không tự đổi theo luật mới).
 * 2026-11-25: hết hạn + 3 ngày, sàn ngày quay + 7, trần 60 ngày (anh Trung chốt).
 * 2026-12-09: L2 chỉ khi có bằng chứng CHẮC kiện chưa rời kho; thiếu → GIỮ PARCEL_RETURNING (docs mục 43).
 *             Số ngày không đổi.
 * 2026-12-26: video KHÔNG có đơn (đóng lẫn khui) = ngày quay + 40 (anh Trung chốt; trước đó đóng + 7, khui giữ tới
 *             trần 60). Kèm pha khớp lại sớm `rematchEarly`. Thiết kế: kho hubsell-packing, docs/LAT-1-THIET-KE.md 1A.
 */
export const RETENTION_RULE_VERSION = "2026-12-26";
export const RULE_VERSION_JOB_KEY = "pack-retention-rule-version";

export interface RetentionDeps {
  now?: () => Date;
  /** Ghi đè công tắc xóa thật (test). */
  deleteEnabled?: boolean;
  /** Chỉ cần khi xóa thật. */
  storage?: () => R2Storage;
  batchSize?: number;
  maxBatches?: number;
  /** Chỉ xét video của một chủ shop (test / chạy tay). Khi đặt, con trỏ lượt gán hạn không đọc / ghi. */
  onlyOwnerId?: string;
}

export interface AssignReport {
  scanned: number;
  assigned: Record<string, number>;
  held: Record<string, number>;
  waiting: number;
  /**
   * Bản luật giữ vừa đổi và việc gỡ hạn cũ CHƯA xong (làm theo lô, lát S7): lượt này không gán hạn, và người gọi
   * KHÔNG được chạy pha xóa — video còn mang hạn tính theo luật cũ.
   */
  ruleResetPending?: boolean;
  /** Lượt này chạm trần lô: còn video chưa đọc tới, nên chạy lại sớm. */
  more?: boolean;
}

export interface DueReport {
  scanned: number;
  /** Chạy bóng: số video tới hạn mà SẼ xóa nếu bật xóa thật. */
  wouldDelete: number;
  deleted: number;
  /** Tới hạn nhưng đọc lại đơn thì phải GIỮ / CHỜ (đơn mới có dấu hiệu hoàn, kho báo hỏng…) → gỡ hạn, chặn xóa. */
  blockedAtDue: number;
  /** Tới hạn nhưng tính lại ra hạn MUỘN hơn (hạn khiếu nại của sàn dời) → ghi hạn mới. */
  postponed: number;
  /** Video chưa khớp đơn tới hạn mà khớp lại được tem (mã vận đơn cấp muộn) → gắn đơn, gỡ hạn, xét lại. */
  rematched: number;
  errors: number;
  shadow: boolean;
}

interface VideoRow {
  recordedDate: Date;
  id: string;
  ownerId: string;
  kind: string;
  orderId: string | null;
  objectKey: string;
  holdReason: string | null;
  /** Lúc quay — so với mốc mở Hubsell của chủ shop (luật không xóa sớm, lát 2). */
  recordedAt: Date;
}

type DueRow = VideoRow & { deleteAfter: Date; deleteRule: string | null; trackingCode: string };

const dateKey = (d: Date) => d.toISOString().slice(0, 10);

/** Đọc đơn của một lô video theo KHÓA CHÍNH; trả map orderId → (chủ shop, cột luật cần). */
async function loadOrders(rows: VideoRow[]): Promise<Map<string, { ownerId: string; order: RetentionOrder }>> {
  const ids = [...new Set(rows.map((r) => r.orderId).filter((x): x is string => !!x))];
  if (ids.length === 0) return new Map();
  const orders = await prisma.order.findMany({
    where: { id: { in: ids } },
    select: {
      id: true,
      shippingStatus: true,
      deliveredAt: true,
      returnStatus: true,
      returnRequestedAt: true,
      returnedAt: true,
      returnDeliveredAt: true,
      refundedAmount: true,
      platformRefundAmount: true,
      platformReturnStatus: true,
      returnSolution: true,
      returnTrackingCode: true,
      returnComplaintDueAt: true,
      returnComplaintDueProvisional: true,
      channel: { select: { userId: true, channelName: true } },
    },
  });
  return new Map(
    orders.map((o) => {
      // Hạn khiếu nại của người bán — CÙNG hàm với cột "Hạn khiếu nại" / "Thời hạn" trên web.
      const due = complaintDueOf({
        platform: o.channel.channelName,
        returnStatus: o.returnStatus,
        returnedAt: o.returnedAt,
        returnDeliveredAt: o.returnDeliveredAt,
        platformReturnStatus: o.platformReturnStatus,
        returnTrackingCode: o.returnTrackingCode,
        returnComplaintDueAt: o.returnComplaintDueAt,
        returnComplaintDueProvisional: o.returnComplaintDueProvisional,
      });
      return [
        o.id,
        {
          ownerId: o.channel.userId,
          order: {
            platform: o.channel.channelName,
            shippingStatus: o.shippingStatus,
            deliveredAt: o.deliveredAt,
            // Chưa có nguồn "chưa bàn giao ĐVVC" đủ chắc (đo prod 09/12/2026, docs mục 43.1) → mọi đơn hủy
            // không dấu hiệu hoàn đều GIỮ PARCEL_RETURNING, không áp L2.
            cancelledBeforePickup: false,
            returnStatus: o.returnStatus,
            returnRequestedAt: o.returnRequestedAt,
            returnedAt: o.returnedAt,
            returnDeliveredAt: o.returnDeliveredAt,
            refundedAmount: Number(o.refundedAmount),
            platformRefundAmount: Number(o.platformRefundAmount),
            platformReturnStatus: o.platformReturnStatus,
            returnSolution: o.returnSolution,
            complaintDue:
              due.state === "DUE"
                ? { state: "DUE", dueAt: due.dueAt, provisional: due.source === "platform_provisional" }
                : { state: due.state },
          },
        },
      ];
    })
  );
}

/** Luật cho một dòng — đơn của chủ shop KHÁC (không thể xảy ra, nhưng chặn) coi như không đọc được. */
function decideFor(
  row: VideoRow,
  orders: Map<string, { ownerId: string; order: RetentionOrder }>,
  now: Date,
  opened: ReadonlyMap<string, Date>
): RetentionDecision {
  const found = row.orderId ? orders.get(row.orderId) : undefined;
  const order = found && found.ownerId === row.ownerId ? found.order : null;
  const video: RetentionVideo = {
    kind: row.kind === "UNBOX" ? "UNBOX" : "PACK",
    recordedDate: dateKey(row.recordedDate),
    orderId: row.orderId,
    keepUntil: keepUntilOf(row, opened),
  };
  return decideRetention(video, order, now);
}

/**
 * Lời hứa 40 ngày của video quay khi tài khoản còn là Hubsell Packing (lát 2): chủ shop có mốc mở Hubsell và video quay
 * TRƯỚC mốc đó → không xóa trước ngày quay + 40. Chủ shop không có mốc (mọi khách Hubsell từ trước) → không có lời hứa.
 */
function keepUntilOf(row: Pick<VideoRow, "ownerId" | "recordedAt" | "recordedDate">, opened: ReadonlyMap<string, Date>): string | undefined {
  const at = opened.get(row.ownerId);
  return at && row.recordedAt.getTime() < at.getTime() ? addDays(dateKey(row.recordedDate), RETENTION_DAYS.L1_NO_ORDER) : undefined;
}

const bump = (m: Record<string, number>, k: string) => void (m[k] = (m[k] ?? 0) + 1);

export const REMATCH_JOB_KEY = "pack-retention-rematch";

/**
 * Trong các chủ shop này, ai CÓ ít nhất một gian (kể cả gian đã ngắt — đơn cũ vẫn còn trong sổ). Chủ shop không có gian
 * nào (tài khoản Hubsell Packing) thì không có đơn để khớp → mọi nơi khớp lại tem bỏ qua họ, không tốn câu tra đơn nào.
 * MỘT câu cho cả lô.
 */
async function ownersWithChannel(ownerIds: readonly string[]): Promise<Set<string>> {
  if (ownerIds.length === 0) return new Set();
  const rows = await prisma.channel.findMany({
    where: { userId: { in: [...ownerIds] } },
    select: { userId: true },
    distinct: ["userId"],
  });
  return new Set(rows.map((c) => c.userId));
}

/**
 * Video chưa khớp đơn được thử khớp lại vào các ngày này SAU NGÀY QUAY. SỐ TỰ CHỌN (26/12/2026): chưa có số đo sàn cấp
 * mã vận đơn muộn bao lâu; 7 giữ đúng mốc khớp lại của luật cũ (hạn L1 cũ = ngày quay + 7).
 */
export const EARLY_REMATCH_DAYS: readonly number[] = [1, 3, 7];

export interface RematchReport {
  /** false = hôm nay (giờ VN) đã chạy xong một lượt rồi → không làm gì. */
  ran: boolean;
  scanned: number;
  /** Số chủ shop có video được xét / trong đó số KHÔNG có gian nào (tài khoản Hubsell Packing) → bỏ qua, không tra đơn. */
  owners: number;
  ownersWithoutChannel: number;
  rematched: number;
}

interface RematchRow {
  recordedDate: Date;
  id: string;
  ownerId: string;
  kind: string;
  trackingCode: string;
}

/**
 * Pha 1b — KHỚP LẠI SỚM. Đọc theo lô theo khóa (ownerId, recordedDate, id) trong đúng ba ngày quay cần xét (khóa chia
 * mảnh → chỉ chạm mảnh tháng chứa ba ngày đó), tra đơn THEO LÔ cho từng chủ shop, ghi một câu UPDATE cho mỗi lô.
 * Lượt chạy thật (không `onlyOwnerId`) ghi mốc ngày vào maintenance_jobs: xong hết mới đánh dấu "hôm nay đã chạy";
 * hết số lô cho phép mà chưa xong thì lượt dọn kế (6 giờ sau) làm lại từ đầu — dòng đã khớp không còn trong tập đọc.
 */
export async function rematchEarly(deps: RetentionDeps = {}): Promise<RematchReport> {
  const now = (deps.now ?? (() => new Date()))();
  const today = vnDateKey(now);
  const size = deps.batchSize ?? PACK_VIDEO_JANITOR_BATCH;
  const maxBatches = deps.maxBatches ?? PACK_VIDEO_JANITOR_MAX_BATCHES;
  const report: RematchReport = { ran: false, scanned: 0, owners: 0, ownersWithoutChannel: 0, rematched: 0 };

  const persist = !deps.onlyOwnerId;
  if (persist) {
    const job = await prisma.maintenanceJob.findUnique({ where: { key: REMATCH_JOB_KEY }, select: { cursor: true } });
    if (job?.cursor === today) return report;
  }
  report.ran = true;

  const dates = EARLY_REMATCH_DAYS.map((n) => addDays(today, -n));
  const owner = ownerCond(deps);
  const ownersSeen = new Set<string>();
  const ownersNoChannel = new Set<string>();
  let finished = false;
  let after: { o: string; rd: string; id: string } | null = null;

  for (let batch = 0; batch < maxBatches; batch++) {
    const rows: RematchRow[] = await prisma.$queryRaw<RematchRow[]>(Prisma.sql`
      SELECT v."recordedDate", v."id", v."ownerId", v."kind", v."trackingCode"
      FROM "pack_videos" v
      WHERE v."status" = 'STORED' AND v."orderId" IS NULL AND v."recordedDate" = ANY(${dates}::date[]) ${owner}
        ${after ? Prisma.sql`AND (v."ownerId", v."recordedDate", v."id") > (${after.o}, ${after.rd}::date, ${after.id})` : Prisma.empty}
      ORDER BY v."ownerId", v."recordedDate", v."id"
      LIMIT ${size}`);
    if (rows.length === 0) {
      finished = true;
      break;
    }
    report.scanned += rows.length;

    const ownerIds = [...new Set(rows.map((r) => r.ownerId))];
    for (const id of ownerIds) ownersSeen.add(id);
    const withChannel = await ownersWithChannel(ownerIds);

    const hits: { rd: string; id: string; o: string; c: string; ch: string }[] = [];
    for (const ownerId of ownerIds) {
      if (!withChannel.has(ownerId)) {
        ownersNoChannel.add(ownerId);
        continue;
      }
      const mine = rows.filter((r) => r.ownerId === ownerId);
      for (const kind of ["PACK", "UNBOX"] as const) {
        const ofKind = mine.filter((r) => (r.kind === "UNBOX" ? "UNBOX" : "PACK") === kind);
        if (ofKind.length === 0) continue;
        const found = await matchOrdersByTrackingCodes(ownerId, ofKind.map((r) => r.trackingCode), kind);
        for (const r of ofKind) {
          const m = found.get(r.trackingCode);
          if (m) hits.push({ rd: dateKey(r.recordedDate), id: r.id, o: m.orderId, c: m.orderCode, ch: m.channelId });
        }
      }
    }
    if (hits.length) {
      // Gắn đơn + GỠ hạn (hạn "không có đơn" không còn đúng) — pha gán hạn chạy ngay sau sẽ tính theo đơn.
      report.rematched += await prisma.$executeRaw(Prisma.sql`
        UPDATE "pack_videos" v
        SET "orderId" = x.o, "orderCode" = x.c, "channelId" = x.ch, "deleteAfter" = NULL, "deleteRule" = NULL, "holdReason" = NULL
        FROM unnest(${hits.map((h) => h.rd)}::date[], ${hits.map((h) => h.id)}::text[], ${hits.map((h) => h.o)}::text[],
                    ${hits.map((h) => h.c)}::text[], ${hits.map((h) => h.ch)}::text[]) AS x(rd, id, o, c, ch)
        WHERE v."recordedDate" = x.rd AND v."id" = x.id AND v."status" = 'STORED' AND v."orderId" IS NULL`);
    }
    const last = rows[rows.length - 1];
    after = { o: last.ownerId, rd: dateKey(last.recordedDate), id: last.id };
    if (rows.length < size) {
      finished = true;
      break;
    }
  }
  report.owners = ownersSeen.size;
  report.ownersWithoutChannel = ownersNoChannel.size;

  if (persist && finished) {
    await prisma.maintenanceJob.upsert({
      where: { key: REMATCH_JOB_KEY },
      create: { key: REMATCH_JOB_KEY, cursor: today, processed: report.rematched },
      update: { cursor: today, processed: { increment: report.rematched }, updatedAt: new Date() },
    });
  }
  return report;
}

/** Pha 1 — gán hạn cho video STORED chưa có hạn. */
export async function assignRetention(deps: RetentionDeps = {}): Promise<AssignReport> {
  const now = (deps.now ?? (() => new Date()))();
  const size = deps.batchSize ?? PACK_VIDEO_JANITOR_BATCH;
  const maxBatches = deps.maxBatches ?? PACK_VIDEO_JANITOR_MAX_BATCHES;
  const report: AssignReport = { scanned: 0, assigned: {}, held: {}, waiting: 0 };

  const owner = ownerCond(deps);
  const persist = !deps.onlyOwnerId;
  if (persist) {
    const reset = await resetOnRuleChange();
    if (!reset.done) {
      report.ruleResetPending = true;
      report.more = true;
      return report;
    }
  }
  const job = persist
    ? await prisma.maintenanceJob.upsert({ where: { key: ASSIGN_JOB_KEY }, create: { key: ASSIGN_JOB_KEY }, update: {} })
    : null;
  // Con trỏ "YYYY-MM-DD|id". Tới cuối sổ thì quay về đầu ở lượt sau (dòng đang giữ / đang chờ được xét lại).
  let cursor = parseCursor(job?.cursor ?? null);

  for (let batch = 0; batch < maxBatches; batch++) {
    const rows = await prisma.$queryRaw<VideoRow[]>(Prisma.sql`
      SELECT v."recordedDate", v."id", v."ownerId", v."kind", v."orderId", v."objectKey", v."holdReason", v."recordedAt"
      FROM "pack_videos" v
      WHERE v."status" = 'STORED' AND v."deleteAfter" IS NULL ${owner}
        ${cursor ? Prisma.sql`AND (v."recordedDate", v."id") > (${cursor.date}::date, ${cursor.id})` : Prisma.empty}
      ORDER BY v."recordedDate", v."id"
      LIMIT ${size}`);
    if (rows.length === 0) {
      cursor = null;
      break;
    }
    report.scanned += rows.length;
    const orders = await loadOrders(rows);
    const opened = await hubsellOpenedAtOf(rows.map((r) => r.ownerId));

    const set: { rd: string; id: string; d: string; r: string }[] = [];
    const hold: { rd: string; id: string; h: string }[] = [];
    for (const row of rows) {
      const d = decideFor(row, orders, now, opened);
      if (d.kind === "DELETE_AFTER") {
        set.push({ rd: dateKey(row.recordedDate), id: row.id, d: d.deleteAfter, r: d.rule });
        bump(report.assigned, d.rule);
      } else if (d.kind === "HOLD") {
        if (row.holdReason !== d.reason) hold.push({ rd: dateKey(row.recordedDate), id: row.id, h: d.reason });
        bump(report.held, d.reason);
      } else {
        report.waiting += 1;
      }
    }
    // Hai câu UPDATE cho cả lô (không 500 câu lẻ). Điều kiện "deleteAfter IS NULL" = ghi hạn MỘT lần.
    if (set.length) {
      await prisma.$executeRaw(Prisma.sql`
        UPDATE "pack_videos" v
        SET "deleteAfter" = x.d, "deleteRule" = x.r, "holdReason" = NULL
        FROM unnest(${set.map((s) => s.rd)}::date[], ${set.map((s) => s.id)}::text[],
                    ${set.map((s) => s.d)}::date[], ${set.map((s) => s.r)}::text[]) AS x(rd, id, d, r)
        WHERE v."recordedDate" = x.rd AND v."id" = x.id AND v."status" = 'STORED' AND v."deleteAfter" IS NULL`);
    }
    if (hold.length) {
      await prisma.$executeRaw(Prisma.sql`
        UPDATE "pack_videos" v
        SET "holdReason" = x.h
        FROM unnest(${hold.map((s) => s.rd)}::date[], ${hold.map((s) => s.id)}::text[], ${hold.map((s) => s.h)}::text[])
          AS x(rd, id, h)
        WHERE v."recordedDate" = x.rd AND v."id" = x.id AND v."status" = 'STORED' AND v."deleteAfter" IS NULL`);
    }
    const last = rows[rows.length - 1];
    cursor = { date: dateKey(last.recordedDate), id: last.id };
    if (rows.length < size) {
      cursor = null;
      break;
    }
  }

  if (persist) {
    await prisma.maintenanceJob.update({
      where: { key: ASSIGN_JOB_KEY },
      data: {
        cursor: cursor ? `${cursor.date}|${cursor.id}` : null,
        processed: { increment: report.scanned },
        updatedAt: new Date(),
      },
    });
  }
  return report;
}

export interface RuleResetReport {
  /** Số video được gỡ hạn trong lượt gọi này. */
  cleared: number;
  /** true = không còn video nào mang hạn của bản luật cũ; bản mới đã được ghi nhận. */
  done: boolean;
}

/**
 * Bảng luật đổi bản → gỡ hạn đã ghi theo bản cũ trên video CÒN LƯU (video đã xóa không đụng) + đưa con trỏ lượt gán về đầu.
 *
 * THEO LÔ (27/12/2026, lát S7 của docs/NHIEU-SAN-PHAM-CHAN-LAY-THIET-KE.md): mỗi lô một câu lệnh riêng đi theo chỉ mục
 * `pack_videos_delete_after_idx`, không còn một giao dịch trên mọi video đang lưu. Bản luật mới chỉ được GHI NHẬN khi
 * không còn video nào mang hạn cũ; chưa xong thì trả `done: false`, lượt dọn sau làm tiếp từ chỗ dở (video đã gỡ hạn
 * không còn khớp điều kiện nên không bị đọc lại).
 * ⚠️ Khi `done` còn false, người gọi KHÔNG được gán hạn mới lẫn chạy pha xóa: phần chưa gỡ còn mang hạn của luật cũ,
 * và hạn vừa gán theo luật mới sẽ bị lô kế gỡ mất.
 * Chạy lại không sao. Bản không đổi → `{ cleared: 0, done: true }`, không câu ghi nào.
 */
export async function resetOnRuleChange(
  opts: { batchSize?: number; maxBatches?: number } = {}
): Promise<RuleResetReport> {
  const job = await prisma.maintenanceJob.findUnique({ where: { key: RULE_VERSION_JOB_KEY }, select: { cursor: true } });
  if (job?.cursor === RETENTION_RULE_VERSION) return { cleared: 0, done: true };
  const size = opts.batchSize ?? PACK_VIDEO_RULE_RESET_BATCH;
  const maxBatches = opts.maxBatches ?? PACK_VIDEO_RULE_RESET_MAX_BATCHES;
  let cleared = 0;
  let done = false;
  for (let batch = 0; batch < maxBatches; batch++) {
    const n = await prisma.$executeRaw(Prisma.sql`
      UPDATE "pack_videos" v SET "deleteAfter" = NULL, "deleteRule" = NULL
      FROM (
        SELECT "recordedDate", "id" FROM "pack_videos"
        WHERE "status" = 'STORED' AND "deleteAfter" IS NOT NULL
        LIMIT ${size}::int
      ) pick
      WHERE v."recordedDate" = pick."recordedDate" AND v."id" = pick."id"
        AND v."status" = 'STORED' AND v."deleteAfter" IS NOT NULL`);
    cleared += n;
    if (n < size) {
      done = true;
      break;
    }
  }
  if (!done) {
    console.log(
      `[pack-video-janitor] Bảng luật xóa đang đổi sang bản ${RETENTION_RULE_VERSION}: lượt này gỡ hạn cũ của ${cleared} video, CHƯA xong — lượt sau làm tiếp; chưa gán hạn mới, chưa xóa gì`
    );
    return { cleared, done: false };
  }
  await prisma.$transaction(async (tx) => {
    await tx.maintenanceJob.upsert({
      where: { key: RULE_VERSION_JOB_KEY },
      create: { key: RULE_VERSION_JOB_KEY, cursor: RETENTION_RULE_VERSION, processed: cleared },
      update: { cursor: RETENTION_RULE_VERSION, processed: cleared, updatedAt: new Date() },
    });
    await tx.maintenanceJob.updateMany({ where: { key: ASSIGN_JOB_KEY }, data: { cursor: null } });
  });
  console.log(`[pack-video-janitor] Bảng luật xóa đổi sang bản ${RETENTION_RULE_VERSION}: gỡ xong hạn cũ (lượt này ${cleared} video), tính lại`);
  return { cleared, done: true };
}

function ownerCond(deps: RetentionDeps): Prisma.Sql {
  return deps.onlyOwnerId ? Prisma.sql`AND v."ownerId" = ${deps.onlyOwnerId}` : Prisma.empty;
}

function parseCursor(raw: string | null): { date: string; id: string } | null {
  const m = raw ? /^(\d{4}-\d{2}-\d{2})\|(.+)$/.exec(raw) : null;
  return m ? { date: m[1], id: m[2] } : null;
}

/** Pha 2 — video tới hạn: kiểm lại đơn, rồi chạy bóng (chỉ đếm) hoặc xóa thật. */
export async function processDueVideos(deps: RetentionDeps = {}): Promise<DueReport> {
  const now = (deps.now ?? (() => new Date()))();
  const today = vnDateKey(now);
  const size = deps.batchSize ?? PACK_VIDEO_JANITOR_BATCH;
  const maxBatches = deps.maxBatches ?? PACK_VIDEO_JANITOR_MAX_BATCHES;
  const shadow = !(deps.deleteEnabled ?? packVideoDeleteEnabled());
  const report: DueReport = {
    scanned: 0,
    wouldDelete: 0,
    deleted: 0,
    blockedAtDue: 0,
    postponed: 0,
    rematched: 0,
    errors: 0,
    shadow,
  };
  let storage: R2Storage | null = null;

  // Con trỏ trong lượt (chạy bóng thì dòng tới hạn không biến mất, phải đi tiếp chứ không đọc lại lô đầu).
  let after: { d: string; rd: string; id: string } | null = null;
  for (let batch = 0; batch < maxBatches; batch++) {
    const rows: DueRow[] = await prisma.$queryRaw<DueRow[]>(Prisma.sql`
      SELECT v."recordedDate", v."id", v."ownerId", v."kind", v."orderId", v."objectKey", v."holdReason", v."recordedAt",
             v."deleteAfter", v."deleteRule", v."trackingCode"
      FROM "pack_videos" v
      WHERE v."status" = 'STORED' AND v."deleteAfter" <= ${today}::date ${ownerCond(deps)}
        ${after ? Prisma.sql`AND (v."deleteAfter", v."recordedDate", v."id") > (${after.d}::date, ${after.rd}::date, ${after.id})` : Prisma.empty}
      ORDER BY v."deleteAfter", v."recordedDate", v."id"
      LIMIT ${size}`);
    if (rows.length === 0) break;
    report.scanned += rows.length;
    const orders = await loadOrders(rows);
    // Tài khoản không có gian (Hubsell Packing) thì MỌI video đều không có đơn: không tra đơn cho từng video của họ.
    const canMatch = await ownersWithChannel([...new Set(rows.filter((r) => !r.orderId).map((r) => r.ownerId))]);
    const opened = await hubsellOpenedAtOf(rows.map((r) => r.ownerId));

    for (const row of rows) {
      // Video chưa khớp đơn: thử khớp lại tem MỘT lần trước khi xóa — Shopee cấp mã vận đơn muộn, đơn chưa đồng
      // bộ lúc quay (rủi ro X5). Khớp được thì gắn đơn + gỡ hạn, lượt gán sau tính hạn theo đơn.
      if (!row.orderId && canMatch.has(row.ownerId)) {
        const match = await matchOrderByTrackingCode(row.ownerId, row.trackingCode, row.kind === "UNBOX" ? "UNBOX" : "PACK");
        if (match) {
          await prisma.packVideo.updateMany({
            where: { recordedDate: row.recordedDate, id: row.id, status: "STORED", orderId: null },
            data: {
              orderId: match.orderId,
              orderCode: match.orderCode,
              channelId: match.channelId,
              deleteAfter: null,
              deleteRule: null,
              holdReason: null,
            },
          });
          report.rematched += 1;
          continue;
        }
      }
      // ĐỌC LẠI đơn lúc tới hạn và tính lại theo luật hiện hành.
      const d = decideFor(row, orders, now, opened);
      if (d.kind !== "DELETE_AFTER") {
        // Giờ phải GIỮ / CHỜ (đơn mới có dấu hiệu hoàn, kho báo hỏng, đơn không đọc được) → gỡ hạn, CHẶN xóa.
        await prisma.packVideo.updateMany({
          where: { recordedDate: row.recordedDate, id: row.id, status: "STORED" },
          data: { deleteAfter: null, deleteRule: null, holdReason: d.kind === "HOLD" ? d.reason : null },
        });
        report.blockedAtDue += 1;
        continue;
      }
      // Hạn tính lại MUỘN hơn hôm nay (hạn khiếu nại của sàn dời, đơn đổi nhánh luật) → ghi hạn mới, chưa xóa.
      // Luật tính từ "lúc thấy" (L2 / L3 / L5) tính lại luôn ra ngày muộn hơn: cùng luật đó thì KHÔNG dời nữa.
      // Ngoại lệ của "không dời nữa": video còn trong lời hứa 40 ngày (lát 2) thì LUÔN dời tới hạn đã tính — lưới thứ hai
      // cho ca hạn đã lưu được ghi trước khi chủ shop mở Hubsell.
      const promised = keepUntilOf(row, opened);
      const stillPromised = promised !== undefined && promised > today;
      if (d.deleteAfter > today && (stillPromised || !(d.rule === row.deleteRule && isSeenAnchoredRule(d.rule)))) {
        await prisma.packVideo.updateMany({
          where: { recordedDate: row.recordedDate, id: row.id, status: "STORED" },
          data: { deleteAfter: new Date(`${d.deleteAfter}T00:00:00.000Z`), deleteRule: d.rule },
        });
        report.postponed += 1;
        continue;
      }
      if (shadow) {
        report.wouldDelete += 1;
        continue;
      }
      if (!keyBelongsToOwner(row.objectKey, row.ownerId)) {
        report.errors += 1;
        continue;
      }
      try {
        storage ??= requireStorage(deps);
        await storage.remove(row.objectKey); // NGOÀI giao dịch database
        await prisma.packVideo.updateMany({
          where: { recordedDate: row.recordedDate, id: row.id, status: "STORED" },
          data: { status: "DELETED", deletedAt: now },
        });
        report.deleted += 1;
      } catch (err) {
        report.errors += 1;
        console.error(`[pack-video-janitor] Xóa tệp lỗi ${row.id}:`, (err as Error).message);
      }
    }
    const last: DueRow = rows[rows.length - 1];
    after = { d: dateKey(last.deleteAfter), rd: dateKey(last.recordedDate), id: last.id };
    if (rows.length < size) break;
  }
  return report;
}

export interface StalePendingReport {
  found: number;
  cleared: number;
  errors: number;
  shadow: boolean;
}

/**
 * Pha 3 — lượt tải lên DỞ DANG: dòng PENDING tạo quá PACK_VIDEO_PENDING_STALE_DAYS ngày (máy khách bỏ cuộc, xóa
 * app, đổi máy). Hủy lượt tải theo mảnh + xóa mảnh tệp + đánh dấu LOST — giờ quay KHÔNG tính (PENDING chưa từng
 * tính). Cùng công tắc với xóa thật: chạy bóng thì chỉ đếm.
 */
export async function sweepStalePending(deps: RetentionDeps = {}): Promise<StalePendingReport> {
  const now = (deps.now ?? (() => new Date()))();
  const shadow = !(deps.deleteEnabled ?? packVideoDeleteEnabled());
  const before = new Date(now.getTime() - PACK_VIDEO_PENDING_STALE_DAYS * 86_400_000);
  const report: StalePendingReport = { found: 0, cleared: 0, errors: 0, shadow };
  const rows = await prisma.packVideo.findMany({
    where: { status: "PENDING", createdAt: { lt: before }, ...(deps.onlyOwnerId ? { ownerId: deps.onlyOwnerId } : {}) },
    orderBy: [{ recordedDate: "asc" }, { id: "asc" }],
    take: deps.batchSize ?? PACK_VIDEO_JANITOR_BATCH,
    select: { recordedDate: true, id: true, ownerId: true, objectKey: true, uploadId: true },
  });
  report.found = rows.length;
  if (shadow || rows.length === 0) return report;
  const storage = requireStorage(deps);
  for (const row of rows) {
    if (!keyBelongsToOwner(row.objectKey, row.ownerId)) {
      report.errors += 1;
      continue;
    }
    try {
      if (row.uploadId) await storage.abortMultipart(row.objectKey, row.uploadId).catch(() => {});
      await storage.remove(row.objectKey); // NGOÀI giao dịch database
      await prisma.packVideo.updateMany({
        where: { recordedDate: row.recordedDate, id: row.id, status: "PENDING" },
        data: { status: "LOST", uploadId: null, deletedAt: now, deleteRule: "STALE_UPLOAD" },
      });
      report.cleared += 1;
    } catch (err) {
      report.errors += 1;
      console.error(`[pack-video-janitor] Dọn lượt tải dở lỗi ${row.id}:`, (err as Error).message);
    }
  }
  return report;
}

function requireStorage(deps: RetentionDeps): R2Storage {
  if (!deps.storage) throw new Error("Bật xóa thật mà không có kho R2");
  return deps.storage();
}
