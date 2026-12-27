// ============================================================
// HUBSELL PACKING LÁT 2B — gắn video cũ vào đơn + luật "không xóa sớm hơn ngày quay + 40", trên Postgres thật (27/12/2026).
// Kịch bản của khách: tài khoản chỉ quay video quay vài video → mở Hubsell → nối gian → đơn về.
// Rào kiểm (kho hubsell-packing, docs/LAT-2-THIET-KE.md mục 4–5):
//   · chưa mở Hubsell / chưa có gian thì KHÔNG tới lượt quét; có gian mới tới lượt; nhịp dày khi gian mới nối, thưa về sau;
//   · quét theo lô, có con trỏ: chạm trần lô thì lượt sau quét tiếp, hết vòng thì quay lại đầu; tiến độ được ghi;
//   · video quay TRƯỚC lúc mở Hubsell, khớp vào đơn đã giao lâu: hạn = ngày quay + 40, không phải hạn đã qua của đơn;
//     video quay SAU lúc mở thì theo luật đơn như mọi khách Hubsell;
//   · lưới thứ hai ở pha xóa: hạn đã lưu lỡ sớm hơn lời hứa thì bị DỜI, video không bị xóa.
// Mọi hàm gọi với phạm vi MỘT chủ shop thử. Tự tạo dữ liệu rồi xóa; không nối được DB → tự BỎ QUA.
// ============================================================

import "../../../integrations/__tests__/load-env";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ChannelName, ShippingStatus } from "@prisma/client";
import { buildPackVideoKey } from "../../../lib/pack-video-key";
import { addDays, RETENTION_DAYS } from "../../../lib/pack-video-retention";
import { prisma } from "../../../lib/prisma";
import { attachPackingSignup } from "../../packing/account";
import { conversionState, openHubsell } from "../../packing/convert";
import { forgetOwnerChannels } from "../order-match";
import { ownersDueForRematch, rematchOwnerAll } from "../rematch-owner";
import { assignRetention, processDueVideos } from "../retention";

const dbReady: boolean = await (async () => {
  try {
    await prisma.$queryRaw`SELECT 1 FROM "packing_conversions" LIMIT 1`;
    await prisma.$queryRaw`SELECT 1 FROM "pack_videos" LIMIT 1`;
    return true;
  } catch {
    return false;
  }
})();

const TAG = `rmo-${Date.now()}`;
const DAY = 86_400_000;
const NOW = new Date();
const key = (d: Date) => d.toISOString().slice(0, 10);
/** Ngày quay của video cũ: 20 ngày trước; lúc mở Hubsell: 2 giờ trước; video mới: 1 giờ trước. */
const REC_OLD = new Date(NOW.getTime() - 20 * DAY);
const OPENED_AT = new Date(NOW.getTime() - 2 * 3_600_000);
const REC_NEW = new Date(NOW.getTime() - 3_600_000);

