// ============================================================
// WORKER ĐÁP LƯỢT XIN QUÉT SỚM (lát 4b 29/12/2026) — chạy processChannel THẬT trên DB dev với một gian Lazada tự
// dựng; ba hàm gọi sàn của Lazada được thay bằng hàm giả (không có lượt gọi sàn nào).
//
// Kiểm đúng thứ mà màn quét mã dựa vào: mốc xin còn đó trong lúc đang đọc sàn, được xóa NGAY SAU khi đọc xong đơn
// + yêu cầu hoàn; lượt quét sớm thay cho lượt quét thường (hạn kế được dời); mốc ghi GIỮA lượt được giữ cho lượt
// kế; lượt đọc sàn lỗi hoặc thoát sớm vẫn xóa mốc (không thì gian bị nhặt lại mỗi nhịp).
// ============================================================

import "../../integrations/__tests__/load-env";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ChannelName } from "@prisma/client";

const fake = vi.hoisted(() => ({
  configured: true,
  onOrders: null as null | (() => Promise<void>),
  onReturns: null as null | (() => Promise<void>),
  onSettle: null as null | (() => Promise<void>),
  ordersFail: false,
  calls: [] as string[],
}));

vi.mock("../../integrations/lazada/config", async (orig) => ({
  ...(await orig<typeof import("../../integrations/lazada/config")>()),
  isLazadaConfigured: () => fake.configured,
}));
vi.mock("../../integrations/lazada/service", async (orig) => ({
  ...(await orig<typeof import("../../integrations/lazada/service")>()),
  syncLazadaOrders: async () => {
    fake.calls.push("orders");
    await fake.onOrders?.();
    if (fake.ordersFail) throw new Error("sàn giả lập lỗi");
    return { created: 0, updated: 0, unchanged: 0, fetched: 0, truncated: false, changedOrderCodes: [] };
  },
  syncLazadaSettlements: async () => {
    fake.calls.push("settle");
    await fake.onSettle?.();
    return { ordersUpdated: 0, ordersNotFound: 0, transactions: 0 };
  },
}));
vi.mock("../../integrations/lazada/payouts", async (orig) => ({
  ...(await orig<typeof import("../../integrations/lazada/payouts")>()),
  syncLazadaPayouts: async () => ({ created: 0, updated: 0 }),
}));
vi.mock("../../services/ops-alerts", async (orig) => ({
  ...(await orig<typeof import("../../services/ops-alerts")>()),
  scanOpsAlerts: async () => undefined,
}));
vi.mock("../../integrations/lazada/returns-sync", async (orig) => ({
  ...(await orig<typeof import("../../integrations/lazada/returns-sync")>()),
  syncLazadaReturns: async () => {
    fake.calls.push("returns");
    await fake.onReturns?.();
    return { scanned: 0, flagged: 0, unflagged: 0, itemsUpdated: 0, truncated: false };
  },
}));

import { createStockFixture, type StockFixture } from "../../integrations/__tests__/fixtures";
import { prisma } from "../../lib/prisma";
import { processChannel } from "../order-auto-sync";

const columnsReady: boolean = await (async () => {
  try {
    const r = await prisma.$queryRaw<{ n: bigint }[]>`
      SELECT count(*) AS n FROM information_schema.columns
      WHERE table_name = 'Channel' AND column_name IN ('fastSyncRequestedAt', 'fastSyncServedAt')`;
    return Number(r[0]?.n ?? 0) === 2;
  } catch {
    return false;
  }
})();

