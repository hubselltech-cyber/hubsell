import { Router, type Response } from "express";
import crypto from "crypto";
import { ChannelName, type Channel } from "@prisma/client";
import { DISCONNECT_REASON } from "../integrations/channel-disconnect";
import { onLightLane } from "../lib/light-lane";
import { prisma } from "../lib/prisma";
import { AUTO_ARRANGE_LANE, AUTO_ARRANGE_STREAM } from "../lib/auto-arrange";
import { countByChannel } from "../services/channel-counts";
import { respondHibernated } from "../services/plan-hibernation";
import { HISTORY_BACKFILL_NOTICE } from "../services/sync-schedule";
import {
  HISTORY_INITIAL_WINDOW_SEC,
  HISTORY_MANUAL_DAYS,
  historyModeFor,
  historyProgress,
  requestManualHistory,
} from "../services/history-cursor";
import { requireAdmin, type AuthRequest } from "../middleware/auth";
import {
  CHANNEL_LABEL,
  PLATFORM_FEE_RATE,
  TOKEN_PREFIX,
} from "../marketplace/mockMarketplace";
import {
  buildAuthorizeUrl,
  expireToDate,
  isTikTokConfigured,
} from "../integrations/tiktok/config";
import {
  getAccessToken,
  getAuthorizedShops,
  type TikTokTokenData,
} from "../integrations/tiktok/client";
import {
  syncTiktokOrders,
  syncTiktokSettlements,
  syncTiktokUnsettledEstimates,
} from "../integrations/tiktok/service";
import { backfillTiktokPriceDetails } from "../integrations/tiktok/price-detail";
import { tiktokNeedsReauthForStockPush } from "../integrations/tiktok/scopes";
import {
  isLazadaConfigured,
  buildAuthorizeUrl as buildLazadaAuthorizeUrl,
  getLazadaSubscribeUrl,
} from "../integrations/lazada/config";
import {
  signOauthState as signLazadaState,
  handleLazadaCallback,
  syncLazadaOrders,
  syncLazadaSettlements,
} from "../integrations/lazada/service";
import {
  isShopeeConfigured,
  getShopeeConfig,
  getShopeeAuthFlow,
} from "../integrations/shopee/config";
import {
  buildAuthorizeUrl as buildShopeeAuthorizeUrl,
  buildLegacyAuthorizeUrl as buildShopeeLegacyAuthorizeUrl,
} from "../integrations/shopee/client";
import {
  handleShopeeCallback,
  signOauthState as signShopeeState,
  syncShopeeOrders,
} from "../integrations/shopee/service";
import {
  syncShopeePendingEscrowEstimates,
  syncShopeeSettlements,
} from "../integrations/shopee/settlements";
import { deleteChannelWithin } from "../services/channel-delete";
import { POS_CHANNEL_LOCKED } from "../services/pos-channel";
import { syncShopeeAdsSpend } from "../integrations/shopee/ads-spend";
import { getEscrowDetail } from "../integrations/shopee/client";
import { getValidShopeeAccessToken } from "../integrations/shopee/service";
import {
  assertChannelSlot,
  invalidatePlanState,
  respondPlanLimit,
} from "../services/plan-enforcement";
import { TIKTOK_APP_STATE_PREFIX } from "../integrations/app-return";
import { labelArchiveAllowed } from "../services/label-archive";

/** `?client=app` = app mobile xin link → callback nảy về deep link của app (lát 2, 28/10/2026). */
function oauthClient(req: AuthRequest): "app" | undefined {
  return req.query.client === "app" ? "app" : undefined;
}

const router = Router();

const CONNECTABLE: ChannelName[] = [
  ChannelName.SHOPEE,
  ChannelName.LAZADA,
  ChannelName.TIKTOK,
  ChannelName.OFFLINE,
];

/**
 * Hình dạng gian trả ra ngoài. KHÔNG bao giờ trả secret (refreshToken, shopCipher);
 * apiToken chỉ Admin thấy (giữ hành vi cũ). Còn lại phơi cờ tiện cho giao diện.
 */
function publicChannel(c: Channel, isAdmin: boolean) {
  const {
    refreshToken: _rt,
    shopCipher: _sc,
    accessTokenExpireAt,
    refreshTokenExpireAt,
    apiToken,
    ...safe
  } = c;
  return {
    ...safe,
    apiToken: isAdmin ? apiToken : null,
    // Đã nối API thật (OAuth) hay chỉ là gian giả lập/thủ công. Dùng
    // refreshToken làm dấu hiệu chung cho MỌI sàn (TikTok có shop_cipher,
    // Shopee thì không — nhưng cả hai đều có refreshToken khi nối thật).
    apiConnected: Boolean(c.refreshToken),
    accessTokenExpireAt,
    // Hạn ủy quyền (ngày, không phải secret) — Lazada app ISV: token sống
    // theo kỳ đăng ký dịch vụ 6 tháng, FE hiện "Kỳ dịch vụ đến…" + nút Gia hạn.
    refreshTokenExpireAt,
    // Gian TikTok ủy quyền TRƯỚC khi app Hubsell bật quyền sửa tồn (12/10/2026):
    // token cũ không có quyền → trang Kênh bán hiện nút Kết nối lại dù gian
    // đang hoạt động (integrations/tiktok/scopes.ts).
    needsReauth: tiktokNeedsReauthForStockPush(c),
    // Lưu vận đơn đã in (06/11/2026): chủ shop này có được thấy / gạt công tắc không — kho tệp đã
    // cấu hình VÀ được mở cho chủ shop (labelArchiveAllowed — chỗ chặn duy nhất của tính năng).
    labelArchiveAvailable: labelArchiveAllowed(c.userId),
    // Tiến độ nạp lịch sử theo mốc (lát 3.10c): trang Kênh bán hiện tiến độ, ba báo cáo hiện
    // một dòng khi kỳ đang xem chạm vùng chưa nạp. Gian không đi nhánh mốc → phase "none".
    history: historyProgress(c),
  };
}

