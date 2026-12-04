// ============================================================
// LÀM MỚI DÒNG TIỀN — tầng HTTP (04/12/2026, docs/CASH-FLOW-DESIGN.md mục "Làm mới: bỏ qua
// gian vừa đồng bộ"). Chạy app Express thật trên cổng ngẫu nhiên, các hàm gọi sàn bị GIẢ LẬP
// (không lệnh nào ra Shopee / TikTok / Lazada). Kiểm:
//   1. `?auto=1` (mở màn) bỏ qua gian Shopee / TikTok có CẢ HAI mốc đồng bộ trong 10 phút;
//      gian cũ, gian thiếu mốc và Lazada vẫn kéo.
//   2. Không có cờ (nút "Làm mới", kéo xuống, bản app cũ) kéo ĐỦ mọi gian như trước.
//   3. CASH_FLOW_FRESH_MINUTES=0 tắt luật: lượt tự động cũng kéo đủ.
//   4. Lỗi một gian vẫn gom vào `errors`, không chặn gian sau.
// Dữ liệu tự tạo và tự dọn. Không nối được DB → cả file tự BỎ QUA.
// ============================================================

import "../../integrations/__tests__/load-env";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../app";
import { prisma } from "../../lib/prisma";
import { signToken } from "../../middleware/auth";

// vi.mock được vitest kéo lên TRÊN các import → biến dùng trong factory phải khai bằng vi.hoisted.
// (Không dùng `await import` ở đầu tệp: bản build `tsc` module commonjs trên Render báo TS1378.)
const { calls, failFor, fake } = vi.hoisted(() => {
  const calls: string[] = [];
  const failFor = new Set<string>();
  const fake = (fn: string) => async (ch: { shopName: string }) => {
    calls.push(`${fn}:${ch.shopName}`);
    if (failFor.has(`${fn}:${ch.shopName}`)) throw new Error("sàn từ chối");
    return {};
  };
  return { calls, failFor, fake };
});

vi.mock("../../integrations/shopee/wallet", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  syncShopeeWithdrawals: fake("shopee.vi"),
  syncShopeePendingIncome: fake("shopee.cho"),
}));
vi.mock("../../integrations/tiktok/wallet", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  syncTiktokWallet: fake("tiktok.vi"),
  syncTiktokPendingIncome: fake("tiktok.cho"),
}));
vi.mock("../../integrations/lazada/payouts", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  syncLazadaPayouts: fake("lazada.vi"),
}));

const dbReady: boolean = await (async () => {
  try {
    await prisma.$queryRaw`SELECT "walletBalanceSyncedAt", "pendingIncomeSyncedAt" FROM "Channel" LIMIT 1`;
    return true;
  } catch {
    return false;
  }
})();

const TAG = `test-cashflow-refresh-${Date.now()}`;
const minsAgo = (m: number) => new Date(Date.now() - m * 60_000);

