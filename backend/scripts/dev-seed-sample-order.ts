/**
 * SHOP THỬ "MẪU MIỄN PHÍ" CHO MÁY LOCAL (18/12/2026, docs/LAI-LO-HOAN-MOT-PHAN-VA-DON-MAU-KHAO-SAT.md mục 6)
 *
 * Kèm 1 gian Shopee đủ ca nhãn HOÀN TIỀN MỘT PHẦN (dấu `returnRefundAdjusted` của sàn — docs mục 7).
 * Dựng lại từ đầu một shop thử có 1 gian TikTok với các đơn đủ ca của nhãn "Mẫu miễn phí": đơn mẫu đã
 * giao + đã đối soát (bản kê chỉ có phí ship âm), đơn mẫu đang giao, đơn mẫu chờ xử lý, đơn mẫu kiêm
 * đặt trước + hỏa tốc (ca nhiều nhãn nhất), đơn mẫu đang hoàn — cùng vài đơn thường để thấy hai phía.
 * Tên sản phẩm / phân loại / SKU cố ý DÀI (ca rộng nhất) để soi co màn.
 *
 * CHỈ chạy trên database local (từ chối mọi DATABASE_URL không phải localhost). Chạy lại là xóa shop thử
 * cũ rồi dựng mới. In ra JWT của chủ shop để nạp vào localStorage (hubsell_token / hubsell_user).
 *
 *   npx tsx scripts/dev-seed-sample-order.ts          # dựng lại shop thử
 *   npx tsx scripts/dev-seed-sample-order.ts --wipe   # chỉ xóa shop thử
 */
import "dotenv/config";
import { ChannelName, ShippingStatus } from "@prisma/client";
import { prisma } from "../src/lib/prisma";
import { signToken } from "../src/middleware/auth";

const OWNER_EMAIL = "sample-order-demo@hubsell.test";
const TAG = "MAUDEMO";
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

function assertLocal(): void {
  const url = process.env.DATABASE_URL ?? "";
  if (!/@(localhost|127\.0\.0\.1)[:/]/.test(url)) {
    throw new Error("dev-seed-sample-order chỉ chạy trên database local (DATABASE_URL phải trỏ localhost).");
  }
}