// GET /api/channels — kênh bán của shop. Staff cũng được xem (cần cho bộ lọc
// đơn hàng) nhưng KHÔNG thấy apiToken.
// `?withCounts=1` (chỉ trang Kênh bán): kèm `_count` {orders, channelProducts}
// + `matchedProductCount`, đếm theo chỉ mục channelId (services/channel-counts.ts).
// Mặc định KHÔNG đếm — banner mất ủy quyền + bộ lọc kênh gọi route này ở mọi
// trang, trước 28/10/2026 mỗi lượt gom cả bảng Order + ChannelProduct 3–10 s.
router.get("/", async (req: AuthRequest, res, next) => {
  try {
    // Danh sách gian được mọi màn hỏi (banner mất ủy quyền, bộ lọc gian) → đi LÀN NHẸ (lib/light-lane.ts). Phần đếm
    // đơn / sản phẩm của `?withCounts=1` đọc bảng lớn nên vẫn ở bể chính.
    const ownerId = req.ownerId!;
    const allowedChannelIds = req.allowedChannelIds;
    const channels = await onLightLane("channels.list", (db) =>
      db.channel.findMany({
        where: {
          userId: ownerId,
          // Nhân viên bị giới hạn kênh chỉ thấy các kênh được gán
          ...(allowedChannelIds ? { id: { in: allowedChannelIds } } : {}),
        },
        orderBy: { createdAt: "desc" },
      })
    );
    const withCounts = req.query.withCounts === "1";
    const counts = withCounts ? await countByChannel(channels.map((c) => c.id)) : null;

    const isAdmin = req.userRole === "ADMIN";
    res.json(
      channels.map((c) => {
        const base = publicChannel(c, isAdmin);
        if (!counts) return base;
        const n = counts.get(c.id)!;
        return {
          ...base,
          _count: { orders: n.orders, channelProducts: n.channelProducts },
          matchedProductCount: n.matchedProducts,
        };
      })
    );
  } catch (err) {
    next(err);
  }
});

// POST /api/channels — tạo gian hàng KHÔNG qua OAuth.
// Từ 09/10/2026 CHỈ quản trị nền tảng mới dùng được (kể cả OFFLINE). Shopee/Lazada/
// TikTok bắt buộc đi luồng ủy quyền thật (/shopee/auth-url, /lazada/auth-url,
// /tiktok/auth-url) — token giả lập `shp_/laz_/ttk_` (di sản thời chưa có
// OAuth) chỉ còn dành cho QUẢN TRỊ NỀN TẢNG để demo/giả lập đơn; 15/09/2026
// phát hiện tài khoản test cũ trên production còn gian Shopee ảo "Đang hoạt
// động" 0 đơn gây hiểu lầm nên bịt lại.
router.post("/", requireAdmin, async (req: AuthRequest, res, next) => {
  try {
    const { channelName, shopName } = req.body ?? {};
    if (!CONNECTABLE.includes(channelName)) {
      res.status(400).json({
        error: "Kênh không hợp lệ. Chọn một trong: SHOPEE, LAZADA, TIKTOK, OFFLINE",
      });
      return;
    }
    const name = channelName as ChannelName;
    if (!req.isPlatformAdmin) {
      // 09/10/2026: gian OFFLINE cũng đóng với chủ shop thường — chưa có luồng
      // nhập đơn tay nên gian này 0 đơn, chỉ làm nhiễu HQ (2 gian do khách bấm
      // thử). Khi làm tính năng bán tại quầy thì mở lại kèm tên rõ nghĩa.
      res.status(403).json({
        error:
          name === ChannelName.OFFLINE
            ? "Gian Offline (bán ngoài sàn) tạm chưa mở. Hãy kết nối Shopee, Lazada hoặc TikTok."
            : `Gian ${CHANNEL_LABEL[name]} phải kết nối bằng cách ủy quyền trên sàn. Bấm "Kết nối gian hàng" và chọn ${CHANNEL_LABEL[name]}.`,
      });
      return;
    }

    // Tên gian hàng là thứ phân biệt hai shop trên cùng một sàn. Không có tên
    // thì lấy tên sàn làm mặc định (trường hợp shop chỉ có một gian).
    const finalShopName =
      typeof shopName === "string" && shopName.trim()
        ? shopName.trim()
        : CHANNEL_LABEL[name];
    if (finalShopName.length > 60) {
      res.status(400).json({ error: "Tên gian hàng tối đa 60 ký tự" });
      return;
    }

    // MỘT SÀN CÓ THỂ CÓ NHIỀU GIAN HÀNG — chỉ chặn khi TRÙNG TÊN trong cùng
    // sàn, vì lúc đó chủ shop không phân biệt được hai gian trên giao diện.
    const existing = await prisma.channel.findFirst({
      where: {
        userId: req.ownerId!,
        channelName: name,
        shopName: finalShopName,
      },
    });

    const apiToken = `${TOKEN_PREFIX[name]}_${crypto.randomBytes(20).toString("hex")}`;

    if (existing) {
      if (existing.status === "ACTIVE") {
        res.status(409).json({
          error: `Đã có gian hàng "${finalShopName}" trên ${CHANNEL_LABEL[name]}. Đặt tên khác để kết nối thêm gian.`,
        });
        return;
      }
      // Đã từng ngắt kết nối → kết nối lại với token mới
      const reconnected = await prisma.channel.update({
        where: { id: existing.id },
        data: {
          status: "ACTIVE",
          disconnectedAt: null, // nối lại → tắt đồng hồ ẩn khỏi bảng dòng tiền
          disconnectReason: null,
          authRejectCount: 0,
          authRejectSince: null,
          authLostReason: null,
          apiToken,
          feeRate: PLATFORM_FEE_RATE[name],
        },
      });
      res.json(reconnected);
      return;
    }

    // Trần gian hàng của gói: chỉ chặn TẠO MỚI — nhánh kết nối lại ở trên đã
    // return trước khi tới đây (grandfather: gian đang có không bao giờ bị đụng).
    // Gian OFFLINE không tính vào trần (xem assertChannelSlot).
    if (name !== ChannelName.OFFLINE) await assertChannelSlot(req.ownerId!);

    const channel = await prisma.channel.create({
      data: {
        userId: req.ownerId!,
        channelName: name,
        shopName: finalShopName,
        apiToken,
        status: "ACTIVE",
        feeRate: PLATFORM_FEE_RATE[name], // % phí sàn mặc định để tạm tính
      },
    });
    invalidatePlanState(req.ownerId!);
    res.status(201).json(channel);
  } catch (err) {
    if (respondPlanLimit(res, err)) return;
    next(err);
  }
});

// ============================================================
// KẾT NỐI TIKTOK SHOP THẬT (OAuth2)
//
// Luồng: FE bấm Kết nối → GET auth-url (BE dựng URL uỷ quyền) → user duyệt trên
// TikTok → TikTok redirect về /channels/tiktok/callback?code=...&state=... →
// FE gửi code về POST callback → BE đổi token + lấy shop_cipher + lưu Channel.
// ============================================================

