import { Router } from "express";
import { InventoryLogType, Prisma, Role, StockPushStatus } from "@prisma/client";
import { prisma } from "../lib/prisma";
import type { AuthRequest } from "../middleware/auth";
import { syncShopeeStockForProducts } from "../integrations/shopee/inventory-sync";
import {
  availableToPush,
  channelPushValue,
  countPendingJobs,
  enqueueStockPushForChannel,
  enqueueStockPushForOwner,
  finishStockPush,
  getSafetyStockDefault,
  PUSHABLE_CHANNELS,
  stageStockPush,
  type StockPushTicket,
} from "../integrations/inventory-push";
import { tiktokNeedsReauthForStockPush } from "../integrations/tiktok/scopes";
import { refreshLinkedChannelStock } from "../marketplace/stock-refresh";
import { reconcileChannelStock } from "../workers/stock-reconcile";
import { scanOpsAlerts } from "../services/ops-alerts";
import { shortReasonFromMessage } from "../services/sync-alert-text";
import { findInsufficient, normalizeBulkItems } from "../lib/inventory-bulk";
import { LOSS_GROUPS, resolveStockReason, type LossGroupKey } from "../lib/stock-reason";
import { countChannelProductsByChannel } from "../lib/relation-count";
import {
  newVoucherId,
  parsePurchasePrice,
  parseVoucherPayment,
  payableFields,
  stockVoucherCode,
  sumVoucherCost,
  VOUCHER_KIND_OPENING_DEBT,
  VOUCHER_KIND_STOCK,
  type StockVoucherLine,
} from "../lib/stock-voucher";
import { resolveSupplier, supplierRouter } from "./inventory-suppliers";
import { canSeeFinancials } from "../middleware/auth";
import {
  applyStockDelta,
  DEFAULT_STOCK_MODEL,
  getStockSettings,
  resolveStockSettings,
  lockStockCompartments,
  setLevelAbsolute,
  setOnHandAbsolute,
  setStockAbsolute,
} from "../services/stock-ledger";

/** Đọc `locationId` tuỳ chọn từ body: chuỗi không rỗng hoặc undefined; kiểu khác → null (lỗi). */
function readLocationId(v: unknown): string | undefined | null {
  if (v === undefined || v === null || v === "") return undefined;
  return typeof v === "string" ? v : null;
}

const router = Router();

// Nhà cung cấp + báo cáo nhập hàng + sửa nhà cung cấp / giá nhập trên phiếu (05/11/2026, mục 5).
router.use(supplierRouter);

// POST /api/inventory/adjust — Điều chỉnh xuất/nhập kho thủ công.
// Dùng DATABASE TRANSACTION: cập nhật tồn kho + ghi InventoryLog phải cùng
// thành công hoặc cùng thất bại, để số liệu không bao giờ lệch nhau.
router.post("/adjust", async (req: AuthRequest, res, next) => {
  try {
    const { productId, type, quantity, reason } = req.body ?? {};
    const locationId = readLocationId(req.body?.locationId);
    if (locationId === null) {
      res.status(400).json({ error: "Vị trí không hợp lệ" });
      return;
    }

    if (typeof productId !== "string" || productId.length === 0) {
      res.status(400).json({ error: "Thiếu mã sản phẩm" });
      return;
    }
    if (type !== "IMPORT" && type !== "EXPORT") {
      res.status(400).json({ error: "Loại điều chỉnh phải là IMPORT (nhập) hoặc EXPORT (xuất)" });
      return;
    }
    const qty = Number(quantity);
    if (!Number.isInteger(qty) || qty <= 0) {
      res.status(400).json({ error: "Số lượng phải là số nguyên dương" });
      return;
    }
    if (reason !== undefined && reason !== null && typeof reason !== "string") {
      res.status(400).json({ error: "Lý do không hợp lệ" });
      return;
    }
    // LÝ DO THEO DANH SÁCH (kho chuẩn quốc tế lát 4, 20/11/2026) — tùy chọn; `reason` là ghi chú tự do.
    const why = resolveStockReason(
      type,
      req.body?.reasonCode,
      reason,
      type === "IMPORT" ? "Nhập kho thủ công" : "Xuất kho thủ công"
    );
    if (!why.ok) {
      res.status(400).json({ error: "Lý do không thuộc danh sách" });
      return;
    }

    // Phiếu "tồn chờ đẩy" lập TRONG giao dịch dưới đây, chốt sau commit (giai đoạn 2 bước 4).
    let stockTicket: StockPushTicket | null = null;
    const result = await prisma.$transaction(async (tx) => {
      // Khoá dòng sản phẩm để tránh 2 người điều chỉnh cùng lúc gây sai số
      const rows = await tx.$queryRaw<
        { id: string; quantityInStock: number }[]
      >`SELECT "id", "quantityInStock" FROM "Product" WHERE "id" = ${productId} AND "userId" = ${req.ownerId!} FOR UPDATE`;

      const product = rows[0];
      if (!product) {
        throw Object.assign(new Error("Không tìm thấy sản phẩm"), { statusCode: 404 });
      }

      const delta = type === "IMPORT" ? qty : -qty;
      if (product.quantityInStock + delta < 0) {
        throw Object.assign(
          new Error(
            `Không đủ hàng để xuất: tồn kho hiện tại ${product.quantityInStock}, muốn xuất ${qty}`
          ),
          { statusCode: 400 }
        );
      }

      const written = await applyStockDelta(tx, {
        productId,
        delta,
        type: type === "IMPORT" ? InventoryLogType.IMPORT : InventoryLogType.EXPORT,
        reason: why.text,
        kind: why.kind,
        actorId: req.userId ?? null,
        locationId,
      });
      const updated = await tx.product.findUniqueOrThrow({ where: { id: productId } });
      const log = await tx.inventoryLog.findUniqueOrThrow({ where: { id: written.logs[0]!.id } });
      // Kho vừa biến động tay → dòng chờ đẩy tồn khả dụng mới lên các sàn đã liên kết.
      stockTicket = await stageStockPush(tx, [productId], {
        source: type === "IMPORT" ? "nhập kho thủ công" : "xuất kho thủ công",
      });
      return { product: updated, log };
    });

    // Chốt phiếu đẩy tồn sau commit (best-effort — không chặn response).
    await finishStockPush(stockTicket);

    res.json(result);
  } catch (err) {
    // Lỗi nghiệp vụ có statusCode riêng (404 / 400)
    const e = err as Error & { statusCode?: number };
    if (e.statusCode) {
      res.status(e.statusCode).json({ error: e.message });
      return;
    }
    next(err);
  }
});

// POST /api/inventory/set — SỬA TỒN TRỰC TIẾP trên bảng (anh Trung 05/09: gõ số
// mới ngay ô Tồn kho thay vì mở hộp Nhập/Xuất). Body: { productId, quantity }.
// Server tự tính chênh lệch so với tồn HIỆN TẠI (khoá dòng) → ghi log IMPORT/
// EXPORT như thao tác tay, rồi đẩy Có thể bán mới lên các gian đã nối.
router.post("/set", async (req: AuthRequest, res, next) => {
  try {
    const { productId, quantity, reason } = req.body ?? {};
    if (typeof productId !== "string" || productId.length === 0) {
      res.status(400).json({ error: "Thiếu mã sản phẩm" });
      return;
    }
    const target = Number(quantity);
    if (!Number.isInteger(target) || target < 0) {
      res.status(400).json({ error: "Tồn kho phải là số nguyên không âm" });
      return;
    }
    if (reason !== undefined && typeof reason !== "string") {
      res.status(400).json({ error: "Lý do không hợp lệ" });
      return;
    }

    // Kho chuẩn quốc tế (lát 3): shop ON_HAND gõ số hàng TRONG KHO (gồm cả hàng đang giữ cho đơn),
    // shop LEGACY gõ sổ tồn bán như trước.
    const { stockModel } = await getStockSettings(prisma, req.ownerId!);
    const force = req.body?.force === true;

    // Phiếu "tồn chờ đẩy" lập TRONG giao dịch dưới đây, chốt sau commit (giai đoạn 2 bước 4).
    let stockTicket: StockPushTicket | null = null;
    const result = await prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<
        { id: string; quantityInStock: number }[]
      >`SELECT "id", "quantityInStock" FROM "Product" WHERE "id" = ${productId} AND "userId" = ${req.ownerId!} FOR UPDATE`;
      const product = rows[0];
      if (!product) {
        throw Object.assign(new Error("Không tìm thấy sản phẩm"), { statusCode: 404 });
      }

      if (stockModel === "ON_HAND") {
        const c = await lockStockCompartments(tx, productId);
        if (target === c.onHand) return { product, log: null, delta: 0, stockModel };
        const heldInside = c.committed + c.unsellable;
        // Cảnh báo, không khóa cứng: số gõ thấp hơn phần đang giữ cho đơn = kho thiếu hàng cho đơn
        // đã chốt. Trả 409 kèm số để giao diện hỏi lại; gửi lại kèm force thì ghi.
        if (target < heldInside && !force) {
          throw Object.assign(
            new Error(
              `Đang giữ ${c.committed} cho đơn đã chốt${c.unsellable ? ` và ${c.unsellable} ở ô không bán` : ""}, ` +
                `mà kho chỉ còn ${target} → thiếu ${heldInside - target}`
            ),
            { statusCode: 409, payload: { code: "BELOW_HELD", onHand: target, committed: c.committed, unsellable: c.unsellable, short: heldInside - target } }
          );
        }
        const written = await setOnHandAbsolute(tx, {
          productId,
          onHand: target,
          type: InventoryLogType.ADJUST,
          reason: reason?.trim() || `Sửa tồn kho trên bảng: trong kho ${c.onHand} → ${target}`,
          actorId: req.userId ?? null,
        });
        const updated = await tx.product.findUniqueOrThrow({ where: { id: productId } });
        const log = written.logs[0]
          ? await tx.inventoryLog.findUniqueOrThrow({ where: { id: written.logs[0].id } })
          : null;
        stockTicket = await stageStockPush(tx, [productId], { source: "sửa tồn trực tiếp trên bảng" });
        return { product: updated, log, delta: written.delta, stockModel, onHand: target, previousOnHand: c.onHand };
      }

      const delta = target - product.quantityInStock;
      if (delta === 0) return { product, log: null, delta };

      // ADJUST (24/09): sửa số trực tiếp là ĐIỀU CHỈNH sổ, không phải nhập/xuất
      // hàng thật — nhật ký kho phân biệt được để khách tin số. Shop dùng vị trí:
      // tăng thì vào gốc, giảm thì trừ theo ưu tiên (muốn chọn vị trí → sửa trong "Đang ở").
      const written = await setStockAbsolute(tx, {
        productId,
        quantity: target,
        type: InventoryLogType.ADJUST,
        kind: "SET",
        reason:
          reason?.trim() ||
          `Sửa tồn trực tiếp trên bảng: ${product.quantityInStock} → ${target}`,
        actorId: req.userId ?? null,
      });
      const updated = await tx.product.findUniqueOrThrow({ where: { id: productId } });
      const log = written.logs[0]
        ? await tx.inventoryLog.findUniqueOrThrow({ where: { id: written.logs[0].id } })
        : null;
      stockTicket = await stageStockPush(tx, [productId], { source: "sửa tồn trực tiếp trên bảng" });
      return { product: updated, log, delta };
    });

    await finishStockPush(stockTicket);
    res.json(result);
  } catch (err) {
    const e = err as Error & { statusCode?: number; payload?: Record<string, unknown> };
    if (e.statusCode) {
      res.status(e.statusCode).json({ error: e.message, ...(e.payload ?? {}) });
      return;
    }
    next(err);
  }
});

