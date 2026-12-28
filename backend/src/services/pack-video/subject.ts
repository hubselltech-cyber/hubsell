// ============================================================
// VIDEO ĐÓNG HÀNG — dựng "chủ thể" cho cổng (access.ts) từ người đang đăng nhập.
//
// Cổng mở theo email của CHỦ SHOP (24/11/2026: nhân viên của chủ đã mở được quay). Nhân viên đăng nhập bằng
// email của chính họ → phải tra email chủ: một câu theo khóa chính, chỉ chạy khi người gọi là NHÂN VIÊN, kèm
// đệm 60 giây trong máy (upload một video ≈ 4 lượt gọi). Đệm chỉ là lối tắt — sai cùng lắm 60 giây sau khi chủ
// đổi email; quyền của nhân viên (permissions) KHÔNG đệm, luôn đọc tươi trong requireAuth.
// ============================================================

import { onLightLane } from "../../lib/light-lane";
import { prisma } from "../../lib/prisma";
import { cleanPublicApiBase } from "../../config/products";
import { readSwitch } from "../../lib/runtime-switches";
import { productsOf, type Entitlements } from "../entitlements";
import { rematchWindowOpen } from "../packing/convert";
import { capsAccess, featuresOf, packVideoCaps, type PackVideoCaps, type UserFeatures } from "./access";
import { ownerPackVideoConsented } from "./consent";

const OWNER_EMAIL_TTL_MS = 60_000;
const OWNER_EMAIL_CACHE_MAX = 20_000;
const ownerEmailCache = new Map<string, { email: string | null; at: number }>();

/** Chỉ cho test: quên đệm. */
export function forgetOwnerEmails(): void {
  ownerEmailCache.clear();
}

export async function ownerEmailOf(ownerId: string): Promise<string | null> {
  const hit = ownerEmailCache.get(ownerId);
  if (hit && Date.now() - hit.at < OWNER_EMAIL_TTL_MS) return hit.email;
  // Tra theo khóa trên bảng tài khoản, chạy trong /api/auth/me của mọi nhân viên → làn nhẹ (lib/light-lane.ts).
  const owner = await onLightLane("packVideo.ownerEmail", (db) => db.user.findUnique({ where: { id: ownerId }, select: { email: true, deletedAt: true } }));
  const email = owner && !owner.deletedAt ? owner.email : null;
  if (ownerEmailCache.size >= OWNER_EMAIL_CACHE_MAX) ownerEmailCache.clear();
  ownerEmailCache.set(ownerId, { email, at: Date.now() });
  return email;
}

export interface LoggedInUser {
  id: string;
  email: string | null;
  /** null = chủ tài khoản; có giá trị (khác id) = nhân viên của chủ đó. */
  ownerId: string | null;
  permissions?: readonly string[] | null;
}

function staffOwnerOf(user: LoggedInUser): string | null {
  return user.ownerId && user.ownerId !== user.id ? user.ownerId : null;
}

export interface PackVideoGateResult {
  caps: PackVideoCaps;
  /** Cổng mở nhưng chủ shop chưa đồng ý lần đầu (consent.ts). Luôn false khi cổng khóa. */
  needsConsent: boolean;
  /** Chủ shop ở gói Hubsell Packing (config/packing.ts) — tài khoản không có gian, mọi video đều không gắn đơn. */
  packingOnly: boolean;
}

/** Cổng cho MỘT lượt gọi API: quyền thao tác + có còn chờ chủ shop đồng ý không. */
export async function gateForUser(user: LoggedInUser): Promise<PackVideoGateResult> {
  const staffOwner = staffOwnerOf(user);
  const ownerId = staffOwner ?? user.id;
  const ownerEmail = staffOwner ? await ownerEmailOf(staffOwner) : user.email;
  // Quyền dùng sản phẩm của chủ shop (services/entitlements.ts, lát S6 — một lượt đọc trạng thái gói, đệm 60 giây) trả lời
  // cả hai câu hỏi: còn được dùng quay video không (cùng nguồn với việc khóa các tính năng nâng cao: chỉ đóng khi gói HẾT
  // HẠN quá ân hạn; dùng thử, đang ân hạn, tài khoản cũ chưa có thuê bao đều tính là còn), và có phải tài khoản chỉ dùng
  // Hubsell Packing không.
  const ent = await productsOf(ownerId);
  const packingOnly = ent.packingOnly;
  const caps = packVideoCaps({
    ownerEmail,
    isStaff: staffOwner !== null,
    permissions: user.permissions,
    ownerPlanActive: ent.products.packing === "active",
  });
  if (capsAccess(caps) !== "open") return { caps, needsConsent: false, packingOnly };
  return { caps, needsConsent: !(await ownerPackVideoConsented(ownerId, ownerEmail)), packingOnly };
}

export async function capsForUser(user: LoggedInUser): Promise<PackVideoCaps> {
  return (await gateForUser(user)).caps;
}

/**
 * Khối `features` cho /api/auth (login, /me, …). Tra email chủ hỏng (database trục trặc) → coi như khóa,
 * không làm hỏng đăng nhập.
 */
export async function userFeatures(user: LoggedInUser): Promise<UserFeatures> {
  const staffOwner = staffOwnerOf(user);
  const ownerId = staffOwner ?? user.id;
  let ownerEmail: string | null = user.email;
  let planActive = false;
  let consented = false;
  let packingOnly = false;
  let products: Entitlements["products"] | undefined;
  let videoRematch = false;
  // Địa chỉ API riêng của Packing (lát S8): công tắc đổi được lúc đang chạy; trống / không hợp lệ thì không báo gì.
  const packingApi = cleanPublicApiBase(readSwitch("PACKING_PUBLIC_API_URL"));
  try {
    if (staffOwner) ownerEmail = await ownerEmailOf(staffOwner);
    // Quyền dùng sản phẩm (services/entitlements.ts, lát S6): còn dùng được quay video không, và có phải chỉ dùng Packing không.
    // `allowStale`: đây là cờ HIỂN THỊ trong /api/auth/me — không được chờ lượt tính trạng thái gói (có câu đếm đơn)
    // lúc database nghẽn. Chốt chặn thật ở máy chủ (`gateForUser`) vẫn đọc số mới.
    const ent = await productsOf(ownerId, { allowStale: true });
    planActive = ent.products.packing === "active";
    packingOnly = ent.packingOnly;
    products = ent.products;
    consented = await ownerPackVideoConsented(ownerId, ownerEmail);
    // Tài khoản vừa mở Hubsell từ Packing (lát 2): đang gắn video cũ vào đơn → máy khách hiện dòng tiến độ. Đọc từ danh
    // sách nhớ sẵn trong tiến trình (services/packing/convert.ts), không tốn câu nào theo từng tài khoản.
    videoRematch = !packingOnly && (await rematchWindowOpen(ownerId));
  } catch (err) {
    // Hỏng thì đóng: không làm hỏng đăng nhập, tính năng coi như khóa cho tới lượt /me sau.
    console.error("[pack-video] tra cổng tính năng hỏng:", err instanceof Error ? err.message : err);
    if (staffOwner) ownerEmail = null;
    planActive = false;
  }
  return {
    ...featuresOf(
      { ownerEmail, isStaff: staffOwner !== null, permissions: user.permissions, ownerPlanActive: planActive },
      { consented }
    ),
    packingOnly,
    ...(products ? { products } : {}),
    ...(videoRematch ? { videoRematch: true } : {}),
    ...(packingApi ? { apiBase: { packing: packingApi } } : {}),
  };
}