// GET /api/channels/tiktok/auth-url — trả URL trang uỷ quyền + state chống CSRF.
// FE lưu state (sessionStorage) rồi đối chiếu khi TikTok trả về.
router.get("/tiktok/auth-url", requireAdmin, (_req: AuthRequest, res, next) => {
  try {
    if (!isTikTokConfigured()) {
      res.status(503).json({
        error:
          "Chưa cấu hình TikTok Shop. Điền TIKTOK_APP_KEY / TIKTOK_APP_SECRET / TIKTOK_SERVICE_ID trong backend/.env.",
        code: "TIKTOK_NOT_CONFIGURED",
      });
      return;
    }
    // App mobile: tiền tố để trang callback web biết nảy code về app (TikTok
    // trả state nguyên vẹn; app đối chiếu lại đúng chuỗi này).
    const state = (oauthClient(_req) ? TIKTOK_APP_STATE_PREFIX : "") + crypto.randomBytes(16).toString("hex");
    res.json({ url: buildAuthorizeUrl(state), state });
  } catch (err) {
    next(err);
  }
});

// POST /api/channels/tiktok/callback — đổi auth_code lấy token và lưu gian hàng.
// Body: { code: string; channelId?: string } — channelId là gian đích của luồng
// Kết nối lại (state đã được FE đối chiếu trước khi gọi).
router.post("/tiktok/callback", requireAdmin, async (req: AuthRequest, res, next) => {
  try {
    const { code, channelId } = req.body ?? {};
    if (typeof code !== "string" || !code.trim()) {
      res.status(400).json({ error: "Thiếu mã uỷ quyền (auth_code) từ TikTok" });
      return;
    }

    // 1) Đổi auth_code → access/refresh token
    let token: TikTokTokenData;
    try {
      token = await getAccessToken(code.trim());
    } catch (e) {
      res.status(502).json({
        error: `Không đổi được mã uỷ quyền: ${(e as Error).message}`,
      });
      return;
    }

    // 2) Lấy danh sách gian đã uỷ quyền + shop_cipher (bắt buộc cho API sau này)
    let shops;
    try {
      shops = await getAuthorizedShops(token.access_token);
    } catch (e) {
      res.status(502).json({
        error: `Lấy được token nhưng không đọc được gian hàng: ${(e as Error).message}`,
      });
      return;
    }
    if (!shops.length) {
      res.status(422).json({
        error: "Tài khoản này chưa uỷ quyền gian hàng nào cho ứng dụng.",
      });
      return;
    }

    // KẾT NỐI LẠI một gian cụ thể: tài khoản TikTok vừa uỷ quyền phải CHỨA đúng
    // gian đích — không thì báo rõ thay vì lặng lẽ ghi token cho gian khác
    // (trình duyệt có thể đang đăng nhập sẵn tài khoản TikTok khác).
    if (typeof channelId === "string" && channelId) {
      const target = await prisma.channel.findFirst({
        where: { id: channelId, userId: req.ownerId!, channelName: ChannelName.TIKTOK },
        select: { shopName: true, externalShopId: true },
      });
      if (!target) {
        res.status(404).json({ error: "Không tìm thấy gian TikTok cần kết nối lại" });
        return;
      }
      if (target.externalShopId && !shops.some((s) => s.id === target.externalShopId)) {
        res.status(409).json({
          error:
            `Tài khoản TikTok vừa uỷ quyền không chứa gian cần kết nối lại ` +
            `"${target.shopName}" (shop ID: ${target.externalShopId}). Hãy đăng xuất ` +
            "TikTok Seller Center trên trình duyệt, đăng nhập đúng tài khoản của gian " +
            "này rồi bấm Kết nối lại.",
        });
        return;
      }
    }

    const accessExpireAt = expireToDate(token.access_token_expire_in);
    const refreshExpireAt = expireToDate(token.refresh_token_expire_in);

    // Trần gian hàng của gói: đếm số gian MỚI trong lô vừa ủy quyền — gian đã
    // có chỉ được cập nhật token (kết nối lại), không tính vào trần. Chặn CẢ
    // LÔ trước khi ghi gì để không kết nối nửa vời.
    const existingShopIds = new Set(
      (
        await prisma.channel.findMany({
          where: {
            userId: req.ownerId!,
            channelName: ChannelName.TIKTOK,
            externalShopId: { in: shops.map((s) => s.id) },
          },
          select: { externalShopId: true },
        })
      ).map((c) => c.externalShopId)
    );
    const newShopCount = shops.filter((s) => !existingShopIds.has(s.id)).length;
    if (newShopCount > 0) await assertChannelSlot(req.ownerId!, newShopCount);

    // 3) Với mỗi gian: tạo mới hoặc cập nhật token (định danh theo externalShopId).
    const saved = [];
    for (const shop of shops) {
      const existing = await prisma.channel.findFirst({
        where: {
          userId: req.ownerId!,
          channelName: ChannelName.TIKTOK,
          externalShopId: shop.id,
        },
      });

      const tokenData = {
        apiToken: token.access_token,
        refreshToken: token.refresh_token,
        accessTokenExpireAt: accessExpireAt,
        refreshTokenExpireAt: refreshExpireAt,
        authorizedAt: new Date(), // mốc ủy quyền — token mới mang đủ phạm vi app đang bật
        shopCipher: shop.cipher,
        externalShopName: shop.name,
        status: "ACTIVE",
        disconnectedAt: null, // nối lại → tắt đồng hồ ẩn khỏi bảng dòng tiền
        disconnectReason: null,
        // Ủy quyền lại → xóa dấu sàn từ chối + lý do mất quyền (luật mất ủy quyền chung).
        authRejectCount: 0,
        authRejectSince: null,
        authLostReason: null,
      };

      if (existing) {
        saved.push(
          await prisma.channel.update({ where: { id: existing.id }, data: tokenData })
        );
        continue;
      }

      // Tên gian mặc định = tên phía TikTok, tránh trùng tên gian đã có trong cùng sàn.
      let shopName = shop.name?.trim() || CHANNEL_LABEL[ChannelName.TIKTOK];
      const clash = await prisma.channel.findFirst({
        where: { userId: req.ownerId!, channelName: ChannelName.TIKTOK, shopName },
        select: { id: true },
      });
      if (clash) shopName = `${shopName} (${shop.id.slice(-4)})`;

      saved.push(
        await prisma.channel.create({
          data: {
            userId: req.ownerId!,
            channelName: ChannelName.TIKTOK,
            shopName,
            externalShopId: shop.id,
            feeRate: PLATFORM_FEE_RATE[ChannelName.TIKTOK],
            historyBackfillPending: true, // gian mới: worker kéo trọn 90 ngày (services/sync-schedule.ts)
            nextProductSyncAt: new Date(), // gian mới: worker kéo danh mục SP ngay (workers/product-catalog-sync.ts)
            ...tokenData,
          },
        })
      );
    }

    if (newShopCount > 0) invalidatePlanState(req.ownerId!);

    // Không lộ token ra response — chỉ trả thông tin nhận diện gian.
    res.status(201).json({
      // Nói rõ với khách Hubsell chỉ kéo 3 tháng gần nhất (anh Trung 23/09); nối lại thì không kéo lại.
      message: newShopCount > 0 ? HISTORY_BACKFILL_NOTICE : "Đã cập nhật ủy quyền cho gian đã có.",
      connected: saved.length,
      channels: saved.map((c) => ({
        id: c.id,
        channelName: c.channelName,
        shopName: c.shopName,
        externalShopId: c.externalShopId,
        status: c.status,
      })),
    });
  } catch (err) {
    if (respondPlanLimit(res, err)) return;
    next(err);
  }
});

