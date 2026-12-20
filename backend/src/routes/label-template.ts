// ============================================================
// TÙY CHỈNH PHIẾU IN — /api/orders/label-template (19/11/2026,
// docs/MOBILE-CHUAN-BI-HANG-IN-PHIEU.md mục 5)
//
// Mẫu chèn thông tin lên vận đơn của sàn, mỗi chủ shop một mẫu cho mỗi sàn
// (User.labelTemplates). Mẫu áp ở route in POST /api/orders/bulk/labels nên in từ web hay
// từ app đều ra cùng một phiếu.
//
//   GET  /            mẫu hiện tại của từng sàn + sàn nào đã hỗ trợ + giới hạn
//   PUT  /            { platform, template } — CHỈ CHỦ SHOP (nhân viên chỉ xem)
//   POST /preview     { platform, template, lines? } → PDF phiếu MẪU đã chèn (không gọi sàn)
//
// 09/12/2026 — MẪU THEO KHỐI (docs/CHU-THICH-VAN-DON-KHAO-SAT.md mục 10.13). Ba đường trên là
// của app 1.5.0 → 1.6.1 và GIỮ NGUYÊN khuôn dữ liệu (lớp tương thích: shop đã lưu mẫu mới thì
// app cũ đọc / ghi qua phép đổi ở services/label-print/template/legacy.ts). Đường mới:
//
//   GET    /v2                 mẫu Mặc định + mẫu riêng + gian + sàn nào đã có khuôn tem
//   PUT    /v2/default         { template } — lưu mẫu Mặc định (áp mọi gian chưa có mẫu riêng)
//   POST   /v2/overrides       { name?, template, channelIds } — mẫu riêng cho vài gian
//   PUT    /v2/overrides/:id   { name?, template?, channelIds? }
//   DELETE /v2/overrides/:id   gian đang gán quay về mẫu Mặc định
//   POST   /v2/preview         { platform, template, sample?, format? } → lệnh vẽ (JSON) hoặc PDF
//                              trên TEM MẪU với ĐƠN MẪU — không gọi sàn, không đọc đơn của shop
// Ghi: CHỈ CHỦ SHOP. Mọi truy vấn mẫu nằm ở services/label-print/template-store.ts.
//
// Mount TRƯỚC /api/orders trong app.ts (router đơn có /:id). Cùng chuỗi gác:
// requireAuth + requirePermission("orders").
// ============================================================

import { Router } from "express";
import { ChannelName, Prisma, Role } from "@prisma/client";
import { channelScope } from "../lib/channel-filter";
import { prisma } from "../lib/prisma";
import type { AuthRequest } from "../middleware/auth";
import { annotatableCarriers, layoutCarriers, notesOnlyScope, platformHasMold, platformLayouts, printableCarriers, sampleMoldsAllowed } from "../services/label-print/molds/resolve";
import { TAIL_ONLY_INSIDE } from "../config/label-molds";
import { previewOps, previewPdf } from "../services/label-print/preview";
import { PRINT_SAMPLES } from "../services/label-print/samples";
import { SHOP_MESSAGE_MAX } from "../services/label-print/template/content-rules";
import {
  legacyCanPlace,
  legacyToPrintTemplate,
  mergeLegacyIntoPrint,
  printToLegacyTemplate,
} from "../services/label-print/template/legacy";
import { DEFAULT_PRINT_TEMPLATE, PRINT_LAYOUTS, parsePrintTemplate } from "../services/label-print/template/schema";
import {
  createOverride,
  deleteOverride,
  listOverrides,
  listTemplateChannels,
  loadOwnerTemplateSet,
  OVERRIDE_MAX,
  saveDefaultTemplate,
  TEMPLATE_NAME_MAX,
  updateDefaultIfExists,
  updateOverride,
  type OverrideError,
} from "../services/label-print/template-store";
import { buildFakeLabelPdf } from "../services/fulfillment/fake-label-pdf";
import {
  autoDetectEnabled,
  MANUAL_ZONE_MAX_MM,
  MANUAL_ZONE_MIN_MM,
  NOTE_MAX,
  OVERLAY_PLATFORMS,
  overlayLabels,
  overlaySupported,
  parseLabelTemplate,
  DEFAULT_LABEL_TEMPLATE,
  type LabelTemplate,
} from "../services/label-overlay";