describe.skipIf(!columnsReady)("Worker đáp lượt xin quét sớm", () => {
  let fx: StockFixture;
  let id = "";
  const far = new Date("2099-01-01T00:00:00Z");
  const row = () =>
    prisma.channel.findUniqueOrThrow({
      where: { id },
      select: { fastSyncRequestedAt: true, fastSyncServedAt: true, nextFastSyncAt: true, syncLockedAt: true },
    });
  /** Nạp gian như worker vừa nhặt + cầm khóa. */
  const claimed = async () => {
    const locked = new Date();
    return prisma.channel.update({ where: { id }, data: { syncLockedAt: locked } });
  };

  beforeAll(async () => {
    fx = await createStockFixture("fastsyncw");
    id = (
      await prisma.channel.create({
        data: {
          userId: fx.userId,
          channelName: ChannelName.LAZADA,
          shopName: `TEST-${fx.suffix}-lzd`,
          status: "ACTIVE",
          refreshToken: "t",
          // Chỉ tầng nhanh đến hạn: tầng giờ + nạp lịch sử để xa, khỏi kéo thêm hàm gọi sàn khác vào test.
          nextHourlySyncAt: far,
          historyBackfillPending: false,
        },
      })
    ).id;
  });
  afterAll(async () => {
    await fx?.cleanup();
  });
  beforeEach(async () => {
    Object.assign(fake, { configured: true, onOrders: null, onReturns: null, onSettle: null, ordersFail: false, calls: [] });
    await prisma.channel.update({
      where: { id },
      data: {
        fastSyncRequestedAt: new Date(Date.now() - 4000),
        fastSyncServedAt: null,
        nextFastSyncAt: new Date(Date.now() + 30 * 60_000), // chưa tới hạn thường: gian được nhặt VÌ có người xin
        syncLockedAt: null,
        syncFailCount: 0,
        nextHourlySyncAt: far,
      },
    });
  });

  it("gian trùng nhịp đối soát theo giờ: mốc đã xóa TRƯỚC khi tầng giờ chạy (màn quét không chờ phần đó)", async () => {
    await prisma.channel.update({ where: { id }, data: { nextHourlySyncAt: new Date(Date.now() - 1000) } });
    const seen: (Date | null)[] = [];
    fake.onSettle = async () => {
      seen.push((await row()).fastSyncRequestedAt);
    };
    await processChannel(await claimed());
    expect(fake.calls).toEqual(["orders", "returns", "settle"]);
    expect(seen).toEqual([null]);
  });

  it("mốc xin còn trong lúc đọc sàn, xóa ngay sau khi đọc xong đơn + yêu cầu hoàn; hạn quét thường được dời", async () => {
    const seen: (Date | null)[] = [];
    fake.onReturns = async () => {
      seen.push((await row()).fastSyncRequestedAt);
    };
    const before = await row();
    const t0 = Date.now();
    await processChannel(await claimed());
    expect(fake.calls).toEqual(["orders", "returns"]);
    expect(seen[0]).not.toBeNull(); // đang đọc yêu cầu hoàn: màn quét vẫn phải chờ
    const after = await row();
    expect(after.fastSyncRequestedAt).toBeNull();
    expect(after.fastSyncServedAt!.getTime()).toBeGreaterThanOrEqual(t0);
    expect(after.syncLockedAt).toBeNull();
    // Lượt quét sớm THAY lượt thường: hạn kế tính lại từ lúc xong (nhịp gốc 10 phút ± 15 %, có thể giãn).
    expect(after.nextFastSyncAt!.getTime()).not.toBe(before.nextFastSyncAt!.getTime());
    expect(after.nextFastSyncAt!.getTime()).toBeGreaterThan(Date.now() + 8 * 60_000);
  });

  it("mốc ghi GIỮA lượt (sau khi lượt đã bắt đầu đọc) được giữ lại cho lượt kế", async () => {
    await prisma.channel.update({ where: { id }, data: { fastSyncRequestedAt: null } });
    let late: Date | null = null;
    fake.onOrders = async () => {
      await new Promise((r) => setTimeout(r, 15));
      late = new Date();
      await prisma.channel.update({ where: { id }, data: { fastSyncRequestedAt: late } });
    };
    await processChannel(await claimed());
    const after = await row();
    expect(after.fastSyncRequestedAt).toEqual(late);
    expect(after.fastSyncServedAt).toBeNull();
  });

  it("đọc đơn lỗi: vẫn xóa mốc và ghi mốc đáp (gian lỗi không bị nhặt lại mỗi nhịp)", async () => {
    fake.ordersFail = true;
    await processChannel(await claimed());
    const after = await row();
    expect(after.fastSyncRequestedAt).toBeNull();
    expect(after.fastSyncServedAt).not.toBeNull();
    expect(after.syncLockedAt).toBeNull();
  });

  it("lượt thoát sớm (sàn chưa cấu hình): lưới đỡ cuối lượt vẫn xóa mốc", async () => {
    fake.configured = false;
    await processChannel(await claimed());
    expect(fake.calls).toEqual([]);
    const after = await row();
    expect(after.fastSyncRequestedAt).toBeNull();
    expect(after.fastSyncServedAt).not.toBeNull();
  });

  it("lượt chỉ nạp lịch sử không đọc đơn mới nên KHÔNG đáp", async () => {
    await processChannel(await claimed(), { history: false, historyOnly: true });
    expect(fake.calls).toEqual([]);
    expect((await row()).fastSyncRequestedAt).not.toBeNull();
  });
});
