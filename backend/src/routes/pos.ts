// ============================================================
// BÁN TẠI QUẦY — /api/pos (03/12/2026, docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 18 + 19)
//
//   GET  /context             gian "Cửa hàng" (nếu đã có), tên người bán, shop đã có hàng chưa, tài khoản nhận chuyển khoản
//   POST /enable              chủ shop bật quầy: tạo gian "Cửa hàng" ngay (shop chưa nối sàn cần gian để tạo sản phẩm)
//   PUT  /settings/bank       chủ shop cài / gỡ tài khoản nhận chuyển khoản (để màn bán vẽ mã QR)
//   GET  /products            ?q=&offset=  lưới: mỗi MẪU hàng một thẻ, KHÔNG có giá vốn, mỗi lượt một trang nhỏ
//   GET  /products/variants   ?key=        các phân loại của một mẫu (gọi khi bấm thẻ)
//   GET  /products/lookup     ?code=       quét mã vạch / gõ đúng mã SKU → các phân loại khớp CHÍNH XÁC
//   POST /sales               lập hóa đơn (chống trùng bằng clientSaleId)
//   GET  /sales               ?cursor=&code=  lịch sử — người bán chỉ thấy hóa đơn của mình
//   GET  /sales/summary       tổng kết hôm nay (giờ Việt Nam)
//   GET  /sales/:id           một hóa đơn kèm dòng hàng (để in lại)
//   POST /sales/:id/cancel    { reason } — chủ shop: bất kỳ lúc nào; người bán: hóa đơn của mình, trong ngày
//
// Mount: requireAuth + requirePermission("warehouse.pos"). CỐ Ý không có requireChannel (shop chưa nối sàn
// vẫn bán tại quầy được) và không lọc theo phạm vi gian của nhân viên: lá quyền chính là cổng vào gian quầy.
// Route chỉ đọc đầu vào rồi gọi service — nghiệp vụ nằm ở services/pos-sale.ts để app mobile dùng lại.
// ============================================================

import { Router, type NextFunction, type Response } from "express";
import { Role } from "@prisma/client";
import { prisma } from "../lib/prisma";
import type { AuthRequest } from "../middleware/auth";
import { businessDayStart } from "../lib/date-range";
import { parseCancelReason, parsePosSale } from "../lib/pos-totals";
import { parsePosBank } from "../lib/pos-settings";
import { ensurePosChannel, findPosChannel } from "../services/pos-channel";
import {
  getPosBank,
  hasPosProducts,
  listPosGroups,
  listPosVariants,
  lookupPosCode,
  parsePosOffset,
  savePosBank,
} from "../services/pos-catalog";
import {
  PosError,
  cancelPosSale,
  createPosSale,
  decodePosCursor,
  getPosSale,
  listPosSales,
  summarizePosSales,
  type PosActor,
} from "../services/pos-sale";

const router = Router();

const CODE_MAX = 80;
const DAY_MS = 24 * 60 * 60 * 1000;

function actorOf(req: AuthRequest): PosActor {
  return { userId: req.userId!, ownerId: req.ownerId!, isOwner: req.userRole === Role.ADMIN };
}

function fail(res: Response, next: NextFunction, err: unknown): void {
  if (err instanceof PosError) {
    res.status(err.statusCode).json({ error: err.message, code: err.code, ...err.payload });
    return;
  }
  next(err);
}

const OWNER_ONLY = { error: "Chỉ chủ shop làm được việc này.", code: "OWNER_ONLY" } as const;

router.get("/context", async (req: AuthRequest, res, next) => {
  try {
    const ownerId = req.ownerId!;
    const [channel, me, hasProducts, bank, anyChannel] = await Promise.all([
      findPosChannel(ownerId),
      prisma.user.findUnique({ where: { id: req.userId! }, select: { fullName: true } }),
      hasPosProducts(ownerId),
      getPosBank(ownerId),
      prisma.channel.findFirst({ where: { userId: ownerId }, select: { id: true } }),
    ]);
    res.json({
      channel,
      cashierName: me?.fullName ?? null,
      isOwner: req.userRole === Role.ADMIN,
      hasProducts,
      // Shop chưa có gian nào (kể cả gian quầy) thì Tổng kho còn khóa — màn bán mời chủ shop bấm Bật trước.
      hasAnyChannel: anyChannel !== null,
      // Thu ngân cũng nhận: màn bán cần số tài khoản để vẽ mã QR cho khách quét.
      bank,
    });
  } catch (err) {
    next(err);
  }
});