const router = Router();

/** Thứ tự hiện trên màn cài đặt. */
const PLATFORMS: ChannelName[] = [ChannelName.TIKTOK, ChannelName.SHOPEE, ChannelName.LAZADA];

function readPlatform(raw: unknown): ChannelName | null {
  return typeof raw === "string" && (PLATFORMS as string[]).includes(raw) ? (raw as ChannelName) : null;
}

router.get("/", async (req: AuthRequest, res, next) => {
  try {
    // Shop đã lưu mẫu Mặc định bản mới → app cũ thấy mẫu đó đổi về khuôn cũ; chưa lưu → mẫu cũ y nguyên.
    const set = await loadOwnerTemplateSet(req.ownerId!);
    const saved: Partial<Record<ChannelName, LabelTemplate>> = {};
    for (const p of OVERLAY_PLATFORMS) {
      saved[p] = set.defaultTemplate ? printToLegacyTemplate(set.defaultTemplate, set.legacy[p]) : set.legacy[p];
    }
    res.json({
      canEdit: req.userRole === Role.ADMIN,
      // Máy chủ có tự dò vùng bảng sản phẩm không. Không thì mẫu PHẢI có chiều cao vùng chèn
      // (manualZoneMm) mới chèn được — màn cài đặt đưa ô đó lên phần chính.
      autoDetect: autoDetectEnabled(),
      limits: { noteMax: NOTE_MAX, zoneMinMm: MANUAL_ZONE_MIN_MM, zoneMaxMm: MANUAL_ZONE_MAX_MM },
      platforms: PLATFORMS.map((platform) => ({
        platform,
        supported: overlaySupported(platform),
        template: saved[platform] ?? DEFAULT_LABEL_TEMPLATE,
      })),
    });
  } catch (err) {
    next(err);
  }
});

router.put("/", async (req: AuthRequest, res, next) => {
  try {
    if (req.userRole !== Role.ADMIN) {
      res.status(403).json({ error: "Chỉ chủ shop đổi được mẫu phiếu in" });
      return;
    }
    const platform = readPlatform(req.body?.platform);
    if (!platform || !overlaySupported(platform)) {
      res.status(400).json({ error: "Sàn này chưa hỗ trợ tùy chỉnh phiếu in" });
      return;
    }
    const template = parseLabelTemplate(req.body?.template);
    const owner = await prisma.user.findUnique({
      where: { id: req.ownerId! },
      select: { labelTemplates: true },
    });
    const current =
      owner?.labelTemplates && typeof owner.labelTemplates === "object" && !Array.isArray(owner.labelTemplates)
        ? (owner.labelTemplates as Record<string, unknown>)
        : {};
    // Chỉ giữ khóa của sàn đã hỗ trợ — không để rác tích trong cột JSON.
    const nextValue: Record<string, unknown> = {};
    for (const p of OVERLAY_PLATFORMS) {
      if (p === platform) nextValue[p] = template;
      else if (current[p]) nextValue[p] = parseLabelTemplate(current[p]);
    }
    await prisma.user.update({
      where: { id: req.ownerId! },
      data: { labelTemplates: nextValue as Prisma.InputJsonObject },
    });
    // Shop đã có mẫu Mặc định bản mới → đó mới là mẫu đang in: cập nhật đúng các ô app cũ biết
    // (bật / tắt, cột bảng, dòng nhắn), giữ nguyên các khối mới. Chưa có thì KHÔNG tạo — shop
    // vẫn chạy mẫu cũ theo sàn.
    const set = await loadOwnerTemplateSet(req.ownerId!);
    if (set.defaultTemplate) {
      await updateDefaultIfExists(req.ownerId!, req.userId!, mergeLegacyIntoPrint(set.defaultTemplate, template));
    }
    console.log(
      `[label-overlay] chủ shop ${req.ownerId} ${template.enabled ? "BẬT" : "TẮT"} mẫu phiếu ${platform}` +
        ` (sku=${template.showSku} phanLoai=${template.showVariant} ten=${template.showName}` +
        ` nhan=${template.note ? "có" : "không"} motTo=${template.onePage} vung=${template.manualZoneMm ?? "tự dò"})`
    );
    res.json({ platform, template });
  } catch (err) {
    next(err);
  }
});

