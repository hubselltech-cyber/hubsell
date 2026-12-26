// ============================================================
// VIDEO ĐÓNG HÀNG — matchTem(): màn quay hỏi "tem này khớp đơn nào" lúc đang quay.
// Rào kiểm: chính chủ thấy đúng đơn + gian · shop khác hỏi cùng mã thì KHÔNG thấy (S1) · mã lạ → không khớp ·
// hai đơn cùng mã vận đơn → không khớp (D5, cùng luật với bước tải lên) · nhân viên bị giới hạn gian
// không thấy đơn của gian khác (S7) · chế độ KHUI khớp thêm bằng mã vận đơn chiều hoàn · `hasReturn` đúng định
// nghĩa đơn hoàn (returnStatus ≠ NONE) · `hasPackVideo` / `hasUnboxVideo` chỉ tính video đã lên kho.
// Postgres thật. Tự tạo hai chủ shop rồi xóa; không nối được DB → cả file tự BỎ QUA.
// ============================================================

import "../../../integrations/__tests__/load-env";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ChannelName, ReturnStatus } from "@prisma/client";
import { toBusinessDateKey } from "../../../lib/date-range";
import { prisma } from "../../../lib/prisma";
import { matchTem } from "../library";

const dbReady: boolean = await (async () => {
  try {
    await prisma.$queryRaw`SELECT 1 FROM "pack_videos" LIMIT 1`;
    return true;
  } catch {
    return false;
  }
})();

const TAG = `pvm-${Date.now()}`;
/** Mã yêu cầu trả hàng: chỉ chữ hoa + số, từ 10 ký tự (luật của order-return-codes.ts). */
const REQUEST_CODE = `PVMRQ${Date.now()}`;