// ============================================================
// KẾT NỐI SHOPEE THẬT (OAuth v2)
//
// Luồng: FE bấm Kết nối → GET auth-url (BE ký + dựng URL, nhét ownerId vào state)
// → user duyệt trên Shopee → Shopee redirect về /api/auth/shopee/callback?code=
// &shop_id=&state= → BE (routes/auth.ts) đổi token + lưu Channel + redirect về FE.
// ============================================================

// GET /api/channels/shopee/auth-url — trả URL uỷ quyền Shopee.
// State mang ownerId (JWT ngắn hạn) để callback công khai biết kết nối cho ai.
// Mặc định dùng LUỒNG CŨ ký sign (auth_partner) vì trang /auth mới đá seller
// sang cổng developer (bug sàn, ticket 11/08 chưa hồi âm; announcement 902 xác
// nhận luồng cũ vẫn hợp lệ). Sàn sửa bug thì đặt env SHOPEE_AUTH_FLOW=new.
router.get("/shopee/auth-url", requireAdmin, async (req: AuthRequest, res, next) => {
  try {
    if (!isShopeeConfigured()) {
      res.status(503).json({
        error:
          "Chưa cấu hình Shopee. Điền SHOPEE_PARTNER_ID / SHOPEE_PARTNER_KEY trong backend/.env.",
        code: "SHOPEE_NOT_CONFIGURED",
      });
      return;
    }
    // ?channelId= (tuỳ chọn) = luồng KẾT NỐI LẠI một gian cụ thể: nhét gian đích
    // vào state để callback đối chiếu shop_id, tránh ghi token nhầm gian khác.
    const channelId =
      typeof req.query.channelId === "string" && req.query.channelId
        ? req.query.channelId
        : undefined;
    if (channelId) {
      const owned = await prisma.channel.findFirst({
        where: { id: channelId, userId: req.ownerId!, channelName: ChannelName.SHOPEE },
        select: { id: true },
      });
      if (!owned) {
        res.status(404).json({ error: "Không tìm thấy gian Shopee cần kết nối lại" });
        return;
      }
    }
    const cfg = getShopeeConfig();
    const state = signShopeeState(req.ownerId!, channelId, oauthClient(req));
    // Luồng cũ: state nhét trong query của redirect (Shopee chỉ kiểm domain);
    // luồng mới: state đi qua tham số chuẩn. Cả hai đều đổ về callback kèm
    // &code=&shop_id=&state=. Link luồng cũ hết hạn ~5' — FE xin link lúc click.
    const url =
      getShopeeAuthFlow() === "new"
        ? buildShopeeAuthorizeUrl(cfg.redirectUri, state, cfg)
        : buildShopeeLegacyAuthorizeUrl(cfg.redirectUri, state, cfg);
    res.json({ url });
  } catch (err) {
    next(err);
  }
});

// POST /api/channels/shopee/connect — đổi CODE + SHOP_ID lấy token + lưu Channel.
// Dành cho dev local: callback đăng ký trên Console là URL Render, Render nhận
// ra state ký từ localhost thì bật code+shop_id về FE local (?shopee=code) và FE
// gọi vào đây. Idempotent theo (userId, SHOPEE, shop_id) — như callback thật.
router.post("/shopee/connect", requireAdmin, async (req: AuthRequest, res) => {
  try {
    const { code, shopId, channelId } = req.body ?? {};
    if (typeof code !== "string" || !code.trim() || typeof shopId !== "string" || !shopId.trim()) {
      res.status(400).json({ error: "Thiếu code hoặc shopId uỷ quyền Shopee" });
      return;
    }
    // channelId (tuỳ chọn) = gian đích của luồng Kết nối lại — service đối chiếu
    // shop_id trước khi ghi token.
    const saved = await handleShopeeCallback(
      req.ownerId!,
      code.trim(),
      shopId.trim(),
      typeof channelId === "string" && channelId ? channelId : undefined
    );
    invalidatePlanState(req.ownerId!);
    res.json({ message: `Đã kết nối gian "${saved.shopName}"`, channel: saved });
  } catch (err) {
    // Trần gói (service ném PlanLimitError khi gian là gian MỚI) → 409 có code
    // riêng, đừng bọc thành 502 "lỗi phía Shopee".
    if (respondPlanLimit(res, err)) return;
    // Lỗi phía Shopee (code hết hạn, chữ ký sai...) trả 502 kèm message gốc.
    res.status(502).json({ error: `Kết nối Shopee thất bại: ${(err as Error).message}` });
  }
});

// ============================================================
// KẾT NỐI LAZADA THẬT (OAuth2 Server-side)
//
// Luồng deploy: FE bấm Kết nối → GET auth-url (state mang ownerId) → user duyệt
// trên Lazada → Lazada redirect về callback Render (routes/auth.ts) → lưu Channel.
// Luồng LOCAL: callback đăng ký là URL Render (Lazada bắt https) nên local không
// nhận được redirect — user copy ?code=... từ URL callback rồi DÁN vào FE, FE
// gọi POST /lazada/connect bên dưới (ownerId lấy từ JWT đăng nhập, khỏi cần state).
// ============================================================

// GET /api/channels/lazada/auth-url — trả URL trang uỷ quyền Lazada.
// GET /api/channels/lazada/connect-info — thông tin cho popup Kết nối Lazada.
// `subscribeUrl` khác null = app ISV: seller phải đăng ký gói Hubsell trên Lazada
// Service Marketplace (bước 1) rồi mới ủy quyền được (bước 2). App in-house
// (dev local) → null, FE giữ luồng 1 bước như cũ.
router.get("/lazada/connect-info", requireAdmin, (_req: AuthRequest, res) => {
  res.json({
    configured: isLazadaConfigured(),
    subscribeUrl: getLazadaSubscribeUrl(),
  });
});