// Chủ shop bật quầy. Shop đã nối sàn không cần gọi (gian "Cửa hàng" tự sinh ở hóa đơn đầu tiên); shop CHƯA có
// gian nào thì cần gian này trước để các đường Tổng kho (đang gác "có gian") cho tạo sản phẩm đầu tiên.
router.post("/enable", async (req: AuthRequest, res, next) => {
  try {
    if (req.userRole !== Role.ADMIN) {
      res.status(403).json(OWNER_ONLY);
      return;
    }
    res.json({ channel: await ensurePosChannel(req.ownerId!) });
  } catch (err) {
    next(err);
  }
});

router.put("/settings/bank", async (req: AuthRequest, res, next) => {
  try {
    if (req.userRole !== Role.ADMIN) {
      res.status(403).json(OWNER_ONLY);
      return;
    }
    const parsed = parsePosBank(req.body);
    if (!parsed.ok) {
      res.status(400).json({ error: parsed.error, code: "INVALID_INPUT" });
      return;
    }
    res.json({ bank: await savePosBank(req.ownerId!, req.userId!, parsed.value) });
  } catch (err) {
    next(err);
  }
});

router.get("/products", async (req: AuthRequest, res, next) => {
  try {
    res.json(await listPosGroups(req.ownerId!, { q: req.query.q, offset: parsePosOffset(req.query.offset) }));
  } catch (err) {
    next(err);
  }
});

// Đặt TRƯỚC mọi đường /products/:… về sau.
router.get("/products/variants", async (req: AuthRequest, res, next) => {
  try {
    const key = typeof req.query.key === "string" ? req.query.key.slice(0, 600) : "";
    if (!key) {
      res.status(400).json({ error: "Thiếu mẫu hàng cần xem phân loại.", code: "INVALID_INPUT" });
      return;
    }
    res.json(await listPosVariants(req.ownerId!, key));
  } catch (err) {
    next(err);
  }
});

router.get("/products/lookup", async (req: AuthRequest, res, next) => {
  try {
    const code = typeof req.query.code === "string" ? req.query.code.trim().slice(0, CODE_MAX) : "";
    if (!code) {
      res.status(400).json({ error: "Thiếu mã cần tra.", code: "INVALID_INPUT" });
      return;
    }
    res.json(await lookupPosCode(req.ownerId!, code));
  } catch (err) {
    next(err);
  }
});

router.post("/sales", async (req: AuthRequest, res, next) => {
  try {
    const parsed = parsePosSale(req.body);
    if (!parsed.ok) {
      res.status(400).json({ error: parsed.error, code: "INVALID_INPUT" });
      return;
    }
    const { sale, replayed } = await createPosSale(actorOf(req), parsed.value);
    res.status(replayed ? 200 : 201).json({ sale, replayed });
  } catch (err) {
    fail(res, next, err);
  }
});

router.get("/sales", async (req: AuthRequest, res, next) => {
  try {
    const code = typeof req.query.code === "string" ? req.query.code.trim().slice(0, 40) : "";
    const result = await listPosSales(actorOf(req), {
      cursor: decodePosCursor(req.query.cursor),
      code: code || null,
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// Đặt TRƯỚC /sales/:id.
router.get("/sales/summary", async (req: AuthRequest, res, next) => {
  try {
    const from = businessDayStart(new Date());
    const summary = await summarizePosSales(actorOf(req), from, new Date(from.getTime() + DAY_MS));
    res.json({ from, ...summary });
  } catch (err) {
    next(err);
  }
});

router.get("/sales/:id", async (req: AuthRequest, res, next) => {
  try {
    const sale = await getPosSale(actorOf(req), String(req.params.id));
    if (!sale) {
      res.status(404).json({ error: "Không tìm thấy hóa đơn.", code: "NOT_FOUND" });
      return;
    }
    res.json({ sale });
  } catch (err) {
    next(err);
  }
});

router.post("/sales/:id/cancel", async (req: AuthRequest, res, next) => {
  try {
    const reason = parseCancelReason((req.body ?? {}).reason);
    if (!reason.ok) {
      res.status(400).json({ error: reason.error, code: "INVALID_INPUT" });
      return;
    }
    const result = await cancelPosSale(actorOf(req), String(req.params.id), reason.value);
    res.json(result);
  } catch (err) {
    fail(res, next, err);
  }
});

export default router;
