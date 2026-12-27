// ============================================================
// VIDEO ĐÓNG HÀNG — luật giữ / tự xóa chạy trên Postgres thật (lát W5, 18/11/2026).
// Rào kiểm: gán hạn đúng luật theo đơn thật (Shopee / Lazada, giao, hủy ngang, có hoàn, chưa khớp) ·
// hạn ghi MỘT lần · CHẠY BÓNG không gọi lệnh xóa nào trên kho, video vẫn STORED · đơn mới có dấu hiệu hoàn
// lúc tới hạn thì gỡ hạn, chặn xóa · bật xóa thật thì xóa tệp rồi mới đánh dấu DELETED · giờ đã quay không
// tụt khi dòng sổ video cũ biến mất (bảng gộp theo ngày) · xóa tài khoản: sau cờ chỉ đếm, bật cờ mới xóa.
// Mọi hàm gọi với phạm vi MỘT chủ shop thử — không chạm video thật của database local.
// Tự tạo dữ liệu rồi xóa; không nối được DB → cả file tự BỎ QUA.
// ============================================================

import "../../../integrations/__tests__/load-env";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ChannelName, ReturnStatus, ShippingStatus } from "@prisma/client";
import { buildPackVideoKey } from "../../../lib/pack-video-key";
import { prisma } from "../../../lib/prisma";
import { listDeletedVideos, listVideos, summarizeVideos } from "../library";
import { purgeOwnerPackVideos } from "../owner-purge";
import {
  assignRetention,
  processDueVideos,
  rematchEarly,
  REMATCH_JOB_KEY,
  resetOnRuleChange,
  RETENTION_RULE_VERSION,
  RULE_VERSION_JOB_KEY,
  sweepStalePending,
} from "../retention";
import { USAGE_JOB_KEY, rollUpUsageDaily, usedSecondsOf, usageWatermark } from "../usage-daily";
import { createFakeStorage } from "./fake-storage";

const dbReady: boolean = await (async () => {
  try {
    await prisma.$queryRaw`SELECT 1 FROM "pack_videos" LIMIT 1`;
    await prisma.$queryRaw`SELECT 1 FROM "pack_usage_daily" LIMIT 1`;
    return true;
  } catch {
    return false;
  }
})();

const TAG = `pvr-${Date.now()}`;
// Lúc xét: 18/11/2026 10:00 VN. Video quay 10/11.
const NOW = new Date("2026-11-18T03:00:00.000Z");
const REC_DATE = "2026-11-10";