describe.skipIf(!dbReady)("Hubsell Packing lát 2B — gắn video cũ vào đơn trên sổ thật", () => {
  let owner = "";
  let other = "";
  let channel = "";
  let seq = 0;
  const vid: Record<string, string> = {};

  async function addVideo(name: string, recordedAt: Date, trackingCode: string, ownerId = owner) {
    seq += 1;
    const id = `${TAG.replace(/-/g, "")}v${seq}`;
    const recordedDate = key(recordedAt);
    await prisma.packVideo.create({
      data: {
        id,
        recordedDate: new Date(`${recordedDate}T00:00:00.000Z`),
        ownerId,
        clientId: `${TAG}-c${seq}`,
        trackingCode,
        kind: "PACK",
        recordedById: ownerId,
        recordedAt,
        durationSec: 30,
        sizeBytes: BigInt(1_000_000),
        objectKey: buildPackVideoKey({ ownerId, recordedDate, id }),
        status: "STORED",
        uploadedAt: recordedAt,
      },
    });
    vid[name] = id;
  }
  const row = (name: string) =>
    prisma.packVideo.findFirstOrThrow({
      where: { id: vid[name] },
      select: { orderId: true, orderCode: true, deleteAfter: true, deleteRule: true, status: true, recordedDate: true },
    });
  const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
  const conv = () => prisma.packingConversion.findUniqueOrThrow({ where: { ownerId: owner } });

  beforeAll(async () => {
    owner = (await prisma.user.create({ data: { email: `${TAG}@test.local`, passwordHash: "x", fullName: TAG }, select: { id: true } })).id;
    other = (await prisma.user.create({ data: { email: `${TAG}-khac@test.local`, passwordHash: "x", fullName: `${TAG} khac` }, select: { id: true } })).id;
    expect(await attachPackingSignup(owner, { ip: null, userAgent: "vitest" })).toBe(true);
    // Năm video quay khi còn là tài khoản Packing (20 ngày trước), đều chưa có đơn.
    await addVideo("giao-lau", REC_OLD, `${TAG}-VD-A`);
    await addVideo("dang-giao", REC_OLD, `${TAG}-VD-B`);
    await addVideo("khong-don", REC_OLD, `${TAG}-VD-KHONG`);
    await addVideo("trung-ma", REC_OLD, `${TAG}-VD-TRUNG`);
    await addVideo("don-shop-khac", REC_OLD, `${TAG}-VD-KHAC`);
  });

  afterAll(async () => {
    await prisma.packVideo.deleteMany({ where: { ownerId: { in: [owner, other] } } });
    await prisma.order.deleteMany({ where: { channel: { userId: { in: [owner, other] } } } });
    await prisma.channel.deleteMany({ where: { userId: { in: [owner, other] } } });
    await prisma.maintenanceJob.deleteMany({ where: { key: `pack-rematch-owner:${owner}` } });
    await prisma.packingConversion.deleteMany({ where: { ownerId: { in: [owner, other] } } });
    await prisma.user.deleteMany({ where: { id: { in: [owner, other] } } });
  });

  it("tài khoản Packing chưa mở Hubsell: không tới lượt quét; mọi video giữ hạn ngày quay + 40", async () => {
    expect(await ownersDueForRematch(50)).not.toContain(owner);
    await assignRetention({ now: () => NOW, onlyOwnerId: owner });
    const r = await row("giao-lau");
    expect(r.deleteRule).toBe("L1");
    expect(day(r.deleteAfter)).toBe(addDays(key(REC_OLD), 40));
  });

  it("mở Hubsell nhưng CHƯA nối gian: vẫn chưa tới lượt (không có đơn để khớp)", async () => {
    expect((await openHubsell(owner, OPENED_AT)).changed).toBe(true);
    expect(await ownersDueForRematch(50)).not.toContain(owner);
    expect((await conversionState(owner)).rematch).toMatchObject({ matched: 0, left: null, lastRunAt: null });
  });

  it("nối gian, đơn về: tới lượt quét; quét theo lô có con trỏ; gắn đúng đơn, không gắn mã trùng / mã của shop khác", async () => {
    channel = (await prisma.channel.create({ data: { userId: owner, channelName: ChannelName.SHOPEE, shopName: `${TAG}-sp` } })).id;
    const otherChannel = (await prisma.channel.create({ data: { userId: other, channelName: ChannelName.SHOPEE, shopName: `${TAG}-khac` } })).id;
    forgetOwnerChannels();
    const longAgo = new Date(NOW.getTime() - 25 * DAY);
    const mkOrder = (code: string, channelId: string, data: Record<string, unknown>) =>
      prisma.order.create({ data: { channelId, orderCode: `${TAG}-${code}`, customerName: "Khách thử", ...data }, select: { id: true } });
    // Đơn đã giao 25 ngày trước: hạn theo luật (giao + 15 + 3) đã QUA 7 ngày.
    await mkOrder("A", channel, { trackingCode: `${TAG}-VD-A`, shippingStatus: ShippingStatus.DELIVERED, deliveredAt: longAgo, stockShippedAt: longAgo });
    await mkOrder("B", channel, { trackingCode: `${TAG}-VD-B`, shippingStatus: ShippingStatus.SHIPPING });
    // Hai đơn cùng một mã vận đơn → không biết video thuộc đơn nào → KHÔNG gắn.
    await mkOrder("T1", channel, { trackingCode: `${TAG}-VD-TRUNG`, shippingStatus: ShippingStatus.SHIPPING });
    await mkOrder("T2", channel, { trackingCode: `${TAG}-VD-TRUNG`, shippingStatus: ShippingStatus.SHIPPING });
    // Mã này chỉ có ở đơn của CHỦ SHOP KHÁC → không bao giờ gắn chéo.
    await mkOrder("K", otherChannel, { trackingCode: `${TAG}-VD-KHAC`, shippingStatus: ShippingStatus.SHIPPING });
    // Video quay SAU lúc mở Hubsell, chưa có đơn lúc quay (đơn về muộn).
    await addVideo("sau-khi-mo", REC_NEW, `${TAG}-VD-A2`);
    await mkOrder("A2", channel, { trackingCode: `${TAG}-VD-A2`, shippingStatus: ShippingStatus.DELIVERED, deliveredAt: longAgo, stockShippedAt: longAgo });

    expect(await ownersDueForRematch(50)).toContain(owner);

    // Lượt 1: trần 1 lô × 2 video → chưa hết vòng, con trỏ được lưu.
    const r1 = await rematchOwnerAll(owner, { now: () => NOW, batchSize: 2, maxBatches: 1 });
    expect(r1).toMatchObject({ scanned: 2, wrapped: false });
    expect((await prisma.maintenanceJob.findUniqueOrThrow({ where: { key: `pack-rematch-owner:${owner}` } })).cursor).not.toBeNull();
    // Các lượt sau quét TIẾP từ con trỏ tới hết vòng.
    let total = r1.matched;
    let wrapped = false;
    for (let i = 0; i < 6 && !wrapped; i++) {
      const r = await rematchOwnerAll(owner, { now: () => NOW, batchSize: 2, maxBatches: 1 });
      total += r.matched;
      wrapped = r.wrapped;
    }
    expect(wrapped).toBe(true);
    expect(total).toBe(3);

    expect((await row("giao-lau")).orderCode).toBe(`${TAG}-A`);
    expect((await row("dang-giao")).orderCode).toBe(`${TAG}-B`);
    expect((await row("sau-khi-mo")).orderCode).toBe(`${TAG}-A2`);
    expect((await row("khong-don")).orderId).toBeNull();
    expect((await row("trung-ma")).orderId).toBeNull();
    expect((await row("don-shop-khac")).orderId).toBeNull();
    // Gắn được đơn thì hạn "không có đơn" bị gỡ để tính lại theo đơn.
    expect((await row("giao-lau")).deleteAfter).toBeNull();

    // Tiến độ khách nhìn thấy.
    const c = await conv();
    expect(c.rematchMatched).toBe(3);
    expect(c.rematchLeft).toBe(3);
    expect(c.rematchLastRunAt).not.toBeNull();
    expect((await conversionState(owner)).rematch).toMatchObject({ matched: 3, left: 3 });

    // Quét lại một vòng nữa: không gắn thêm gì, không hỏng gì.
    const again = await rematchOwnerAll(owner, { now: () => NOW });
    expect(again).toMatchObject({ matched: 0, left: 3, wrapped: true });
    expect((await conv()).rematchMatched).toBe(3);
  });

  it("nhịp quét: gian mới nối thì 10 phút một lần, gian cũ thì 6 giờ một lần; hết cửa sổ thì thôi", async () => {
    const setLastRun = (msAgo: number) =>
      prisma.packingConversion.update({ where: { ownerId: owner }, data: { rematchLastRunAt: new Date(Date.now() - msAgo) } });
    const due = async () => (await ownersDueForRematch(50)).includes(owner);

    // Gian vừa tạo (dưới 3 giờ): vừa quét xong thì chưa tới lượt, quá 10 phút thì tới lượt.
    await setLastRun(60_000);
    expect(await due()).toBe(false);
    await setLastRun(11 * 60_000);
    expect(await due()).toBe(true);
    // Gian đã nối hơn 3 giờ: 11 phút chưa tới lượt, 7 giờ mới tới.
    await prisma.channel.update({ where: { id: channel }, data: { createdAt: new Date(Date.now() - 4 * 3_600_000) } });
    expect(await due()).toBe(false);
    await setLastRun(7 * 3_600_000);
    expect(await due()).toBe(true);
    // Hết cửa sổ gắn video: không bao giờ tới lượt nữa.
    const until = (await conv()).rematchUntil!;
    await prisma.packingConversion.update({ where: { ownerId: owner }, data: { rematchUntil: new Date(Date.now() - 1000) } });
    expect(await due()).toBe(false);
    expect((await conversionState(owner)).rematch).toBeNull();
    await prisma.packingConversion.update({ where: { ownerId: owner }, data: { rematchUntil: until } });
  });

  it("gán hạn: video quay TRƯỚC lúc mở Hubsell giữ tới ngày quay + 40 dù đơn đã giao lâu; video quay SAU thì theo luật đơn", async () => {
    await assignRetention({ now: () => NOW, onlyOwnerId: owner });
    const old = await row("giao-lau");
    expect(old.deleteRule).toBe("L4");
    expect(day(old.deleteAfter)).toBe(addDays(key(REC_OLD), RETENTION_DAYS.L1_NO_ORDER));
    // Video quay sau lúc mở: không có lời hứa 40 ngày → luật đơn (hạn của đơn đã qua nên rơi về sàn ngày quay + 7).
    const fresh = await row("sau-khi-mo");
    expect(fresh.deleteRule).toBe("L4");
    expect(day(fresh.deleteAfter)).toBe(addDays(day(fresh.recordedDate)!, RETENTION_DAYS.MIN_AFTER_RECORDING));
    // Video cũ không khớp đơn nào: vẫn ngày quay + 40 như lúc còn là Packing.
    expect(day((await row("khong-don")).deleteAfter)).toBe(addDays(key(REC_OLD), 40));
  });

  it("lưới thứ hai ở pha xóa: hạn đã lưu lỡ sớm hơn lời hứa thì bị DỜI về ngày quay + 40, video KHÔNG bị xóa", async () => {
    // Giả lập một hạn đã lưu sai (quá hạn từ hôm qua) trên video đang trong lời hứa.
    const r0 = await row("giao-lau");
    await prisma.packVideo.updateMany({
      where: { id: vid["giao-lau"], recordedDate: r0.recordedDate },
      data: { deleteAfter: new Date(`${addDays(key(NOW), -1)}T00:00:00.000Z`), deleteRule: "L4" },
    });
    const calls: string[] = [];
    const storage = () => ({ deleteObject: async (k: string) => void calls.push(k) }) as never;
    const due = await processDueVideos({ now: () => NOW, deleteEnabled: true, storage, onlyOwnerId: owner });
    expect(due.deleted).toBe(0);
    expect(due.postponed).toBeGreaterThanOrEqual(1);
    expect(calls).toEqual([]);
    const after = await row("giao-lau");
    expect(after.status).toBe("STORED");
    expect(day(after.deleteAfter)).toBe(addDays(key(REC_OLD), 40));
  });
});
