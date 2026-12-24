/**
 * SHOP THỬ "TẠO FLASH SALE TỰ ĐỘNG" CHO MÁY LOCAL (23/12/2026, docs/FLASH-SALE-TU-DONG.md)
 *
 * Dựng đủ ca để soi màn /operations-assistant/flash-sale (mô hình chiến dịch một khung giờ) và cột Đang
 * giữ / Có thể bán của Tổng kho:
 *   Khung giờ: nạp bộ đệm khung DỰ KIẾN cho 14 ngày theo đúng mẫu đo 23/12 — ngày thường 8 khung, ngày 25
 *     và ngày 1 dùng bộ 12 khung của ngày sale (mã khung "du-kien-…", không bao giờ gửi sàn).
 *   Gian A (Shopee), ba chiến dịch:
 *     · 12:00–15:00 lặp lại mỗi ngày, 6 sản phẩm: thường nhiều phân loại đã nối kho · tên / phân loại /
 *       mã SKU RẤT DÀI · giá dưới hòa vốn · chưa có giá vốn + chưa nối kho · hết hàng · sản phẩm đơn
 *     · 21:00–24:00 lặp lại, giảm theo SỐ TIỀN
 *     · 09:00–10:00 (khung ngày sale), đang tắt
 *     + nhật ký: một đợt chạy thử sắp tới, một đợt đã kết thúc có phân loại bị sàn từ chối, một khung bị bỏ
 *     + 8 sản phẩm chưa chọn để thử hộp Thêm sản phẩm
 *   Gian B (Shopee): ghi sẵn phần sàn đang giữ như khi chạy thật → Tổng kho hiện "Đang giữ" có phần Flash
 *     Sale, một mã Có thể bán ÂM, gian đang giữ nhận số riêng.
 *   Gian TikTok + Lazada: tab TikTok hiện "chưa mở" kèm lý do.
 *
 * CHỈ chạy trên database local. Chạy lại là xóa shop thử cũ rồi dựng mới. Mật khẩu sinh ngẫu nhiên, in
 * ra một lần.
 *
 *   npx tsx scripts/dev-seed-flash-sale.ts
 */
