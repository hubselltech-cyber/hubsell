// ============================================================
// HUBSELL PACKING — ĐỔI SẢN PHẨM CỦA MỘT TÀI KHOẢN (lát 2, 27/12/2026).
// Thiết kế: kho hubsell-packing, docs/LAT-2-THIET-KE.md. Anh Trung chốt 20:18 27/12/2026.
//
// Ba thao tác, đều trên CHÍNH tài khoản đang có (không tạo tài khoản mới, video / giờ quay / nhân viên giữ nguyên):
//   · openHubsell      — tài khoản chỉ quay video (gói PACKING) mở thêm Hubsell: đổi sang gói mặc định với kỳ dùng thử như
//                        khách mới; hoặc, nếu trước đó tài khoản này TỪNG là Hubsell rồi tự chuyển sang Packing, trả về
//                        đúng gói + hạn cũ (không cấp kỳ dùng thử thứ hai).
//   · switchToPacking  — tài khoản Hubsell chưa nối gian, chưa trả tiền tự chuyển sang chỉ quay video (đăng ký nhầm cửa).
//   · conversionState  — web / app hỏi: tài khoản này được bấm nút nào, và tiến độ gắn video cũ vào đơn.
//
// Luật (mục 17 của THIET-KE.md): mỗi thao tác là MỘT giao dịch nhỏ trên bể chính — khóa dòng thuê bao, đổi gói, ghi một
// dòng packing_conversions. Không việc nặng nào ở đây: gắn video cũ vào đơn là việc nền của worker (services/pack-video/
// rematch-owner.ts), chỉ được MỞ CỬA SỔ ở đây bằng cột rematchUntil.
//
// Loại tài khoản vẫn suy ra từ GÓI (services/entitlements.ts). Tệp này là nơi DUY NHẤT ghi bảng packing_conversions.
// ============================================================

import { Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { PACKING_PLAN_CODE, isPackingPlanCode } from "../../config/packing";
import { PRIVACY_VERSION, TERMS_VERSION } from "../../lib/legal";
import { invalidatePlanState, getOwnerPlanState } from "../plan-enforcement";
import { entitlementsFromPlan } from "../entitlements";
import { forgetOwnerChannels } from "../pack-video/order-match";
import { PACK_VIDEO_CONSENT_SOURCE, forgetPackVideoConsents } from "../pack-video/consent";
import { PackingSignupClosedError, assertPackingSignupOpen, ensurePackingPlan } from "./account";

type Tx = Prisma.TransactionClient;

/** Cửa sổ gắn video cũ vào đơn sau khi mở Hubsell. SỐ TỰ CHỌN: đủ cho khách nối gian vài hôm sau + đơn lịch sử đổ về. */
export const REMATCH_WINDOW_DAYS = 30;

export type ConversionErrorCode =
  | "NOT_OWNER"
  | "NO_DEFAULT_PLAN"
  | "HAS_CHANNELS"
  | "HAS_PAID"
  | "TOO_MANY_STAFF"
  | "PLATFORM_ADMIN"
  | "PACKING_CLOSED";

/** Lỗi nghiệp vụ có câu nói cho khách. Route trả 409 + mã. */
export class ConversionError extends Error {
  constructor(
    readonly code: ConversionErrorCode,
    message: string
  ) {
    super(message);
    this.name = "ConversionError";
  }
}

export interface ConversionMeta {
  ip: string | null;
  userAgent: string | null;
}

interface LockedSub {
  id: string;
  planId: string;
  code: string;
  isTrial: boolean;
  currentPeriodEnd: Date | null;
}

/** Khóa dòng thuê bao của chủ shop tới hết giao dịch (hai lượt bấm cùng lúc xếp hàng, lượt sau thấy gói đã đổi). */
async function lockSubscription(tx: Tx, ownerId: string): Promise<LockedSub | null> {
  const rows = await tx.$queryRaw<LockedSub[]>`
    SELECT s."id", s."planId", p."code", s."isTrial", s."currentPeriodEnd"
    FROM "subscriptions" s JOIN "service_plans" p ON p."id" = s."planId"
    WHERE s."userId" = ${ownerId}
    FOR UPDATE OF s`;
  return rows[0] ?? null;
}

/** Sau khi gói đổi: quên mọi thứ tiến trình này nhớ theo gói cũ. (Tiến trình khác tự hết hạn bản nhớ trong 60 giây.) */
function forgetOwnerCaches(ownerId: string): void {
  invalidatePlanState(ownerId);
  forgetOwnerChannels(ownerId);
  forgetRematchOpen();
}

export interface OpenHubsellResult {
  /** false = tài khoản vốn không ở gói Packing (đã mở rồi) — không đổi gì. */
  changed: boolean;
  /** trial = vào gói mặc định với kỳ dùng thử · restore = trả về gói + hạn cũ trước khi chuyển sang Packing. */
  mode: "trial" | "restore" | null;
  planName: string | null;
  trialDays: number | null;
  periodEnd: Date | null;
}

/**
 * Tài khoản Packing mở Hubsell. Gọi lại khi đã là Hubsell → `changed: false`, không đổi gì (bấm hai lần không hỏng).
 * Ném ConversionError("NO_DEFAULT_PLAN") khi hệ thống không có gói mặc định để vào.
 */
export async function openHubsell(ownerId: string, now: Date = new Date()): Promise<OpenHubsellResult> {
  const result = await prisma.$transaction(async (tx): Promise<OpenHubsellResult> => {
    const sub = await lockSubscription(tx, ownerId);
    if (!sub || !isPackingPlanCode(sub.code)) return { changed: false, mode: null, planName: null, trialDays: null, periodEnd: null };

    const conv = await tx.packingConversion.findUnique({ where: { ownerId } });
    // Từng là Hubsell rồi tự chuyển sang Packing → về đúng gói + hạn cũ (hạn đã qua thì tài khoản ở trạng thái "hết hạn",
    // tức vẫn giao diện gọn + nút Gia hạn — không có kỳ dùng thử thứ hai).
    const prevPlan = conv?.prevPlanId
      ? await tx.servicePlan.findUnique({ where: { id: conv.prevPlanId }, select: { id: true, name: true, code: true } })
      : null;

    let planId: string;
    let planName: string;
    let isTrial: boolean;
    let periodEnd: Date | null;
    let mode: "trial" | "restore";
    let trialDays: number | null = null;
    if (prevPlan && !isPackingPlanCode(prevPlan.code)) {
      mode = "restore";
      planId = prevPlan.id;
      planName = prevPlan.name;
      isTrial = conv!.prevIsTrial ?? false;
      periodEnd = conv!.prevPeriodEnd;
    } else {
      const plan = await tx.servicePlan.findFirst({
        where: { isDefault: true, isActive: true },
        select: { id: true, name: true, trialDays: true },
      });
      if (!plan) throw new ConversionError("NO_DEFAULT_PLAN", "Chưa mở được Hubsell lúc này. Vui lòng nhắn hỗ trợ để được mở.");
      mode = "trial";
      planId = plan.id;
      planName = plan.name;
      // Cùng luật với khách mới đăng ký (services/subscription-service.ts → ensureDefaultSubscription).
      isTrial = plan.trialDays > 0;
      trialDays = isTrial ? plan.trialDays : null;
      periodEnd = isTrial ? new Date(now.getTime() + plan.trialDays * 86_400_000) : null;
    }

    await tx.subscription.update({
      where: { id: sub.id },
      data: {
        planId,
        isTrial,
        status: "ACTIVE",
        currentPeriodStart: now,
        currentPeriodEnd: periodEnd,
        // Số đếm / mốc nhắc của kỳ cũ không còn nghĩa với gói mới.
        quotaMonth: null,
        overQuotaSince: null,
        quotaNotifiedLevel: 0,
        expiryNotifiedKey: null,
      },
    });
    const rematchUntil = new Date(now.getTime() + REMATCH_WINDOW_DAYS * 86_400_000);
    await tx.packingConversion.upsert({
      where: { ownerId },
      create: { ownerId, hubsellOpenedAt: now, rematchUntil },
      update: {
        hubsellOpenedAt: now,
        rematchUntil,
        // Gói cũ đã dùng xong: xóa để lần chuyển sau lưu lại từ đầu.
        prevPlanId: null,
        prevIsTrial: null,
        prevPeriodEnd: null,
        updatedAt: now,
      },
    });
    return { changed: true, mode, planName, trialDays, periodEnd };
  });
  if (result.changed) {
    forgetOwnerCaches(ownerId);
    console.log(`[Packing] ${ownerId} mở Hubsell (${result.mode}) → gói ${result.planName}`);
  }
  return result;
}

/** Vì sao tài khoản Hubsell này KHÔNG tự chuyển sang chỉ quay video được. null = chuyển được. */
export type SwitchBlock = "not-hubsell" | "channels" | "paid" | "staff" | "admin";

const SWITCH_BLOCK_MESSAGE: Record<Exclude<SwitchBlock, "not-hubsell">, string> = {
  channels: "Tài khoản đã có gian hàng nên không tự chuyển sang chỉ quay video được. Vui lòng nhắn hỗ trợ.",
  paid: "Tài khoản đã thanh toán gói Hubsell nên không tự chuyển sang chỉ quay video được. Vui lòng nhắn hỗ trợ.",
  staff: "Tài khoản chỉ quay video có ít nhân viên hơn số nhân viên bạn đang có. Vui lòng nhắn hỗ trợ.",
  admin: "Tài khoản này không chuyển được.",
};

type Db = Pick<Tx, "user" | "channel" | "packagePayment" | "servicePlan">;

/**
 * Điều kiện tự chuyển Hubsell → chỉ quay video (không tính điều kiện "đang ở gói Hubsell" — người gọi đã biết gói).
 * MỌI gian đều tính (gian quầy, gian đã ngắt): có gian là đã có dữ liệu bán hàng treo trên tài khoản.
 */
export async function switchBlockOf(db: Db, ownerId: string): Promise<Exclude<SwitchBlock, "not-hubsell"> | null> {
  const user = await db.user.findUnique({ where: { id: ownerId }, select: { ownerId: true, isPlatformAdmin: true } });
  if (!user || user.ownerId !== null || user.isPlatformAdmin) return "admin";
  if ((await db.channel.count({ where: { userId: ownerId } })) > 0) return "channels";
  if ((await db.packagePayment.count({ where: { userId: ownerId } })) > 0) return "paid";
  const packing = await db.servicePlan.findUnique({ where: { code: PACKING_PLAN_CODE }, select: { maxStaff: true } });
  if (packing?.maxStaff != null && (await db.user.count({ where: { ownerId, deletedAt: null } })) > packing.maxStaff) return "staff";
  return null;
}

/**
 * Tài khoản Hubsell tự chuyển sang chỉ quay video. Gọi lại khi đã là Packing → false, không đổi gì.
 * Khách đã đọc câu đồng ý về video trong hộp xác nhận (cùng câu của form Tạo tài khoản Hubsell Packing) → ghi đồng ý ở đây
 * nếu tài khoản chưa có. Không cấp thêm giờ tặng: giờ tặng theo chủ shop, một lần.
 */
export async function switchToPacking(ownerId: string, meta: ConversionMeta, now: Date = new Date()): Promise<boolean> {
  // Trần mở bán của Packing cũng áp cho lối này: đang đóng / đã đủ số hôm nay thì chưa nhận thêm tài khoản Packing.
  try {
    await assertPackingSignupOpen();
  } catch (err) {
    if (err instanceof PackingSignupClosedError) throw new ConversionError("PACKING_CLOSED", err.message);
    throw err;
  }
  const packingPlanId = await ensurePackingPlan();
  const changed = await prisma.$transaction(async (tx) => {
    const sub = await lockSubscription(tx, ownerId);
    if (sub && isPackingPlanCode(sub.code)) return false;
    const block = await switchBlockOf(tx, ownerId);
    if (block) {
      throw new ConversionError(
        block === "channels" ? "HAS_CHANNELS" : block === "paid" ? "HAS_PAID" : block === "staff" ? "TOO_MANY_STAFF" : "PLATFORM_ADMIN",
        SWITCH_BLOCK_MESSAGE[block]
      );
    }
    if (sub) {
      await tx.subscription.update({
        where: { id: sub.id },
        data: {
          planId: packingPlanId,
          isTrial: false,
          status: "ACTIVE",
          currentPeriodStart: now,
          currentPeriodEnd: null,
          quotaMonth: null,
          overQuotaSince: null,
          quotaNotifiedLevel: 0,
          expiryNotifiedKey: null,
        },
      });
    } else {
      // Tài khoản cũ chưa có thuê bao (lượt gán gói mặc định chạy ngầm chưa kịp / hệ thống chưa có gói mặc định).
      await tx.subscription.create({ data: { userId: ownerId, planId: packingPlanId, isTrial: false, currentPeriodEnd: null } });
    }
    await tx.packingConversion.upsert({
      where: { ownerId },
      create: {
        ownerId,
        toPackingAt: now,
        prevPlanId: sub?.planId ?? null,
        prevIsTrial: sub?.isTrial ?? null,
        prevPeriodEnd: sub?.currentPeriodEnd ?? null,
      },
      update: {
        toPackingAt: now,
        prevPlanId: sub?.planId ?? null,
        prevIsTrial: sub?.isTrial ?? null,
        prevPeriodEnd: sub?.currentPeriodEnd ?? null,
        // Về Packing thì không còn gian để khớp: đóng cửa sổ gắn video.
        rematchUntil: null,
        updatedAt: now,
      },
    });
    const consented = await tx.termsAcceptance.findFirst({
      where: { userId: ownerId, source: PACK_VIDEO_CONSENT_SOURCE },
      select: { id: true },
    });
    if (!consented) {
      await tx.termsAcceptance.create({
        data: {
          userId: ownerId,
          termsVersion: TERMS_VERSION,
          privacyVersion: PRIVACY_VERSION,
          source: PACK_VIDEO_CONSENT_SOURCE,
          ip: meta.ip,
          userAgent: meta.userAgent ? meta.userAgent.slice(0, 512) : null,
        },
      });
    }
    return true;
  });
  if (changed) {
    forgetOwnerCaches(ownerId);
    forgetPackVideoConsents();
    console.log(`[Packing] ${ownerId} chuyển sang chỉ quay video`);
  }
  return changed;
}

export interface ConversionState {
  /** packing = gói PACKING · hubsell = Hubsell còn dùng được · hubsell-expired = Hubsell hết hạn quá ân hạn. */
  account: "packing" | "hubsell" | "hubsell-expired";
  /** Nút "Mở Hubsell": chỉ tài khoản gói PACKING. `openMode` nói bấm xong sẽ vào đâu. */
  canOpenHubsell: boolean;
  openMode: "trial" | "restore" | null;
  /** Số ngày dùng thử sẽ nhận (openMode = trial); null khi gói mặc định không có dùng thử. */
  trialDays: number | null;
  /** Nút "Tôi chỉ cần quay video": tài khoản Hubsell còn dùng được, chưa có gian, chưa trả tiền. */
  canSwitchToPacking: boolean;
  switchBlockedBy: SwitchBlock | null;
  /** Tiến độ gắn video cũ vào đơn; null = tài khoản chưa từng mở Hubsell từ Packing hoặc cửa sổ đã đóng. */
  rematch: { matched: number; left: number | null; lastRunAt: Date | null; until: Date } | null;
}

/** Trạng thái cho web / app. Chỉ đọc; vài câu nhỏ theo khóa chính / chỉ mục chủ shop. */
export async function conversionState(ownerId: string, now: Date = new Date()): Promise<ConversionState> {
  const plan = await getOwnerPlanState(ownerId);
  const ent = entitlementsFromPlan(plan);
  const account: ConversionState["account"] = isPackingPlanCode(plan.plan?.code)
    ? "packing"
    : ent.products.hubsell === "expired"
      ? "hubsell-expired"
      : "hubsell";
  const conv = await prisma.packingConversion.findUnique({ where: { ownerId } });

  let openMode: ConversionState["openMode"] = null;
  let trialDays: number | null = null;
  if (account === "packing") {
    const prev = conv?.prevPlanId
      ? await prisma.servicePlan.findUnique({ where: { id: conv.prevPlanId }, select: { code: true } })
      : null;
    if (prev && !isPackingPlanCode(prev.code)) openMode = "restore";
    else {
      const def = await prisma.servicePlan.findFirst({ where: { isDefault: true, isActive: true }, select: { trialDays: true } });
      if (def) {
        openMode = "trial";
        trialDays = def.trialDays > 0 ? def.trialDays : null;
      }
    }
  }

  let switchBlockedBy: SwitchBlock | null = "not-hubsell";
  if (account === "hubsell") switchBlockedBy = await switchBlockOf(prisma, ownerId);

  const inWindow = !!conv?.rematchUntil && conv.rematchUntil.getTime() > now.getTime();
  return {
    account,
    canOpenHubsell: account === "packing" && openMode !== null,
    openMode,
    trialDays,
    canSwitchToPacking: switchBlockedBy === null,
    switchBlockedBy,
    rematch: inWindow
      ? { matched: conv!.rematchMatched, left: conv!.rematchLeft, lastRunAt: conv!.rematchLastRunAt, until: conv!.rematchUntil! }
      : null,
  };
}

// ---- Ai đang trong cửa sổ gắn video cũ (cho cờ features.videoRematch của /api/auth/*) ----
// /api/auth/me chạy ở MỌI lượt mở trang của MỌI tài khoản, nên không được tốn thêm câu nào theo từng tài khoản. Bảng
// packing_conversions chỉ có dòng cho tài khoản từng đổi sản phẩm → nạp CẢ danh sách đang mở một lần, nhớ 60 giây trong
// tiến trình. Không đọc được (database bận, bảng chưa có) thì coi như không ai đang mở: chỉ mất dòng tiến độ, không hỏng gì.
const REMATCH_OPEN_TTL_MS = 60_000;
const rematchOpen: { at: number; owners: Set<string>; loading: Promise<void> | null } = { at: 0, owners: new Set(), loading: null };

async function loadRematchOpen(now: number): Promise<void> {
  try {
    const rows = await prisma.packingConversion.findMany({
      where: { rematchUntil: { gt: new Date(now) } },
      select: { ownerId: true },
      take: 5000,
    });
    rematchOpen.owners = new Set(rows.map((r) => r.ownerId));
  } catch {
    rematchOpen.owners = new Set();
  }
  rematchOpen.at = now;
}

/** Chủ shop này có đang trong cửa sổ gắn video cũ vào đơn không. Không ném. */
export async function rematchWindowOpen(ownerId: string, now: number = Date.now()): Promise<boolean> {
  if (now - rematchOpen.at > REMATCH_OPEN_TTL_MS) {
    rematchOpen.loading ??= loadRematchOpen(now).finally(() => {
      rematchOpen.loading = null;
    });
    await rematchOpen.loading;
  }
  return rematchOpen.owners.has(ownerId);
}

/** Quên danh sách đã nhớ (test; và ngay sau khi một tài khoản đổi sản phẩm trong tiến trình này). */
export function forgetRematchOpen(): void {
  rematchOpen.at = 0;
}

/** Mốc mở Hubsell của các chủ shop trong một lô (luật "không xóa sớm" ở pha gán hạn). Một câu cho cả lô. */
export async function hubsellOpenedAtOf(ownerIds: readonly string[]): Promise<Map<string, Date>> {
  if (ownerIds.length === 0) return new Map();
  const rows = await prisma.packingConversion.findMany({
    where: { ownerId: { in: [...new Set(ownerIds)] }, hubsellOpenedAt: { not: null } },
    select: { ownerId: true, hubsellOpenedAt: true },
  });
  return new Map(rows.map((r) => [r.ownerId, r.hubsellOpenedAt!]));
}