/** Dòng hàng mẫu cho phiếu xem thử — tên chung chung, không lấy dữ liệu của shop. */
const SAMPLE_LINES = [
  { productName: "Áo thun nam cổ tròn cotton 100% form rộng", variantName: "Đen, L", channelSku: "AT01-DEN-L", quantity: 2 },
  { productName: "Áo thun nam cổ tròn cotton 100% form rộng", variantName: "Trắng, M", channelSku: "AT01-TRANG-M", quantity: 1 },
  { productName: "Quần short kaki túi hộp ống rộng", variantName: "Be, 30", channelSku: "QS07-BE-30", quantity: 1 },
  { productName: "Tất cổ ngắn khử mùi (combo 5 đôi)", variantName: null, channelSku: "TAT-C5", quantity: 3 },
  { productName: "Thắt lưng da khóa tự động", variantName: "Nâu", channelSku: "TL02-NAU", quantity: 1 },
  { productName: "Mũ lưỡi trai thêu chữ", variantName: "Xanh rêu", channelSku: "MU11-XR", quantity: 1 },
  { productName: "Ví da nam dáng ngang", variantName: "Đen", channelSku: "VI03-DEN", quantity: 1 },
  { productName: "Túi đeo chéo dáng hộp chống nước", variantName: "Xám", channelSku: "TC088-XAM", quantity: 1 },
];

router.post("/preview", async (req: AuthRequest, res, next) => {
  try {
    const platform = readPlatform(req.body?.platform);
    if (!platform || !overlaySupported(platform)) {
      res.status(400).json({ error: "Sàn này chưa hỗ trợ tùy chỉnh phiếu in" });
      return;
    }
    const template = { ...parseLabelTemplate(req.body?.template), enabled: true };
    const want = Number(req.body?.lines);
    const count = Number.isFinite(want) ? Math.min(40, Math.max(1, Math.round(want))) : 6;
    const items = Array.from({ length: count }, (_, i) => {
      const base = SAMPLE_LINES[i % SAMPLE_LINES.length];
      const round = Math.floor(i / SAMPLE_LINES.length);
      return round === 0 ? base : { ...base, channelSku: `${base.channelSku}-${round + 1}` };
    });
    const label = await buildFakeLabelPdf({
      platform,
      shopName: "Gian hàng mẫu",
      orderCode: "580000000000000001",
      trackingCode: "860000000001",
      carrierName: "J&T Express",
      items: items.map((i) => ({ name: i.productName, variant: i.variantName, sku: i.channelSku, quantity: i.quantity })),
    });
    const done = await overlayLabels({
      platform,
      template,
      pdfs: new Map([["sample", Buffer.from(label)]]),
      itemsByOrder: new Map([["sample", items]]),
    });
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", 'inline; filename="hubsell-phieu-mau.pdf"');
    res.send(done.pdfs.get("sample"));
  } catch (err) {
    next(err);
  }
});

// ============================================================
// MẪU THEO KHỐI — /v2
// ============================================================

function ownerOnly(req: AuthRequest, res: import("express").Response): boolean {
  if (req.userRole === Role.ADMIN) return true;
  res.status(403).json({ error: "Chỉ chủ shop đổi được mẫu phiếu in" });
  return false;
}