router.get("/lazada/auth-url", requireAdmin, async (req: AuthRequest, res, next) => {
  try {
    if (!isLazadaConfigured()) {
      res.status(503).json({
        error:
          "Chưa cấu hình Lazada. Điền LAZADA_APP_KEY / LAZADA_APP_SECRET trong backend/.env.",
        code: "LAZADA_NOT_CONFIGURED",
      });
      return;
    }
    // ?channelId= (tuỳ chọn) = luồng KẾT NỐI LẠI một gian cụ thể: nhét gian đích
    // vào state để callback đối chiếu seller_id, tránh ghi token nhầm gian khác.
    // (URL uỷ quyền đã kèm force_auth=true — Lazada buộc đăng nhập/đồng ý lại,
    // không tự nuốt session đang dở trên trình duyệt.)
    const channelId =
      typeof req.query.channelId === "string" && req.query.channelId
        ? req.query.channelId
        : undefined;
    if (channelId) {
      const owned = await prisma.channel.findFirst({
        where: { id: channelId, userId: req.ownerId!, channelName: ChannelName.LAZADA },
        select: { id: true },
      });
      if (!owned) {
        res.status(404).json({ error: "Không tìm thấy gian Lazada cần kết nối lại" });
        return;
      }
    }
    const state = signLazadaState(req.ownerId!, channelId, oauthClient(req));
    res.json({ url: buildLazadaAuthorizeUrl(state) });
  } catch (err) {
    next(err);
  }
});

// POST /api/channels/lazada/connect — đổi CODE dán tay lấy token + lưu Channel.
// Dành cho test local (callback nằm trên Render). Idempotent theo seller_id.
router.post("/lazada/connect", requireAdmin, async (req: AuthRequest, res) => {
  try {
    const { code, channelId } = req.body ?? {};
    if (typeof code !== "string" || !code.trim()) {
      res.status(400).json({ error: "Thiếu code uỷ quyền Lazada" });
      return;
    }
    // channelId (tuỳ chọn) = gian đích của luồng Kết nối lại — service đối chiếu
    // seller_id trước khi ghi token.
    const saved = await handleLazadaCallback(
      req.ownerId!,
      code.trim(),
      typeof channelId === "string" && channelId ? channelId : undefined
    );
    invalidatePlanState(req.ownerId!);
    res.json({ message: `Đã kết nối gian "${saved.shopName}"`, channel: saved });
  } catch (err) {
    // Trần gói (service ném PlanLimitError khi gian là gian MỚI) → 409 có code
    // riêng, đừng bọc thành 502 "lỗi phía Lazada".
    if (respondPlanLimit(res, err)) return;
    // Lỗi phía Lazada (code hết hạn, chữ ký sai...) trả 502 kèm message gốc.
    res.status(502).json({ error: `Kết nối Lazada thất bại: ${(err as Error).message}` });
  }
});

/**
 * Lấy một gian TikTok đã uỷ quyền của shop hoặc trả lỗi phù hợp. Dùng chung cho
 * 2 route đồng bộ bên dưới để không lặp phần kiểm tra.
 */
async function requireTiktokChannel(req: AuthRequest, res: Response) {
  const channel = await prisma.channel.findFirst({
    where: { id: req.params.id, userId: req.ownerId! },
  });
  if (!channel) {
    res.status(404).json({ error: "Không tìm thấy gian hàng" });
    return null;
  }
  if (channel.channelName !== ChannelName.TIKTOK) {
    res.status(400).json({ error: "Đồng bộ API hiện chỉ hỗ trợ gian TikTok Shop" });
    return null;
  }
  if (!channel.shopCipher) {
    res.status(409).json({
      error: "Gian hàng chưa uỷ quyền TikTok. Hãy kết nối lại để cấp quyền API.",
      code: "TIKTOK_NOT_AUTHORIZED",
    });
    return null;
  }
  return channel;
}

// POST /api/channels/:id/sync-orders — kéo đơn thật → upsert vào DB.
// Dispatch theo sàn: TikTok (cần shopCipher) hoặc Shopee (cần refreshToken).
router.post("/:id/sync-orders", requireAdmin, async (req: AuthRequest, res) => {
  try {
    const channel = await prisma.channel.findFirst({
      where: { id: req.params.id, userId: req.ownerId! },
    });
    if (!channel) {
      res.status(404).json({ error: "Không tìm thấy gian hàng" });
      return;
    }
    if (respondHibernated(res, channel)) return;

    // NHÁNH MỐC (lát 3.10c, docs/DONG-BO-GIAI-DOAN-3.md mục 10.7): web chỉ XIN — đặt mốc nạp
    // lịch sử HISTORY_MANUAL_DAYS ngày rồi trả ngay; worker nạp từng phần có giới hạn. Trước đó
    // nút này kéo đơn NGAY TRONG request (120 ngày), từ bản vá 21/12 còn đọc tới hết → gian rất
    // lớn giữ máy chủ web rất lâu. Gian đi nhánh cũ (công tắc tắt) vẫn chạy như trước.
    const isMarketplace =
      channel.channelName === ChannelName.TIKTOK ||
      channel.channelName === ChannelName.SHOPEE ||
      channel.channelName === ChannelName.LAZADA;
    if (isMarketplace && historyModeFor(channel.id) === "cursor") {
      if (channel.channelName === ChannelName.TIKTOK ? !channel.shopCipher : !channel.refreshToken) {
        res.status(409).json({
          error: "Gian hàng chưa uỷ quyền. Hãy kết nối lại để cấp quyền API.",
          code: `${channel.channelName}_NOT_AUTHORIZED`,
        });
        return;
      }
      const name = channel.channelName as keyof typeof HISTORY_INITIAL_WINDOW_SEC;
      const { write, restarted } = requestManualHistory(channel, Date.now(), HISTORY_INITIAL_WINDOW_SEC[name]);
      const updated =
        Object.keys(write).length > 0
          ? await prisma.channel.update({ where: { id: channel.id }, data: write })
          : channel;
      res.status(202).json({
        queued: true,
        restarted,
        message: restarted
          ? `Đã nhận yêu cầu. Hubsell đang tải lại đơn ${HISTORY_MANUAL_DAYS} ngày gần nhất, bạn không cần giữ trang này mở.`
          : "Gian này đang được tải đơn cũ, Hubsell sẽ tải tiếp phần còn lại.",
        history: historyProgress(updated),
      });
      return;
    }

    if (channel.channelName === ChannelName.TIKTOK) {
      if (!channel.shopCipher) {
        res.status(409).json({
          error: "Gian TikTok chưa uỷ quyền. Hãy kết nối lại để cấp quyền API.",
          code: "TIKTOK_NOT_AUTHORIZED",
        });
        return;
      }
      const summary = await syncTiktokOrders(channel);
      res.json({ message: "Đồng bộ đơn hàng TikTok xong", ...summary });
      return;
    }

    if (channel.channelName === ChannelName.SHOPEE) {
      if (!channel.refreshToken) {
        res.status(409).json({
          error: "Gian Shopee chưa uỷ quyền. Hãy kết nối lại để cấp quyền API.",
          code: "SHOPEE_NOT_AUTHORIZED",
        });
        return;
      }
      const summary = await syncShopeeOrders(channel);
      res.json({ message: "Đồng bộ đơn hàng Shopee xong", ...summary });
      return;
    }

    if (channel.channelName === ChannelName.LAZADA) {
      if (!channel.refreshToken) {
        res.status(409).json({
          error: "Gian Lazada chưa uỷ quyền. Hãy kết nối lại để cấp quyền API.",
          code: "LAZADA_NOT_AUTHORIZED",
        });
        return;
      }
      const summary = await syncLazadaOrders(channel);
      res.json({ message: "Đồng bộ đơn hàng Lazada xong", ...summary });
      return;
    }

    res.status(400).json({ error: "Đồng bộ đơn hiện chỉ hỗ trợ TikTok, Shopee và Lazada" });
  } catch (err) {
    res.status(502).json({ error: `Đồng bộ đơn thất bại: ${(err as Error).message}` });
  }
});

