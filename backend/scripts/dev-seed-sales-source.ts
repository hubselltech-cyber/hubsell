/**
 * SHOP THỬ "DOANH SỐ THEO NGUỒN" CHO MÁY LOCAL (19/12/2026, docs/TONG-QUAN-DOANH-SO-THEO-NGUON-KHAO-SAT.md mục 9)
 *
 * Dựng lại từ đầu một shop thử có 4 gian (Shopee × 2, TikTok, Lazada) với đơn trải 31 ngày, đủ ba nhóm của thẻ
 * "Doanh số theo nguồn" ở Tổng quan: đơn có phí tiếp thị liên kết, đơn đã quyết toán không có phí (shop tự bán),
 * đơn chờ quyết toán. Nhịp quyết toán bắt chước số đo production 19/12: đơn trong 3 ngày đầu gần như chưa quyết
 * toán, đủ sau khoảng 10 ngày; tỷ lệ đơn liên kết Shopee ~37 %, TikTok ~70 %, Lazada ~20 %. Kèm đơn hủy và đơn
 * đang hoàn (không tính doanh thu) để thấy thẻ vẫn khớp tổng của trang.
 *
 * CHỈ chạy trên database local (từ chối mọi DATABASE_URL không phải localhost). Chạy lại là xóa shop thử cũ rồi
 * dựng mới. In ra JWT của chủ shop để nạp vào localStorage (hubsell_token / hubsell_user).
 *
 *   npx tsx scripts/dev-seed-sales-source.ts            # dựng lại shop thử (số tiền cỡ shop vừa)
 *   npx tsx scripts/dev-seed-sales-source.ts --wide     # ca RỘNG NHẤT: tổng kỳ 30 ngày lên hàng chục tỷ (số 11 chữ số)
 *   npx tsx scripts/dev-seed-sales-source.ts --wipe     # chỉ xóa shop thử
 */
import "dotenv/config";
import { ChannelName, type ShippingStatus } from "@prisma/client";
import { prisma } from "../src/lib/prisma";
import { signToken } from "../src/middleware/auth";
import { drainLedgerOnce } from "../src/services/order-ledger";

const OWNER_EMAIL = "sales-source-demo@hubsell.test";
const TAG = "NGUONDEMO";
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

function assertLocal(): void {
  const url = process.env.DATABASE_URL ?? "";
  if (!/@(localhost|127\.0\.0\.1)[:/]/.test(url)) {
    throw new Error("dev-seed-sales-source chỉ chạy trên database local (DATABASE_URL phải trỏ localhost).");
  }
}

async function wipe(): Promise<void> {
  const old = await prisma.user.findUnique({ where: { email: OWNER_EMAIL }, select: { id: true } });
  if (old) {
    await prisma.order.deleteMany({ where: { channel: { userId: old.id } } });
    await prisma.channel.deleteMany({ where: { userId: old.id } });
    await prisma.user.delete({ where: { id: old.id } });
  }
  // Sổ cái đơn không gắn khóa ngoại tới "Order": tự quét dòng mồ côi theo tiền tố mã đơn.
  const like = `${TAG}%`;
  await prisma.$executeRaw`
    DELETE FROM "order_line_ledger" l WHERE l."orderId" IN (
      SELECT o."orderId" FROM "order_ledger" o
      WHERE o."orderCode" LIKE ${like} AND NOT EXISTS (SELECT 1 FROM "Order" x WHERE x."id" = o."orderId"))`;
  await prisma.$executeRaw`
    DELETE FROM "order_ledger" o
    WHERE o."orderCode" LIKE ${like} AND NOT EXISTS (SELECT 1 FROM "Order" x WHERE x."id" = o."orderId")`;
}

/** Số giả ngẫu nhiên CỐ ĐỊNH theo hạt (chạy lại ra đúng bộ đơn cũ). */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

interface Shop {
  channelName: ChannelName;
  shopName: string;
  perDay: number;
  /** Tỷ lệ đơn có phí tiếp thị liên kết trong số đơn đã quyết toán. */
  affiliateRate: number;
  /** Phí liên kết / giá trị đơn. */
  feeRate: number;
  price: [number, number];
  carrier: string;
}

const SHOPS: Shop[] = [
  { channelName: "SHOPEE", shopName: "Nguồn Demo Official Store", perDay: 7, affiliateRate: 0.37, feeRate: 0.041, price: [129_000, 489_000], carrier: "SPX Express" },
  { channelName: "SHOPEE", shopName: "Nguồn Demo Outlet", perDay: 3, affiliateRate: 0.3, feeRate: 0.041, price: [89_000, 259_000], carrier: "SPX Express" },
  { channelName: "TIKTOK", shopName: "nguondemo.vn", perDay: 9, affiliateRate: 0.7, feeRate: 0.057, price: [99_000, 389_000], carrier: "Standard shipping · J&T Express" },
  { channelName: "LAZADA", shopName: "Nguồn Demo LazMall", perDay: 2, affiliateRate: 0.2, feeRate: 0.03, price: [159_000, 599_000], carrier: "LEX VN" },
];

/** Xác suất đơn ĐÃ quyết toán theo tuổi đơn (ngày) — theo số đo production 19/12 (docs mục 8.2). */
function settledChance(ageDays: number): number {
  if (ageDays <= 1) return 0;
  if (ageDays <= 3) return 0.1;
  if (ageDays <= 5) return 0.4;
  if (ageDays <= 7) return 0.7;
  if (ageDays <= 9) return 0.85;
  return 0.96;
}

