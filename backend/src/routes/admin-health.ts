// ============================================================
// HQ — SỨC KHỎE (docs/HQ-SUC-KHOE.md): radar sức chứa + timeline nâng cấp.
// Router con gắn cùng cửa /api/admin (như admin-plans). Lá quyền `hq.health`.
// Chỉ đọc + tick checklist mốc; không có nút nào gọi sàn hay đổi cấu hình.
// ============================================================

import { Router } from "express";
import { prisma } from "../lib/prisma";
import { requirePlatformPermission, type AuthRequest } from "../middleware/auth";
import { writeAuditLog } from "../services/platform-audit";
import {
  buildSuggestions,
  buildTimeline,
  collectHealthForPage,
  dailyTrends,
  evaluateSignals,
} from "../services/platform-health";
import { ALL_MILESTONES, HEALTH_THRESHOLDS } from "../config/capacity-plan";
import {
  REPORT_RANGES,
  REPORT_SORTS,
  readStatementReport,
  type ReportRange,
  type ReportSort,
} from "../services/db-statement-watch";
import { readGroupScoreboard, readScoreboard } from "../services/request-scoreboard-store";

const router = Router();

/** GET /api/admin/health — số cho trang Sức khỏe: dấu hiệu vận hành đọc tươi, bốn số nặng lấy từ bản chụp của worker. */
router.get("/health", requirePlatformPermission("hq.health"), async (_req: AuthRequest, res, next) => {
  try {
    const metrics = await collectHealthForPage();
    const [timeline, trends] = await Promise.all([buildTimeline(metrics), dailyTrends(30)]);
    const signals = evaluateSignals(metrics);
    res.json({
      metrics,
      signals,
      suggestions: buildSuggestions(signals, timeline),
      timeline,
      trends,
      thresholds: HEALTH_THRESHOLDS,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/admin/health/db-statements?range=last|peak|24h|7d&sort=read|time — thẻ "Câu lệnh đọc đĩa
 * nhiều nhất" (lát 4.0, 11/12/2026). Chỉ đọc bảng mẫu worker đã chụp, không chạm pg_stat_statements.
 */
router.get("/health/db-statements", requirePlatformPermission("hq.health"), async (req: AuthRequest, res, next) => {
  try {
    const range = REPORT_RANGES.find((r) => r === req.query.range) ?? ("last" satisfies ReportRange);
    const sort = REPORT_SORTS.find((s) => s === req.query.sort) ?? ("read" satisfies ReportSort);
    res.json(await readStatementReport(range, sort));
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/admin/health/scoreboard?days=14 — thẻ "Bảng điểm tốc độ" (26/12/2026, lát 0 của
 * docs/CHAN-LAY-GIUA-CAC-SHOP-THIET-KE.md): lỗi hết kết nối database + request từ 5 giây theo ngày.
 */
router.get("/health/scoreboard", requirePlatformPermission("hq.health"), async (req: AuthRequest, res, next) => {
  try {
    const days = Number(req.query.days);
    // byGroup (27/12/2026, lát S1 của docs/NHIEU-SAN-PHAM-CHAN-LAY-THIET-KE.md): cùng thẻ, thêm số theo nhóm lưu lượng
    // (sản phẩm · lõi · webhook · HQ) của hôm nay và 7 ngày gần nhất. Chạy NỐI nhau: trang HQ chỉ giữ một kết nối.
    const report = await readScoreboard({ days: Number.isFinite(days) && days > 0 ? days : 14 });
    res.json({ ...report, byGroup: await readGroupScoreboard({ days: 7 }) });
  } catch (err) {
    next(err);
  }
});

/** POST /api/admin/health/milestones/:key/done — tick "đã làm" (ghi audit). */
router.post(
  "/health/milestones/:key/done",
  requirePlatformPermission("hq.health"),
  async (req: AuthRequest, res, next) => {
    try {
      const key = String(req.params.key);
      if (!ALL_MILESTONES.some((m) => m.key === key)) {
        res.status(404).json({ error: "Không có mốc này" });
        return;
      }
      const note = typeof req.body?.note === "string" ? req.body.note.slice(0, 500) : null;
      const actor = await prisma.user.findUnique({
        where: { id: req.userId! },
        select: { email: true, staffUsername: true, fullName: true },
      });
      const doneBy = actor?.email ?? actor?.staffUsername ?? actor?.fullName ?? "HQ";
      const row = await prisma.platformCapacityMilestone.upsert({
        where: { key },
        update: { doneAt: new Date(), doneBy, note },
        create: { key, doneAt: new Date(), doneBy, note, reachedAt: new Date() },
      });
      await writeAuditLog(req, {
        action: "health.milestone.done",
        targetLabel: key,
        detail: note ? { note } : undefined,
      });
      res.json({ ok: true, milestone: row });
    } catch (err) {
      next(err);
    }
  }
);

/** POST /api/admin/health/milestones/:key/undone — bỏ tick. */
router.post(
  "/health/milestones/:key/undone",
  requirePlatformPermission("hq.health"),
  async (req: AuthRequest, res, next) => {
    try {
      const key = String(req.params.key);
      const row = await prisma.platformCapacityMilestone.upsert({
        where: { key },
        update: { doneAt: null, doneBy: null },
        create: { key },
      });
      await writeAuditLog(req, { action: "health.milestone.undone", targetLabel: key });
      res.json({ ok: true, milestone: row });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
