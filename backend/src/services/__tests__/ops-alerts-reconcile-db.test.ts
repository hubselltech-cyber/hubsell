// ============================================================
// VÒNG HÒA GIẢI THẺ CẢNH BÁO KHI MỘT BỘ DÒ LỖI (services/ops-alerts.ts, 28/12/2026 — lượt rà lát L2 của
// docs/GIAM-TAI-DOC-DATABASE-THIET-KE.md).
// Trước đó: bộ dò ném lỗi → không trả thẻ → vòng hòa giải TỰ ĐÓNG mọi thẻ của nó (kể cả thẻ khách đã bấm Đã xử lý), lượt
// sau mở lại như thẻ mới và báo chuông lần nữa. Nay thẻ thuộc loại của bộ dò vừa lỗi được giữ nguyên trong lượt đó.
// Phần database tự BỎ QUA khi không nối được DB dev.
// ============================================================

import "../../integrations/__tests__/load-env";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../../lib/prisma";
import { LOW_STOCK_ALERT_TYPE } from "../low-stock";
import { DETECTOR_ALERT_TYPES, autoCloseShield, reconcileOpsAlerts } from "../ops-alerts";

describe("bộ dò nào sinh loại thẻ nào", () => {
  const src = readFileSync(join(__dirname, "../ops-alerts.ts"), "utf8");

  it("bảng phủ MỌI loại thẻ viết trong tệp, mỗi loại thuộc đúng một bộ dò", () => {
    const literal = new Set([...src.matchAll(/\btype: "([a-z0-9-]+)"/g)].map((m) => m[1]));
    literal.add(LOW_STOCK_ALERT_TYPE);
    const listed = Object.values(DETECTOR_ALERT_TYPES).flat();
    expect(new Set(listed).size, "một loại thẻ nằm ở hai bộ dò").toBe(listed.length);
    expect([...literal].sort()).toEqual([...listed].sort());
  });

  it("bảng khai đủ MỌI bộ dò đang chạy trong vòng quét, không có tên thừa", () => {
    const start = src.indexOf("const detectors = [") + "const detectors = [".length;
    const running = [...src.slice(start, src.indexOf("];", start)).matchAll(/\b(detect[A-Z][A-Za-z]+)\b/g)].map((m) => m[1]);
    expect(running.length).toBeGreaterThan(10);
    expect([...running].sort()).toEqual(Object.keys(DETECTOR_ALERT_TYPES).sort());
  });

  it("lá chắn: bộ dò lỗi → giữ các loại thẻ của nó; bộ dò lạ → lượt đó không tự đóng thẻ nào", () => {
    expect(autoCloseShield([])).toEqual({ all: false, types: new Set() });
    const one = autoCloseShield(["detectFeeAudit"]);
    expect(one.all).toBe(false);
    expect([...one.types].sort()).toEqual(["fee-audit-pending", "fee-audit-shortfall"]);
    const two = autoCloseShield(["detectShippingFeeDiff", "detectStockouts"]);
    expect([...two.types].sort()).toEqual(["shipping-fee-diff", "stockout"]);
    expect(autoCloseShield(["detectFeeAudit", "detectGiDoMoi"]).all).toBe(true);
  });
});

const dbReady: boolean = await (async () => {
  try {
    await prisma.$queryRaw`SELECT 1 FROM "OpsAlert" LIMIT 1`;
    return true;
  } catch {
    return false;
  }
})();
if (!dbReady) console.log("[ops-alerts-reconcile-db.test] BỎ QUA phần database: không nối được DB dev");

describe.skipIf(!dbReady)("vòng hòa giải trên database — thẻ của bộ dò lỗi không bị tự đóng", () => {
  const TAG = `oar-${Date.now()}`;
  let owner = "";
  const mk = (type: string, status: string) =>
    prisma.opsAlert.create({ data: { ownerId: owner, type, dedupeKey: "k", tag: "finance", severity: "medium", title: `${TAG} ${type}`, summary: "x", status } });
  const statuses = async () =>
    Object.fromEntries((await prisma.opsAlert.findMany({ where: { ownerId: owner }, select: { type: true, status: true } })).map((r) => [r.type, r.status]));

  beforeAll(async () => {
    owner = (await prisma.user.create({ data: { email: `${TAG}@test.local`, passwordHash: "x", fullName: TAG }, select: { id: true } })).id;
  });
  beforeEach(async () => {
    await prisma.opsAlert.deleteMany({ where: { ownerId: owner } });
    await mk("shipping-fee-diff", "OPEN");
    await mk("fee-audit-shortfall", "RESOLVED");
    await mk("fee-audit-pending", "OPEN");
    await mk("stockout", "OPEN");
    await mk("channel-disconnected", "RESOLVED");
  });
  afterAll(async () => {
    if (!owner) return;
    await prisma.opsAlert.deleteMany({ where: { ownerId: owner } });
    await prisma.opsActivity.deleteMany({ where: { ownerId: owner } }).catch(() => undefined);
    await prisma.notification.deleteMany({ where: { ownerId: owner } }).catch(() => undefined);
    await prisma.user.deleteMany({ where: { id: owner } });
  });

  it("không bộ dò nào lỗi, không còn điều kiện nào: mọi thẻ tự đóng như trước giờ", async () => {
    await reconcileOpsAlerts(owner, [], []);
    expect(new Set(Object.values(await statuses()))).toEqual(new Set(["AUTO_CLOSED"]));
  });

  it("bộ dò kiểm toán phí lỗi: hai loại thẻ của nó giữ nguyên (OPEN vẫn OPEN, Đã xử lý vẫn Đã xử lý), thẻ khác vẫn tự đóng", async () => {
    await reconcileOpsAlerts(owner, [], ["detectFeeAudit"]);
    expect(await statuses()).toEqual({
      "shipping-fee-diff": "AUTO_CLOSED",
      "fee-audit-shortfall": "RESOLVED",
      "fee-audit-pending": "OPEN",
      stockout: "AUTO_CLOSED",
      "channel-disconnected": "AUTO_CLOSED",
    });
  });

  it("bộ dò lỗi không có trong bảng: lượt đó không tự đóng thẻ nào", async () => {
    await reconcileOpsAlerts(owner, [], ["detectChuaKhai"]);
    expect(await statuses()).toEqual({
      "shipping-fee-diff": "OPEN",
      "fee-audit-shortfall": "RESOLVED",
      "fee-audit-pending": "OPEN",
      stockout: "OPEN",
      "channel-disconnected": "RESOLVED",
    });
  });

  it("lượt sau bộ dò chạy lại được và điều kiện đã hết: thẻ được tự đóng (lá chắn chỉ có hiệu lực trong lượt lỗi)", async () => {
    await reconcileOpsAlerts(owner, [], ["detectFeeAudit", "detectShippingFeeDiff"]);
    expect((await statuses())["fee-audit-pending"]).toBe("OPEN");
    await reconcileOpsAlerts(owner, [], []);
    expect((await statuses())["fee-audit-pending"]).toBe("AUTO_CLOSED");
    expect((await statuses())["shipping-fee-diff"]).toBe("AUTO_CLOSED");
  });
});