async function wipe(): Promise<void> {
  const old = await prisma.user.findUnique({ where: { email: OWNER_EMAIL }, select: { id: true } });
  if (!old) return;
  await prisma.order.deleteMany({ where: { channel: { userId: old.id } } });
  await prisma.channel.deleteMany({ where: { userId: old.id } });
  await prisma.user.delete({ where: { id: old.id } });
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

interface Seed {
  status: ShippingStatus;
  ageH: number;
  sample?: boolean;
  pre?: boolean;
  carrier?: string;
  /** Giá bán của dòng hàng; đơn mẫu = 0 đ. */
  price: number;
  cost: number;
  /** Đã đối soát: tiền về ví (đơn mẫu = âm phí ship). */
  settled?: { payout: number; ship: number; commission?: number };
  returning?: boolean;
  long?: boolean;
}

const SEEDS: Seed[] = [
  { status: "DELIVERED", ageH: 220, sample: true, price: 0, cost: 85_000, settled: { payout: -41_300, ship: -41_300 }, long: true },
  { status: "DELIVERED", ageH: 190, sample: true, price: 0, cost: 0, settled: { payout: -38_500, ship: -38_500 } },
  { status: "DELIVERED", ageH: 170, price: 259_000, cost: 120_000, settled: { payout: 214_200, ship: 0, commission: -44_800 } },
  { status: "DELIVERED", ageH: 150, sample: true, price: 0, cost: 85_000, returning: true, settled: { payout: -41_300, ship: -41_300 } },
  { status: "DELIVERED", ageH: 60, sample: true, price: 0, cost: 85_000 }, // đã giao, chưa có bản kê
  { status: "SHIPPING", ageH: 40, sample: true, price: 0, cost: 85_000 },
  { status: "PENDING", ageH: 3, sample: true, pre: true, carrier: "Hỏa tốc · Ahamove", price: 0, cost: 85_000, long: true },
  { status: "PENDING", ageH: 2, sample: true, price: 0, cost: 85_000 },
  { status: "PENDING", ageH: 1, price: 389_000, cost: 180_000 },
  { status: "DELIVERED", ageH: 100, price: 129_000, cost: 60_000, settled: { payout: 104_500, ship: 0, commission: -24_500 } },
];

async function main() {
  assertLocal();
  await wipe();
  // --wipe: chỉ dọn shop thử (đơn, gian, tài khoản, dòng sổ cái mồ côi) rồi thoát.
  if (process.argv.includes("--wipe")) {
    console.log(JSON.stringify({ wiped: true }));
    return;
  }

  const owner = await prisma.user.create({
    data: { email: OWNER_EMAIL, passwordHash: "x", fullName: "Shop thử Mẫu miễn phí", role: "ADMIN" },
  });
  const tt = await prisma.channel.create({
    data: { userId: owner.id, channelName: ChannelName.TIKTOK, shopName: "maumienphi.vn" },
    select: { id: true },
  });

  const now = Date.now();
  let n = 0;
  for (const s of SEEDS) {
    n++;
    const createdAt = new Date(now - s.ageH * HOUR);
    const settledAt = s.settled ? new Date(now - 20 * HOUR) : null;
    await prisma.order.create({
      data: {
        channelId: tt.id,
        orderCode: `${TAG}58${String(7_650_000_000 + n * 9_173)}`,
        customerName: ["Nguyễn Thị Hồng Nhung", "Trần Minh Quân", "Lê Hoàng Bảo Ngọc", "Phạm Đức Anh"][n % 4],
        customerPhone: `09${String(10_000_000 + n * 791_337).slice(0, 8)}`,
        totalAmount: s.price,
        paymentStatus: "PAID",
        shippingStatus: s.status,
        shippingCarrierName: s.carrier ?? "Standard shipping · J&T Express",
        trackingCode: s.status === "PENDING" ? null : `5880009${String(10_000 + n)}`,
        deliveredAt: s.status === "DELIVERED" ? new Date(now - 30 * HOUR) : null,
        isSampleOrder: Boolean(s.sample),
        isPreOrder: Boolean(s.pre),
        shipByAt: s.pre ? new Date(now + 5 * DAY) : null,
        ...(s.returning ? { returnStatus: "AWAITING" as const, returnRequestedAt: new Date(now - 10 * HOUR), returnSolution: "RETURN_REFUND" as const } : {}),
        ...(s.settled ? { isSettled: true, settledAt, actualPayout: s.settled.payout, shippingFeeActual: -s.settled.ship } : {}),
        itemCount: 1,
        createdAt,
        items: {
          create: [
            {
              channelSku: s.long ? "AOKHOAC-GIO-2LOP-XANHREU-PHOIXAM-XXL-2026" : "TUI-CANVAS-01",
              externalId: `${TAG}-${n}-0`,
              productName: s.long
                ? "Áo khoác gió nam nữ hai lớp chống nước có mũ trùm đầu form rộng unisex phong cách Hàn Quốc thu đông - Xanh rêu đậm phối xám, XXL (70–85 kg)"
                : "Túi đeo chéo canvas",
              variantName: s.long ? "Xanh rêu đậm phối xám, XXL (70–85 kg)" : null,
              quantity: 1,
              price: s.price,
              costPriceAtSale: s.cost,
              isPreOrder: Boolean(s.pre),
            },
          ],
        },
        ...(s.settled
          ? {
              tiktokSettlement: {
                create: {
                  estimated: false,
                  grossSales: s.price,
                  revenueAmount: s.price,
                  shipActual: s.settled.ship,
                  shippingCost: s.settled.ship,
                  feeCommission: s.settled.commission ?? 0,
                  feeTaxAmount: s.settled.commission ?? 0,
                  settlementAmount: s.settled.payout,
                  settledAt,
                },
              },
            }
          : {}),
      },
      select: { id: true },
    });
  }

  // ---------- Gian Shopee: đủ ca nhãn HOÀN TIỀN MỘT PHẦN (Order.returnRefundAdjusted, docs mục 7) ----------
  const sp = await prisma.channel.create({
    data: { userId: owner.id, channelName: ChannelName.SHOPEE, shopName: "Hoàn Một Phần Official Store" },
    select: { id: true },
  });
  interface SpSeed {
    solution: "REFUND_ONLY" | "RETURN_REFUND" | null;
    adjusted: boolean | null;
    /** Tiền hoàn sàn báo trên yêu cầu. */
    refund: number;
    /** Tiền hoàn trên sao kê (đơn đã đối soát). */
    settledRefund?: number;
    returnStatus?: "AWAITING" | "RECEIVED_INTACT";
    delivered?: boolean;
    reqStatus?: string;
  }
  const PRICE = 259_000;
  const SP_SEEDS: SpSeed[] = [
    { solution: "REFUND_ONLY", adjusted: true, refund: 50_000, settledRefund: 50_000, reqStatus: "ACCEPTED" }, // Hoàn 1 phần (công thức + sàn)
    { solution: "REFUND_ONLY", adjusted: true, refund: PRICE, reqStatus: "ACCEPTED" }, // công thức "Hoàn tiền 100%", sàn báo hạ số → Hoàn 1 phần
    { solution: "REFUND_ONLY", adjusted: false, refund: PRICE, settledRefund: PRICE, reqStatus: "ACCEPTED" }, // Hoàn tiền 100%
    { solution: "RETURN_REFUND", adjusted: true, refund: 120_000, returnStatus: "AWAITING", reqStatus: "PROCESSING" }, // Trả hàng · hoàn 1 phần, chờ hàng về
    { solution: "RETURN_REFUND", adjusted: true, refund: 120_000, settledRefund: 120_000, returnStatus: "RECEIVED_INTACT", delivered: true, reqStatus: "ACCEPTED" },
    { solution: "RETURN_REFUND", adjusted: false, refund: PRICE, settledRefund: PRICE, returnStatus: "AWAITING", delivered: true, reqStatus: "ACCEPTED" }, // Hoàn toàn bộ
    { solution: "RETURN_REFUND", adjusted: null, refund: PRICE, returnStatus: "AWAITING", reqStatus: "PROCESSING" }, // đơn cũ chưa có dấu
    { solution: null, adjusted: null, refund: 0 }, // đơn thường
  ];
  let m = 0;
  for (const s of SP_SEEDS) {
    m++;
    const settled = s.settledRefund !== undefined || s.solution === null;
    const fee = Math.round(PRICE * 0.16);
    await prisma.order.create({
      data: {
        channelId: sp.id,
        orderCode: `${TAG}2612${String(18_000 + m * 137)}SP`,
        customerName: ["Nguyễn Thị Hồng Nhung", "Trần Minh Quân", "Lê Hoàng Bảo Ngọc", "Phạm Đức Anh"][m % 4],
        customerPhone: `09${String(20_000_000 + m * 691_337).slice(0, 8)}`,
        totalAmount: PRICE,
        paymentStatus: "PAID",
        shippingStatus: "DELIVERED",
        shippingCarrierName: "SPX Express",
        trackingCode: `SPXVN06${String(1_000_000_000 + m)}`,
        deliveredAt: new Date(now - 60 * HOUR),
        returnSolution: s.solution,
        returnRefundAdjusted: s.adjusted,
        platformRefundAmount: s.refund,
        platformReturnStatus: s.reqStatus ?? null,
        returnStatus: s.returnStatus ?? "NONE",
        returnRequestedAt: s.solution ? new Date(now - 40 * HOUR) : null,
        returnDeliveredAt: s.delivered ? new Date(now - 12 * HOUR) : null,
        ...(settled
          ? {
              isSettled: true,
              settledAt: new Date(now - 6 * HOUR),
              refundedAmount: s.settledRefund ?? 0,
              fixedFee: fee,
              actualPayout: PRICE - (s.settledRefund ?? 0) - fee,
            }
          : {}),
        itemCount: 1,
        createdAt: new Date(now - (90 + m * 7) * HOUR),
        items: {
          create: [
            {
              channelSku: "GIAY-TT-TRANGKEM-42",
              externalId: `${TAG}-SP-${m}-0`,
              productName: "Giày thể thao đế cao su non siêu nhẹ - Trắng kem, 42",
              variantName: "Trắng kem, 42",
              quantity: 1,
              price: PRICE,
              costPriceAtSale: 120_000,
            },
          ],
        },
      },
      select: { id: true },
    });
  }

  const login = {
    token: signToken(owner.id),
    user: { id: owner.id, email: owner.email, fullName: owner.fullName, role: owner.role, permissions: owner.permissions },
  };
  console.log(JSON.stringify({ owner: login, orders: SEEDS.length + SP_SEEDS.length }));
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