// GET /api/inventory/stock-model — hai cài đặt kho của shop (kho chuẩn quốc tế lát 2 + 3) cho các
// màn không tải danh sách sản phẩm (đơn hàng, đơn hoàn). Nhân viên cũng đọc được: đây là cách
// hiển thị, không phải dữ liệu nhạy cảm.
router.get("/stock-model", async (req: AuthRequest, res, next) => {
  try {
    res.json(await getStockSettings(prisma, req.ownerId!));
  } catch (err) {
    next(err);
  }
});

// GET /api/inventory/logs?productId=... — Lịch sử xuất nhập kho của một sản phẩm
// POST /api/inventory/adjust-bulk — PHIẾU NHẬP / XUẤT NHIỀU MÃ (24/09/2026).
// Body: { type: "IMPORT" | "EXPORT", items: [{ productId, quantity }], reason? }.
// Cộng thêm / trừ bớt (KHÔNG đè tổng như Excel), tối đa 200 mã, MỘT transaction:
// khoá đủ các dòng sản phẩm, xuất thiếu hàng thì báo đích danh mã và không ghi
// gì cả. Mỗi mã một dòng nhật ký cùng lý do, ghi ai làm.
router.post("/adjust-bulk", async (req: AuthRequest, res, next) => {
  try {
    const { type, items, reason } = req.body ?? {};
    const locationId = readLocationId(req.body?.locationId);
    if (locationId === null) {
      res.status(400).json({ error: "Vị trí không hợp lệ" });
      return;
    }
    if (type !== "IMPORT" && type !== "EXPORT") {
      res.status(400).json({ error: "Loại phiếu phải là IMPORT (nhập) hoặc EXPORT (xuất)" });
      return;
    }
    if (reason !== undefined && reason !== null && typeof reason !== "string") {
      res.status(400).json({ error: "Lý do không hợp lệ" });
      return;
    }
    const parsed = normalizeBulkItems(items);
    if (!parsed.ok) {
      res.status(400).json({ error: parsed.error });
      return;
    }
    const isImport = type === "IMPORT";
    // Lý do theo danh sách (lát 4) — một lý do cho cả phiếu; ghi chú tự do đi kèm.
    const why = resolveStockReason(
      type,
      req.body?.reasonCode,
      typeof reason === "string" ? reason : null,
      isImport ? "Nhập kho theo phiếu nhiều mã" : "Xuất kho theo phiếu nhiều mã"
    );
    if (!why.ok) {
      res.status(400).json({ error: "Lý do không thuộc danh sách" });
      return;
    }
    const note = why.text;
    const ids = parsed.items.map((it) => it.productId);

    // NHÀ CUNG CẤP + GIÁ NHẬP (05/11/2026, mục 5) — chỉ phiếu NHẬP, đều tùy chọn. Giá nhập là số tài
    // chính: người không thấy tài chính gửi lên cũng bỏ qua. Mã quét trùng đã gộp → lấy giá gõ sau cùng.
    const seesCost = canSeeFinancials(req);
    const priceById = new Map<string, number>();
    if (isImport && seesCost && Array.isArray(items)) {
      for (const raw of items as { productId?: unknown; purchasePrice?: unknown }[]) {
        const pid = typeof raw?.productId === "string" ? raw.productId.trim() : "";
        const empty = raw?.purchasePrice === undefined || raw?.purchasePrice === null || raw?.purchasePrice === "";
        if (!pid || empty) continue;
        const price = parsePurchasePrice(raw.purchasePrice);
        if (price === null) {
          res.status(400).json({ error: "Giá nhập phải là số từ 0 trở lên" });
          return;
        }
        priceById.set(pid, price);
      }
    }
    let supplier: { id: string; name: string } | null = null;
    if (isImport) {
      const r = await resolveSupplier(req.ownerId!, req.body ?? {});
      if (!r.ok) {
        res.status(400).json({ error: r.error });
        return;
      }
      supplier = r.supplier;
    }

    // PHIẾU KHO (05/11/2026): số phiếu + ảnh chụp dòng, ghi cùng giao dịch với sổ kho —
    // sổ ghi được thì phiếu có, phiếu có thì sổ đã ghi. In ngay sau khi lưu / in lại ở tab Phiếu kho.
    const voucherId = newVoucherId();
    const voucherAt = new Date();
    const voucherCode = stockVoucherCode(type, voucherId, voucherAt);
    const locationName = locationId
      ? (await prisma.stockLocation.findFirst({ where: { id: locationId, userId: req.ownerId! }, select: { name: true } }))?.name ?? null
      : null;

    // Phiếu "tồn chờ đẩy" lập TRONG giao dịch dưới đây, chốt sau commit (giai đoạn 2 bước 4).
    let stockTicket: StockPushTicket | null = null;
    const result = await prisma.$transaction(async (tx) => {
      // Khoá theo thứ tự id để hai phiếu chạy song song không deadlock nhau.
      const rows = await tx.$queryRaw<
        { id: string; skuCode: string; quantityInStock: number; productName: string; variantName: string | null; costPrice: Prisma.Decimal | null }[]
      >`SELECT "id", "skuCode", "quantityInStock", "productName", "variantName", "costPrice" FROM "Product" WHERE "userId" = ${req.ownerId!} AND "id" IN (${Prisma.join(ids)}) ORDER BY "id" FOR UPDATE`;
      const byId = new Map(rows.map((r) => [r.id, r]));
      const missing = ids.filter((id) => !byId.has(id));
      if (missing.length) {
        throw Object.assign(
          new Error(`Có ${missing.length} mã không còn trong kho — tải lại trang rồi lập phiếu lại`),
          { statusCode: 404 }
        );
      }
      if (!isImport) {
        const short = findInsufficient(parsed.items, byId);
        if (short.length) {
          const lines = short
            .slice(0, 5)
            .map((x) => `${x.skuCode} (tồn ${x.quantityInStock}, muốn xuất ${x.wanted})`)
            .join(", ");
          throw Object.assign(
            new Error(
              `Không đủ hàng để xuất: ${lines}${short.length > 5 ? ` và ${short.length - 5} mã khác` : ""}`
            ),
            { statusCode: 400 }
          );
        }
      }
      const updated: { productId: string; skuCode: string; quantityInStock: number }[] = [];
      const voucherLines: StockVoucherLine[] = [];
      for (const it of parsed.items) {
        const delta = isImport ? it.quantity : -it.quantity;
        const p = await applyStockDelta(tx, {
          productId: it.productId,
          delta,
          type: isImport ? InventoryLogType.IMPORT : InventoryLogType.EXPORT,
          reason: note,
          kind: why.kind,
          actorId: req.userId ?? null,
          locationId,
          voucherId,
        });
        const row = byId.get(it.productId)!;
        updated.push({ productId: p.productId, skuCode: row.skuCode, quantityInStock: p.quantityInStock });
        voucherLines.push({
          productId: p.productId,
          skuCode: row.skuCode,
          productName: row.productName,
          variantName: row.variantName,
          quantity: it.quantity,
          unitCost: Number(row.costPrice ?? 0),
          balanceAfter: p.quantityInStock,
          ...(isImport ? { purchasePrice: priceById.get(it.productId) ?? null } : {}),
        });
      }
      const totalCost = sumVoucherCost(voucherLines);
      // CÔNG NỢ NCC (08/11/2026, mục 8 — bản hẹp): chỉ phiếu NHẬP có nhà cung cấp, người thấy tài chính
      // chọn ở ô "Thanh toán" (trả đủ / chưa trả / một phần). Không gửi → không theo dõi (null).
      let paid: number | null = null;
      if (isImport && supplier && seesCost) {
        const pay = parseVoucherPayment(req.body?.payment, totalCost);
        if (!pay.ok) throw Object.assign(new Error(pay.error), { statusCode: 400 });
        paid = pay.paid;
      }
      const payable = payableFields(totalCost, paid);
      await tx.stockVoucher.create({
        data: {
          id: voucherId,
          ownerId: req.ownerId!,
          code: voucherCode,
          type: isImport ? InventoryLogType.IMPORT : InventoryLogType.EXPORT,
          reason: note,
          locationId,
          locationName,
          lineCount: voucherLines.length,
          totalQuantity: voucherLines.reduce((a, l) => a + l.quantity, 0),
          totalCost: new Prisma.Decimal(totalCost),
          lines: voucherLines as unknown as Prisma.InputJsonValue,
          createdById: req.userId ?? null,
          createdAt: voucherAt,
          supplierId: supplier?.id ?? null,
          supplierName: supplier?.name ?? null,
          paidAmount: payable.paidAmount != null ? new Prisma.Decimal(payable.paidAmount) : null,
          debtAmount: payable.debtAmount != null ? new Prisma.Decimal(payable.debtAmount) : null,
        },
      });
      // Trả ngay lúc lập cũng là một lần trả — để lịch sử trả tiền của phiếu đủ dòng.
      if (payable.paidAmount != null && payable.paidAmount > 0) {
        await tx.supplierPayment.create({
          data: {
            ownerId: req.ownerId!,
            voucherId,
            supplierId: supplier?.id ?? null,
            amount: new Prisma.Decimal(payable.paidAmount),
            paidAt: voucherAt,
            note: payable.debtAmount === 0 ? "Trả đủ khi nhập hàng" : "Trả một phần khi nhập hàng",
            createdById: req.userId ?? null,
          },
        });
      }
      // Dòng nhập hàng cho báo cáo (mọi phiếu NHẬP, kể cả chưa ghi nhà cung cấp / giá — bổ sung sau được).
      if (isImport) {
        await tx.purchaseLine.createMany({
          data: voucherLines.map((l) => ({
            ownerId: req.ownerId!,
            voucherId,
            supplierId: supplier?.id ?? null,
            productId: l.productId,
            quantity: l.quantity,
            purchasePrice: l.purchasePrice != null ? new Prisma.Decimal(l.purchasePrice) : null,
            createdAt: voucherAt,
          })),
        });
      }
      stockTicket = await stageStockPush(tx, ids, {
        source: isImport ? "phiếu nhập nhiều mã" : "phiếu xuất nhiều mã",
      });
      return updated;
    });

    await finishStockPush(stockTicket);
    console.log(`[stock-voucher] ${voucherCode}: ${result.length} mã, ${parsed.items.reduce((a, it) => a + it.quantity, 0)} chiếc (${req.userId ?? "?"})`);

    res.json({
      type,
      count: result.length,
      totalQuantity: parsed.items.reduce((a, it) => a + it.quantity, 0),
      products: result,
      voucher: { id: voucherId, code: voucherCode },
      supplier,
    });
  } catch (err) {
    const e = err as Error & { statusCode?: number };
    if (e.statusCode) {
      res.status(e.statusCode).json({ error: e.message });
      return;
    }
    next(err);
  }
});

