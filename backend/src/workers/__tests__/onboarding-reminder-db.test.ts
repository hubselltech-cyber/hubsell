// ============================================================
// THƯ NHẮC KHÁCH MỚI — chia nhóm theo lối khách đã chọn ở màn chào (04/12/2026).
//
// Chạy trên database dev, KHÔNG gửi thư: chỉ kiểm hai câu hỏi theo lô của splitByMail trả lời đúng với dữ liệu thật
//   · chưa có gian nào                               → nhóm "connect" (thư nhắc nối gian);
//   · có gian "Cửa hàng", Tổng kho trống             → nhóm "store" (thư nhắc thêm sản phẩm);
//   · có gian "Cửa hàng", Tổng kho đã có sản phẩm    → không nhóm nào (không gửi thư).
// Dữ liệu tự tạo với tiền tố TEST- và tự dọn. Không nối được DB → cả file tự BỎ QUA.
// ============================================================
import "../../integrations/__tests__/load-env";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { prisma } from "../../lib/prisma";
import { ensurePosChannel } from "../../services/pos-channel";
import { splitByMail } from "../onboarding-reminder";

const dbReady: boolean = await (async () => {
  try {
    await prisma.$queryRaw`SELECT 1 FROM "onboarding_reminders" LIMIT 1`;
    return true;
  } catch {
    return false;
  }
})();

const TAG = `TEST-ONBMAIL-${Date.now()}`;

describe.skipIf(!dbReady)("splitByMail — thư nào cho khách chưa nối sàn", () => {
  const ids = { blank: "", storeEmpty: "", storeStocked: "" };

  const mkOwner = async (slug: string) =>
    (
      await prisma.user.create({
        data: { email: `${TAG}-${slug}@hubsell.test`.toLowerCase(), passwordHash: "x", fullName: `TEST ${slug}`, role: "ADMIN" },
        select: { id: true },
      })
    ).id;

  beforeAll(async () => {
    ids.blank = await mkOwner("chua-chon");
    ids.storeEmpty = await mkOwner("cua-hang-kho-trong");
    ids.storeStocked = await mkOwner("cua-hang-co-hang");
    await ensurePosChannel(ids.storeEmpty);
    await ensurePosChannel(ids.storeStocked);
    await prisma.product.create({
      data: {
        userId: ids.storeStocked,
        skuCode: `${TAG}-1`,
        productName: "TEST Hàng cửa hàng",
        sellingPrice: 100_000,
        costPrice: 60_000,
        quantityInStock: 5,
      },
    });
  });

  afterAll(async () => {
    const all = Object.values(ids).filter(Boolean);
    if (all.length === 0) return;
    await prisma.inventoryLog.deleteMany({ where: { product: { userId: { in: all } } } });
    await prisma.product.deleteMany({ where: { userId: { in: all } } });
    await prisma.channel.deleteMany({ where: { userId: { in: all } } });
    await prisma.user.deleteMany({ where: { id: { in: all } } });
  });

  it("chia đúng ba khách vào ba lối, giữ nguyên dữ liệu khách truyền vào", async () => {
    const page = [
      { id: ids.blank, email: "a@hubsell.test", fullName: "A" },
      { id: ids.storeEmpty, email: "b@hubsell.test", fullName: "B" },
      { id: ids.storeStocked, email: "c@hubsell.test", fullName: "C" },
    ];
    const out = await splitByMail(page);
    expect(out.connect).toEqual([page[0]]);
    expect(out.store).toEqual([page[1]]);
  });

  it("chủ shop đăng ký TRƯỚC mốc khách mới: có gian Cửa hàng vẫn theo luật cũ — thư nhắc nối gian", async () => {
    // Mốc đặt ở tương lai = cả ba khách đều là "khách cũ".
    const future = new Date(Date.now() + 3_600_000);
    const out = await splitByMail([{ id: ids.blank }, { id: ids.storeEmpty }, { id: ids.storeStocked }], future);
    expect(out.connect.map((c) => c.id)).toEqual([ids.blank, ids.storeEmpty, ids.storeStocked]);
    expect(out.store).toHaveLength(0);
  });

  it("trang không có ai chọn cửa hàng → mọi người vào nhóm nối gian", async () => {
    const out = await splitByMail([{ id: ids.blank }]);
    expect(out.connect).toHaveLength(1);
    expect(out.store).toHaveLength(0);
  });

  it("sản phẩm đã ngừng bán vẫn tính là kho có hàng (khách đã bắt đầu, không nhắc như người chưa làm gì)", async () => {
    await prisma.product.updateMany({ where: { userId: ids.storeStocked }, data: { isActive: false } });
    const out = await splitByMail([{ id: ids.storeStocked }]);
    expect(out.connect).toHaveLength(0);
    expect(out.store).toHaveLength(0);
  });
});