const OVERRIDE_ERROR: Record<OverrideError, { status: number; error: string }> = {
  limit: { status: 409, error: `Mỗi shop tối đa ${OVERRIDE_MAX} mẫu riêng` },
  "not-found": { status: 404, error: "Không tìm thấy mẫu riêng này" },
  "bad-channel": { status: 400, error: "Danh sách gian không hợp lệ" },
};

router.get("/v2", async (req: AuthRequest, res, next) => {
  try {
    const ownerId = req.ownerId!;
    const [set, overrides, channels] = await Promise.all([
      loadOwnerTemplateSet(ownerId),
      listOverrides(ownerId),
      listTemplateChannels(ownerId, channelScope(req)),
    ]);
    // Chưa lưu mẫu mới: màn mở ra với ĐÚNG thứ shop đang in (mẫu cũ đang bật của app), không
    // thì mặc định. `saved = false` để màn biết chưa có gì được lưu ở bản mới.
    const legacy = OVERLAY_PLATFORMS.map((p) => set.legacy[p]).find((t) => t?.enabled);
    const allowSample = sampleMoldsAllowed();
    res.json({
      canEdit: req.userRole === Role.ADMIN,
      limits: { shopMessageMax: SHOP_MESSAGE_MAX, overrideMax: OVERRIDE_MAX, nameMax: TEMPLATE_NAME_MAX },
      saved: set.defaultTemplate !== null,
      fromLegacy: set.defaultTemplate === null && Boolean(legacy),
      template: set.defaultTemplate ?? (legacy ? legacyToPrintTemplate(legacy) : DEFAULT_PRINT_TEMPLATE),
      platforms: PLATFORMS.map((platform) => ({
        platform,
        // Sàn đã có khuôn tem → in được đủ các khối. Chưa có mà `legacy` = true thì chỉ in được
        // bảng sản phẩm + dòng nhắn (bộ chèn cũ, và shop này đã có chỗ đặt bảng). Cả hai false =
        // in nguyên phiếu sàn.
        ready: platformHasMold(platform, { allowSample }),
        // Khuôn thật của sàn chỉ áp cho vài hãng vận chuyển (Shopee: mỗi hãng một bố cục tem) →
        // màn nói rõ đơn hãng nào in được. null = mọi hãng. Máy dev dùng khuôn mẫu = mọi hãng.
        carriers: allowSample ? null : annotatableCarriers(platform),
        // Như `carriers` nhưng THEO KIỂU MẪU đang chọn (20/12/2026): mẫu có bảng sản phẩm in được với mọi hãng đã có
        // khuôn, mẫu Chuẩn của Shopee chỉ với hãng có chân tem. Màn bản mới đọc trường này; app bản cũ vẫn đọc `carriers`.
        printCarriers: allowSample ? null : Object.fromEntries(PRINT_LAYOUTS.map((l) => [l, printableCarriers(platform, l)])),
        // Mẫu Chuẩn của sàn này giữ nguyên ô hàng hóa: chỉ chèn ghi chú + dòng nhắn ở đuôi tem (bảng sản phẩm, các dấu
        // không in ở mẫu Chuẩn) → màn nói rõ với khách.
        tailOnlyInside: TAIL_ONLY_INSIDE.includes(platform) && platformHasMold(platform, { allowSample }),
        // Kiểu mẫu in ra được thật với sàn này (khuôn đã đo chỗ cho kiểu đó). Kiểu chưa có → in theo "inside".
        layouts: platformLayouts(platform, { allowSample }),
        // Kiểu mẫu chỉ in được với vài hãng của sàn (vd mẫu khuyết: mới có Shopee · SPX Express) → màn nói rõ.
        layoutCarriers: Object.fromEntries(
          platformLayouts(platform, { allowSample })
            .filter((l) => l !== "inside")
            .map((l) => [l, layoutCarriers(platform, l, { allowSample })])
        ),
        legacy: overlaySupported(platform) && legacyCanPlace(set.legacy[platform], autoDetectEnabled()),
        // MẪU "CHỈ IN GHI CHÚ" (công tắc riêng, không cần bật tùy chỉnh): null = sàn chưa có; `carriers` = hãng
        // vận chuyển in được (null = mọi hãng).
        notes: notesOnlyScope(platform, { allowSample }),
      })),
      overrides,
      channels: channels.map((c) => ({
        id: c.id,
        shopName: c.shopName,
        platform: c.channelName,
        templateId: overrides.some((o) => o.id === c.labelTemplateId) ? c.labelTemplateId : null,
      })),
      samples: PRINT_SAMPLES.map((s) => ({ key: s.key, title: s.title })),
    });
  } catch (err) {
    next(err);
  }
});