// ============================================================
// PHIẾU KHO (05/11/2026, docs/QUAN-LY-KHO-TAI-CAU-TRUC.md mục 4) — danh sách + chi tiết
// để in. Mọi người có quyền kho đều xem; giá vốn / giá trị chỉ trả cho ai thấy tài chính.
// ============================================================
const VOUCHER_PAGE_SIZES = [20, 50, 100];

function voucherTypeOf(v: unknown): InventoryLogType | null {
  return v === "IMPORT" || v === "EXPORT" ? (v as InventoryLogType) : null;
}

// GET /api/inventory/vouchers?type=&q=&from=&to=&page=&pageSize=
router.get("/vouchers", async (req: AuthRequest, res, next) => {
  try {
    const q = req.query;
    const type = voucherTypeOf(q.type);
    const search = typeof q.q === "string" ? q.q.trim() : "";
    const from = typeof q.from === "string" && q.from ? new Date(q.from) : null;
    const to = typeof q.to === "string" && q.to ? new Date(q.to) : null;
    if ((from && Number.isNaN(from.getTime())) || (to && Number.isNaN(to.getTime()))) {
      res.status(400).json({ error: "Khoảng ngày không hợp lệ" });
      return;
    }
    const page = Math.max(1, Number(q.page) || 1);
    const sizeRaw = Number(q.pageSize) || 20;
    const pageSize = VOUCHER_PAGE_SIZES.includes(sizeRaw) ? sizeRaw : 20;
    const supplierId = typeof q.supplierId === "string" && q.supplierId ? q.supplierId : null;
    // debt=1: chỉ phiếu nhập còn nợ nhà cung cấp (08/11/2026, mục 8).
    const onlyDebt = q.debt === "1";
    const seesCost = canSeeFinancials(req);
    const where: Prisma.StockVoucherWhereInput = {
      ownerId: req.ownerId!,
      ...(type ? { type } : {}),
      // Khoản nợ đầu kỳ nhà cung cấp (kind OPENING_DEBT, 06/12/2026, công nợ mục 43) nằm chung bảng nhưng không phải
      // phiếu kho: lọc "Phiếu nhập" / "Phiếu xuất" không lấy, và người không thấy tài chính không thấy.
      ...(type || !seesCost ? { kind: VOUCHER_KIND_STOCK } : {}),
      ...(supplierId ? { supplierId } : {}),
      ...(onlyDebt ? { debtAmount: { gt: 0 } } : {}),
      ...(search
        ? {
            OR: [
              { code: { contains: search, mode: "insensitive" } },
              { reason: { contains: search, mode: "insensitive" } },
              { supplierName: { contains: search, mode: "insensitive" } },
            ],
          }
        : {}),
      ...(from || to ? { createdAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : {}),
    };
    const [total, rows, debtAgg] = await Promise.all([
      prisma.stockVoucher.count({ where }),
      prisma.stockVoucher.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          id: true,
          code: true,
          type: true,
          kind: true,
          reason: true,
          locationName: true,
          lineCount: true,
          totalQuantity: true,
          totalCost: true,
          createdById: true,
          createdAt: true,
          supplierId: true,
          supplierName: true,
          paidAmount: true,
          debtAmount: true,
        },
      }),
      // Số phiếu còn nợ + tổng nợ cho chip lọc "Còn nợ NCC" (theo nhà cung cấp đang lọc, bỏ qua các lọc khác).
      seesCost
        ? prisma.stockVoucher.aggregate({
            where: { ownerId: req.ownerId!, ...(supplierId ? { supplierId } : {}), debtAmount: { gt: 0 } },
            _count: { _all: true },
            _sum: { debtAmount: true },
          })
        : null,
    ]);
    const creatorIds = [...new Set(rows.map((r) => r.createdById).filter((x): x is string => Boolean(x)))];
    const creators = creatorIds.length
      ? await prisma.user.findMany({ where: { id: { in: creatorIds } }, select: { id: true, fullName: true } })
      : [];
    const nameOf = new Map(creators.map((u) => [u.id, u.fullName]));
    res.json({
      items: rows.map((r) => ({
        id: r.id,
        code: r.code,
        type: r.type,
        kind: r.kind,
        reason: r.reason,
        locationName: r.locationName,
        lineCount: r.lineCount,
        totalQuantity: r.totalQuantity,
        totalCost: seesCost ? Number(r.totalCost) : null,
        createdAt: r.createdAt,
        createdByName: r.createdById ? (nameOf.get(r.createdById) ?? null) : null,
        supplierId: r.supplierId,
        supplierName: r.supplierName,
        // Công nợ NCC (mục 8): null = không theo dõi hoặc tài khoản không thấy tài chính.
        paidAmount: seesCost && r.paidAmount != null ? Number(r.paidAmount) : null,
        debt: seesCost && r.debtAmount != null ? Number(r.debtAmount) : null,
      })),
      total,
      page,
      pageSize,
      pageCount: Math.max(1, Math.ceil(total / pageSize)),
      debtSummary: debtAgg ? { voucherCount: debtAgg._count._all, total: Number(debtAgg._sum.debtAmount ?? 0) } : null,
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/inventory/vouchers/:id — đủ dòng để in (ảnh chụp lúc lập).
router.get("/vouchers/:id", async (req: AuthRequest, res, next) => {
  try {
    const seesCost = canSeeFinancials(req);
    const v = await prisma.stockVoucher.findFirst({ where: { id: String(req.params.id), ownerId: req.ownerId! } });
    // Khoản nợ đầu kỳ nhà cung cấp chỉ là số tiền — người không thấy tài chính coi như không có.
    if (!v || (v.kind === VOUCHER_KIND_OPENING_DEBT && !seesCost)) {
      res.status(404).json({ error: "Không tìm thấy phiếu kho" });
      return;
    }
    const [owner, creator, supplier, payments] = await Promise.all([
      prisma.user.findUnique({ where: { id: v.ownerId }, select: { fullName: true, phone: true, email: true } }),
      v.createdById ? prisma.user.findUnique({ where: { id: v.createdById }, select: { fullName: true } }) : null,
      v.supplierId
        ? prisma.supplier.findFirst({ where: { id: v.supplierId, ownerId: v.ownerId }, select: { phone: true, taxCode: true, address: true } })
        : null,
      // Lịch sử trả tiền NCC (mục 8) — chỉ người thấy tài chính.
      seesCost && v.paidAmount != null
        ? prisma.supplierPayment.findMany({ where: { voucherId: v.id, ownerId: v.ownerId }, orderBy: [{ paidAt: "desc" }, { createdAt: "desc" }] })
        : [],
    ]);
    const payerIds = [...new Set(payments.map((p) => p.createdById).filter((x): x is string => Boolean(x)))];
    const payers = payerIds.length ? await prisma.user.findMany({ where: { id: { in: payerIds } }, select: { id: true, fullName: true } }) : [];
    const payerName = new Map(payers.map((u) => [u.id, u.fullName]));
    const lines = (Array.isArray(v.lines) ? (v.lines as unknown as StockVoucherLine[]) : []).map((l) => ({
      ...l,
      unitCost: seesCost ? l.unitCost : null,
      purchasePrice: seesCost ? (l.purchasePrice ?? null) : null,
    }));
    res.json({
      voucher: {
        id: v.id,
        code: v.code,
        type: v.type,
        kind: v.kind,
        reason: v.reason,
        locationName: v.locationName,
        lineCount: v.lineCount,
        totalQuantity: v.totalQuantity,
        totalCost: seesCost ? Number(v.totalCost) : null,
        createdAt: v.createdAt,
        supplierId: v.supplierId,
        supplierName: v.supplierName,
        paidAmount: seesCost && v.paidAmount != null ? Number(v.paidAmount) : null,
        debt: seesCost && v.debtAmount != null ? Number(v.debtAmount) : null,
        lines,
      },
      payments: payments.map((p) => ({
        id: p.id,
        amount: Number(p.amount),
        paidAt: p.paidAt,
        note: p.note,
        createdByName: p.createdById ? (payerName.get(p.createdById) ?? null) : null,
      })),
      // Tên trên phiếu là ảnh chụp lúc lập; SĐT / MST / địa chỉ đọc bản hiện hành của danh bạ.
      supplier: v.supplierName
        ? { name: v.supplierName, phone: supplier?.phone ?? null, taxCode: supplier?.taxCode ?? null, address: supplier?.address ?? null }
        : null,
      shop: { name: owner?.fullName ?? "Shop", phone: owner?.phone ?? null, email: owner?.email ?? null },
      createdByName: creator?.fullName ?? null,
    });
  } catch (err) {
    next(err);
  }
});

// ============================================================
// KIỂM KÊ (đợt 2, 24/09/2026): đếm thực tế rồi chốt — mỗi mã lệch một dòng ADJUST
// "Kiểm kê …: sổ a → đếm b". Theo VỊ TRÍ khi shop dùng vị trí (chỉ đếm ô có hàng —
// tránh bẫy Zoho bắt điền 0 cho mọi ô), toàn kho khi chưa dùng.
// ============================================================
const STOCKTAKE_MAX = 500;
const STOCKTAKE_SHEET_MAX = 2000;
// Số đếm ≥ 8 chữ số = mã vạch bị máy quét bắn nhầm vào ô đếm (EAN-8 ngắn nhất là 8 số), không phải tồn thật.
const STOCKTAKE_COUNT_MAX = 9_999_999;

// GET /api/inventory/stocktake/sheet?locationId= — danh sách mã cần đếm + số sổ.
router.get("/stocktake/sheet", async (req: AuthRequest, res, next) => {
  try {
    const ownerId = req.ownerId!;
    const locationId = typeof req.query.locationId === "string" ? req.query.locationId : "";
    // Kho chuẩn quốc tế (lát 3): shop ON_HAND đếm HÀNG TRONG KHO — kiện đã gói chưa giao vẫn là
    // hàng trong kho nên số sổ gồm cả phần đang giữ cho đơn. Shop LEGACY: sổ tồn bán như trước.
    const { stockModel } = await getStockSettings(prisma, ownerId);
    const onHand = stockModel === "ON_HAND";
    if (locationId) {
      const loc = await prisma.stockLocation.findFirst({
        where: { id: locationId, userId: ownerId },
        select: { id: true, name: true },
      });
      if (!loc) {
        res.status(404).json({ error: "Không tìm thấy vị trí" });
        return;
      }
      const levels = await prisma.productStockLevel.findMany({
        where: {
          locationId,
          product: { userId: ownerId },
          ...(onHand ? { OR: [{ quantity: { not: 0 } }, { committed: { not: 0 } }] } : { quantity: { not: 0 } }),
        },
        orderBy: { product: { skuCode: "asc" } },
        take: STOCKTAKE_SHEET_MAX,
        select: {
          quantity: true,
          committed: true,
          product: { select: { id: true, skuCode: true, barcode: true, productName: true, isActive: true } },
        },
      });
      res.json({
        location: loc,
        stockModel,
        rows: levels.map((l) => ({
          productId: l.product.id,
          skuCode: l.product.skuCode,
          barcode: l.product.barcode,
          productName: l.product.productName,
          isActive: l.product.isActive,
          book: onHand ? l.quantity + l.committed : l.quantity,
          ...(onHand ? { held: l.committed } : {}),
        })),
        truncated: levels.length >= STOCKTAKE_SHEET_MAX,
      });
      return;
    }
    const products = await prisma.product.findMany({
      where: { userId: ownerId, isActive: true },
      orderBy: { skuCode: "asc" },
      take: STOCKTAKE_SHEET_MAX,
      select: { id: true, skuCode: true, barcode: true, productName: true, quantityInStock: true, committedQuantity: true },
    });
    res.json({
      location: null,
      stockModel,
      rows: products.map((p) => ({
        productId: p.id,
        skuCode: p.skuCode,
        barcode: p.barcode,
        productName: p.productName,
        isActive: true,
        book: onHand ? p.quantityInStock + p.committedQuantity : p.quantityInStock,
        ...(onHand ? { held: p.committedQuantity } : {}),
      })),
      truncated: products.length >= STOCKTAKE_SHEET_MAX,
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/inventory/stocktake/rows — số sổ HIỆN TẠI của một nhóm mã (chỉ đọc; POST vì danh sách
// id dài). Body: { locationId?, productIds: string[] }. Dùng khi tải lại trang kiểm kê: các dòng
// khách đã thêm bằng quét (mã ngoài phiếu) phải lấy lại số sổ thật — trang chỉ gửi lên mã có
// "đếm ≠ sổ", sổ cũ/sai là sót điều chỉnh. Mã đã bị xóa khỏi kho thì không trả về (trang tự bỏ dòng).
router.post("/stocktake/rows", async (req: AuthRequest, res, next) => {
  try {
    const ownerId = req.ownerId!;
    const locationId = readLocationId(req.body?.locationId);
    if (locationId === null) {
      res.status(400).json({ error: "Vị trí không hợp lệ" });
      return;
    }
    const raw = req.body?.productIds;
    if (!Array.isArray(raw) || raw.length === 0 || raw.length > STOCKTAKE_MAX || raw.some((v) => typeof v !== "string" || !v)) {
      res.status(400).json({ error: `Cần 1–${STOCKTAKE_MAX} mã` });
      return;
    }
    const ids = [...new Set(raw as string[])];
    if (locationId) {
      const loc = await prisma.stockLocation.findFirst({ where: { id: locationId, userId: ownerId }, select: { id: true } });
      if (!loc) {
        res.status(404).json({ error: "Không tìm thấy vị trí" });
        return;
      }
    }
    const products = await prisma.product.findMany({
      where: { userId: ownerId, id: { in: ids } },
      orderBy: { skuCode: "asc" },
      select: {
        id: true,
        skuCode: true,
        barcode: true,
        productName: true,
        isActive: true,
        quantityInStock: true,
        committedQuantity: true,
        // Không dùng vị trí thì lọc theo id rỗng → không dòng nào, sổ lấy từ quantityInStock.
        stockLevels: { where: { locationId: locationId ?? "" }, select: { quantity: true, committed: true } },
      },
    });
    const { stockModel } = await getStockSettings(prisma, ownerId);
    const onHand = stockModel === "ON_HAND";
    res.json({
      stockModel,
      rows: products.map((p) => {
        const lv = p.stockLevels[0];
        const sellable = locationId ? (lv?.quantity ?? 0) : p.quantityInStock;
        const held = locationId ? (lv?.committed ?? 0) : p.committedQuantity;
        return {
          productId: p.id,
          skuCode: p.skuCode,
          barcode: p.barcode,
          productName: p.productName,
          isActive: p.isActive,
          book: onHand ? sellable + held : sellable,
          ...(onHand ? { held } : {}),
        };
      }),
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/inventory/stocktake — CHỐT KIỂM KÊ. Body: { locationId?, items: [{productId, counted, book?}], note? }
// Shop LEGACY: ghi ĐÈ sổ bằng số đếm (như trước). Shop ON_HAND (kho chuẩn quốc tế lát 3): ghi PHẦN
// CHÊNH = số đếm − số sổ LÚC ĐẾM (`book` trang gửi lên); số mới = số hiện tại + chênh. Hàng rời
// kho / nhập thêm SAU lúc đếm vì vậy không bị cộng ngược lại (tương đương "đóng băng số sổ").
router.post("/stocktake", async (req: AuthRequest, res, next) => {
  try {
    const ownerId = req.ownerId!;
    const { items, note } = req.body ?? {};
    const locationId = readLocationId(req.body?.locationId);
    if (locationId === null) {
      res.status(400).json({ error: "Vị trí không hợp lệ" });
      return;
    }
    if (!Array.isArray(items) || items.length === 0 || items.length > STOCKTAKE_MAX) {
      res.status(400).json({ error: `Phiếu kiểm kê cần 1–${STOCKTAKE_MAX} mã` });
      return;
    }
    const parsed: { productId: string; counted: number; book: number | null }[] = [];
    for (let i = 0; i < items.length; i++) {
      const it = items[i] as { productId?: unknown; counted?: unknown; book?: unknown };
      const counted = Number(it.counted);
      if (
        typeof it.productId !== "string" ||
        !it.productId ||
        !Number.isInteger(counted) ||
        counted < 0 ||
        counted > STOCKTAKE_COUNT_MAX
      ) {
        res.status(400).json({ error: `Dòng ${i + 1}: thiếu mã hoặc số đếm không hợp lệ` });
        return;
      }
      // Số sổ lúc đếm (chỉ shop ON_HAND dùng). Sổ có thể âm (bán vượt) nên cho cả số âm.
      let book: number | null = null;
      if (it.book !== undefined && it.book !== null) {
        book = Number(it.book);
        if (!Number.isInteger(book) || Math.abs(book) > STOCKTAKE_COUNT_MAX) {
          res.status(400).json({ error: `Dòng ${i + 1}: số sổ lúc đếm không hợp lệ` });
          return;
        }
      }
      parsed.push({ productId: it.productId, counted, book });
    }
    const ids = [...new Set(parsed.map((p) => p.productId))];
    const products = await prisma.product.findMany({
      where: { userId: ownerId, id: { in: ids } },
      select: { id: true, skuCode: true },
    });
    if (products.length !== ids.length) {
      res.status(404).json({ error: "Có mã không còn trong kho — tải lại phiếu" });
      return;
    }
    const skuById = new Map(products.map((p) => [p.id, p.skuCode]));
    let locName: string | null = null;
    if (locationId) {
      const loc = await prisma.stockLocation.findFirst({
        where: { id: locationId, userId: ownerId },
        select: { name: true },
      });
      if (!loc) {
        res.status(404).json({ error: "Không tìm thấy vị trí" });
        return;
      }
      locName = loc.name;
    }
    const stamp = new Intl.DateTimeFormat("vi-VN", {
      timeZone: "Asia/Ho_Chi_Minh",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    }).format(new Date());
    const suffix = typeof note === "string" && note.trim() ? ` · ${note.trim()}` : "";

    const { stockModel } = await getStockSettings(prisma, ownerId);

    // Phiếu "tồn chờ đẩy" lập TRONG giao dịch dưới đây, chốt sau commit (giai đoạn 2 bước 4).
    let stockTicket: StockPushTicket | null = null;
    const lines = await prisma.$transaction(async (tx) => {
      const out: {
        productId: string;
        skuCode: string;
        before: number;
        after: number;
        delta: number;
        /** ON_HAND: số sổ đã đổi bao nhiêu từ lúc đếm tới lúc chốt (biến động giữa chừng). */
        drift?: number;
      }[] = [];
      for (const it of parsed) {
        const head = `Kiểm kê ${stamp}${locName ? ` tại ${locName}` : ""}`;
        if (stockModel === "ON_HAND") {
          // Số trong kho HIỆN TẠI, đọc dưới khóa (tại vị trí: phần bán được + phần đang giữ ở đó).
          let current: number;
          if (locationId) {
            const rows = await tx.$queryRaw<{ quantity: number; committed: number }[]>`
              SELECT "quantity", "committed" FROM "product_stock_levels"
              WHERE "productId" = ${it.productId} AND "locationId" = ${locationId} FOR UPDATE`;
            current = (rows[0]?.quantity ?? 0) + (rows[0]?.committed ?? 0);
          } else {
            current = (await lockStockCompartments(tx, it.productId)).onHand;
          }
          const book = it.book ?? current;
          const delta = it.counted - book;
          if (delta === 0) continue;
          const sign = delta > 0 ? `+${delta}` : `${delta}`;
          await applyStockDelta(tx, {
            productId: it.productId,
            delta,
            type: InventoryLogType.ADJUST,
            reason: `${head}: sổ ${book}, đếm ${it.counted}, chênh ${sign}${suffix}`,
            actorId: req.userId ?? null,
            locationId: locationId || null,
            kind: "STOCKTAKE",
          });
          out.push({
            productId: it.productId,
            skuCode: skuById.get(it.productId)!,
            before: current,
            after: current + delta,
            delta,
            drift: current - book,
          });
          continue;
        }
        if (locationId) {
          // Đọc số sổ trước để ghi vào lý do; setLevelAbsolute tự khoá + tính lại.
          const cur = await tx.productStockLevel.findUnique({
            where: { productId_locationId: { productId: it.productId, locationId } },
            select: { quantity: true },
          });
          const before = cur?.quantity ?? 0;
          if (before === it.counted) continue;
          const r = await setLevelAbsolute(tx, {
            productId: it.productId,
            locationId,
            quantity: it.counted,
            reason: `${head}: sổ ${before} → đếm ${it.counted}${suffix}`,
            actorId: req.userId ?? null,
            kind: "STOCKTAKE",
          });
          out.push({ productId: it.productId, skuCode: skuById.get(it.productId)!, before: r.previous, after: it.counted, delta: r.delta });
        } else {
          const cur = await tx.product.findUniqueOrThrow({
            where: { id: it.productId },
            select: { quantityInStock: true },
          });
          if (cur.quantityInStock === it.counted) continue;
          const r = await setStockAbsolute(tx, {
            productId: it.productId,
            quantity: it.counted,
            type: InventoryLogType.ADJUST,
            reason: `${head}: sổ ${cur.quantityInStock} → đếm ${it.counted}${suffix}`,
            actorId: req.userId ?? null,
            kind: "STOCKTAKE",
          });
          out.push({ productId: it.productId, skuCode: skuById.get(it.productId)!, before: r.previous, after: it.counted, delta: r.delta });
        }
      }
      const changed = out.filter((l) => l.delta !== 0).map((l) => l.productId);
      if (changed.length) {
        stockTicket = await stageStockPush(tx, changed, { source: locName ? `kiểm kê tại ${locName}` : "kiểm kê" });
      }
      return out;
    });

    await finishStockPush(stockTicket);
    res.json({ counted: parsed.length, adjusted: lines.length, unchanged: parsed.length - lines.length, lines, stockModel });
  } catch (err) {
    const e = err as Error & { statusCode?: number };
    if (e.statusCode) {
      res.status(e.statusCode).json({ error: e.message });
      return;
    }
    next(err);
  }
});

// GET /api/inventory/logs — NHẬT KÝ KHO (24/09/2026: trước chỉ có theo SKU và
// frontend không gọi ở đâu; nay là sổ toàn shop có lọc + phân trang).
// Query: productId? · from? · to? (ISO) · type? (IMPORT | EXPORT | SYNC | ADJUST)
// · q? (mã/tên SKU) · page · pageSize (20/50/100).
// Mỗi dòng kèm SKU, ai làm (null = hệ thống), mã đơn + gian nếu do đơn gây ra.
//
// QUY MÔ (26/11/2026, docs/QUAN-LY-KHO-CHUAN-QUOC-TE.md mục 20 + 21): lọc theo cột CHỦ SHOP của chính
// bảng nhật ký ("InventoryLog"."ownerId", trigger tự điền) qua chỉ mục (ownerId, createdAt, id).
// KHÔNG lọc qua quan hệ `product: { userId }`: kèm orderBy createdAt + take thì Postgres đi lùi chỉ
// mục ngày của CẢ bảng (mọi shop) rồi mới lọc — đo prod 26/11: 22.453 dòng / 37.879 khối cho 20 dòng.
// Đếm có TRẦN: bảng chỉ lật tới LOG_COUNT_CAP dòng gần nhất của bộ lọc; cần cũ hơn thì chọn khoảng
// ngày. Trần hiện rõ trên màn ("10.000+ dòng"), không phải trần im lặng.
const LOG_PAGE_SIZES = [20, 50, 100];
const LOG_TYPES = new Set<string>(Object.values(InventoryLogType));
export const LOG_COUNT_CAP = 10_000;

router.get("/logs", async (req: AuthRequest, res, next) => {
  try {
    const q = req.query;
    const productId = typeof q.productId === "string" ? q.productId : "";
    const type =
      typeof q.type === "string" && LOG_TYPES.has(q.type) ? (q.type as InventoryLogType) : null;
    const search = typeof q.q === "string" ? q.q.trim() : "";
    const from = typeof q.from === "string" && q.from ? new Date(q.from) : null;
    const to = typeof q.to === "string" && q.to ? new Date(q.to) : null;
    if ((from && Number.isNaN(from.getTime())) || (to && Number.isNaN(to.getTime()))) {
      res.status(400).json({ error: "Khoảng ngày không hợp lệ" });
      return;
    }
    const sizeRaw = Number(q.pageSize) || 20;
    const pageSize = LOG_PAGE_SIZES.includes(sizeRaw) ? sizeRaw : 20;
    // Không lật quá trần đếm (trang cuối cùng còn nằm trong LOG_COUNT_CAP dòng gần nhất).
    const page = Math.min(Math.max(1, Number(q.page) || 1), Math.ceil(LOG_COUNT_CAP / pageSize));

    if (productId) {
      const product = await prisma.product.findFirst({
        where: { id: productId, userId: req.ownerId! },
        select: { id: true },
      });
      if (!product) {
        res.status(404).json({ error: "Không tìm thấy sản phẩm" });
        return;
      }
    }

    const where: Prisma.InventoryLogWhereInput = {
      ownerId: req.ownerId!,
      ...(search
        ? {
            product: {
              OR: [
                { skuCode: { contains: search, mode: "insensitive" } },
                { barcode: { contains: search, mode: "insensitive" } },
                { productName: { contains: search, mode: "insensitive" } },
              ],
            },
          }
        : {}),
      ...(productId ? { productId } : {}),
      ...(type ? { type } : {}),
      ...(from || to
        ? { createdAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } }
        : {}),
    };

    // Dòng "xuất cho đơn" / "thôi giữ" (kho chuẩn quốc tế lát 3) không đổi sổ tồn bán: với shop còn ở
    // cách LEGACY chúng chỉ là dòng "thay đổi 0" khó hiểu → ẩn. Shop ON_HAND thấy đủ.
    const { stockModel: logStockModel } = await getStockSettings(prisma, req.ownerId!);
    if (logStockModel !== "ON_HAND") where.NOT = { changeQuantity: 0 };

    const [counted, rows] = await Promise.all([
      // Đếm tới trần + 1 để biết "còn nhiều hơn trần" mà không phải đếm hết nhật ký của shop.
      prisma.inventoryLog.count({ where, take: LOG_COUNT_CAP + 1 }),
      prisma.inventoryLog.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          id: true,
          productId: true,
          changeQuantity: true,
          type: true,
          reason: true,
          createdAt: true,
          balanceAfter: true,
          kind: true,
          heldChange: true,
          heldAfter: true,
          onHandAfter: true,
          product: { select: { skuCode: true, productName: true } },
          actor: { select: { id: true, fullName: true } },
          location: { select: { id: true, name: true } },
          order: {
            select: {
              id: true,
              orderCode: true,
              channel: { select: { channelName: true, shopName: true } },
            },
          },
        },
      }),
    ]);

    const total = Math.min(counted, LOG_COUNT_CAP);
    res.json({
      items: rows.map((r) => ({
        id: r.id,
        productId: r.productId,
        skuCode: r.product.skuCode,
        productName: r.product.productName,
        changeQuantity: r.changeQuantity,
        type: r.type,
        reason: r.reason,
        createdAt: r.createdAt,
        balanceAfter: r.balanceAfter,
        // Ba ngăn số (kho chuẩn quốc tế lát 3) — null ở dòng ghi trước 20/11/2026.
        kind: r.kind,
        heldChange: r.heldChange,
        heldAfter: r.heldAfter,
        onHandAfter: r.onHandAfter,
        location: r.location ? { id: r.location.id, name: r.location.name } : null,
        actor: r.actor ? { id: r.actor.id, name: r.actor.fullName } : null,
        order: r.order
          ? {
              id: r.order.id,
              orderCode: r.order.orderCode,
              channelName: r.order.channel.channelName,
              shopName: r.order.channel.shopName,
            }
          : null,
      })),
      total,
      totalCapped: counted > LOG_COUNT_CAP,
      page,
      pageSize,
      pageCount: Math.ceil(total / pageSize),
      stockModel: logStockModel,
    });
  } catch (err) {
    next(err);
  }
});

// ============================================================
// BÁO CÁO "HÀNG HỎNG, MẤT & CHÊNH KIỂM KÊ" — kho chuẩn quốc tế lát 4 (20/11/2026, docs mục 16).
//
// GET /api/inventory/loss-report?from=&to=  (mặc định 30 ngày gần nhất, tối đa 366 ngày)
//
// Cộng các dòng nhật ký TAY (không gắn đơn) theo lý do: Hỏng · Mất · Tặng / nội bộ · Chênh kiểm kê ·
// Sửa số · … Mỗi nhóm có phần GIẢM và phần TĂNG riêng (kiểm kê thiếu 5 thừa 3 không tự bù thành 2).
// Giá trị = số lượng × giá vốn HIỆN TẠI của SKU (nhật ký không lưu giá vốn lúc ghi) — chỉ trả cho
// người thấy tài chính. Bán ngoài sàn và Nhập hàng không nằm trong báo cáo.
//
// QUY MÔ (sửa 26/11/2026): đi thẳng từ nhật ký của CHỦ SHOP trong kỳ qua chỉ mục bán phần
// "InventoryLog_owner_manual_idx" (ownerId, createdAt) WHERE orderId IS NULL — chi phí theo số dòng
// TAY của shop trong kỳ, không theo số mã của shop (bản trước dò từng mã: shop 43.912 mã tốn
// 172.107 khối dù chỉ có vài dòng tay) và không theo đơn sàn (dòng của đơn không nằm trong chỉ mục).
// ============================================================
const LOSS_MAX_DAYS = 366;

router.get("/loss-report", async (req: AuthRequest, res, next) => {
  try {
    const q = req.query;
    const to = typeof q.to === "string" && q.to ? new Date(q.to) : new Date();
    const from =
      typeof q.from === "string" && q.from ? new Date(q.from) : new Date(to.getTime() - 30 * 86_400_000);
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from >= to) {
      res.status(400).json({ error: "Khoảng ngày không hợp lệ" });
      return;
    }
    if (to.getTime() - from.getTime() > LOSS_MAX_DAYS * 86_400_000) {
      res.status(400).json({ error: `Khoảng ngày tối đa ${LOSS_MAX_DAYS} ngày` });
      return;
    }
    const seesCost = canSeeFinancials(req);
    const ownerId = req.ownerId!;

    // Một nguồn dòng cho cả hai câu dưới: dòng tay của shop trong kỳ, đã xếp nhóm.
    const source = Prisma.sql`
      SELECT il."productId", il."changeQuantity", COALESCE(p."costPrice", 0)::float8 AS "cost",
             CASE
               WHEN il."kind" IN ('DAMAGED', 'LOST', 'GIFT', 'STOCKTAKE', 'SET', 'CORRECTION') THEN il."kind"
               WHEN il."kind" IS NULL AND il."type" = 'ADJUST' THEN 'ADJUST_OLD'
               WHEN il."kind" IS NULL AND il."type" = 'EXPORT' THEN 'EXPORT_NO_REASON'
             END AS "grp"
        FROM "InventoryLog" il
        JOIN "Product" p ON p."id" = il."productId"
       WHERE il."ownerId" = ${ownerId}
         AND il."orderId" IS NULL
         AND il."createdAt" >= ${from} AND il."createdAt" < ${to}
         AND il."changeQuantity" <> 0`;

    const [groupRows, topRows] = await Promise.all([
      prisma.$queryRaw<
        { grp: LossGroupKey; down: number; up: number; downValue: number; upValue: number; skus: number; lines: number }[]
      >`
        SELECT s."grp",
               COALESCE(SUM(CASE WHEN s."changeQuantity" < 0 THEN -s."changeQuantity" ELSE 0 END), 0)::int AS "down",
               COALESCE(SUM(CASE WHEN s."changeQuantity" > 0 THEN s."changeQuantity" ELSE 0 END), 0)::int AS "up",
               COALESCE(SUM(CASE WHEN s."changeQuantity" < 0 THEN -s."changeQuantity" * s."cost" ELSE 0 END), 0)::float8 AS "downValue",
               COALESCE(SUM(CASE WHEN s."changeQuantity" > 0 THEN s."changeQuantity" * s."cost" ELSE 0 END), 0)::float8 AS "upValue",
               COUNT(DISTINCT s."productId")::int AS "skus",
               COUNT(*)::int AS "lines"
          FROM (${source}) s
         WHERE s."grp" IS NOT NULL
         GROUP BY s."grp"`,
      // 20 mã GIẢM RÒNG nhiều nhất trong kỳ (giảm − tăng, qua mọi nhóm của báo cáo).
      prisma.$queryRaw<
        { productId: string; skuCode: string; productName: string; variantName: string | null; down: number; up: number; cost: number }[]
      >`
        SELECT t."productId", p."skuCode", p."productName", p."variantName", t."down", t."up",
               COALESCE(p."costPrice", 0)::float8 AS "cost"
          FROM (
            SELECT s."productId",
                   COALESCE(SUM(CASE WHEN s."changeQuantity" < 0 THEN -s."changeQuantity" ELSE 0 END), 0)::int AS "down",
                   COALESCE(SUM(CASE WHEN s."changeQuantity" > 0 THEN s."changeQuantity" ELSE 0 END), 0)::int AS "up"
              FROM (${source}) s
             WHERE s."grp" IS NOT NULL
             GROUP BY s."productId"
            HAVING SUM(s."changeQuantity") < 0
             ORDER BY SUM(s."changeQuantity") ASC, s."productId" ASC
             LIMIT 20
          ) t
          JOIN "Product" p ON p."id" = t."productId"
         ORDER BY (t."down" - t."up") DESC, t."productId" ASC`,
    ]);

    const byKey = new Map(groupRows.map((r) => [r.grp, r]));
    const groups = LOSS_GROUPS.map((g) => {
      const r = byKey.get(g.key);
      return {
        key: g.key,
        label: g.label,
        down: r?.down ?? 0,
        up: r?.up ?? 0,
        skus: r?.skus ?? 0,
        lines: r?.lines ?? 0,
        ...(seesCost ? { downValue: Math.round(r?.downValue ?? 0), upValue: Math.round(r?.upValue ?? 0) } : {}),
      };
    });
    const sum = (f: (g: (typeof groups)[number]) => number) => groups.reduce((a, g) => a + f(g), 0);
    res.json({
      from,
      to,
      groups,
      total: {
        down: sum((g) => g.down),
        up: sum((g) => g.up),
        ...(seesCost
          ? { downValue: sum((g) => g.downValue ?? 0), upValue: sum((g) => g.upValue ?? 0) }
          : {}),
      },
      top: topRows.map((r) => ({
        productId: r.productId,
        skuCode: r.skuCode,
        productName: r.productName,
        variantName: r.variantName,
        down: r.down,
        up: r.up,
        ...(seesCost ? { netValue: Math.round((r.down - r.up) * r.cost) } : {}),
      })),
      costPriceHidden: !seesCost,
    });
  } catch (err) {
    next(err);
  }
});

// ============================================================
// ĐỒNG BỘ TỒN KHO TỰ ĐỘNG — cảnh báo lệch tồn + nhật ký đối soát
//
// Nguồn dữ liệu do luồng webhook Shopee ghi (integrations/shopee/inventory-sync):
//   InventorySyncAlert — đẩy tồn lên sàn thất bại sau đủ số lần retry, tồn trên
//     sàn ĐANG LỆCH, chủ shop phải chỉnh tay rồi bấm "Đã xử lý".
//   InventorySyncLog   — mỗi lượt đẩy tồn một dòng [SKU, số cũ, số mới, kết quả].
// Phạm vi: theo gian hàng của chủ shop; SALES bị bó theo gian được phân công.
// ============================================================

/** Điều kiện lọc kênh theo quyền: gian của shop + phạm vi phân công (SALES). */
function syncChannelScope(req: AuthRequest) {
  return {
    userId: req.ownerId!,
    ...(req.allowedChannelIds ? { id: { in: req.allowedChannelIds } } : {}),
  };
}

// GET /api/inventory/sync-alerts/count — TỔNG số cảnh báo lệch tồn chưa xử lý.
// Danh sách bên dưới chỉ trả 100 dòng mới nhất; con số trên banner/huy hiệu
// phải lấy ở đây, đếm từ danh sách là sai khi có hơn 100 cảnh báo.
router.get("/sync-alerts/count", async (req: AuthRequest, res, next) => {
  try {
    const total = await prisma.inventorySyncAlert.count({
      where: { resolvedAt: null, channel: syncChannelScope(req) },
    });
    res.json({ total });
  } catch (err) {
    next(err);
  }
});

// GET /api/inventory/sync-alerts — cảnh báo lệch tồn CHƯA xử lý (mới nhất trước)
router.get("/sync-alerts", async (req: AuthRequest, res, next) => {
  try {
    const alerts = await prisma.inventorySyncAlert.findMany({
      where: { resolvedAt: null, channel: syncChannelScope(req) },
      orderBy: { createdAt: "desc" },
      take: 100,
      include: { channel: { select: { shopName: true, channelName: true } } },
    });

    // Tồn khả dụng HIỆN TẠI của từng SKU cảnh báo — số chuẩn Hubsell mà nút
    // "Cập nhật tồn" trên Trung tâm điều hành sẽ đè lên sàn.
    const skuAlerts = alerts.filter((a) => a.channelSku);
    const mappings = skuAlerts.length
      ? await prisma.channelProduct.findMany({
          where: {
            OR: skuAlerts.map((a) => ({
              channelId: a.channelId,
              channelSku: a.channelSku!,
            })),
            productId: { not: null },
          },
          select: {
            channelId: true,
            channelSku: true,
            channelReservedStock: true,
            channel: { select: { reservedStockCounted: true } },
            product: {
              select: { quantityInStock: true, holdQuantity: true, safetyStock: true, promoHoldQuantity: true },
            },
          },
        })
      : [];
    // CÙNG công thức "có thể bán" với chiều đẩy — số hiện trên thẻ cảnh báo
    // phải đúng bằng số nút [Cập nhật tồn] sẽ đè lên sàn.
    const safetyDefault = await getSafetyStockDefault(req.ownerId!);
    const availableByKey = new Map(
      mappings.map((m) => [
        `${m.channelId}:${m.channelSku}`,
        m.product ? channelPushValue(m.product, safetyDefault, m, m.channel) : null,
      ])
    );

    res.json(
      alerts.map((a) => ({
        id: a.id,
        shopName: a.channel.shopName,
        channelSku: a.channelSku,
        orderSn: a.orderSn,
        message: a.message,
        // Nhãn ngắn suy từ lỗi thô lúc ĐỌC (không lưu DB) — cảnh báo cũ cũng có.
        reason: shortReasonFromMessage(a.message),
        createdAt: a.createdAt,
        hubsellAvailable: a.channelSku
          ? (availableByKey.get(`${a.channelId}:${a.channelSku}`) ?? null)
          : null,
      }))
    );
  } catch (err) {
    next(err);
  }
});

// PATCH /api/inventory/sync-alerts/:id/resolve — đánh dấu đã xử lý tay xong
router.patch("/sync-alerts/:id/resolve", async (req: AuthRequest, res, next) => {
  try {
    // updateMany + điều kiện sở hữu: không sửa được cảnh báo của shop khác.
    const updated = await prisma.inventorySyncAlert.updateMany({
      where: { id: req.params.id, resolvedAt: null, channel: syncChannelScope(req) },
      data: { resolvedAt: new Date() },
    });
    if (updated.count === 0) {
      res.status(404).json({ error: "Không tìm thấy cảnh báo (hoặc đã xử lý rồi)" });
      return;
    }
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/inventory/sync-alerts/resolve-all — "Đã xử lý tất cả": seller
// quyết định bỏ qua cả loạt (vd 100 SKU cùng một nguyên nhân đã tự hết).
router.patch("/sync-alerts/resolve-all", async (req: AuthRequest, res, next) => {
  try {
    const r = await prisma.inventorySyncAlert.updateMany({
      where: { resolvedAt: null, channel: syncChannelScope(req) },
      data: { resolvedAt: new Date() },
    });
    res.json({ resolved: r.count });
  } catch (err) {
    next(err);
  }
});

// POST /api/inventory/sync-alerts/:id/force-sync — nút [Cập nhật tồn] trên thẻ
// cảnh báo của Trung tâm điều hành: ĐÈ trực tiếp tồn khả dụng chuẩn từ Hubsell
// lên sàn cho SKU của cảnh báo (đẩy tới MỌI gian Shopee đang liên kết SKU đó),
// thành công thì tự đóng cảnh báo + ghi nhật ký vận hành.
router.post("/sync-alerts/:id/force-sync", async (req: AuthRequest, res, next) => {
  try {
    const alert = await prisma.inventorySyncAlert.findFirst({
      where: { id: req.params.id, resolvedAt: null, channel: syncChannelScope(req) },
      include: { channel: { select: { shopName: true, userId: true } } },
    });
    if (!alert) {
      res.status(404).json({ error: "Không tìm thấy cảnh báo (hoặc đã xử lý rồi)" });
      return;
    }
    if (!alert.channelSku) {
      res.status(400).json({
        error: "Cảnh báo này không gắn SKU cụ thể — hãy kiểm tra kết nối gian hàng rồi bấm Đã xử lý.",
      });
      return;
    }

    const mapping = await prisma.channelProduct.findFirst({
      where: {
        channelId: alert.channelId,
        channelSku: alert.channelSku,
        productId: { not: null },
      },
      select: {
        productId: true,
        product: {
          select: { quantityInStock: true, holdQuantity: true, safetyStock: true, promoHoldQuantity: true },
        },
      },
    });
    if (!mapping?.productId || !mapping.product) {
      res.status(400).json({
        error: `SKU ${alert.channelSku} chưa liên kết với sản phẩm kho — vào "Liên kết sản phẩm" nối trước rồi thử lại.`,
      });
      return;
    }

    const available = availableToPush(
      mapping.product,
      await getSafetyStockDefault(req.ownerId!)
    );
    const result = await syncShopeeStockForProducts(
      {
        orderSn: alert.orderSn ?? undefined,
        productIds: [mapping.productId],
        oldAvailable: { [mapping.productId]: available },
      }
    );

    if (result.failed > 0) {
      // Lượt đè thất bại — syncShopeeStockForProducts đã tự ghi log + cảnh báo
      // mới; giữ nguyên cảnh báo hiện tại cho chủ shop xử lý tiếp.
      res.status(502).json({
        error: `Đẩy lại tồn kho thất bại (${result.failed} lượt lỗi) — Shopee vẫn từ chối. Xem cảnh báo/log đồng bộ để biết chi tiết.`,
      });
      return;
    }

    await prisma.inventorySyncAlert.update({
      where: { id: alert.id },
      data: { resolvedAt: new Date() },
    });
    await prisma.opsActivity.create({
      data: {
        ownerId: alert.channel.userId,
        tag: "channel",
        message: `✅ Đã đẩy lại tồn kho chuẩn từ Hubsell (${Math.max(0, available)}) cho SKU ${alert.channelSku} lên gian "${alert.channel.shopName}" — cảnh báo lệch tồn được đóng.`,
      },
    });

    res.json({ ok: true, pushed: result.pushed, applied: Math.max(0, available) });
  } catch (err) {
    next(err);
  }
});

// Route GET /webhook-logs (trang "Nhật ký Webhook" trong Cấu hình) đã XÓA HẲN
// 06/08: dữ liệu vận hành nội bộ không nên lộ với khách hàng — nhật ký webhook
// toàn hệ thống chỉ còn ở /api/admin/webhook-logs (chặn isPlatformAdmin).

// GET /api/inventory/sync-logs — nhật ký đối soát các lượt đẩy tồn lên sàn
router.get("/sync-logs", async (req: AuthRequest, res, next) => {
  try {
    const limit = Math.min(Number(req.query.limit) || 50, 200);
    const logs = await prisma.inventorySyncLog.findMany({
      where: { channel: syncChannelScope(req) },
      orderBy: { createdAt: "desc" },
      take: limit,
      include: { channel: { select: { shopName: true } } },
    });
    res.json(
      logs.map((l) => ({
        id: l.id,
        shopName: l.channel.shopName,
        channelSku: l.channelSku,
        oldQuantity: l.oldQuantity,
        newQuantity: l.newQuantity,
        status: l.status,
        message: l.message,
        createdAt: l.createdAt,
      }))
    );
  } catch (err) {
    next(err);
  }
});

// ============================================================
// CẤU HÌNH ĐỒNG BỘ TỒN KHO ĐA SÀN — THEO TỪNG GIAN (05/09, mô hình Sapo)
//
// Hubsell là trung tâm điều tiết: một SKU kho niêm yết trên nhiều gian, mọi
// gian luôn nhận CÙNG một số "có thể bán". Mỗi gian có cờ BẬT/TẮT riêng
// (Channel.stockSyncEnabled); bật phải qua MÀN SO SÁNH (preview) để chủ shop
// thấy trước số nào sẽ ghi đè số nào — không còn switch toàn shop mù.
//
// CHỈ CHỦ SHOP: bật = Hubsell trở thành nguồn sự thật GHI ĐÈ tồn sàn —
// quyết định cấp shop, không nằm trong cây phân quyền nhân viên.
// ============================================================

function requireShopOwner(req: AuthRequest, res: import("express").Response): boolean {
  if (req.userRole !== Role.ADMIN) {
    res.status(403).json({ error: "Chỉ chủ shop mới được cấu hình đồng bộ tồn kho" });
    return false;
  }
  return true;
}

const INITIAL_STOCK_MODES = ["SUM", "MAX", "NONE"] as const;
type InitialStockMode = (typeof INITIAL_STOCK_MODES)[number];

/** Trạng thái đồng bộ của từng gian Shopee/Lazada đang hoạt động của chủ shop. */
async function listSyncChannels(ownerId: string) {
  const channels = await prisma.channel.findMany({
    where: {
      userId: ownerId,
      channelName: { in: PUSHABLE_CHANNELS },
      status: "ACTIVE",
    },
    select: {
      id: true,
      channelName: true,
      shopName: true,
      refreshToken: true,
      authorizedAt: true,
      stockSyncEnabled: true,
      stockSyncEnabledAt: true,
      lastStockReconcileAt: true,
      lastStockReconcileMismatch: true,
    },
    orderBy: [{ channelName: "asc" }, { shopName: "asc" }],
  });
  // Số SKU đã nối của từng gian: đếm theo danh sách gian của shop (lib/relation-count.ts), không dùng `_count`
  // quan hệ — câu đó gom cả bảng ChannelProduct của mọi shop (prod 23/12/2026: trung bình 1,3 s mỗi lượt).
  const linkedByChannel = await countChannelProductsByChannel(
    channels.map((c) => c.id),
    { productId: { not: null }, externalId: { not: null }, status: "ACTIVE" }
  );
  return channels.map((c) => ({
    id: c.id,
    channelName: c.channelName,
    shopName: c.shopName,
    connected: Boolean(c.refreshToken),
    /// Gian TikTok ủy quyền trước khi app có quyền sửa tồn (12/10/2026): đẩy
    /// tồn sẽ bị sàn từ chối (105005) cho tới khi chủ shop Kết nối lại gian.
    needsReauth: tiktokNeedsReauthForStockPush(c),
    stockSyncEnabled: c.stockSyncEnabled,
    stockSyncEnabledAt: c.stockSyncEnabledAt,
    linkedCount: linkedByChannel.get(c.id) ?? 0,
    lastReconcileAt: c.lastStockReconcileAt,
    lastReconcileMismatch: c.lastStockReconcileMismatch,
  }));
}

/** Gian Shopee/Lazada thuộc chủ shop, đang hoạt động và còn kết nối — dùng chung cho các route theo gian. */
async function findSyncChannel(ownerId: string, channelId: string) {
  return prisma.channel.findFirst({
    where: {
      id: channelId,
      userId: ownerId,
      channelName: { in: PUSHABLE_CHANNELS },
      status: "ACTIVE",
      refreshToken: { not: null },
    },
  });
}

// GET /api/inventory/sync-settings — danh sách gian + cờ từng gian, tồn an
// toàn mặc định, cách gieo tồn ban đầu, số job đang chờ đẩy.
router.get("/sync-settings", async (req: AuthRequest, res, next) => {
  try {
    if (!requireShopOwner(req, res)) return;
    const [setting, channels, pendingJobs] = await Promise.all([
      prisma.shopSyncSetting.findUnique({
        where: { userId: req.ownerId! },
        select: {
          safetyStockDefault: true,
          initialStockMode: true,
          lowStockDefault: true,
          stockModel: true,
          restockOnReturn: true,
          updatedAt: true,
        },
      }),
      listSyncChannels(req.ownerId!),
      countPendingJobs(req.ownerId!),
    ]);
    const enabledCount = channels.filter((c) => c.stockSyncEnabled).length;
    res.json({
      channels,
      enabledCount,
      safetyStockDefault: setting?.safetyStockDefault ?? 0,
      initialStockMode: (setting?.initialStockMode ?? "SUM") as InitialStockMode,
      lowStockDefault: setting?.lowStockDefault ?? 0,
      ...resolveStockSettings(setting),
      updatedAt: setting?.updatedAt ?? null,
      pendingJobs,
    });
  } catch (err) {
    next(err);
  }
});

// PUT /api/inventory/sync-settings — Body: { safetyStockDefault?, initialStockMode?, lowStockDefault? }
// Đổi tồn an toàn mặc định → "có thể bán" đổi hàng loạt → xếp job đẩy lại cho
// các gian ĐANG BẬT (gian tắt không bị đụng). Đổi ngưỡng cảnh báo mặc định →
// quét lại thẻ sắp hết hàng ngay.
router.put("/sync-settings", async (req: AuthRequest, res, next) => {
  try {
    if (!requireShopOwner(req, res)) return;
    const { safetyStockDefault, initialStockMode, lowStockDefault, restockOnReturn } = req.body ?? {};

    // Đơn hủy sau khi hàng rời kho thì cộng lại tồn lúc nào (kho chuẩn quốc tế lát 2). Chỉ áp cho
    // đơn hủy TỪ lúc đổi; đơn đã cộng sổ trước đó giữ nguyên (mốc stockRestoredAt).
    if (restockOnReturn !== undefined && restockOnReturn !== "ON_CANCEL" && restockOnReturn !== "ON_RECEIVE") {
      res.status(400).json({ error: "Cách cộng tồn hàng hoàn phải là ON_CANCEL hoặc ON_RECEIVE" });
      return;
    }

    let safety: number | undefined;
    if (safetyStockDefault !== undefined) {
      safety = Number(safetyStockDefault);
      if (!Number.isInteger(safety) || safety < 0) {
        res.status(400).json({ error: "Tồn an toàn phải là số nguyên không âm" });
        return;
      }
    }
    let lowStock: number | undefined;
    if (lowStockDefault !== undefined) {
      lowStock = Number(lowStockDefault);
      if (!Number.isInteger(lowStock) || lowStock < 0) {
        res.status(400).json({ error: "Ngưỡng cảnh báo phải là số nguyên không âm (0 = tắt)" });
        return;
      }
    }
    let mode: InitialStockMode | undefined;
    if (initialStockMode !== undefined) {
      if (!INITIAL_STOCK_MODES.includes(initialStockMode)) {
        res.status(400).json({ error: "Cách gieo tồn ban đầu phải là SUM / MAX / NONE" });
        return;
      }
      mode = initialStockMode;
    }

    const before = await prisma.shopSyncSetting.findUnique({
      where: { userId: req.ownerId! },
      select: { safetyStockDefault: true, lowStockDefault: true },
    });
    const updated = await prisma.shopSyncSetting.upsert({
      where: { userId: req.ownerId! },
      update: {
        ...(safety !== undefined ? { safetyStockDefault: safety } : {}),
        ...(mode !== undefined ? { initialStockMode: mode } : {}),
        ...(lowStock !== undefined ? { lowStockDefault: lowStock } : {}),
        ...(restockOnReturn !== undefined ? { restockOnReturn } : {}),
      },
      create: {
        userId: req.ownerId!,
        safetyStockDefault: safety ?? 0,
        initialStockMode: mode ?? "SUM",
        lowStockDefault: lowStock ?? 0,
        // Dòng mới sinh ra vì khách lưu cài đặt khác — cách hiển thị giữ đúng mặc định đang áp,
        // không để mặc định của cột database lặng lẽ đổi cách của shop.
        stockModel: DEFAULT_STOCK_MODEL,
        ...(restockOnReturn !== undefined ? { restockOnReturn } : {}),
      },
    });

    const safetyChanged =
      safety !== undefined && safety !== (before?.safetyStockDefault ?? 0);
    let queued = 0;
    if (safetyChanged) {
      queued = (
        await enqueueStockPushForOwner(req.ownerId!, "đổi tồn an toàn mặc định", {
          force: false,
        })
      ).queued;
    }
    // Ngưỡng mặc định đổi → thẻ sắp hết hàng của mọi SKU dùng mặc định phải
    // mở/đóng lại ngay, không chờ vòng quét 10'.
    if (lowStock !== undefined && lowStock !== (before?.lowStockDefault ?? 0)) {
      await scanOpsAlerts(req.ownerId!, true);
    }

    res.json({
      safetyStockDefault: updated.safetyStockDefault,
      initialStockMode: updated.initialStockMode as InitialStockMode,
      lowStockDefault: updated.lowStockDefault,
      ...resolveStockSettings(updated),
      queued,
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/inventory/sync-channels/:id/preview — MÀN SO SÁNH trước khi bật:
// kéo tồn THẬT từ sàn (làm mới ChannelProduct.channelStock) rồi đặt cạnh số
// "có thể bán" Hubsell sẽ đẩy, từng SKU đã liên kết. Không ghi gì lên sàn.
router.post("/sync-channels/:id/preview", async (req: AuthRequest, res, next) => {
  try {
    if (!requireShopOwner(req, res)) return;
    const channel = await findSyncChannel(req.ownerId!, req.params.id);
    if (!channel) {
      res.status(404).json({ error: "Không tìm thấy gian hàng (hoặc gian chưa kết nối API)" });
      return;
    }

    // Chưa nối SKU nào thì không có gì để so — trả sớm, KHÔNG gọi sàn (kéo
    // nguyên danh mục 300-400 SKU cho một màn trống là dính rate limit vô ích).
    const linkedCount = await prisma.channelProduct.count({
      where: {
        channelId: channel.id,
        productId: { not: null },
        externalId: { not: null },
        status: "ACTIVE",
      },
    });
    if (linkedCount === 0) {
      const unlinked = await prisma.channelProduct.count({
        where: { channelId: channel.id, productId: null, status: "ACTIVE" },
      });
      res.json({
        channel: { id: channel.id, channelName: channel.channelName, shopName: channel.shopName },
        refreshed: false,
        refreshError: null,
        safetyStockDefault: await getSafetyStockDefault(req.ownerId!),
        summary: { total: 0, match: 0, up: 0, down: 0, unknown: 0, willZero: 0, unlinked },
        items: [],
        truncated: false,
      });
      return;
    }

    // Đọc tồn sàn mới nhất CHỈ cho SKU đã nối — số cũ trong DB có thể đã lệch
    // vì bán/sửa tay trên sàn. Lỗi (token/rate limit) thì vẫn hiện số cũ + báo rõ.
    let refreshed = true;
    let refreshError: string | null = null;
    try {
      await refreshLinkedChannelStock(channel);
    } catch (err) {
      refreshed = false;
      refreshError = err instanceof Error ? err.message : "Không đọc được tồn sàn";
    }

    const [rows, safetyDefault, unlinkedCount, pending] = await Promise.all([
      prisma.channelProduct.findMany({
        where: {
          channelId: channel.id,
          productId: { not: null },
          externalId: { not: null },
          status: "ACTIVE",
        },
        select: {
          channelSku: true,
          productName: true,
          channelStock: true,
          channelReservedStock: true,
          lastSyncedAt: true,
          product: {
            select: {
              skuCode: true,
              productName: true,
              quantityInStock: true,
              holdQuantity: true,
              safetyStock: true,
              promoHoldQuantity: true,
            },
          },
        },
        orderBy: { channelSku: "asc" },
      }),
      getSafetyStockDefault(req.ownerId!),
      prisma.channelProduct.count({
        where: { channelId: channel.id, productId: null, status: "ACTIVE" },
      }),
      prisma.stockPushJob.findMany({
        where: { channelId: channel.id },
        select: { channelSku: true },
      }),
    ]);
    const pendingSkus = new Set(pending.map((p) => p.channelSku));

    type PreviewState = "match" | "up" | "down" | "unknown";
    const items = rows.map((r) => {
      const hubsell = channelPushValue(r.product!, safetyDefault, r, channel);
      const onChannel = r.channelStock;
      let state: PreviewState = "unknown";
      if (onChannel !== null) {
        state = hubsell === onChannel ? "match" : hubsell > onChannel ? "up" : "down";
      }
      return {
        channelSku: r.channelSku,
        channelProductName: r.productName,
        skuCode: r.product!.skuCode,
        productName: r.product!.productName,
        quantityInStock: r.product!.quantityInStock,
        holdQuantity: r.product!.holdQuantity,
        safetyStock: r.product!.safetyStock ?? safetyDefault,
        hubsell,
        onChannel,
        state,
        pending: pendingSkus.has(r.channelSku),
      };
    });
    // Lệch lên đầu (về 0 trước — nguy hiểm nhất), khớp xếp cuối.
    const rank: Record<PreviewState, number> = { down: 0, up: 1, unknown: 2, match: 3 };
    items.sort((a, b) => {
      if (a.state !== b.state) return rank[a.state] - rank[b.state];
      if (a.state === "down") return a.hubsell - b.hubsell;
      return a.channelSku.localeCompare(b.channelSku);
    });

    const summary = {
      total: items.length,
      match: items.filter((i) => i.state === "match").length,
      up: items.filter((i) => i.state === "up").length,
      down: items.filter((i) => i.state === "down").length,
      unknown: items.filter((i) => i.state === "unknown").length,
      /// SKU sẽ bị đẩy về 0 dù sàn đang còn hàng — dấu hiệu kho Hubsell chưa nhập tồn.
      willZero: items.filter((i) => i.hubsell === 0 && (i.onChannel ?? 0) > 0).length,
      unlinked: unlinkedCount,
    };

    res.json({
      channel: { id: channel.id, channelName: channel.channelName, shopName: channel.shopName },
      refreshed,
      refreshError,
      safetyStockDefault: safetyDefault,
      summary,
      items: items.slice(0, 500),
      truncated: items.length > 500,
    });
  } catch (err) {
    next(err);
  }
});

// PUT /api/inventory/sync-channels/:id — Body: { enabled: boolean }
// BẬT: ghi cờ + đẩy (force) toàn bộ SKU đã liên kết của gian về khớp Hubsell
// ngay một lượt. TẮT: hạ cờ + rút job tự động còn chờ của gian (job sync tay
// giữ nguyên vì là ý chí người dùng).
router.put("/sync-channels/:id", async (req: AuthRequest, res, next) => {
  try {
    if (!requireShopOwner(req, res)) return;
    const { enabled } = req.body ?? {};
    if (typeof enabled !== "boolean") {
      res.status(400).json({ error: "enabled phải là true/false" });
      return;
    }
    const channel = await findSyncChannel(req.ownerId!, req.params.id);
    if (!channel) {
      res.status(404).json({ error: "Không tìm thấy gian hàng (hoặc gian chưa kết nối API)" });
      return;
    }

    await prisma.channel.update({
      where: { id: channel.id },
      data: {
        stockSyncEnabled: enabled,
        ...(enabled && !channel.stockSyncEnabled ? { stockSyncEnabledAt: new Date() } : {}),
      },
    });
    // Bật / tắt CẢ GIAN là thao tác hàng loạt: xóa mọi ghi đè riêng từng phân loại của gian
    // (06/11/2026) để sau lượt này mọi phân loại đã nối cùng một trạng thái với gian.
    await prisma.channelProduct.updateMany({
      where: { channelId: channel.id, stockSyncEnabled: { not: null } },
      data: { stockSyncEnabled: null },
    });

    let queued = 0;
    if (enabled) {
      queued = (
        await enqueueStockPushForChannel(channel.id, `bật đồng bộ tồn gian "${channel.shopName}"`)
      ).queued;
    } else {
      await prisma.stockPushJob.deleteMany({
        where: { channelId: channel.id, forced: false, status: StockPushStatus.PENDING },
      });
    }

    await prisma.opsActivity.create({
      data: {
        ownerId: req.ownerId!,
        tag: "channel",
        message: enabled
          ? `🔗 Đã BẬT đồng bộ tồn kho cho gian "${channel.shopName}" — ${queued} SKU đang được đẩy về khớp Hubsell.`
          : `⏸️ Đã TẮT đồng bộ tồn kho cho gian "${channel.shopName}" — tồn trên gian này không còn tự cập nhật theo Hubsell.`,
      },
    });

    res.json({ id: channel.id, stockSyncEnabled: enabled, queued });
  } catch (err) {
    next(err);
  }
});

// POST /api/inventory/sync-channels/:id/reconcile — "Đối soát ngay" một gian:
// đọc tồn sàn thật, SKU nào lệch với "có thể bán" thì xếp job đẩy lại (chỉ
// gian đang BẬT; gian tắt chỉ báo số lệch, không đẩy).
router.post("/sync-channels/:id/reconcile", async (req: AuthRequest, res, next) => {
  try {
    if (!requireShopOwner(req, res)) return;
    const channel = await findSyncChannel(req.ownerId!, req.params.id);
    if (!channel) {
      res.status(404).json({ error: "Không tìm thấy gian hàng (hoặc gian chưa kết nối API)" });
      return;
    }
    const r = await reconcileChannelStock(channel, "đối soát tay");
    res.json(r);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Không đối soát được";
    res.status(502).json({ error: `Không đọc được tồn từ sàn: ${msg}` });
  }
});

// POST /api/inventory/sync-all — nút [Sync ngay toàn bộ]: đẩy lại tồn khả dụng
// của MỌI SKU đã liên kết lên các gian ĐANG BẬT đồng bộ. Anh Trung chốt 28/09:
// gian TẮT (chưa qua màn so sánh) không bao giờ bị ghi đè, kể cả sync tay —
// trước đó nút này force cả gian tắt, khách để hết TẮT rồi bấm vẫn bị đè tồn.
router.post("/sync-all", async (req: AuthRequest, res, next) => {
  try {
    if (!requireShopOwner(req, res)) return;
    const enabledChannels = await prisma.channel.count({
      where: {
        userId: req.ownerId!,
        status: "ACTIVE",
        refreshToken: { not: null },
        channelName: { in: PUSHABLE_CHANNELS },
        stockSyncEnabled: true,
      },
    });
    const r =
      enabledChannels > 0
        ? await enqueueStockPushForOwner(req.ownerId!, "sync tay toàn bộ", { force: false })
        : { queued: 0 };
    res.json({ queued: r.queued, enabledChannels });
  } catch (err) {
    next(err);
  }
});

// GET /api/inventory/sync-pending — số job còn chờ trong hàng đợi (UI poll
// để vẽ tiến độ sau khi bấm sync toàn bộ; nhẹ, gọi mỗi vài giây được).
router.get("/sync-pending", async (req: AuthRequest, res, next) => {
  try {
    if (!requireShopOwner(req, res)) return;
    res.json({ pending: await countPendingJobs(req.ownerId!) });
  } catch (err) {
    next(err);
  }
});

export default router;
