// ============================================================
// BÁN TẠI QUẦY — /api/pos (03/12/2026, docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 18 + 19)
//
//   GET  /context             gian "Cửa hàng" (nếu đã có), tên người bán, việc người này được làm (`can`), shop đã có hàng chưa, tài khoản nhận chuyển khoản
//   POST /enable              chủ shop bật quầy: tạo gian "Cửa hàng" ngay (shop chưa nối sàn cần gian để tạo sản phẩm)
//   PUT  /settings/bank       chủ shop cài / gỡ tài khoản nhận chuyển khoản (để màn bán vẽ mã QR)
//   PUT  /settings/store      chủ shop nhập đầu phiếu thanh toán: tên cửa hàng, địa chỉ, số điện thoại
//   GET  /products            ?q=&offset=  lưới: mỗi MẪU hàng một thẻ, KHÔNG có giá vốn, mỗi lượt một trang nhỏ
//   GET  /products/variants   ?key=        các phân loại của một mẫu (gọi khi bấm thẻ)
//   GET  /products/lookup     ?code=       quét mã vạch / gõ đúng mã SKU → các phân loại khớp CHÍNH XÁC
//   POST /sales               lập hóa đơn (chống trùng bằng clientSaleId)
//   GET  /sales               ?cursor=&code=&day=today  lịch sử — người bán chỉ thấy hóa đơn của mình
//   GET  /sales/summary       tổng kết hôm nay (giờ Việt Nam)
//   GET  /sales/:id           một hóa đơn kèm dòng hàng (để in lại)
//   GET  /sales/:id/copy      các món còn bán của hóa đơn + giá, tồn hiện tại — nạp lại giỏ ("Sao chép thành hóa đơn mới")
//   POST /sales/:id/cancel    { reason } — chủ shop: bất kỳ lúc nào; người bán: hóa đơn của mình, trong ngày
//   POST /sales/:id/returns   khách trả hàng theo hóa đơn gốc (lát 3) — cùng luật quyền với hủy; chống trùng bằng clientRef
//   …    /shifts/*            ca bán hàng: mở ca, kết ca + đếm két (lát 3) — routes/pos-shifts.ts
//   GET  /customers           ?q=   ô chọn khách của màn bán (lát 2)
//   POST /customers           { name, phone? }   thêm nhanh một khách ngay tại quầy
//   GET  /customers/:id       một khách + số dư nợ hiện tại
//   POST /customers/:id/collect   thu nợ ngay tại quầy — cùng service với màn Công nợ (một đường thu, R17)
//
// Mount: requireAuth + requirePermission("warehouse.pos"). CỐ Ý không có requireChannel (shop chưa nối sàn
// vẫn bán tại quầy được) và không lọc theo phạm vi gian của nhân viên: lá quyền chính là cổng vào gian quầy.
// Route chỉ đọc đầu vào rồi gọi service — nghiệp vụ nằm ở services/pos-sale.ts để app mobile dùng lại.
// ============================================================

import { Router } from "express";
import { Role } from "@prisma/client";
import { prisma } from "../lib/prisma";
import type { AuthRequest } from "../middleware/auth";
import { businessDayStart } from "../lib/date-range";
import { posCanOf } from "../lib/pos-access";
import { parseCancelReason, parsePosSale } from "../lib/pos-totals";
import { parsePosReturn } from "../lib/pos-return";
import { parsePosBank, parsePosStore } from "../lib/pos-settings";
import { parseCollectInput, parseCustomerInput } from "../lib/customer-debt-input";
import { ensurePosChannel, findPosChannel } from "../services/pos-channel";
import { respondPlanLimit } from "../services/plan-enforcement";
import {
  getPosBank,
  getPosStore,
  hasPosProducts,
  listPosGroups,
  listPosVariants,
  lookupPosCode,
  parsePosOffset,
  savePosBank,
  savePosStore,
} from "../services/pos-catalog";
import { collectDebt, createCustomer, getCustomer, searchCustomers } from "../services/customer-debt";
import { createPosReturn, listSaleReturns, returnDeniedReason, summarizePosReturns } from "../services/pos-return";
import { posActorOf as actorOf, posFail as fail } from "./pos-helpers";
import shiftsRouter from "./pos-shifts";
import {
  cancelDeniedReason,
  cancelPosSale,
  createPosSale,
  decodePosCursor,
  getPosSale,
  getPosSaleCopy,
  listPosSales,
  summarizePosSales,
} from "../services/pos-sale";

const router = Router();

const CODE_MAX = 80;
const DAY_MS = 24 * 60 * 60 * 1000;

router.use("/shifts", shiftsRouter);

const OWNER_ONLY = { error: "Chỉ chủ shop làm được việc này.", code: "OWNER_ONLY" } as const;