async function main() {
  assertLocal();
  await wipe();
  if (process.argv.includes("--wipe")) {
    console.log(JSON.stringify({ wiped: true }));
    return;
  }
  const wide = process.argv.includes("--wide");
  const scale = wide ? 700 : 1;

  const owner = await prisma.user.create({
    data: { email: OWNER_EMAIL, passwordHash: "x", fullName: "Shop thử Doanh số theo nguồn", role: "ADMIN" },
  });

  const now = Date.now();
  const rand = rng(20261219);
  let n = 0;
  const counts = { own: 0, affiliate: 0, pending: 0, cancelled: 0, returning: 0 };
  for (const shop of SHOPS) {
    const ch = await prisma.channel.create({
      data: { userId: owner.id, channelName: shop.channelName, shopName: shop.shopName },
      select: { id: true },
    });
    for (let age = 0; age <= 30; age++) {
      for (let k = 0; k < shop.perDay; k++) {
        n++;
        // Đơn hôm nay rải trong vài giờ vừa qua; ngày cũ rải trong ngày.
        const createdAt = new Date(now - age * DAY - Math.floor(rand() * (age === 0 ? 3 : 20)) * HOUR - 5 * 60 * 1000);
        const price = Math.round((shop.price[0] + rand() * (shop.price[1] - shop.price[0])) / 1000) * 1000 * scale;
        const cost = Math.round(price * (0.38 + rand() * 0.12));
        const roll = rand();
        const cancelled = roll < 0.06;
        const returning = !cancelled && roll < 0.09 && age >= 4;
        const settled = !cancelled && !returning && rand() < settledChance(age);
        const affiliate = settled && rand() < shop.affiliateRate;
        const status: ShippingStatus = cancelled ? "CANCELLED" : age >= 4 ? "DELIVERED" : age >= 1 ? "SHIPPING" : "PENDING";
        // Đơn đã quyết toán mang đủ các loại phí như shop thật, để thẻ Cơ cấu Chi phí bên cạnh có đủ dòng chú thích.
        const fixedFee = settled ? Math.round(price * 0.09) : 0;
        const serviceFee = settled ? Math.round(price * 0.04) : 0;
        const paymentFee = settled ? Math.round(price * 0.03) : 0;
        const taxWithheld = settled ? Math.round(price * 0.015) : 0;
        const sellerVoucher = settled && k % 3 === 0 ? Math.round(price * 0.05) : 0;
        const shippingFeeDiff = settled && k % 4 === 0 ? 4_500 * scale : 0;
        const affiliateFee = affiliate ? Math.round(price * shop.feeRate) : 0;
        if (cancelled) counts.cancelled++;
        else if (returning) counts.returning++;
        else if (affiliate) counts.affiliate++;
        else if (settled) counts.own++;
        else counts.pending++;
        await prisma.order.create({
          data: {
            channelId: ch.id,
            orderCode: `${TAG}${shop.channelName.slice(0, 2)}${String(1_000_000 + n)}`,
            customerName: ["Nguyễn Thị Hồng Nhung", "Trần Minh Quân", "Lê Hoàng Bảo Ngọc", "Phạm Đức Anh"][n % 4],
            totalAmount: price,
            paymentStatus: "PAID",
            shippingStatus: status,
            shippingCarrierName: shop.carrier,
            trackingCode: status === "PENDING" || cancelled ? null : `${TAG}${n}`,
            deliveredAt: status === "DELIVERED" ? new Date(createdAt.getTime() + 3 * DAY) : null,
            ...(returning ? { returnStatus: "AWAITING" as const, returnRequestedAt: new Date(now - 10 * HOUR), returnSolution: "RETURN_REFUND" as const } : {}),
            ...(settled
              ? {
                  isSettled: true,
                  settledAt: new Date(Math.min(now - HOUR, createdAt.getTime() + 8 * DAY)),
                  fixedFee,
                  serviceFee,
                  paymentFee,
                  taxWithheld,
                  sellerVoucher,
                  shippingFeeDiff,
                  affiliateFee,
                  actualPayout:
                    price - fixedFee - serviceFee - paymentFee - taxWithheld - sellerVoucher - shippingFeeDiff - affiliateFee,
                }
              : {}),
            itemCount: 1,
            createdAt,
            items: {
              create: [
                {
                  channelSku: "TUI-CANVAS-01",
                  externalId: `${TAG}-${n}-0`,
                  productName: "Túi đeo chéo canvas",
                  quantity: 1,
                  price,
                  costPriceAtSale: cost,
                },
              ],
            },
          },
          select: { id: true },
        });
      }
    }
  }

  // Tính sổ cái ngay (máy chủ local vai web không chạy worker): rút hết dòng bẩn của shop thử.
  let ledger = 0;
  for (;;) {
    const r = await drainLedgerOnce(200, { scope: { userId: owner.id } });
    if (r.claimed === 0) break;
    ledger += r.claimed;
  }

  const login = {
    token: signToken(owner.id),
    user: { id: owner.id, email: owner.email, fullName: owner.fullName, role: owner.role, permissions: owner.permissions },
  };
  console.log(JSON.stringify({ owner: login, orders: n, counts, ledger, wide }));
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