describe.skipIf(!dbReady)("Video đóng hàng — tra đơn theo tem lúc đang quay", () => {
  let ownerA = "";
  let ownerB = "";
  let channelA = "";
  let channelA2 = "";
  let channelB = "";

  beforeAll(async () => {
    const [a, b] = await Promise.all(
      ["a", "b"].map((s) =>
        prisma.user.create({
          data: { email: `${TAG}-${s}@test.local`, passwordHash: "x", fullName: `${TAG}-${s}` },
          select: { id: true },
        })
      )
    );
    ownerA = a.id;
    ownerB = b.id;
    channelA = (
      await prisma.channel.create({
        data: { userId: ownerA, channelName: ChannelName.SHOPEE, shopName: `${TAG} gian A` },
        select: { id: true },
      })
    ).id;
    channelA2 = (
      await prisma.channel.create({
        data: { userId: ownerA, channelName: ChannelName.TIKTOK, shopName: `${TAG} gian A2` },
        select: { id: true },
      })
    ).id;
    channelB = (
      await prisma.channel.create({
        data: { userId: ownerB, channelName: ChannelName.LAZADA, shopName: `${TAG} gian B` },
        select: { id: true },
      })
    ).id;
    await prisma.order.createMany({
      data: [
        { channelId: channelA, orderCode: `${TAG}-D1`, customerName: "Khách thử", trackingCode: `${TAG}VD1` },
        // Hai đơn CÙNG mã vận đơn → không được khớp đơn nào.
        { channelId: channelA, orderCode: `${TAG}-D2`, customerName: "Khách thử", trackingCode: `${TAG}TRUNG` },
        { channelId: channelA2, orderCode: `${TAG}-D3`, customerName: "Khách thử", trackingCode: `${TAG}TRUNG` },
        { channelId: channelB, orderCode: `${TAG}-B1`, customerName: "Khách thử", trackingCode: `${TAG}VDB` },
        // Đơn có hoàn, có mã vận đơn chiều hoàn riêng (tem cũ rách thì kho quét mã này).
        {
          channelId: channelA,
          orderCode: `${TAG}-D5`,
          customerName: "Khách thử",
          trackingCode: `${TAG}VD5`,
          returnTrackingCode: `${TAG}HOAN5`,
          returnStatus: ReturnStatus.AWAITING,
        },
        // Đơn hoàn có mã yêu cầu trả hàng của sàn (bảng order_return_codes).
        { channelId: channelA, orderCode: `${TAG}-D6`, customerName: "Khách thử", trackingCode: `${TAG}VD6`, returnStatus: ReturnStatus.AWAITING },
        // Hai gian của cùng chủ lỡ có CÙNG mã đơn hàng → không được khớp đơn nào.
        { channelId: channelA, orderCode: `${TAG}-DUP`, customerName: "Khách thử" },
        { channelId: channelA2, orderCode: `${TAG}-DUP`, customerName: "Khách thử" },
      ],
    });
    await prisma.orderReturnCode.create({ data: { channelId: channelA, code: REQUEST_CODE, orderCode: `${TAG}-D6` } });
  });

  let seq = 0;
  /** Chèn thẳng một dòng sổ video cho đơn — test này chỉ quan tâm dấu hiệu "đã có video", không đi qua luồng tải lên. */
  async function addVideo(orderCode: string, kind: "PACK" | "UNBOX", status: string): Promise<void> {
    seq += 1;
    const order = await prisma.order.findFirstOrThrow({ where: { channelId: channelA, orderCode }, select: { id: true, trackingCode: true } });
    const now = new Date();
    await prisma.packVideo.create({
      data: {
        id: `${TAG}-v${seq}`,
        recordedDate: new Date(`${toBusinessDateKey(now)}T00:00:00.000Z`),
        ownerId: ownerA,
        clientId: `${TAG}-c${seq}`,
        channelId: channelA,
        orderId: order.id,
        orderCode,
        trackingCode: order.trackingCode ?? `${TAG}X`,
        kind,
        recordedById: ownerA,
        recordedAt: now,
        durationSec: 30,
        sizeBytes: BigInt(1_000_000),
        objectKey: `${ownerA}/thu/${TAG}-v${seq}.mp4`,
        status,
      },
    });
  }

  afterAll(async () => {
    const channels = [channelA, channelA2, channelB].filter(Boolean);
    if (channels.length) {
      await prisma.order.deleteMany({ where: { channelId: { in: channels } } });
      await prisma.channel.deleteMany({ where: { id: { in: channels } } });
    }
    const owners = [ownerA, ownerB].filter(Boolean);
    if (owners.length) {
      await prisma.packVideo.deleteMany({ where: { ownerId: { in: owners } } });
      await prisma.user.deleteMany({ where: { id: { in: owners } } });
    }
  });

  it("chính chủ: ra đúng đơn, đúng sàn và tên gian", async () => {
    const { order } = await matchTem({ ownerId: ownerA, allowedChannelIds: null }, `${TAG}VD1`);
    expect(order).not.toBeNull();
    expect(order?.orderCode).toBe(`${TAG}-D1`);
    expect(order?.channelPlatform).toBe(ChannelName.SHOPEE);
    expect(order?.shopName).toBe(`${TAG} gian A`);
    expect(Array.isArray(order?.items)).toBe(true);
  });

  it("shop khác hỏi đúng mã đó: không thấy gì; và ngược lại", async () => {
    expect((await matchTem({ ownerId: ownerB, allowedChannelIds: null }, `${TAG}VD1`)).order).toBeNull();
    expect((await matchTem({ ownerId: ownerA, allowedChannelIds: null }, `${TAG}VDB`)).order).toBeNull();
  });

  it("mã không có đơn nào → không khớp", async () => {
    expect((await matchTem({ ownerId: ownerA, allowedChannelIds: null }, `${TAG}KHONGCO`)).order).toBeNull();
  });

  it("hai đơn cùng mã vận đơn → không khớp đơn nào (không đoán)", async () => {
    expect((await matchTem({ ownerId: ownerA, allowedChannelIds: null }, `${TAG}TRUNG`)).order).toBeNull();
  });

  it("chế độ KHUI: khớp được bằng mã vận đơn chiều hoàn; chế độ ĐÓNG thì không", async () => {
    const scope = { ownerId: ownerA, allowedChannelIds: null };
    expect((await matchTem(scope, `${TAG}HOAN5`, "UNBOX")).order?.orderCode).toBe(`${TAG}-D5`);
    expect((await matchTem(scope, `${TAG}HOAN5`, "PACK")).order).toBeNull();
    expect((await matchTem(scope, `${TAG}HOAN5`)).order).toBeNull(); // thiếu kind = đóng hàng
    // Tem cũ (mã chiều đi) thì cả hai chế độ đều ra đúng đơn đó — đây chính là ca "trùng mã" phải phân biệt bằng loại video.
    expect((await matchTem(scope, `${TAG}VD5`, "PACK")).order?.orderCode).toBe(`${TAG}-D5`);
    expect((await matchTem(scope, `${TAG}VD5`, "UNBOX")).order?.orderCode).toBe(`${TAG}-D5`);
  });

  it("hasReturn: đúng với đơn có hoàn và đơn không có hoàn", async () => {
    const scope = { ownerId: ownerA, allowedChannelIds: null };
    const returned = (await matchTem(scope, `${TAG}VD5`, "PACK")).order;
    expect([returned?.hasReturn, returned?.returnStatus]).toEqual([true, ReturnStatus.AWAITING]);
    const normal = (await matchTem(scope, `${TAG}VD1`, "PACK")).order;
    expect([normal?.hasReturn, normal?.returnStatus]).toEqual([false, ReturnStatus.NONE]);
  });

  it("hasPackVideo / hasUnboxVideo: chỉ tính video đã lên kho, tách theo loại", async () => {
    const scope = { ownerId: ownerA, allowedChannelIds: null };
    const flags = async () => {
      const o = (await matchTem(scope, `${TAG}VD5`, "UNBOX")).order;
      return [o?.hasPackVideo, o?.hasUnboxVideo];
    };
    expect(await flags()).toEqual([false, false]);
    await addVideo(`${TAG}-D5`, "PACK", "PENDING"); // quay xong chưa tải lên — chưa tính
    await addVideo(`${TAG}-D5`, "UNBOX", "DELETED"); // đã xóa — không còn trên kho
    expect(await flags()).toEqual([false, false]);
    await addVideo(`${TAG}-D5`, "PACK", "STORED");
    expect(await flags()).toEqual([true, false]);
    await addVideo(`${TAG}-D5`, "UNBOX", "STORED");
    expect(await flags()).toEqual([true, true]);
    // Shop khác hỏi đúng mã đó vẫn không thấy gì, kể cả ở chế độ khui.
    expect((await matchTem({ ownerId: ownerB, allowedChannelIds: null }, `${TAG}VD5`, "UNBOX")).order).toBeNull();
    expect((await matchTem({ ownerId: ownerB, allowedChannelIds: null }, `${TAG}HOAN5`, "UNBOX")).order).toBeNull();
  });

  // ---------- 26/12/2026 (Hubsell Packing 1D): "tem này đã có video" cả khi tem không khớp đơn nào ----------

  it("recorded: tem KHÔNG khớp đơn vẫn biết đã có video — tách theo loại, chỉ video đã lưu, không lộ sang shop khác", async () => {
    const code = `${TAG}KHONGDON`;
    const owner = { ownerId: ownerA, allowedChannelIds: null };
    const add = async (kind: "PACK" | "UNBOX", status: string, at: string) => {
      seq += 1;
      await prisma.packVideo.create({
        data: {
          id: `${TAG}-v${seq}`,
          recordedDate: new Date(`${at.slice(0, 10)}T00:00:00.000Z`),
          ownerId: ownerA,
          clientId: `${TAG}-c${seq}`,
          trackingCode: code,
          kind,
          recordedById: ownerA,
          recordedAt: new Date(at),
          durationSec: 30,
          sizeBytes: BigInt(1_000_000),
          objectKey: `${ownerA}/thu/${TAG}-v${seq}.mp4`,
          status,
        },
      });
    };
    expect(await matchTem(owner, code, "PACK")).toEqual({ order: null, recorded: { pack: null, unbox: null } });
    await add("PACK", "PENDING", "2026-12-20T03:00:00.000Z"); // chưa lên kho — chưa tính
    await add("PACK", "DELETED", "2026-12-19T03:00:00.000Z"); // đã xóa — không tính
    expect((await matchTem(owner, code, "PACK")).recorded).toEqual({ pack: null, unbox: null });
    await add("PACK", "STORED", "2026-12-21T03:00:00.000Z");
    await add("PACK", "STORED", "2026-12-23T04:30:00.000Z"); // quay lại lần hai — lấy lần MỚI NHẤT
    await add("UNBOX", "STORED", "2026-12-25T02:00:00.000Z");
    expect((await matchTem(owner, code, "PACK")).recorded).toEqual({
      pack: "2026-12-23T04:30:00.000Z",
      unbox: "2026-12-25T02:00:00.000Z",
    });
    // Shop khác quét đúng mã đó: không biết gì. Nhân viên bị giới hạn gian: không thấy video chưa khớp đơn.
    expect((await matchTem({ ownerId: ownerB, allowedChannelIds: null }, code, "PACK")).recorded).toEqual({ pack: null, unbox: null });
    expect((await matchTem({ ownerId: ownerA, allowedChannelIds: [channelA] }, code, "PACK")).recorded).toEqual({ pack: null, unbox: null });
  });

  it("recorded: tem KHỚP đơn thì lấy theo video của đơn đó (cùng lượt đọc với hasPackVideo)", async () => {
    // Đơn D5 đã có một video đóng + một video khui STORED từ ca trên.
    const r = await matchTem({ ownerId: ownerA, allowedChannelIds: null }, `${TAG}VD5`, "UNBOX");
    expect([r.order?.hasPackVideo, r.order?.hasUnboxVideo]).toEqual([true, true]);
    expect(typeof r.recorded.pack).toBe("string");
    expect(typeof r.recorded.unbox).toBe("string");
    const none = await matchTem({ ownerId: ownerA, allowedChannelIds: null }, `${TAG}VD1`, "PACK");
    expect(none.order?.orderCode).toBe(`${TAG}-D1`);
    expect(none.recorded).toEqual({ pack: null, unbox: null });
  });

  // ---------- 22/12/2026: ô nhập mã trên app — khớp thêm mã đơn hàng + mã yêu cầu trả hàng ----------

  it("gõ MÃ ĐƠN HÀNG: ra đúng đơn ở cả hai chế độ, kèm mã vận đơn thật của đơn", async () => {
    const scope = { ownerId: ownerA, allowedChannelIds: null };
    for (const kind of ["PACK", "UNBOX"] as const) {
      const order = (await matchTem(scope, `${TAG}-D5`, kind)).order;
      expect([order?.orderCode, order?.matchedBy]).toEqual([`${TAG}-D5`, "ORDER_CODE"]);
      expect([order?.trackingCode, order?.returnTrackingCode]).toEqual([`${TAG}VD5`, `${TAG}HOAN5`]);
    }
  });

  it("matchedBy: tem chiều đi = TRACKING, tem chiều hoàn = RETURN_TRACKING", async () => {
    const scope = { ownerId: ownerA, allowedChannelIds: null };
    expect((await matchTem(scope, `${TAG}VD5`, "UNBOX")).order?.matchedBy).toBe("TRACKING");
    expect((await matchTem(scope, `${TAG}HOAN5`, "UNBOX")).order?.matchedBy).toBe("RETURN_TRACKING");
  });

  it("mã đơn hàng của shop khác: không thấy gì", async () => {
    expect((await matchTem({ ownerId: ownerB, allowedChannelIds: null }, `${TAG}-D5`, "UNBOX")).order).toBeNull();
    expect((await matchTem({ ownerId: ownerA, allowedChannelIds: null }, `${TAG}-B1`, "UNBOX")).order).toBeNull();
  });

  it("hai gian cùng chủ trùng mã đơn hàng → không khớp đơn nào (không đoán)", async () => {
    expect((await matchTem({ ownerId: ownerA, allowedChannelIds: null }, `${TAG}-DUP`, "PACK")).order).toBeNull();
  });

  it("mã YÊU CẦU TRẢ HÀNG của sàn: chế độ KHUI ra đúng đơn, chế độ ĐÓNG thì không; shop khác không thấy", async () => {
    const scope = { ownerId: ownerA, allowedChannelIds: null };
    const order = (await matchTem(scope, REQUEST_CODE, "UNBOX")).order;
    expect([order?.orderCode, order?.matchedBy, order?.trackingCode]).toEqual([`${TAG}-D6`, "RETURN_REQUEST", `${TAG}VD6`]);
    expect((await matchTem(scope, REQUEST_CODE, "PACK")).order).toBeNull();
    expect((await matchTem({ ownerId: ownerB, allowedChannelIds: null }, REQUEST_CODE, "UNBOX")).order).toBeNull();
  });

  it("mã giả của clip quay tay (QUAYTAY… / KHUITAY…) không bao giờ khớp đơn", async () => {
    const scope = { ownerId: ownerA, allowedChannelIds: null };
    expect((await matchTem(scope, "KHUITAY140531", "UNBOX")).order).toBeNull();
    expect((await matchTem(scope, "QUAYTAY140531", "PACK")).order).toBeNull();
  });

  it("nhân viên bị giới hạn gian: gõ mã đơn hàng của gian khác cũng không thấy", async () => {
    expect((await matchTem({ ownerId: ownerA, allowedChannelIds: [channelA2] }, `${TAG}-D5`, "UNBOX")).order).toBeNull();
    expect((await matchTem({ ownerId: ownerA, allowedChannelIds: [channelA] }, `${TAG}-D5`, "UNBOX")).order?.orderCode).toBe(`${TAG}-D5`);
  });

  it("nhân viên bị giới hạn gian: chỉ thấy đơn của gian mình", async () => {
    expect((await matchTem({ ownerId: ownerA, allowedChannelIds: [channelA2] }, `${TAG}VD1`)).order).toBeNull();
    expect((await matchTem({ ownerId: ownerA, allowedChannelIds: [channelA] }, `${TAG}VD1`)).order?.orderCode).toBe(`${TAG}-D1`);
  });
});