import "dotenv/config";
import { randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { prisma } from "../src/lib/prisma";
import { productGroupKey } from "../src/lib/product-group";
import { copyCampaign, saveCampaign, setCampaignEnabled } from "../src/services/flash-sale/campaigns";
import { setReservedCounted, writeChannelReserved } from "../src/services/flash-sale/reserved";
import { SYNTHETIC_SLOT_PREFIX } from "../src/services/flash-sale/rules";

const OWNER_EMAIL = "flash-sale-demo@hubsell.test";

function assertLocal(): void {
  const url = process.env.DATABASE_URL ?? "";
  if (!/@(localhost|127\.0\.0\.1)[:/]/.test(url)) {
    throw new Error("dev-seed-flash-sale chỉ chạy trên database local (DATABASE_URL phải trỏ localhost).");
  }
}

async function wipe(): Promise<void> {
  const old = await prisma.user.findUnique({ where: { email: OWNER_EMAIL }, select: { id: true } });
  if (!old) return;
  await prisma.channel.deleteMany({ where: { userId: old.id } });
  await prisma.product.deleteMany({ where: { userId: old.id } });
  await prisma.user.delete({ where: { id: old.id } });
}

const img = (seed: string) => `https://picsum.photos/seed/${seed}/200/200`;

async function main() {
  assertLocal();
  await wipe();

  const password = randomBytes(9).toString("base64url");
  const owner = await prisma.user.create({
    data: { email: OWNER_EMAIL, passwordHash: await bcrypt.hash(password, 10), fullName: "Shop thử Flash Sale", role: "ADMIN" },
  });
  await prisma.shopSyncSetting.create({ data: { userId: owner.id, stockModel: "ON_HAND" } });
  const mkChannel = (channelName: "SHOPEE" | "TIKTOK" | "LAZADA", shopName: string) =>
    prisma.channel.create({ data: { userId: owner.id, channelName, shopName, status: "ACTIVE", stockSyncEnabled: true, feeRate: 0.12 } });
  const A = await mkChannel("SHOPEE", "Thời Trang Thử Flash Sale - Gian Chính Hãng Official Store");
  const B = await mkChannel("SHOPEE", "Phụ Kiện Thử - Gian Thứ Hai");
  const T = await mkChannel("TIKTOK", "Gian TikTok Thử");
  await mkChannel("LAZADA", "Gian Lazada Thử");

  // ---------- Tổng kho ----------
  const mkKho = async (sku: string, name: string, variant: string | null, stock: number, cost: number, price: number) =>
    (
      await prisma.product.create({
        data: { userId: owner.id, skuCode: sku, productName: name, variantName: variant, groupKey: productGroupKey(name, variant), sellingPrice: price, costPrice: cost, quantityInStock: stock },
        select: { id: true },
      })
    ).id;

  // ---------- Sản phẩm sàn (cây: sản phẩm → phân loại), danh tính = ID sàn ----------
  let itemSeq = 28_400_100_000;
  interface LeafSpec { variant: string | null; sku: string; price: number; stock: number; cost?: number; link?: boolean }
  const mkItem = async (channelId: string, name: string, leaves: LeafSpec[], opts: { kho?: boolean } = {}) => {
    const itemId = String(itemSeq++);
    let leafSeq = 0;
    for (const l of leaves) {
      const link = (opts.kho ?? true) && l.link !== false;
      const productId = link ? await mkKho(l.sku, name, l.variant, l.stock, l.cost ?? 0, l.price) : null;
      await prisma.channelProduct.create({
        data: {
          channelId,
          channelSku: l.sku,
          productName: name,
          variantName: l.variant,
          price: l.price,
          imageUrl: img(itemId),
          externalId: l.variant === null ? itemId : `${itemId}-${510_000_000 + Number(itemId.slice(-4)) * 10 + leafSeq++}`,
          channelStock: l.stock,
          status: "ACTIVE",
          productId,
          costPrice: link ? null : (l.cost ?? null),
          lastSyncedAt: new Date(),
        },
      });
    }
    return itemId;
  };
  const sizes = (base: string, price: number, cost: number, stocks: number[]): LeafSpec[] =>
    ["S", "M", "L", "XL"].slice(0, stocks.length).map((s, i) => ({ variant: `Đen, ${s}`, sku: `${base}-DEN-${s}`, price, stock: stocks[i], cost }));

  const chosen: string[] = [];
  chosen.push(await mkItem(A.id, "Áo Thun Nam Cổ Tròn Cotton 100% Form Rộng", sizes("AOTHUN-COTRON", 159_000, 62_000, [40, 55, 38, 12])));
  chosen.push(
    await mkItem(A.id, "Áo Khoác Gió Nam Nữ Hai Lớp Chống Nước Chống Nắng Có Mũ Tháo Rời Phối Màu Thể Thao Phong Cách Hàn Quốc Mùa Thu Đông 2026", [
      { variant: "Xanh Rêu Phối Xám Khói Đậm - Size XXL (75-85kg)", sku: "AOKHOAC-GIO-2LOP-XANHREU-PHOIXAM-XXL-2026", price: 389_000, stock: 24, cost: 171_000 },
      { variant: "Đen Tuyền Phối Trắng Kem Sữa - Size XL (65-75kg)", sku: "AOKHOAC-GIO-2LOP-DENTUYEN-PHOITRANG-XL-2026", price: 389_000, stock: 31, cost: 171_000 },
      { variant: "Be Sữa Phối Nâu Đất Nhạt - Size L (55-65kg)", sku: "AOKHOAC-GIO-2LOP-BESUA-PHOINAU-L-2026", price: 369_000, stock: 9, cost: 171_000 },
    ])
  );
  chosen.push(
    await mkItem(A.id, "Quần Jean Nam Ống Suông Wash Nhẹ", [
      { variant: "Xanh Nhạt, 30", sku: "JEAN-SUONG-XN-30", price: 245_000, stock: 18, cost: 205_000 },
      { variant: "Xanh Nhạt, 31", sku: "JEAN-SUONG-XN-31", price: 245_000, stock: 22, cost: 205_000 },
      { variant: "Xanh Đậm, 32", sku: "JEAN-SUONG-XD-32", price: 265_000, stock: 15, cost: 150_000 },
    ])
  );
  chosen.push(
    await mkItem(
      A.id,
      "Tất Cổ Ngắn Combo 5 Đôi (chưa nhập giá vốn)",
      [
        { variant: "Trắng", sku: "TAT-CONGAN-TRANG", price: 59_000, stock: 120 },
        { variant: "Đen", sku: "TAT-CONGAN-DEN", price: 59_000, stock: 86 },
      ],
      { kho: false }
    )
  );
  chosen.push(await mkItem(A.id, "Áo Sơ Mi Trắng Công Sở Tay Dài", sizes("SOMI-TRANG", 219_000, 98_000, [0, 0, 0])));
  chosen.push(await mkItem(A.id, "Mũ Lưỡi Trai Thêu Chữ Unisex", [{ variant: null, sku: "MU-LUOITRAI-THEU", price: 89_000, stock: 64, cost: 31_000 }]));
  const polo: string[] = [];
  for (let i = 1; i <= 4; i++) polo.push(await mkItem(A.id, `Áo Polo Nam Cá Sấu Mẫu ${i}`, sizes(`POLO-M${i}`, 179_000 + i * 5_000, 74_000, [20 + i, 14 + i, 9 + i])));
  for (let i = 1; i <= 8; i++) await mkItem(A.id, `Quần Short Kaki Nam Mẫu ${i}`, sizes(`SHORT-KAKI-M${i}`, 139_000, 58_000, [30, 25, 12]));

  // ---------- Khung giờ dự kiến: 14 ngày, ngày 25 và ngày 1 là ngày sale (mẫu đo 23/12/2026) ----------
  const NORMAL = [[0, 120], [120, 540], [540, 720], [720, 900], [900, 1020], [1020, 1140], [1140, 1260], [1260, 1440]];
  const SALE = [[0, 30], [30, 60], [60, 540], [540, 600], [600, 720], [720, 750], [750, 780], [780, 900], [900, 1080], [1080, 1260], [1260, 1320], [1320, 1440]];
  const now = new Date();
  const VN = 7 * 3_600_000;
  const vnMidnight = Math.floor((now.getTime() + VN) / 86_400_000) * 86_400_000 - VN;
  await prisma.flashSaleTimeSlot.deleteMany({ where: { platform: "SHOPEE", timeslotId: { startsWith: SYNTHETIC_SLOT_PREFIX } } });
  const slotRows = [];
  for (let d = 0; d < 14; d++) {
    const day = vnMidnight + d * 86_400_000;
    const dom = new Date(day + VN).getUTCDate();
    for (const [a, b] of dom === 25 || dom === 1 ? SALE : NORMAL) {
      const startAt = new Date(day + a * 60_000);
      if (startAt.getTime() > now.getTime()) slotRows.push({ platform: "SHOPEE" as const, timeslotId: `${SYNTHETIC_SLOT_PREFIX}${startAt.getTime() / 1000}`, startAt, endAt: new Date(day + b * 60_000), fetchedAt: now });
    }
  }
  await prisma.flashSaleTimeSlot.createMany({ data: slotRows, skipDuplicates: true });

  // ---------- Gian A: ba chiến dịch ----------
  const channelA = { id: A.id, userId: owner.id };
  const pct = (itemId: string, value = 10, qty = 10) => ({ itemId, discountMode: "PERCENT", discountValue: value, promoStock: qty });
  const noon = await saveCampaign(channelA, null, { slotStartMin: 720, slotEndMin: 900, repeatDaily: true, leadMinutes: 10, products: chosen.map((id) => pct(id)) }, now);
  const night = await saveCampaign(
    channelA,
    null,
    { name: "Xả hàng tối", slotStartMin: 1260, slotEndMin: 1440, repeatDaily: true, leadMinutes: 5, purchaseLimit: 2, products: polo.map((id) => ({ itemId: id, discountMode: "AMOUNT", discountValue: 20_000, promoStock: 5 })) },
    now
  );
  await copyCampaign(A.id, night.id, [{ startMin: 540, endMin: 600 }], now);
  const sale = await prisma.flashSaleCampaign.findFirstOrThrow({ where: { channelId: A.id, slotStartMin: 540, slotEndMin: 600 } });
  await setCampaignEnabled(A.id, sale.id, false, now);

  // Nhật ký: đợt chạy thử của khung 12:00 kế tiếp, đợt hôm qua có phân loại bị sàn từ chối, một khung bị bỏ.
  const firstLeaf = await prisma.channelProduct.findFirstOrThrow({ where: { channelId: A.id, externalId: { startsWith: `${chosen[0]}-` } }, orderBy: { channelSku: "asc" } });
  const sample = {
    products: [
      {
        itemId: chosen[0],
        name: firstLeaf.productName,
        leaves: [
          { externalId: firstLeaf.externalId, variantName: "Đen, L", listPrice: 159_000, promoPrice: 143_100, promoStock: 10, profit: 63_928, state: "ok" },
          { externalId: `${chosen[0]}-x`, variantName: "Đen, M", listPrice: 159_000, promoPrice: 143_100, promoStock: 10, profit: 63_928, state: "rejected", reason: "Giá khuyến mãi phải thấp hơn giá thấp nhất trong 7 ngày gần đây" },
        ],
      },
    ],
    skipped: [{ itemId: chosen[4], name: "Áo Sơ Mi Trắng Công Sở Tay Dài", reason: "Hết hàng có thể bán" }],
  };
  const nextNoon = slotRows.find((r) => new Date(r.startAt.getTime() + VN).getUTCHours() === 12 && r.endAt.getTime() - r.startAt.getTime() === 3 * 3_600_000);
  const yesterday = (startMin: number, endMin: number) => ({ startAt: new Date(vnMidnight - 86_400_000 + startMin * 60_000), endAt: new Date(vnMidnight - 86_400_000 + endMin * 60_000) });
  if (nextNoon) await prisma.flashSaleSession.create({ data: { channelId: A.id, campaignId: noon.id, timeslotId: nextNoon.timeslotId, startAt: nextNoon.startAt, endAt: nextNoon.endAt, status: "SHADOW", productCount: 5, leafCount: 12, payload: sample } });
  // Đợt hôm qua ĐÃ lên sàn (có mã đợt phía sàn) + 7 đơn mua trong đợt: 1 đơn hủy, 1 dòng chưa có giá vốn →
  // màn hiện số đơn / đã bán / doanh thu / lãi ước tính (services/flash-sale/results.ts).
  const ENDED_ACT = "990100";
  await prisma.flashSaleSession.create({ data: { channelId: A.id, campaignId: noon.id, timeslotId: "cu-1", platformId: ENDED_ACT, ...yesterday(720, 900), status: "ENDED", productCount: 5, leafCount: 11, failedCount: 1, payload: sample } });
  const bought: { qty: number; cost: number; cancelled?: boolean }[] = [{ qty: 2, cost: 62_000 }, { qty: 1, cost: 62_000 }, { qty: 1, cost: 62_000, cancelled: true }, { qty: 3, cost: 62_000 }, { qty: 1, cost: 0 }, { qty: 1, cost: 62_000 }, { qty: 2, cost: 62_000 }];
  for (const [i, o] of bought.entries()) {
    const orderedAt = new Date(yesterday(720, 900).startAt.getTime() + (i + 1) * 17 * 60_000);
    const created = await prisma.order.create({
      data: {
        channelId: A.id,
        orderCode: `FS-MAU-${i + 1}`,
        customerName: "Khách mẫu",
        createdAt: orderedAt,
        totalAmount: o.qty * 143_100,
        shippingStatus: o.cancelled ? "CANCELLED" : "DELIVERED",
        itemCount: 1,
        items: { create: [{ channelSku: firstLeaf.channelSku, productName: firstLeaf.productName, variantName: "Đen, L", externalId: firstLeaf.externalId, quantity: o.qty, price: 143_100, originalPrice: 159_000, costPriceAtSale: o.cost }] },
      },
      select: { id: true },
    });
    await prisma.flashSaleOrderLine.create({ data: { channelId: A.id, orderId: created.id, activityId: ENDED_ACT, externalId: firstLeaf.externalId!, quantity: o.qty, unitPrice: 143_100, orderedAt } });
  }
  await prisma.flashSaleSession.create({ data: { channelId: A.id, campaignId: night.id, timeslotId: "cu-2", ...yesterday(1260, 1440), status: "SKIPPED", reason: "Khung này đã có đợt Flash Sale bạn tạo trên Kênh người bán — Hubsell không đụng vào" } });

  // ---------- Gian B + TikTok: một SKU kho bán trên nhiều gian, đang có phần giữ cho Flash Sale ----------
  const mkShared = async (sku: string, name: string, stock: number, hold: number, reserved: { a: number; b: number }) => {
    const productId = await mkKho(sku, name, null, stock, 45_000, 129_000);
    await prisma.product.update({ where: { id: productId }, data: { holdQuantity: hold } });
    const link = async (channelId: string, ext: string, channelStock: number) =>
      (await prisma.channelProduct.create({ data: { channelId, channelSku: sku, productName: name, price: 129_000, imageUrl: img(sku), externalId: ext, channelStock, status: "ACTIVE", productId, lastSyncedAt: new Date() } })).id;
    const pool = Math.max(0, stock - hold - reserved.a - reserved.b);
    const a = await link(A.id, String(itemSeq++), pool + reserved.a);
    const b = await link(B.id, String(itemSeq++), pool + reserved.b);
    await link(T.id, `${itemSeq++}-${itemSeq++}`, pool);
    return [
      { channelProductId: a, reserved: reserved.a },
      { channelProductId: b, reserved: reserved.b },
    ];
  };
  await setReservedCounted(owner.id, A.id, true, "seed");
  await setReservedCounted(owner.id, B.id, true, "seed");
  await writeChannelReserved(
    [
      // Ví dụ của anh Trung 22/12: tồn 50, một đơn chờ giao, gian A giữ 20, gian B giữ 10 → Có thể bán 19.
      ...(await mkShared("TUI-TOTE-VAI-CANVAS", "Túi Tote Vải Canvas In Chữ", 50, 1, { a: 20, b: 10 })),
      // Kênh khác bán nhanh 25 cái → Có thể bán −6: thiếu 6 cái so với phần đã hứa.
      ...(await mkShared("BINH-NUOC-GIU-NHIET-500", "Bình Nước Giữ Nhiệt 500ml", 50, 26, { a: 20, b: 10 })),
      ...(await mkShared("DAY-NIT-DA-BO-KHOA-TU-DONG", "Dây Nịt Da Bò Khóa Tự Động", 80, 4, { a: 0, b: 8 })),
    ],
    "seed"
  );
  await prisma.stockPushJob.deleteMany({ where: { channel: { userId: owner.id } } });

  console.log("\n=== SHOP THỬ FLASH SALE (local) ===");
  console.log(`Đăng nhập : ${OWNER_EMAIL}`);
  console.log(`Mật khẩu  : ${password}`);
  console.log(`Gian A    : ${A.id} — 3 chiến dịch (12:00–15:00, 21:00–24:00, 09:00–10:00 ngày sale đang tắt)`);
  console.log("Màn hình  : /operations-assistant/flash-sale   ·   Tổng kho: /products (tìm TUI-TOTE, BINH-NUOC)");
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  // Chờ việc kiểm "sắp hết hàng" chạy nền (không chờ được từ cửa đẩy tồn) xong rồi mới đóng kết nối.
  .finally(async () => {
    await new Promise((r) => setTimeout(r, 2000));
    await prisma.$disconnect();
  });