describe.skipIf(!dbReady)("Làm mới Dòng tiền — tầng HTTP", () => {
  let server: Server;
  let baseUrl = "";
  let ownerId = "";
  const envBefore = process.env.CASH_FLOW_FRESH_MINUTES;

  async function refresh(query = "") {
    const res = await fetch(`${baseUrl}/api/finance/cash-flow/refresh${query}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${signToken(ownerId)}` },
    });
    return { status: res.status, body: (await res.json()) as { synced: number; skipped: number; errors: string[] } };
  }
  const shopsCalled = () => [...new Set(calls.map((c) => c.split(":")[1]))].sort();

  beforeAll(async () => {
    await new Promise<void>((resolve) => {
      server = createApp().listen(0, "127.0.0.1", () => resolve());
    });
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    ownerId = (
      await prisma.user.create({
        data: { email: `${TAG}@hubsell.test`, passwordHash: "x", fullName: "TEST làm mới dòng tiền", role: "ADMIN" },
        select: { id: true },
      })
    ).id;
    const mk = (
      shopName: string,
      channelName: "SHOPEE" | "TIKTOK" | "LAZADA",
      wallet: Date | null,
      pending: Date | null,
      extra: Record<string, unknown> = {}
    ) =>
      prisma.channel.create({
        data: {
          userId: ownerId,
          channelName,
          shopName,
          status: "ACTIVE",
          refreshToken: "test-token",
          walletBalanceSyncedAt: wallet,
          pendingIncomeSyncedAt: pending,
          ...extra,
        },
      });
    await mk("A-shopee-tuoi", "SHOPEE", minsAgo(2), minsAgo(3));
    await mk("B-tiktok-tuoi", "TIKTOK", minsAgo(1), minsAgo(1));
    await mk("C-shopee-cu", "SHOPEE", minsAgo(50), minsAgo(50));
    await mk("D-shopee-thieu-moc-vi", "SHOPEE", null, minsAgo(1));
    await mk("E-tiktok-cho-cu", "TIKTOK", minsAgo(1), minsAgo(40));
    await mk("F-lazada", "LAZADA", null, null);
    // Gian không có token (nhập tay / demo): trước giờ đã không kéo — vẫn không kéo, không tính "bỏ qua".
    await mk("G-shopee-khong-token", "SHOPEE", null, null, { refreshToken: null });
  });

  beforeEach(() => {
    calls.length = 0;
    failFor.clear();
  });

  afterEach(() => {
    if (envBefore === undefined) delete process.env.CASH_FLOW_FRESH_MINUTES;
    else process.env.CASH_FLOW_FRESH_MINUTES = envBefore;
  });

  afterAll(async () => {
    if (ownerId) {
      await prisma.channel.deleteMany({ where: { userId: ownerId } });
      await prisma.user.deleteMany({ where: { id: ownerId } });
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("?auto=1 (mở màn): bỏ qua 2 gian vừa đồng bộ, kéo 4 gian còn lại", async () => {
    delete process.env.CASH_FLOW_FRESH_MINUTES;
    const r = await refresh("?auto=1");
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ synced: 4, skipped: 2, errors: [] });
    expect(shopsCalled()).toEqual(["C-shopee-cu", "D-shopee-thieu-moc-vi", "E-tiktok-cho-cu", "F-lazada"]);
    // Gian được kéo vẫn chạy ĐỦ hai lệnh ví + Chưa thanh toán như trước.
    expect(calls).toContain("shopee.vi:C-shopee-cu");
    expect(calls).toContain("shopee.cho:C-shopee-cu");
    expect(calls).toContain("tiktok.vi:E-tiktok-cho-cu");
    expect(calls).toContain("tiktok.cho:E-tiktok-cho-cu");
  });

  it("không có cờ (nút Làm mới / kéo xuống / bản app cũ): kéo đủ 6 gian, kể cả gian vừa đồng bộ", async () => {
    delete process.env.CASH_FLOW_FRESH_MINUTES;
    const r = await refresh();
    expect(r.body).toEqual({ synced: 6, skipped: 0, errors: [] });
    expect(shopsCalled()).toEqual([
      "A-shopee-tuoi",
      "B-tiktok-tuoi",
      "C-shopee-cu",
      "D-shopee-thieu-moc-vi",
      "E-tiktok-cho-cu",
      "F-lazada",
    ]);
    expect(calls).toHaveLength(11); // 3 Shopee × 2 + 2 TikTok × 2 + 1 Lazada
  });

  it("CASH_FLOW_FRESH_MINUTES=0 tắt luật: lượt tự động cũng kéo đủ", async () => {
    process.env.CASH_FLOW_FRESH_MINUTES = "0";
    const r = await refresh("?auto=1");
    expect(r.body).toEqual({ synced: 6, skipped: 0, errors: [] });
  });

  it("giá trị cờ lạ không được coi là tự động", async () => {
    delete process.env.CASH_FLOW_FRESH_MINUTES;
    expect((await refresh("?auto=0")).body.skipped).toBe(0);
    expect((await refresh("?auto=yes")).body.skipped).toBe(0);
  });

  it("một gian lỗi: ghi tên gian vào errors, gian sau vẫn kéo, lệnh thứ hai của gian đó vẫn chạy", async () => {
    delete process.env.CASH_FLOW_FRESH_MINUTES;
    failFor.add("shopee.vi:C-shopee-cu");
    const r = await refresh("?auto=1");
    expect(r.body.synced).toBe(3);
    expect(r.body.skipped).toBe(2);
    expect(r.body.errors).toEqual(["C-shopee-cu: sàn từ chối"]);
    expect(calls).toContain("shopee.cho:C-shopee-cu");
    expect(calls).toContain("lazada.vi:F-lazada");
  });
});