// POST /api/channels/:id/sync-ads-spend — kéo CHI PHÍ QUẢNG CÁO theo ngày từ
// Ads API (read-only) → bảng AdSpend. Lỗi permission trả 502 kèm message gốc
// để chẩn đoán (app có thể chưa được Shopee bật module Ads).
router.post(
  "/:id/sync-ads-spend",
  requireAdmin,
  async (req: AuthRequest, res) => {
    try {
      const channel = await prisma.channel.findFirst({
        where: {
          id: req.params.id,
          userId: req.ownerId!,
          channelName: ChannelName.SHOPEE,
        },
      });
      if (!channel) {
        res.status(404).json({ error: "Không tìm thấy gian Shopee" });
        return;
      }
      const summary = await syncShopeeAdsSpend(channel, { daysBack: 30 });
      res.json({ message: "Đồng bộ chi phí quảng cáo Shopee xong", ...summary });
    } catch (err) {
      res.status(502).json({ error: (err as Error).message });
    }
  }
);

// GET /api/channels/:id/escrow-debug/:orderSn — SOI PAYLOAD ĐỐI SOÁT THÔ.
// Chỉ Admin, READ-ONLY (không ghi DB): trả nguyên văn order_income từ
// get_escrow_detail để đối chiếu từng field khi số P&L lệch với sàn.
router.get(
  "/:id/escrow-debug/:orderSn",
  requireAdmin,
  async (req: AuthRequest, res) => {
    try {
      const channel = await prisma.channel.findFirst({
        where: {
          id: req.params.id,
          userId: req.ownerId!,
          channelName: ChannelName.SHOPEE,
        },
      });
      if (!channel) {
        res.status(404).json({ error: "Không tìm thấy gian Shopee" });
        return;
      }
      const { accessToken, shopId } = await getValidShopeeAccessToken(channel);
      const detail = await getEscrowDetail({
        accessToken,
        shopId,
        orderSn: req.params.orderSn,
      });
      res.json({ orderIncome: detail.response?.order_income ?? null });
    } catch (err) {
      res.status(502).json({ error: (err as Error).message });
    }
  }
);

// POST /api/channels/:id/sync-settlements — kéo đối soát thật → cập nhật số
// quyết toán (GĐ2) của từng đơn. Dispatch theo sàn: TikTok, Shopee hoặc Lazada.
router.post("/:id/sync-settlements", requireAdmin, async (req: AuthRequest, res) => {
  try {
    const channel = await prisma.channel.findFirst({
      where: { id: req.params.id, userId: req.ownerId! },
    });
    if (!channel) {
      res.status(404).json({ error: "Không tìm thấy gian hàng" });
      return;
    }
    if (respondHibernated(res, channel)) return;

    if (channel.channelName === ChannelName.SHOPEE) {
      if (!channel.refreshToken) {
        res.status(409).json({
          error: "Gian Shopee chưa uỷ quyền. Hãy kết nối lại để cấp quyền API.",
          code: "SHOPEE_NOT_AUTHORIZED",
        });
        return;
      }
      const summary = await syncShopeeSettlements(channel);
      // Kèm lượt ước tính phí cho đơn chưa giải ngân (P&L real-time).
      const estimates = await syncShopeePendingEscrowEstimates(channel);
      res.json({ message: "Đồng bộ đối soát Shopee xong", ...summary, estimates });
      return;
    }

    if (channel.channelName === ChannelName.LAZADA) {
      if (!channel.refreshToken) {
        res.status(409).json({
          error: "Gian Lazada chưa uỷ quyền. Hãy kết nối lại để cấp quyền API.",
          code: "LAZADA_NOT_AUTHORIZED",
        });
        return;
      }
      const summary = await syncLazadaSettlements(channel);
      res.json({ message: "Đồng bộ đối soát Lazada xong", ...summary });
      return;
    }

    if (channel.channelName === ChannelName.TIKTOK) {
      const tiktok = await requireTiktokChannel(req, res);
      if (!tiktok) return;
      // Tay = bản kê 60 ngày gần nhất (?full=1 → từ đơn cũ nhất, quét theo cửa
      // sổ 30 ngày, nặng API) + số ước tính của sàn cho đơn đang chờ (cùng
      // khuôn nút Shopee). ?mode=estimates chỉ chạy phần ước tính.
      const mode = req.query.mode === "estimates" ? "estimates" : req.query.mode === "settlements" ? "settlements" : "all";
      const full = req.query.full === "1" || req.query.full === "true";
      const summary =
        mode === "estimates"
          ? null
          : await syncTiktokSettlements(
              tiktok,
              full ? {} : { since: new Date(Date.now() - 60 * 86_400_000) }
            );
      // Lỗi phần ước tính không được làm hỏng kết quả bản kê thật đã ghi.
      let estimates: Awaited<ReturnType<typeof syncTiktokUnsettledEstimates>> | null = null;
      let estimatesError: string | null = null;
      if (mode !== "settlements") {
        try {
          estimates = await syncTiktokUnsettledEstimates(tiktok);
        } catch (err) {
          estimatesError = (err as Error).message;
          console.error(`[TikTok] Lỗi ước tính unsettled "${tiktok.shopName}":`, estimatesError);
        }
      }
      // Voucher shop từ price_detail cho đơn vừa có bản kê (lát 3, 29/10/2026) — lỗi không làm hỏng kết quả trên.
      let priceDetail: Awaited<ReturnType<typeof backfillTiktokPriceDetails>> | null = null;
      try {
        priceDetail = await backfillTiktokPriceDetails(tiktok, { limit: 300 });
      } catch (err) {
        console.error(`[TikTok] Lỗi price_detail "${tiktok.shopName}":`, (err as Error).message);
      }
      res.json({ message: "Đồng bộ đối soát TikTok xong", ...(summary ?? {}), estimates, estimatesError, priceDetail });
      return;
    }

    res.status(400).json({ error: "Đồng bộ đối soát hiện hỗ trợ TikTok, Shopee và Lazada" });
  } catch (err) {
    res.status(502).json({ error: `Đồng bộ đối soát thất bại: ${(err as Error).message}` });
  }
});

