// ============================================================
// HUBSELL PACKING — tài khoản CHỈ quay video đóng hàng (lát 1B, 26/12/2026).
// Thiết kế: kho hubsell-packing, docs/LAT-1-THIET-KE.md (repo riêng cạnh repo này).
//
// Anh Trung 26/12/2026: bán phần quay video đóng hàng cho shop không dùng Hubsell — "một ruột, hai mặt tiền": tài khoản
// Packing là một tài khoản chủ shop BÌNH THƯỜNG (cùng bảng User, cùng sổ video, cùng sổ giờ quay), chỉ khác GÓI:
//   · gói `PACKING`: giá 0, KHÔNG có kỳ hạn (currentPeriodEnd trống → không bao giờ "hết hạn rồi khóa quay"),
//     0 gian sàn (trần gian chặn nối gian ở máy chủ), không bán trên bảng giá (isActive = false).
//   · nhận diện tài khoản Packing = gói của chủ shop có mã PACKING. KHÔNG thêm cột vào bảng User.
//   · mở Hubsell sau này (lát 2) = đổi thuê bao sang gói Hubsell; video, giờ quay giữ nguyên vì vẫn là tài khoản đó.
//
// Tệp này là MỘT nguồn cho: tạo gói, gán gói lúc đăng ký, hỏi "chủ shop này có phải tài khoản Packing không", và mảnh
// điều kiện Prisma để các việc tự động của Hubsell (thư nhắc nối gian, thư giới thiệu tính năng) bỏ qua tài khoản Packing.
// ============================================================

import type { Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { PRIVACY_VERSION, TERMS_VERSION } from "../../lib/legal";
import { PACK_VIDEO_CONSENT_SOURCE } from "../pack-video/consent";

type Tx = Prisma.TransactionClient;

export const PACKING_PLAN_CODE = "PACKING";

/**
 * Trần nhân viên của tài khoản Packing: 10. SỐ TỰ CHỌN (em đề nghị ở Q2 của bản thiết kế, anh Trung không đổi 26/12/2026).
 * Nhân viên của tài khoản Packing là người đóng hàng — chưa có số đo một shop cần bao nhiêu người.
 */
export const PACKING_MAX_STAFF = 10;

/** Giá trị tham số `product` mà trang đăng ký gửi lên khi khách tới từ trang Hubsell Packing. */
export const PACKING_PRODUCT = "packing";

export function isPackingProduct(value: unknown): boolean {
  return typeof value === "string" && value.trim().toLowerCase() === PACKING_PRODUCT;
}

export function isPackingPlanCode(code: string | null | undefined): boolean {
  return code === PACKING_PLAN_CODE;
}

/**
 * Mảnh điều kiện cho truy vấn bảng User: KHÔNG phải tài khoản Packing. Chủ shop chưa có thuê bao (tài khoản cũ) vẫn qua.
 * Dùng ở mọi việc tự động coi "mọi chủ shop là khách Hubsell" — thêm việc mới loại đó thì gắn mảnh này.
 */
export const NOT_PACKING_OWNER = {
  NOT: { subscription: { plan: { code: PACKING_PLAN_CODE } } },
} satisfies Prisma.UserWhereInput;

/**
 * Bảo đảm có dòng gói PACKING, trả id. Tạo lười lần đầu có khách đăng ký Packing; gọi lại không đổi gì — kể cả khi HQ đã
 * sửa tên / mô tả gói (`update: {}`), nên không cần migration dữ liệu và không đè chỉnh sửa của HQ.
 */
export async function ensurePackingPlan(): Promise<string> {
  const plan = await prisma.servicePlan.upsert({
    where: { code: PACKING_PLAN_CODE },
    update: {},
    create: {
      code: PACKING_PLAN_CODE,
      name: "Hubsell Packing",
      description: "Chỉ quay video đóng hàng: không nối gian, không phí hằng tháng, trả theo giờ quay.",
      tier: 0,
      // Giá bốn kỳ để mặc định 0 = không bán theo kỳ. isActive = false: không hiện ở bảng giá, danh sách nâng gói, App Store.
      maxChannels: 0,
      maxOrdersPerMonth: null,
      maxStaff: PACKING_MAX_STAFF,
      features: { packingOnly: true },
      isActive: false,
      isDefault: false,
      trialDays: 0,
    },
    select: { id: true },
  });
  return plan.id;
}

export interface PackingSignupMeta {
  ip: string | null;
  userAgent: string | null;
}

/**
 * Phần của đăng ký Packing chạy TRONG giao dịch tạo tài khoản: gán gói PACKING + ghi lượt đồng ý về video.
 * Cùng giao dịch để không bao giờ có "tài khoản đăng ký Packing mà rơi vào gói dùng thử Hubsell" hay "quay được mà thiếu
 * bằng chứng đồng ý". `planId` lấy từ ensurePackingPlan() TRƯỚC khi mở giao dịch.
 *
 * Lượt đồng ý video: form đăng ký Packing nói rõ tem có tên / số điện thoại người mua và video lưu ở kho ngoài Việt Nam
 * ngay cạnh ô tick → một lần tick là đủ, khách không phải bấm thêm thẻ "Đồng ý và bắt đầu" (services/pack-video/consent.ts
 * đọc đúng dòng nguồn "pack_video" này).
 */
export async function attachPackingSignupTx(tx: Tx, userId: string, planId: string, meta: PackingSignupMeta): Promise<void> {
  await tx.subscription.create({
    data: { userId, planId, isTrial: false, currentPeriodEnd: null },
  });
  await tx.termsAcceptance.create({
    data: {
      userId,
      termsVersion: TERMS_VERSION,
      privacyVersion: PRIVACY_VERSION,
      source: PACK_VIDEO_CONSENT_SOURCE,
      ip: meta.ip,
      userAgent: meta.userAgent ? meta.userAgent.slice(0, 512) : null,
    },
  });
}

/**
 * Bản cho lối Google (tài khoản do services/social-login tạo trong giao dịch riêng): gán gói + ghi đồng ý NGAY SAU khi tạo.
 * Trả false khi tài khoản đã có thuê bao (không bao giờ đổi gói của tài khoản đang có) hoặc khi gán hỏng — người gọi khi đó
 * rơi về gói mặc định của Hubsell để tài khoản không nằm ở trạng thái "không gói = không giới hạn".
 */
export async function attachPackingSignup(userId: string, meta: PackingSignupMeta): Promise<boolean> {
  try {
    const planId = await ensurePackingPlan();
    return await prisma.$transaction(async (tx) => {
      const existing = await tx.subscription.findUnique({ where: { userId }, select: { id: true } });
      if (existing) return false;
      await attachPackingSignupTx(tx, userId, planId, meta);
      return true;
    });
  } catch (err) {
    console.error(`[Packing] Gán gói Packing cho ${userId} lỗi:`, err instanceof Error ? err.message : err);
    return false;
  }
}
