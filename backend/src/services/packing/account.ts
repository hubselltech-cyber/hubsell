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
// Tệp này là MỘT nguồn cho: tạo gói, gán gói lúc đăng ký, và mảnh điều kiện Prisma để các việc tự động của Hubsell (thư nhắc
// nối gian, thư giới thiệu tính năng) bỏ qua tài khoản Packing. Mã gói, trần của gói, tham số `product`: config/packing.ts.
// ============================================================

import type { Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { PACKING_PLAN_CODE, PACKING_PLAN_DEFAULTS } from "../../config/packing";
import { productBudget } from "../../config/products";
import { PRIVACY_VERSION, TERMS_VERSION } from "../../lib/legal";
import { isRuntimeSwitchKey, readSwitch } from "../../lib/runtime-switches";
import { PACK_VIDEO_CONSENT_SOURCE } from "../pack-video/consent";

type Tx = Prisma.TransactionClient;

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
    create: { code: PACKING_PLAN_CODE, ...PACKING_PLAN_DEFAULTS },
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

// ============================================================
// MỞ BÁN THEO NẤC (27/12/2026, lát S5 của docs/NHIEU-SAN-PHAM-CHAN-LAY-THIET-KE.md mục 9).
//
// Tạo tài khoản Hubsell Packing không cần nối gian nên một đợt đăng ký dồn dập — hoặc một kẻ phá — có thể đẩy lưu lượng
// lên nhanh hơn mọi thứ Hubsell từng gặp. Hai lối chặn, đều kiểm TRƯỚC khi tạo tài khoản:
//   · trần số tài khoản Packing tạo mới mỗi NGÀY (giờ Việt Nam), đổi được lúc đang chạy bằng công tắc
//     PACKING_SIGNUP_PER_DAY (bảng platform_switches): trống = không trần · 0 = đóng đăng ký · N = tối đa N / ngày.
//   · hạn tốc theo địa chỉ mạng: tối đa PACKING_SIGNUPS_PER_IP_HOUR lượt tạo mỗi giờ từ một địa chỉ.
// Cả hai là van an toàn trong bộ nhớ từng tiến trình (số đếm trong ngày đọc từ database, nhớ 30 giây).
// ============================================================

/** Trần đăng ký Packing mỗi ngày theo công tắc. null = không trần. */
export function packingSignupCap(env: NodeJS.ProcessEnv = process.env): number | null {
  const name = productBudget("packing").signupCapEnv;
  const raw = (isRuntimeSwitchKey(name) ? readSwitch(name, env) : (env[name] ?? "")).trim();
  if (raw === "") return null;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 ? n : null;
}

export class PackingSignupClosedError extends Error {
  readonly code = "SIGNUP_CAP";
  constructor(readonly reason: "closed" | "full" | "ip") {
    super(
      reason === "ip"
        ? "Bạn vừa tạo nhiều tài khoản từ mạng này. Vui lòng thử lại sau một giờ."
        : reason === "closed"
          ? "Hubsell Packing đang tạm ngưng nhận tài khoản mới. Mời bạn quay lại sau."
          : "Hubsell Packing đang mở theo đợt và hôm nay đã đủ số tài khoản mới. Mời bạn quay lại vào ngày mai."
    );
    this.name = "PackingSignupClosedError";
  }
}

const VN_OFFSET_MS = 7 * 3_600_000;
const DAY_MS = 86_400_000;
/** 00:00 giờ Việt Nam của ngày chứa `ms`, tính bằng mili giây UTC. */
const vnDayStart = (ms: number): number => Math.floor((ms + VN_OFFSET_MS) / DAY_MS) * DAY_MS - VN_OFFSET_MS;

const SIGNUP_COUNT_TTL_MS = 30_000;
let signupCount: { dayStart: number; n: number; at: number } | null = null;

/** Số tài khoản Packing đã tạo hôm nay (giờ Việt Nam). Đọc theo chỉ mục ngày tạo của bảng User, nhớ 30 giây. */
export async function packingSignupsToday(now: number = Date.now()): Promise<number> {
  const dayStart = vnDayStart(now);
  if (signupCount && signupCount.dayStart === dayStart && now - signupCount.at < SIGNUP_COUNT_TTL_MS) return signupCount.n;
  const n = await prisma.user.count({
    where: { createdAt: { gte: new Date(dayStart) }, ownerId: null, subscription: { plan: { code: PACKING_PLAN_CODE } } },
  });
  signupCount = { dayStart, n, at: now };
  return n;
}

/** Vừa tạo xong một tài khoản Packing: cộng vào số đang nhớ để 30 giây tới không cho quá trần. */
export function notePackingSignup(now: number = Date.now()): void {
  if (signupCount && signupCount.dayStart === vnDayStart(now)) signupCount.n += 1;
}

/** Quên số đang nhớ (test). */
export function forgetPackingSignupCount(): void {
  signupCount = null;
}

/** Ném PackingSignupClosedError nếu hôm nay không còn chỗ cho một tài khoản Packing mới. Không trần thì không đọc database. */
export async function assertPackingSignupOpen(opts: { env?: NodeJS.ProcessEnv; now?: number } = {}): Promise<void> {
  const cap = packingSignupCap(opts.env);
  if (cap === null) return;
  if (cap === 0) throw new PackingSignupClosedError("closed");
  if ((await packingSignupsToday(opts.now)) >= cap) throw new PackingSignupClosedError("full");
}

/** MẶC ĐỊNH TỰ CHỌN: một cửa hàng thật tạo một, hai tài khoản; năm lượt mỗi giờ từ một địa chỉ là dư cho người thật. */
export const PACKING_SIGNUPS_PER_IP_HOUR = 5;

/**
 * Hạn mức đang áp: biến môi trường PACKING_SIGNUPS_PER_IP_HOUR đè mặc định (0 = tắt hạn tốc theo địa chỉ). Cần khi nhiều
 * người thật dùng chung một địa chỉ mạng (hội chợ, buổi hướng dẫn) và cho bài thử tải ở máy (scripts/product-load-test.ts
 * tạo vài chục tài khoản giả từ 127.0.0.1).
 */
export function packingSignupsPerIpHour(env: NodeJS.ProcessEnv = process.env): number {
  const raw = (env.PACKING_SIGNUPS_PER_IP_HOUR ?? "").trim();
  const n = Number(raw);
  return raw !== "" && Number.isInteger(n) && n >= 0 ? n : PACKING_SIGNUPS_PER_IP_HOUR;
}
const IP_WINDOW_MS = 3_600_000;
const ipSignups = new Map<string, { count: number; resetAt: number }>();

/** Một lượt tạo tài khoản Packing từ địa chỉ này. false = đã quá hạn mức trong giờ. Không biết địa chỉ thì cho qua. */
export function takePackingSignupSlot(ip: string | null, now: number = Date.now(), limit: number = packingSignupsPerIpHour()): boolean {
  if (!ip || limit === 0) return true;
  const hit = ipSignups.get(ip);
  if (!hit || now > hit.resetAt) {
    if (ipSignups.size > 50_000) ipSignups.clear();
    ipSignups.set(ip, { count: 1, resetAt: now + IP_WINDOW_MS });
    return true;
  }
  if (hit.count >= limit) return false;
  hit.count += 1;
  return true;
}

/** Quên sổ địa chỉ (test). */
export function forgetPackingSignupIps(): void {
  ipSignups.clear();
}