/**
 * PATCH /api/channels/:id — sửa thông tin một gian hàng.
 * Body: { shopName?: string, feeRate?: number }
 *
 * feeRate nhận dạng THẬP PHÂN (0.12 = 12%), không phải phần trăm. Mỗi gian
 * hàng thương lượng được mức phí khác nhau nên để chỉnh riêng từng gian.
 */
router.patch("/:id", requireAdmin, async (req: AuthRequest, res, next) => {
  try {
    const { shopName, feeRate } = req.body ?? {};

    const channel = await prisma.channel.findFirst({
      where: { id: req.params.id, userId: req.ownerId! },
    });
    if (!channel) {
      res.status(404).json({ error: "Không tìm thấy gian hàng" });
      return;
    }

    const data: { shopName?: string; feeRate?: number } = {};

    if (shopName !== undefined) {
      if (typeof shopName !== "string" || !shopName.trim()) {
        res.status(400).json({ error: "Tên gian hàng không được để trống" });
        return;
      }
      const name = shopName.trim();
      if (name.length > 60) {
        res.status(400).json({ error: "Tên gian hàng tối đa 60 ký tự" });
        return;
      }
      // Trùng tên trong cùng sàn thì không phân biệt được trên giao diện.
      // Loại chính nó ra để đổi tên thành chính nó vẫn hợp lệ.
      const duplicated = await prisma.channel.findFirst({
        where: {
          userId: req.ownerId!,
          channelName: channel.channelName,
          shopName: name,
          id: { not: channel.id },
        },
        select: { id: true },
      });
      if (duplicated) {
        res.status(409).json({
          error: `Đã có gian hàng tên "${name}" trên ${CHANNEL_LABEL[channel.channelName]}`,
        });
        return;
      }
      data.shopName = name;
    }

    if (feeRate !== undefined) {
      const rate = typeof feeRate === "string" ? Number(feeRate) : feeRate;
      if (typeof rate !== "number" || Number.isNaN(rate) || rate < 0 || rate > 1) {
        res.status(400).json({
          error: "Phí sàn phải nằm trong khoảng 0% đến 100%",
        });
        return;
      }
      data.feeRate = rate;
    }

    if (Object.keys(data).length === 0) {
      res.status(400).json({ error: "Không có thông tin nào để cập nhật" });
      return;
    }

    // Giao diện chỉ chờ 200 rồi tải lại danh sách; không đếm đơn/SP (28/10/2026)
    // và không trả secret (trước đây trả cả refreshToken/shopCipher).
    const updated = await prisma.channel.update({ where: { id: channel.id }, data });
    res.json(publicChannel(updated, true));
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/channels/:id/auto-arrange — bật / tắt TỰ CHUẨN BỊ HÀNG của một gian
 * (04/11/2026, docs/TU-CHUAN-BI-HANG.md). Body: { enabled: boolean }
 *
 * Bật: cột Channel.autoArrangeEnabledAt + dòng làn sync_cursors (stream
 * "auto-arrange", lane "fulfill", tới hạn ngay) + xóa cờ thử/chặn của đơn Chờ
 * xử lý trong gian (bật lại = làm mới từ đầu) — MỘT giao dịch để cột và dòng làn
 * không lệch nhau. Tắt: xóa dòng làn + cột về null; lượt đang chạy (nếu có) chạy
 * nốt mẻ rồi thấy công tắc tắt mà dừng.
 */
router.post("/:id/auto-arrange", requireAdmin, async (req: AuthRequest, res, next) => {
  try {
    const enabled = req.body?.enabled;
    if (typeof enabled !== "boolean") {
      res.status(400).json({ error: "Thiếu enabled (true/false)" });
      return;
    }
    const channel = await prisma.channel.findFirst({ where: { id: req.params.id, userId: req.ownerId! } });
    if (!channel) {
      res.status(404).json({ error: "Không tìm thấy gian hàng" });
      return;
    }
    if (enabled) {
      if (channel.channelName === "OFFLINE") {
        res.status(400).json({ error: "Kênh offline không có sàn để chuẩn bị hàng" });
        return;
      }
      if (channel.status !== "ACTIVE" || !channel.refreshToken) {
        res.status(400).json({ error: "Gian chưa nối API sàn hoặc đã ngắt kết nối — kết nối lại rồi bật" });
        return;
      }
      if (channel.hibernatedAt) {
        res.status(400).json({ error: "Gian đang ngủ đông vì gói hết hạn — gia hạn gói rồi bật" });
        return;
      }
    }

    const now = new Date();
    const updated = await prisma.$transaction(async (tx) => {
      if (enabled) {
        await tx.syncCursor.upsert({
          where: { channelId_stream: { channelId: channel.id, stream: AUTO_ARRANGE_STREAM } },
          update: { lane: AUTO_ARRANGE_LANE, dueAt: now },
          create: { channelId: channel.id, stream: AUTO_ARRANGE_STREAM, lane: AUTO_ARRANGE_LANE, cursorAt: now, windowMs: 0, dueAt: now },
        });
        await tx.order.updateMany({
          where: { channelId: channel.id, shippingStatus: "PENDING" },
          data: { autoArrangeTriedAt: null, autoArrangeAttempts: 0, autoArrangeBlockedAt: null, autoArrangeBlockedReason: null },
        });
      } else {
        await tx.syncCursor.deleteMany({ where: { channelId: channel.id, stream: AUTO_ARRANGE_STREAM } });
      }
      return tx.channel.update({
        where: { id: channel.id },
        data: { autoArrangeEnabledAt: enabled ? (channel.autoArrangeEnabledAt ?? now) : null },
      });
    });
    console.log(
      `[auto-arrange] owner=${req.ownerId} ${enabled ? "BẬT" : "TẮT"} gian ${channel.channelName} "${channel.shopName}" (${channel.id})`
    );
    res.json(publicChannel(updated, true));
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/channels/:id/label-archive — bật / tắt LƯU VẬN ĐƠN ĐÃ IN của một gian
 * (06/11/2026, docs/LUU-VAN-DON-DA-IN.md). Body: { enabled: boolean }
 *
 * Bật: ghi mốc Channel.labelArchiveEnabledAt — từ đó mỗi lượt in vận đơn qua Hubsell của gian
 * được chép vào kho tệp, giữ 60 ngày. Tắt: mốc về null — ngừng chép và ngừng cho in lại; tệp đã
 * lưu vẫn tự xóa đúng hạn. Bật lại = mốc mới (phiếu in trong lúc tắt không có bản lưu).
 * Chỗ kiểm "được dùng không" là labelArchiveAllowed (hiện mở miễn phí cho mọi chủ shop).
 */
router.post("/:id/label-archive", requireAdmin, async (req: AuthRequest, res, next) => {
  try {
    const enabled = req.body?.enabled;
    if (typeof enabled !== "boolean") {
      res.status(400).json({ error: "Thiếu enabled (true/false)" });
      return;
    }
    const channel = await prisma.channel.findFirst({ where: { id: req.params.id, userId: req.ownerId! } });
    if (!channel) {
      res.status(404).json({ error: "Không tìm thấy gian hàng" });
      return;
    }
    if (enabled) {
      if (!labelArchiveAllowed(req.ownerId!)) {
        res.status(403).json({ error: "Tài khoản chưa được mở tính năng Lưu vận đơn đã in" });
        return;
      }
      if (channel.channelName === "OFFLINE") {
        res.status(400).json({ error: "Kênh offline không có vận đơn của sàn để lưu" });
        return;
      }
    }
    const updated = await prisma.channel.update({
      where: { id: channel.id },
      data: { labelArchiveEnabledAt: enabled ? (channel.labelArchiveEnabledAt ?? new Date()) : null },
    });
    console.log(
      `[label-archive] owner=${req.ownerId} ${enabled ? "BẬT" : "TẮT"} gian ${channel.channelName} "${channel.shopName}" (${channel.id})`
    );
    res.json(publicChannel(updated, true));
  } catch (err) {
    next(err);
  }
});

// POST /api/channels/:id/disconnect — ngắt kết nối gian hàng
router.post("/:id/disconnect", requireAdmin, async (req: AuthRequest, res, next) => {
  try {
    const channel = await prisma.channel.findFirst({
      where: { id: req.params.id, userId: req.ownerId! },
    });
    if (!channel) {
      res.status(404).json({ error: "Không tìm thấy kênh" });
      return;
    }
    if (channel.isPos) {
      res.status(409).json(POS_CHANNEL_LOCKED);
      return;
    }
    const updated = await prisma.channel.update({
      where: { id: channel.id },
      // disconnectedAt mở đồng hồ 30 ngày ẩn gian khỏi bảng Phân bổ dòng tiền.
      data: { status: "DISCONNECTED", disconnectedAt: new Date(), disconnectReason: DISCONNECT_REASON.MANUAL },
    });
    invalidatePlanState(req.ownerId!); // trần gói chỉ đếm gian ACTIVE — trống một chỗ
    res.json(updated);
  } catch (err) {
    next(err);
  }
});

// DELETE /api/channels/:id — XÓA HẲN gian hàng (27/09/2026, anh Trung: gian
// Hi.Bé đã ngắt nhưng vẫn nằm mãi trong danh sách). Chỉ xóa được gian ĐÃ NGẮT
// KẾT NỐI — gian đang hoạt động phải Ngắt trước (tránh một cú bấm nhầm xóa
// sạch gian đang bán). Prisma cascade dọn mọi thứ treo vào gian: đơn, SP sàn,
// đối soát, chi phí ads, nhật ký tồn… (schema đều onDelete: Cascade; khoản
// thu/chi vận hành gắn nguồn tiền vào gian chỉ SetNull — tiền vẫn còn). Sau
// khi xóa, ủy quyền lại trên sàn sẽ tạo gian MỚI (khóa unique externalShopId).
// 30/09/2026: xóa theo LÔ (services/channel-delete.ts) thay cho một câu lệnh xóa
// cả gian. Gian nhỏ xong ngay trong lượt bấm; gian lớn quá thời gian chờ thì trả
// 202 `pending: true` và xóa nốt ở nền — gian còn nằm trong danh sách (đã ngắt)
// tới khi xong; tiến trình tắt giữa chừng thì bấm Xóa lại là chạy tiếp.
router.delete("/:id", requireAdmin, async (req: AuthRequest, res, next) => {
  try {
    const channel = await prisma.channel.findFirst({
      where: { id: req.params.id, userId: req.ownerId! },
    });
    if (!channel) {
      res.status(404).json({ error: "Không tìm thấy kênh" });
      return;
    }
    // Order.channel xóa theo tầng: xóa gian quầy là xóa sạch hóa đơn quầy cùng nhật ký kho của chúng.
    if (channel.isPos) {
      res.status(409).json(POS_CHANNEL_LOCKED);
      return;
    }
    if (channel.status === "ACTIVE") {
      res.status(409).json({
        error: "Gian đang hoạt động — hãy Ngắt kết nối trước rồi mới xóa.",
      });
      return;
    }
    const ownerId = req.ownerId!;
    const counts = (await countByChannel([channel.id])).get(channel.id)!;
    const deleted = {
      id: channel.id,
      shopName: channel.shopName,
      orders: counts.orders,
      channelProducts: counts.channelProducts,
    };
    const result = await deleteChannelWithin(channel.id);
    if (result.pending) {
      // Xóa nốt ở nền; xong thì làm mới trần gói, lỗi thì ghi log (gian vẫn ở trạng thái đã ngắt).
      result.job
        .then((outcome) => {
          invalidatePlanState(ownerId);
          console.log(
            `[Channel-delete] Gian "${channel.shopName}" (${channel.id}): ${outcome.status}, đã xóa ${outcome.deletedOrders} đơn ở lượt nền`
          );
        })
        .catch((err) => {
          console.error(`[Channel-delete] Gian "${channel.shopName}" (${channel.id}) xóa nền LỖI — bấm Xóa lại để chạy tiếp:`, err);
        });
      res.status(202).json({ ok: true, pending: true, deleted });
      return;
    }
    if (result.outcome.status === "reconnected") {
      res.status(409).json({
        error: "Gian vừa được kết nối lại nên không xóa nữa. Muốn xóa, hãy Ngắt kết nối trước.",
      });
      return;
    }
    invalidatePlanState(ownerId);
    res.json({ ok: true, pending: false, deleted });
  } catch (err) {
    next(err);
  }
});

export default router;