router.put("/v2/default", async (req: AuthRequest, res, next) => {
  try {
    if (!ownerOnly(req, res)) return;
    const template = await saveDefaultTemplate(req.ownerId!, req.userId!, req.body?.template);
    console.log(
      `[label-print] chủ shop ${req.ownerId} ${template.enabled ? "BẬT" : "TẮT"} mẫu Mặc định` +
        ` (ghiChu=${template.orderNotes} bang=${template.pickTable.on} mon=${template.itemCount} hoaToc=${template.express}` +
        ` khachNhan=${template.buyerNote} shopGhi=${template.sellerNote} gioIn=${template.printedAt}` +
        ` nhan=${template.shopMessage ? "có" : "không"})`
    );
    res.json({ template });
  } catch (err) {
    next(err);
  }
});

router.post("/v2/overrides", async (req: AuthRequest, res, next) => {
  try {
    if (!ownerOnly(req, res)) return;
    const done = await createOverride(req.ownerId!, req.userId!, req.body ?? {});
    if (!done.ok) {
      res.status(OVERRIDE_ERROR[done.error].status).json({ error: OVERRIDE_ERROR[done.error].error });
      return;
    }
    res.status(201).json({ id: done.id });
  } catch (err) {
    next(err);
  }
});

router.put("/v2/overrides/:id", async (req: AuthRequest, res, next) => {
  try {
    if (!ownerOnly(req, res)) return;
    const done = await updateOverride(req.ownerId!, req.userId!, String(req.params.id), req.body ?? {});
    if (!done.ok) {
      res.status(OVERRIDE_ERROR[done.error].status).json({ error: OVERRIDE_ERROR[done.error].error });
      return;
    }
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

router.delete("/v2/overrides/:id", async (req: AuthRequest, res, next) => {
  try {
    if (!ownerOnly(req, res)) return;
    if (!(await deleteOverride(req.ownerId!, String(req.params.id)))) {
      res.status(404).json({ error: OVERRIDE_ERROR["not-found"].error });
      return;
    }
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

router.post("/v2/preview", async (req: AuthRequest, res, next) => {
  try {
    const platform = readPlatform(req.body?.platform);
    if (!platform) {
      res.status(400).json({ error: "Thiếu sàn cần xem trước" });
      return;
    }
    // Xem trước luôn vẽ trên TEM MẪU, nhưng chỉ theo kiểu mẫu mà sàn này IN RA ĐƯỢC THẬT (khuôn thật
    // đã đo chỗ) — kiểu chưa có thì vẽ theo "inside", đúng thứ khách sẽ nhận.
    const parsed = parsePrintTemplate(req.body?.template);
    const layouts = platformLayouts(platform, { allowSample: sampleMoldsAllowed() });
    const template = { ...parsed, layout: layouts.includes(parsed.layout) ? parsed.layout : ("inside" as const) };
    if (req.body?.format === "pdf") {
      const pdf = await previewPdf(platform, template, req.body?.sample);
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", 'inline; filename="hubsell-phieu-mau.pdf"');
      res.send(pdf);
      return;
    }
    const ops = await previewOps(platform, template, req.body?.sample);
    if (!ops) {
      res.status(404).json({ error: "Sàn này chưa có tem mẫu để xem trước" });
      return;
    }
    res.json(ops);
  } catch (err) {
    next(err);
  }
});

export default router;
