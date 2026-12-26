// ============================================================
// GIAN "CỬA HÀNG" CỦA BÁN TẠI QUẦY (03/12/2026, docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 18.1)
//
// Mỗi chủ shop có tối đa MỘT gian quầy: Channel OFFLINE có cờ isPos. Hóa đơn quầy là Order trên gian
// này nên đi qua Lãi/Lỗ, tờ khai, sổ kho như mọi đơn mà không tính vào trần gói (gian OFFLINE).
//
// Vì sao không dùng lại gian OFFLINE cũ của shop: gian cũ có apiToken giả lập (cổng tạo đơn thử
// /webhooks/mock-order nhận token đó) và có thể đã có đơn thử. Gian quầy tạo riêng, apiToken = null.
//
// Chạy đua: hai lượt bán đầu tiên cùng tạo gian → chỉ mục duy nhất một phần Channel_userId_pos_key
// cho một bên thắng, bên kia đọc lại. Không khóa trong RAM (nhiều tiến trình web).
//
// Phạm vi gian của nhân viên (StaffChannel) KHÔNG áp cho gian quầy: lá quyền `warehouse.pos` chính là
// cổng vào gian này (một shop chỉ có một gian quầy), nên không có ca "thu ngân cũ không thấy gian tạo sau".
// ============================================================

import { ChannelName, Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { assertNotPackingOnly } from "./plan-enforcement";

export const POS_SHOP_NAME = "Cửa hàng";
/** Tên dự phòng khi shop đã có sẵn một gian OFFLINE trùng tên "Cửa hàng" (ràng buộc userId + sàn + tên). */
const POS_SHOP_NAME_FALLBACK = "Cửa hàng (bán tại quầy)";

/** Câu trả lời chung khi một đường cũ (đổi trạng thái tay, nhận hàng hoàn) chạm vào hóa đơn quầy. */
export const POS_ORDER_LOCKED = {
  error: "Đây là hóa đơn bán tại quầy — hủy hoặc trả hàng ở mục Bán tại quầy, không xử lý ở đây.",
  code: "POS_ORDER",
} as const;

/** Câu trả lời khi ai đó ngắt / xóa gian quầy: hóa đơn quầy nằm trên gian này, xóa gian là xóa hết hóa đơn. */
export const POS_CHANNEL_LOCKED = {
  error: "Gian Cửa hàng chứa toàn bộ hóa đơn bán tại quầy nên không ngắt và không xóa được.",
  code: "POS_CHANNEL",
} as const;

export interface PosChannel {
  id: string;
  shopName: string;
}

/** Gian quầy của shop, hoặc null khi shop chưa từng mở màn Bán tại quầy. */
export async function findPosChannel(ownerId: string): Promise<PosChannel | null> {
  return prisma.channel.findFirst({
    where: { userId: ownerId, isPos: true },
    select: { id: true, shopName: true },
  });
}

function isUniqueViolation(err: unknown): err is Prisma.PrismaClientKnownRequestError {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";
}

/** Lấy gian quầy của shop; chưa có thì tạo. An toàn khi nhiều yêu cầu gọi cùng lúc. */
export async function ensurePosChannel(ownerId: string): Promise<PosChannel> {
  const existing = await prisma.channel.findFirst({
    where: { userId: ownerId, isPos: true },
    select: { id: true, shopName: true, status: true },
  });
  if (existing) {
    // Gian quầy không ngắt được bằng tay; chỉ có thể bị ngắt theo cả tài khoản (khách xóa tài khoản rồi
    // khôi phục). Tài khoản đã vào lại được tới đây thì gian phải hoạt động.
    if (existing.status !== "ACTIVE") {
      await prisma.channel.update({
        where: { id: existing.id },
        data: { status: "ACTIVE", disconnectedAt: null, disconnectReason: null },
      });
    }
    return { id: existing.id, shopName: existing.shopName };
  }

  // Tài khoản Hubsell Packing không mở gian quầy (26/12/2026) — chặn ở máy chủ, không chỉ ẩn menu.
  await assertNotPackingOnly(ownerId);

  for (const shopName of [POS_SHOP_NAME, POS_SHOP_NAME_FALLBACK]) {
    try {
      return await prisma.channel.create({
        data: { userId: ownerId, channelName: ChannelName.OFFLINE, shopName, isPos: true, apiToken: null, status: "ACTIVE" },
        select: { id: true, shopName: true },
      });
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
      // Hoặc lượt khác vừa tạo gian quầy (thắng chỉ mục một phần), hoặc shop có gian OFFLINE cũ trùng tên.
      const raced = await findPosChannel(ownerId);
      if (raced) return raced;
    }
  }
  throw new Error("Không tạo được gian Cửa hàng cho Bán tại quầy");
}