router.get("/context", async (req: AuthRequest, res, next) => {
  try {
    const ownerId = req.ownerId!;
    const [channel, me, hasProducts, bank, anyChannel, store] = await Promise.all([
      findPosChannel(ownerId),
      prisma.user.findUnique({ where: { id: req.userId! }, select: { fullName: true } }),
      hasPosProducts(ownerId),
      getPosBank(ownerId),
      prisma.channel.findFirst({ where: { userId: ownerId }, select: { id: true } }),
      getPosStore(ownerId),
    ]);
    res.json({
      channel,
      cashierName: me?.fullName ?? null,
      isOwner: req.userRole === Role.ADMIN,
      // Việc người này được làm ở quầy — màn hình vẽ nút theo khối này, không tự suy từ vai (lib/pos-access.ts).
      can: posCanOf({ isOwner: req.userRole === Role.ADMIN }),
      hasProducts,
      // Shop chưa có gian nào (kể cả gian quầy) thì Tổng kho còn khóa — màn bán mời chủ shop bấm Bật trước.
      hasAnyChannel: anyChannel !== null,
      // Thu ngân cũng nhận: màn bán cần số tài khoản để vẽ mã QR cho khách quét.
      bank,
      // Đầu phiếu thanh toán (tên cửa hàng, địa chỉ, số điện thoại) — thu ngân cần để in.
      store,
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
    // Tài khoản Hubsell Packing không mở gian quầy (services/pos-channel.ts) → 409 có mã PLAN_LIMIT_CHANNELS + câu báo rõ,
    // không phải "Lỗi máy chủ nội bộ".
    if (respondPlanLimit(res, err)) return;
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

router.put("/settings/store", async (req: AuthRequest, res, next) => {
  try {
    if (req.userRole !== Role.ADMIN) {
      res.status(403).json(OWNER_ONLY);
      return;
    }
    const parsed = parsePosStore(req.body);
    if (!parsed.ok) {
      res.status(400).json({ error: parsed.error, code: "INVALID_INPUT" });
      return;
    }
    res.json({ store: await savePosStore(req.ownerId!, req.userId!, parsed.value) });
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
    const from = req.query.day === "today" ? businessDayStart(new Date()) : null;
    const result = await listPosSales(actorOf(req), {
      cursor: decodePosCursor(req.query.cursor),
      code: code || null,
      from,
      to: from ? new Date(from.getTime() + DAY_MS) : null,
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
    const to = new Date(from.getTime() + DAY_MS);
    const actor = actorOf(req);
    const [summary, returns] = await Promise.all([summarizePosSales(actor, from, to), summarizePosReturns(actor, from, to)]);
    res.json({ from, ...summary, returns });
  } catch (err) {
    next(err);
  }
});

router.get("/sales/:id", async (req: AuthRequest, res, next) => {
  try {
    const actor = actorOf(req);
    const sale = await getPosSale(actor, String(req.params.id));
    if (!sale) {
      res.status(404).json({ error: "Không tìm thấy hóa đơn.", code: "NOT_FOUND" });
      return;
    }
    // Luật "ai được hủy / nhận trả hàng" chỉ nằm ở máy chủ — màn lịch sử đọc hai câu này để ẩn nút và nói lý do.
    res.json({
      sale,
      returns: await listSaleReturns(actor, sale.orderId),
      cancelDenied: sale.cancelledAt ? null : cancelDeniedReason(actor, sale),
      returnDenied: sale.cancelledAt ? null : returnDeniedReason(actor, sale),
    });
  } catch (err) {
    next(err);
  }
});

router.get("/sales/:id/copy", async (req: AuthRequest, res, next) => {
  try {
    const copy = await getPosSaleCopy(actorOf(req), String(req.params.id));
    if (!copy) {
      res.status(404).json({ error: "Không tìm thấy hóa đơn.", code: "NOT_FOUND" });
      return;
    }
    res.json(copy);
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

router.post("/sales/:id/returns", async (req: AuthRequest, res, next) => {
  try {
    const parsed = parsePosReturn(req.body);
    if (!parsed.ok) {
      res.status(400).json({ error: parsed.error, code: "INVALID_INPUT" });
      return;
    }
    const result = await createPosReturn(actorOf(req), String(req.params.id), parsed.value);
    res.status(result.replayed ? 200 : 201).json({
      ...result,
      returns: await listSaleReturns(actorOf(req), result.sale.orderId),
    });
  } catch (err) {
    fail(res, next, err);
  }
});

// ------------------------------------------------------------
// KHÁCH HÀNG + THU NỢ TẠI QUẦY (lát 2). Thu ngân tìm được khách và thấy số nợ của khách (cần để bán nợ, thu nợ)
// nhưng KHÔNG có danh sách công nợ cả shop, nợ đầu kỳ, điều chỉnh — các việc đó ở /api/debts (lá finance.debts).
// ------------------------------------------------------------

function debtActor(req: AuthRequest) {
  return { userId: req.userId!, ownerId: req.ownerId!, isOwner: req.userRole === Role.ADMIN };
}

router.get("/customers", async (req: AuthRequest, res, next) => {
  try {
    res.json({ customers: await searchCustomers(req.ownerId!, req.query.q) });
  } catch (err) {
    next(err);
  }
});

router.post("/customers", async (req: AuthRequest, res, next) => {
  try {
    const parsed = parseCustomerInput(req.body);
    if (!parsed.ok) {
      res.status(400).json({ error: parsed.error, code: "INVALID_INPUT" });
      return;
    }
    res.status(201).json({ customer: await createCustomer(debtActor(req), parsed.value) });
  } catch (err) {
    fail(res, next, err);
  }
});

router.get("/customers/:id", async (req: AuthRequest, res, next) => {
  try {
    const customer = await getCustomer(req.ownerId!, String(req.params.id));
    if (!customer) {
      res.status(404).json({ error: "Không tìm thấy khách hàng.", code: "NOT_FOUND" });
      return;
    }
    res.json({ customer });
  } catch (err) {
    next(err);
  }
});

router.post("/customers/:id/collect", async (req: AuthRequest, res, next) => {
  try {
    const parsed = parseCollectInput(req.body);
    if (!parsed.ok) {
      res.status(400).json({ error: parsed.error, code: "INVALID_INPUT" });
      return;
    }
    res.status(201).json(await collectDebt(debtActor(req), String(req.params.id), parsed.value));
  } catch (err) {
    fail(res, next, err);
  }
});

export default router;