describe.skipIf(!dbReady)("Video đóng hàng — luật giữ / tự xóa trên sổ thật", () => {
  let owner = "";
  let chShopee = "";
  let chLazada = "";
  const orderIds: Record<string, string> = {};
  const videoIds: Record<string, string> = {};
  let seq = 0;

  async function addOrder(key: string, channelId: string, data: Record<string, unknown>) {
    const o = await prisma.order.create({
      data: { channelId, orderCode: `${TAG}-${key}`, customerName: "Khách thử", trackingCode: `${TAG}-VD-${key}`, ...data },
      select: { id: true },
    });
    orderIds[key] = o.id;
  }

  async function addVideo(
    key: string,
    opts: { orderKey?: string; kind?: "PACK" | "UNBOX"; durationSec?: number; trackingCode?: string }
  ) {
    seq += 1;
    const id = `${TAG.replace(/-/g, "")}v${seq}`;
    const orderId = opts.orderKey ? orderIds[opts.orderKey] : null;
    await prisma.packVideo.create({
      data: {
        id,
        recordedDate: new Date(`${REC_DATE}T00:00:00.000Z`),
        ownerId: owner,
        clientId: `${TAG}-c${seq}`,
        channelId: orderId ? (opts.orderKey === "lazada" ? chLazada : chShopee) : null,
        orderId,
        trackingCode: opts.trackingCode ?? `${TAG}-T${seq}`,
        kind: opts.kind ?? "PACK",
        recordedById: owner,
        recordedAt: new Date(`${REC_DATE}T03:00:00.000Z`),
        durationSec: opts.durationSec ?? 60,
        sizeBytes: BigInt(6_000_000),
        objectKey: buildPackVideoKey({ ownerId: owner, recordedDate: REC_DATE, id }),
        status: "STORED",
        uploadedAt: new Date(`${REC_DATE}T03:05:00.000Z`),
      },
    });
    videoIds[key] = id;
  }

  const row = (key: string) =>
    prisma.packVideo.findFirstOrThrow({
      where: { ownerId: owner, id: videoIds[key] },
      select: { deleteAfter: true, deleteRule: true, holdReason: true, status: true, deletedAt: true, objectKey: true },
    });
  const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
  // Mốc gộp giờ là của CẢ database: test dời nó sang ngày giả lập thì phải trả lại y như cũ.
  let savedUsageJob: { cursor: string | null; processed: number } | null = null;

  beforeAll(async () => {
    savedUsageJob = await prisma.maintenanceJob.findUnique({
      where: { key: USAGE_JOB_KEY },
      select: { cursor: true, processed: true },
    });
    // Mốc thật của database local trôi theo ngày (worker dọn chạy mỗi 6 giờ): khi nó đã vượt REC_DATE thì video
    // thử (quay 10/11) rơi vào vùng "đã gộp" mà chưa có dòng gộp → ca "giờ đã quay không tụt" đọc ra 0 và kéo đỏ
    // ca sau (đỏ sẵn từ ~18/11, tìm ra gốc 25/11/2026). Lùi mốc về trước REC_DATE trong lúc test; afterAll trả lại.
    if (savedUsageJob?.cursor && savedUsageJob.cursor >= REC_DATE) {
      await prisma.maintenanceJob.update({ where: { key: USAGE_JOB_KEY }, data: { cursor: "2026-11-09" } });
    }
    owner = (
      await prisma.user.create({
        data: { email: `${TAG}@test.local`, passwordHash: "x", fullName: TAG },
        select: { id: true },
      })
    ).id;
    chShopee = (
      await prisma.channel.create({ data: { userId: owner, channelName: ChannelName.SHOPEE, shopName: `${TAG}-sp` } })
    ).id;
    chLazada = (
      await prisma.channel.create({ data: { userId: owner, channelName: ChannelName.LAZADA, shopName: `${TAG}-lz` } })
    ).id;
    const delivered = new Date("2026-11-13T05:00:00.000Z");
    await addOrder("giao", chShopee, { shippingStatus: ShippingStatus.DELIVERED, deliveredAt: delivered, stockShippedAt: delivered });
    await addOrder("lazada", chLazada, { shippingStatus: ShippingStatus.DELIVERED, deliveredAt: delivered, stockShippedAt: delivered });
    await addOrder("hoan", chShopee, {
      shippingStatus: ShippingStatus.DELIVERED,
      deliveredAt: delivered,
      returnStatus: ReturnStatus.AWAITING,
    });
    await addOrder("huy-ngang", chShopee, { shippingStatus: ShippingStatus.CANCELLED });
    await addOrder("dang-giao", chShopee, { shippingStatus: ShippingStatus.SHIPPING });
    // Giao xong không hoàn lúc gán hạn — tới hạn thì khách mới xin hoàn (dấu hiệu đến muộn).
    await addOrder("hoan-muon", chShopee, { shippingStatus: ShippingStatus.DELIVERED, deliveredAt: delivered });

    await addVideo("giao", { orderKey: "giao" });
    await addVideo("lazada", { orderKey: "lazada" });
    await addVideo("hoan", { orderKey: "hoan" });
    await addVideo("huy-ngang", { orderKey: "huy-ngang" });
    await addVideo("dang-giao", { orderKey: "dang-giao" });
    await addVideo("hoan-muon", { orderKey: "hoan-muon" });
    await addVideo("khong-khop", {});
    await addVideo("khui-khong-khop", { kind: "UNBOX" });
  });

  afterAll(async () => {
    if (savedUsageJob) {
      await prisma.maintenanceJob.update({ where: { key: USAGE_JOB_KEY }, data: savedUsageJob });
    } else {
      await prisma.maintenanceJob.deleteMany({ where: { key: USAGE_JOB_KEY } });
    }
    if (!owner) return;
    await prisma.packVideo.deleteMany({ where: { ownerId: owner } });
    await prisma.packUsageDaily.deleteMany({ where: { ownerId: owner } });
    await prisma.order.deleteMany({ where: { channelId: { in: [chShopee, chLazada] } } });
    await prisma.channel.deleteMany({ where: { id: { in: [chShopee, chLazada] } } });
    await prisma.user.deleteMany({ where: { id: owner } });
  });

  it("gán hạn đúng luật theo đơn thật", async () => {
    const r = await assignRetention({ now: () => NOW, onlyOwnerId: owner });
    expect(r.scanned).toBe(8);
    expect(r.waiting).toBe(1); // đang giao

    expect(await row("giao")).toMatchObject({ deleteRule: "L4", holdReason: null });
    expect(day((await row("giao")).deleteAfter)).toBe("2026-12-01"); // giao 13/11 + 15 + 3
    expect(day((await row("lazada")).deleteAfter)).toBe("2026-12-16"); // Lazada + 30 + 3
    expect(await row("hoan")).toMatchObject({ deleteAfter: null, holdReason: "RETURN_OPEN" });
    // Đơn hủy không có bằng chứng chắc kiện chưa rời kho (sửa 09/12/2026, docs mục 43) → GIỮ, không L2.
    expect(await row("huy-ngang")).toMatchObject({ deleteAfter: null, deleteRule: null, holdReason: "PARCEL_RETURNING" });
    expect(await row("dang-giao")).toMatchObject({ deleteAfter: null, holdReason: null });
    // Không có đơn = ngày quay + 40, cho cả video đóng lẫn video khui (anh Trung 26/12/2026; trước đó + 7 / giữ tới trần).
    expect(await row("khong-khop")).toMatchObject({ deleteRule: "L1" });
    expect(day((await row("khong-khop")).deleteAfter)).toBe("2026-12-20"); // 10/11 + 40
    expect(await row("khui-khong-khop")).toMatchObject({ deleteRule: "L1", holdReason: null });
    expect(day((await row("khui-khong-khop")).deleteAfter)).toBe("2026-12-20");
  });

  it("trang danh sách trả hạn giữ + lý do giữ; chip 'Sắp tự xóa' đếm hạn trong 3 ngày tới (kể cả đã qua)", async () => {
    const scope = { ownerId: owner, allowedChannelIds: null };
    const sum = await summarizeVideos(scope, {});
    // Hôm nay thật (giờ máy) ≥ 26/12/2026 → hạn L4 của đơn "giao" (01/12) và L1 (20/12) đều đã qua → nằm trong chip.
    expect(sum.expiring).toBeGreaterThanOrEqual(1);
    const page = await listVideos(scope, {}, { chip: "expiring" });
    expect(page.items.every((v) => v.deleteAfter !== null)).toBe(true);
    const all = await listVideos(scope, {}, {});
    expect(all.items.find((v) => v.id === videoIds.hoan)).toMatchObject({ deleteAfter: null, holdReason: "RETURN_OPEN" });
    expect(all.items.find((v) => v.id === videoIds.giao)).toMatchObject({ deleteAfter: "2026-12-01" });
  });

  it("hạn ghi MỘT lần: đơn đổi mốc giao sau đó, lượt sau không ghi đè", async () => {
    await prisma.order.update({ where: { id: orderIds.giao }, data: { deliveredAt: new Date("2026-11-15T05:00:00Z") } });
    await assignRetention({ now: () => NOW, onlyOwnerId: owner });
    expect(day((await row("giao")).deleteAfter)).toBe("2026-12-01");
  });

  it("CHẠY BÓNG: tới hạn chỉ đếm 'sẽ xóa', không gọi lệnh xóa nào, video vẫn STORED", async () => {
    // Khách xin hoàn đơn "hoan-muon" sau khi đã gán hạn L4.
    await prisma.order.update({ where: { id: orderIds["hoan-muon"] }, data: { returnRequestedAt: NOW } });
    const storage = createFakeStorage();
    const later = new Date("2026-12-20T03:00:00.000Z"); // L4 Shopee 01/12, Lazada 16/12 đã qua; L1 (20/12) tới đúng hôm nay
    const r = await processDueVideos({
      now: () => later,
      deleteEnabled: false,
      storage: () => storage,
      onlyOwnerId: owner,
    });
    expect(r.shadow).toBe(true);
    expect(r.blockedAtDue).toBe(1); // hoan-muon
    expect(r.wouldDelete).toBe(4); // giao, lazada, khong-khop, khui-khong-khop — huy-ngang đang GIỮ
    expect(r.deleted).toBe(0);
    expect(storage.calls).not.toContain("remove");
    for (const k of ["giao", "lazada", "huy-ngang", "khong-khop", "khui-khong-khop"]) expect((await row(k)).status).toBe("STORED");
    expect(await row("huy-ngang")).toMatchObject({ deleteAfter: null, holdReason: "PARCEL_RETURNING" });
    expect(await row("hoan-muon")).toMatchObject({ deleteAfter: null, deleteRule: null, holdReason: "RETURN_OPEN" });
  });

  it("BẬT xóa thật: xóa tệp trên kho rồi mới đánh dấu DELETED; video đang giữ không đụng", async () => {
    const storage = createFakeStorage();
    const g = await row("giao");
    storage.put(g.objectKey, 6_000_000);
    const r = await processDueVideos({
      now: () => new Date("2026-12-05T03:00:00.000Z"), // chỉ L4 Shopee tới hạn; video không có đơn còn tới 20/12
      deleteEnabled: true,
      storage: () => storage,
      onlyOwnerId: owner,
    });
    expect(r.deleted).toBe(1);
    expect(storage.objects.has(g.objectKey)).toBe(false);
    expect((await row("giao")).status).toBe("DELETED");
    expect((await row("lazada")).status).toBe("STORED"); // hạn 16/12 chưa tới
    expect((await row("hoan")).status).toBe("STORED");
    expect((await row("huy-ngang")).status).toBe("STORED"); // đơn hủy, kiện có thể đang quay về
    expect((await row("khong-khop")).status).toBe("STORED"); // luật cũ (ngày quay + 7) thì đã bị xóa ở đây
    expect((await row("khui-khong-khop")).status).toBe("STORED");
  });

  it("giờ đã quay KHÔNG tụt khi dòng sổ video của ngày đã gộp biến mất (mô phỏng bỏ mảnh tháng)", async () => {
    const before = await usedSecondsOf(owner);
    expect(before).toBe(8 * 60); // STORED + DELETED đều tính
    const rolled = await rollUpUsageDaily(new Date("2026-11-25T03:00:00.000Z"));
    expect(rolled.watermark >= REC_DATE).toBe(true);
    expect(await usageWatermark()).toBe(rolled.watermark);
    await prisma.packVideo.deleteMany({ where: { ownerId: owner } }); // "bỏ mảnh"
    expect(await usedSecondsOf(owner)).toBe(before);
    // Gộp lại lần nữa khi sổ không còn dòng nào của ngày đó: số gộp giữ nguyên, không bị ghi thành 0.
    await rollUpUsageDaily(new Date("2026-11-26T03:00:00.000Z"));
    expect(await usedSecondsOf(owner)).toBe(before);
  });

  it("xóa tài khoản: SAU CỜ chỉ đếm; bật cờ thì xóa tệp + đánh dấu DELETED", async () => {
    await addVideo("purge-1", { orderKey: "giao" });
    await addVideo("purge-2", {});
    const storage = createFakeStorage();
    const off = await purgeOwnerPackVideos(owner, { enabled: false, storage: () => storage });
    expect(off).toMatchObject({ enabled: false, found: 2, deleted: 0 });
    expect(storage.calls).toHaveLength(0);
    expect((await row("purge-1")).status).toBe("STORED");

    const on = await purgeOwnerPackVideos(owner, { enabled: true, storage: () => storage });
    expect(on).toMatchObject({ enabled: true, found: 2, deleted: 2, errors: 0 });
    expect(storage.calls.filter((c) => c === "remove")).toHaveLength(2);
    expect(await row("purge-1")).toMatchObject({ status: "DELETED", deleteRule: "ACCOUNT" });
  });

  it("tới hạn mà KHỚP LẠI được tem (mã vận đơn cấp muộn) → gắn đơn, gỡ hạn, KHÔNG xóa", async () => {
    await addOrder("cap-muon", chShopee, { shippingStatus: ShippingStatus.SHIPPING });
    // Lúc quay đơn chưa về sổ → video không khớp; tem mang đúng mã vận đơn của đơn về sau.
    await addVideo("muon", { trackingCode: `${TAG}-VD-cap-muon` });
    await assignRetention({ now: () => NOW, onlyOwnerId: owner });
    expect(await row("muon")).toMatchObject({ deleteRule: "L1" });
    const storage = createFakeStorage();
    const r = await processDueVideos({
      now: () => new Date("2026-12-21T03:00:00.000Z"), // qua hạn "không có đơn" (10/11 + 40 = 20/12)
      deleteEnabled: true,
      storage: () => storage,
      onlyOwnerId: owner,
    });
    expect(r).toMatchObject({ rematched: 1, deleted: 0 });
    expect(storage.calls).not.toContain("remove");
    expect(await row("muon")).toMatchObject({ status: "STORED", deleteAfter: null, deleteRule: null });
    const linked = await prisma.packVideo.findFirstOrThrow({ where: { ownerId: owner, id: videoIds.muon }, select: { orderId: true } });
    expect(linked.orderId).toBe(orderIds["cap-muon"]);
  });

  it("KHỚP LẠI SỚM (26/12/2026): ngày quay + 1 tra lại mã vận đơn theo lô — gắn đơn, gỡ hạn 'không có đơn'; mã trùng hai đơn thì không đoán", async () => {
    const delivered = new Date("2026-11-13T05:00:00.000Z");
    await addOrder("som", chShopee, { shippingStatus: ShippingStatus.SHIPPING });
    await addOrder("som-hoan", chShopee, {
      shippingStatus: ShippingStatus.DELIVERED,
      deliveredAt: delivered,
      returnStatus: ReturnStatus.AWAITING,
      returnTrackingCode: `${TAG}-RT-som`,
    });
    await addOrder("trung-1", chShopee, { shippingStatus: ShippingStatus.SHIPPING, trackingCode: `${TAG}-VD-trung` });
    await addOrder("trung-2", chShopee, { shippingStatus: ShippingStatus.SHIPPING, trackingCode: `${TAG}-VD-trung` });
    await addVideo("som", { trackingCode: `${TAG}-VD-som` }); // tem chiều đi, đơn về sau
    await addVideo("som-khui", { kind: "UNBOX", trackingCode: `${TAG}-RT-som` }); // tem chiều hoàn
    await addVideo("som-trung", { trackingCode: `${TAG}-VD-trung` }); // một mã, hai đơn
    await addVideo("som-khong-co", { trackingCode: `${TAG}-VD-khong-co-don` });
    await assignRetention({ now: () => NOW, onlyOwnerId: owner });
    expect(await row("som")).toMatchObject({ deleteRule: "L1" });

    // Ngày quay + 2: không thuộc các mốc 1 / 3 / 7 → không đọc dòng nào.
    const off = await rematchEarly({ now: () => new Date("2026-11-12T03:00:00.000Z"), onlyOwnerId: owner });
    expect(off).toMatchObject({ ran: true, scanned: 0, rematched: 0 });

    // Ngày quay + 1.
    const r = await rematchEarly({ now: () => new Date("2026-11-11T03:00:00.000Z"), onlyOwnerId: owner });
    expect(r).toMatchObject({ ran: true, scanned: 4, owners: 1, ownersWithoutChannel: 0, rematched: 2 });
    const linked = async (key: string) =>
      prisma.packVideo.findFirstOrThrow({
        where: { ownerId: owner, id: videoIds[key] },
        select: { orderId: true, orderCode: true, channelId: true, deleteAfter: true, deleteRule: true },
      });
    expect(await linked("som")).toEqual({
      orderId: orderIds.som,
      orderCode: `${TAG}-som`,
      channelId: chShopee,
      deleteAfter: null, // hạn "không có đơn" đã gỡ — lượt gán hạn sau tính theo đơn
      deleteRule: null,
    });
    expect((await linked("som-khui")).orderId).toBe(orderIds["som-hoan"]);
    expect((await linked("som-trung")).orderId).toBeNull();
    expect(await linked("som-khong-co")).toMatchObject({ orderId: null, deleteRule: "L1" }); // không khớp thì hạn cũ giữ nguyên

    // Gán hạn lại: video vừa gắn đơn đang giao → CHỜ theo đơn, không còn hạn ngày quay + 40.
    await assignRetention({ now: () => NOW, onlyOwnerId: owner });
    expect(await row("som")).toMatchObject({ deleteAfter: null, deleteRule: null });
    // Chạy lại cùng ngày: hai video đã khớp không còn trong tập đọc.
    const again = await rematchEarly({ now: () => new Date("2026-11-11T03:00:00.000Z"), onlyOwnerId: owner });
    expect(again).toMatchObject({ scanned: 2, rematched: 0 });
    await prisma.packVideo.deleteMany({ where: { ownerId: owner, id: { in: ["som", "som-khui", "som-trung", "som-khong-co"].map((k) => videoIds[k]) } } });
  });

  it("KHỚP LẠI SỚM: chủ shop KHÔNG có gian nào (tài khoản Hubsell Packing) → bỏ qua, không tra đơn", async () => {
    const solo = (
      await prisma.user.create({ data: { email: `${TAG}-solo@test.local`, passwordHash: "x", fullName: `${TAG}-solo` }, select: { id: true } })
    ).id;
    const id = `${TAG.replace(/-/g, "")}solo`;
    try {
      await prisma.packVideo.create({
        data: {
          id,
          recordedDate: new Date(`${REC_DATE}T00:00:00.000Z`),
          ownerId: solo,
          clientId: `${TAG}-solo`,
          // Cố ý trùng mã vận đơn của một đơn thuộc chủ shop KHÁC: không được khớp chéo chủ shop.
          trackingCode: `${TAG}-VD-giao`,
          kind: "PACK",
          recordedById: solo,
          recordedAt: new Date(`${REC_DATE}T03:00:00.000Z`),
          durationSec: 30,
          sizeBytes: BigInt(3_000_000),
          objectKey: buildPackVideoKey({ ownerId: solo, recordedDate: REC_DATE, id }),
          status: "STORED",
          uploadedAt: new Date(`${REC_DATE}T03:05:00.000Z`),
        },
      });
      const r = await rematchEarly({ now: () => new Date("2026-11-17T03:00:00.000Z"), onlyOwnerId: solo }); // ngày quay + 7
      expect(r).toMatchObject({ ran: true, scanned: 1, owners: 1, ownersWithoutChannel: 1, rematched: 0 });
      const v = await prisma.packVideo.findFirstOrThrow({ where: { ownerId: solo, id }, select: { orderId: true } });
      expect(v.orderId).toBeNull();
      // Luật giữ của chính video đó: không có đơn → ngày quay + 40.
      await assignRetention({ now: () => NOW, onlyOwnerId: solo });
      const kept = await prisma.packVideo.findFirstOrThrow({ where: { ownerId: solo, id }, select: { deleteAfter: true, deleteRule: true } });
      expect(kept.deleteRule).toBe("L1");
      expect(day(kept.deleteAfter)).toBe("2026-12-20");
      // Tới hạn: không có gian nên không thử khớp lại tem (kể cả khi mã trùng đơn của shop khác) → vào diện xóa.
      const due = await processDueVideos({ now: () => new Date("2026-12-20T03:00:00.000Z"), deleteEnabled: false, onlyOwnerId: solo });
      expect(due).toMatchObject({ scanned: 1, rematched: 0, wouldDelete: 1 });
      const early = await processDueVideos({ now: () => new Date("2026-12-19T03:00:00.000Z"), deleteEnabled: false, onlyOwnerId: solo });
      expect(early.scanned).toBe(0); // ngày 39: chưa tới hạn
    } finally {
      await prisma.packVideo.deleteMany({ where: { ownerId: solo } });
      await prisma.user.deleteMany({ where: { id: solo } });
    }
  });

  it("KHỚP LẠI SỚM: lượt chạy thật mỗi ngày (giờ VN) MỘT lần — mốc nằm ở maintenance_jobs", async () => {
    // Ngày giả lập năm 2020: sổ không có video nào của ba ngày cần xét → lượt chạy thật không chạm dòng nào của DB local.
    const saved = await prisma.maintenanceJob.findUnique({ where: { key: REMATCH_JOB_KEY }, select: { cursor: true, processed: true } });
    try {
      await prisma.maintenanceJob.deleteMany({ where: { key: REMATCH_JOB_KEY } });
      const at = new Date("2020-01-10T03:00:00.000Z");
      expect(await rematchEarly({ now: () => at })).toMatchObject({ ran: true, scanned: 0, rematched: 0 });
      expect((await prisma.maintenanceJob.findUniqueOrThrow({ where: { key: REMATCH_JOB_KEY } })).cursor).toBe("2020-01-10");
      expect((await rematchEarly({ now: () => at })).ran).toBe(false); // cùng ngày: không chạy lại
      expect((await rematchEarly({ now: () => new Date("2020-01-11T03:00:00.000Z") })).ran).toBe(true); // sang ngày: chạy
    } finally {
      await prisma.maintenanceJob.deleteMany({ where: { key: REMATCH_JOB_KEY } });
      if (saved) await prisma.maintenanceJob.create({ data: { key: REMATCH_JOB_KEY, cursor: saved.cursor, processed: saved.processed } });
    }
  });

  it("đơn hoàn: xóa sau HẠN KHIẾU NẠI 3 ngày; sàn dời hạn muộn hơn thì ghi hạn mới, chưa xóa", async () => {
    const delivered = new Date("2026-11-13T05:00:00.000Z");
    await addOrder("hoan-han", chShopee, {
      shippingStatus: ShippingStatus.DELIVERED,
      deliveredAt: delivered,
      returnStatus: ReturnStatus.AWAITING,
      returnComplaintDueAt: new Date("2026-11-19T07:00:00.000Z"), // 19/11 14:00 VN
    });
    await addVideo("hoan-han", { orderKey: "hoan-han" });
    await assignRetention({ now: () => NOW, onlyOwnerId: owner });
    expect(await row("hoan-han")).toMatchObject({ deleteRule: "L7", holdReason: null });
    expect(day((await row("hoan-han")).deleteAfter)).toBe("2026-11-22"); // hạn 19/11 + 3

    // Sàn đặt lại hạn (kiện về muộn hơn dự kiến) → 25/11.
    await prisma.order.update({
      where: { id: orderIds["hoan-han"] },
      data: { returnComplaintDueAt: new Date("2026-11-25T07:00:00.000Z") },
    });
    const storage = createFakeStorage();
    const first = await processDueVideos({
      now: () => new Date("2026-11-23T03:00:00.000Z"),
      deleteEnabled: true,
      storage: () => storage,
      onlyOwnerId: owner,
    });
    expect(first).toMatchObject({ postponed: 1, deleted: 0 });
    expect(day((await row("hoan-han")).deleteAfter)).toBe("2026-11-28");
    expect((await row("hoan-han")).status).toBe("STORED");

    const second = await processDueVideos({
      now: () => new Date("2026-11-29T03:00:00.000Z"),
      deleteEnabled: true,
      storage: () => storage,
      onlyOwnerId: owner,
    });
    expect(second.deleted).toBe(1);
    expect(await row("hoan-han")).toMatchObject({ status: "DELETED", deleteRule: "L7" });

    // Tab Lịch sử xóa: thấy đúng video vừa xóa kèm mã luật; ô tìm theo đầu mã vận đơn (gõ chữ thường cũng ra).
    const scope = { ownerId: owner, allowedChannelIds: null };
    const history = await listDeletedVideos(scope, {});
    expect(history.items.find((v) => v.id === videoIds["hoan-han"])).toMatchObject({ deleteRule: "L7", kind: "PACK" });
    expect(history.items.every((v) => v.deletedAt !== null)).toBe(true);
    const code = (await prisma.packVideo.findFirstOrThrow({ where: { ownerId: owner, id: videoIds["hoan-han"] }, select: { trackingCode: true } })).trackingCode;
    expect((await listDeletedVideos(scope, { q: code.slice(0, code.length - 1) })).items.map((v) => v.id)).toContain(videoIds["hoan-han"]);
    expect((await listDeletedVideos(scope, { q: "khong-co-ma-nay" })).items).toEqual([]);
    // Video còn lưu không lọt vào lịch sử xóa.
    expect(history.items.some((v) => v.id === videoIds.muon)).toBe(false);
  });

  it("lượt tải lên dở dang quá 7 ngày: chạy bóng chỉ đếm; bật thì hủy lượt tải + xóa mảnh + đánh dấu LOST", async () => {
    const mk = async (suffix: string, createdAt: Date) => {
      const id = `${TAG.replace(/-/g, "")}p${suffix}`;
      await prisma.packVideo.create({
        data: {
          id,
          recordedDate: new Date(`${REC_DATE}T00:00:00.000Z`),
          ownerId: owner,
          clientId: `${TAG}-p${suffix}`,
          trackingCode: `${TAG}-P${suffix}`,
          kind: "PACK",
          recordedById: owner,
          recordedAt: new Date(`${REC_DATE}T03:00:00.000Z`),
          durationSec: 60,
          sizeBytes: BigInt(40_000_000),
          objectKey: buildPackVideoKey({ ownerId: owner, recordedDate: REC_DATE, id }),
          uploadId: `up-${suffix}`,
          status: "PENDING",
          createdAt,
        },
      });
      return id;
    };
    const stale = await mk("cu", new Date("2026-11-10T03:00:00.000Z")); // 8 ngày trước NOW
    const fresh = await mk("moi", new Date("2026-11-15T03:00:00.000Z")); // 3 ngày trước NOW
    const statusOf = async (id: string) =>
      (await prisma.packVideo.findFirstOrThrow({ where: { ownerId: owner, id }, select: { status: true } })).status;

    const storage = createFakeStorage();
    const shadow = await sweepStalePending({ now: () => NOW, deleteEnabled: false, storage: () => storage, onlyOwnerId: owner });
    expect(shadow).toMatchObject({ shadow: true, found: 1, cleared: 0 });
    expect(storage.calls).toHaveLength(0);
    expect(await statusOf(stale)).toBe("PENDING");

    const real = await sweepStalePending({ now: () => NOW, deleteEnabled: true, storage: () => storage, onlyOwnerId: owner });
    expect(real).toMatchObject({ shadow: false, found: 1, cleared: 1, errors: 0 });
    expect(storage.calls).toEqual(expect.arrayContaining(["abortMultipart", "remove"]));
    expect(await statusOf(stale)).toBe("LOST");
    expect(await statusOf(fresh)).toBe("PENDING");
  });

  // Sửa 09/12/2026 (docs mục 43): bản luật đổi → lượt gán đầu tiên GỠ hạn L2 đã ghi theo luật cũ, tính lại ra GIỮ.
  // resetOnRuleChange đụng mọi video STORED của DB local (đúng như trên prod lúc lên bản) — chỉ gỡ hạn, lượt
  // dọn sau tự tính lại. Mốc bản luật trả lại như cũ sau test.
  it("đổi BẢN LUẬT: hạn L2 ghi theo luật cũ bị gỡ, đơn hủy không bằng chứng được tính lại thành GIỮ", async () => {
    const saved = await prisma.maintenanceJob.findUnique({
      where: { key: RULE_VERSION_JOB_KEY },
      select: { cursor: true, processed: true },
    });
    try {
      // Mô phỏng sổ prod trước khi lên bản: video của đơn giao thất bại rồi hủy mang L2 của bản "2026-11-25".
      // (Video "huy-ngang" đã bị ca xóa tài khoản phía trên dọn → dựng đơn + video riêng.)
      await addOrder("giao-that-bai", chShopee, { shippingStatus: ShippingStatus.CANCELLED });
      await addVideo("giao-that-bai", { orderKey: "giao-that-bai" });
      await prisma.packVideo.updateMany({
        where: { ownerId: owner, id: videoIds["giao-that-bai"] },
        data: { deleteAfter: new Date("2026-11-19T00:00:00.000Z"), deleteRule: "L2", holdReason: null },
      });
      await prisma.maintenanceJob.upsert({
        where: { key: RULE_VERSION_JOB_KEY },
        create: { key: RULE_VERSION_JOB_KEY, cursor: "2026-11-25" },
        update: { cursor: "2026-11-25" },
      });
      expect(RETENTION_RULE_VERSION).not.toBe("2026-11-25");

      const reset = await resetOnRuleChange();
      expect(reset.done).toBe(true);
      expect(reset.cleared).toBeGreaterThanOrEqual(1);
      expect(await row("giao-that-bai")).toMatchObject({ deleteAfter: null, deleteRule: null });
      // Chạy lại không gỡ gì nữa.
      expect(await resetOnRuleChange()).toEqual({ cleared: 0, done: true });

      await assignRetention({ now: () => NOW, onlyOwnerId: owner });
      expect(await row("giao-that-bai")).toMatchObject({ deleteAfter: null, deleteRule: null, holdReason: "PARCEL_RETURNING" });
    } finally {
      if (saved) await prisma.maintenanceJob.update({ where: { key: RULE_VERSION_JOB_KEY }, data: saved });
      else await prisma.maintenanceJob.deleteMany({ where: { key: RULE_VERSION_JOB_KEY } });
    }
  });

  // Lát S7 (27/12/2026, docs/NHIEU-SAN-PHAM-CHAN-LAY-THIET-KE.md): gỡ hạn cũ THEO LÔ, không còn một giao dịch trên mọi video.
  it("đổi BẢN LUẬT theo lô: chưa gỡ xong thì bản mới CHƯA được ghi nhận và lượt gán không chạy; gỡ xong mới ghi", async () => {
    const saved = await prisma.maintenanceJob.findUnique({
      where: { key: RULE_VERSION_JOB_KEY },
      select: { cursor: true, processed: true },
    });
    const versionNow = async () =>
      (await prisma.maintenanceJob.findUnique({ where: { key: RULE_VERSION_JOB_KEY }, select: { cursor: true } }))?.cursor ?? null;
    const withDeadline = () => prisma.packVideo.count({ where: { ownerId: owner, status: "STORED", deleteAfter: { not: null } } });
    try {
      // Ba video của chủ shop test mang hạn tính theo bản luật cũ.
      for (const key of ["lo-1", "lo-2", "lo-3"]) {
        await addVideo(key, {});
        await prisma.packVideo.updateMany({
          where: { ownerId: owner, id: videoIds[key] },
          data: { deleteAfter: new Date("2026-11-19T00:00:00.000Z"), deleteRule: "L1", holdReason: null },
        });
      }
      await prisma.maintenanceJob.upsert({
        where: { key: RULE_VERSION_JOB_KEY },
        create: { key: RULE_VERSION_JOB_KEY, cursor: "2026-11-25" },
        update: { cursor: "2026-11-25" },
      });
      const before = await withDeadline();
      expect(before).toBeGreaterThanOrEqual(3);

      // Một lô một dòng, chỉ một lô: gỡ đúng 1, CHƯA xong.
      expect(await resetOnRuleChange({ batchSize: 1, maxBatches: 1 })).toEqual({ cleared: 1, done: false });
      expect(await versionNow(), "bản luật mới chỉ được ghi khi đã gỡ hết hạn cũ").toBe("2026-11-25");

      // Gỡ tiếp tới hết: lô cuối không đầy → xong, bản mới được ghi nhận.
      const rest = await resetOnRuleChange({ batchSize: 1_000, maxBatches: 50 });
      expect(rest.done).toBe(true);
      expect(await versionNow()).toBe(RETENTION_RULE_VERSION);
      expect(await withDeadline()).toBe(0);
      // Chạy lại: không câu ghi nào.
      expect(await resetOnRuleChange()).toEqual({ cleared: 0, done: true });
    } finally {
      if (saved) await prisma.maintenanceJob.update({ where: { key: RULE_VERSION_JOB_KEY }, data: saved });
      else await prisma.maintenanceJob.deleteMany({ where: { key: RULE_VERSION_JOB_KEY } });
    }
  });
});
