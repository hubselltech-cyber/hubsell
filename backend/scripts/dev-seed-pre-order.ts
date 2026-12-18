/**
 * SHOP THỬ "HÀNG ĐẶT TRƯỚC" CHO MÁY LOCAL (18/12/2026, docs/HANG-DAT-TRUOC-KHAO-SAT.md mục 11)
 *
 * Dựng lại từ đầu một shop thử có 1 gian Shopee + 1 gian TikTok và các đơn đủ ca của nhãn "Đặt trước" +
 * hạn gửi + bộ lọc "Loại hàng": hạn còn xa / còn dưới 24 giờ / còn vài phút / đã quá hạn; đơn trộn (dòng
 * đặt trước lẫn dòng thường); đơn đặt trước chưa có hạn; chưa thanh toán; đang bị khách xin hủy (ghim đầu
 * bảng); hỏa tốc; đã xử lý; đang giao; đã giao; đã hủy — cùng một loạt đơn thường để bộ lọc có hai phía.
 * Tên sản phẩm / phân loại / SKU cố ý DÀI (ca rộng nhất) để soi co màn.
 *
 * CHỈ chạy trên database local (từ chối mọi DATABASE_URL không phải localhost). Chạy lại là xóa shop thử cũ
 * rồi dựng mới. In ra JWT của chủ shop để nạp vào localStorage (hubsell_token / hubsell_user) — không cần
 * mật khẩu. Đơn ghi thẳng vào bảng (không qua sàn) nên KHÔNG có nhật ký kho, không nối kho.
 *
 *   npx tsx scripts/dev-seed-pre-order.ts
 */
import "dotenv/config";
import { ChannelName, ShippingStatus } from "@prisma/client";
import { prisma } from "../src/lib/prisma";
import { signToken } from "../src/middleware/auth";

const OWNER_EMAIL = "pre-order-demo@hubsell.test";
const TAG = "DTDEMO";
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

function assertLocal(): void {
  const url = process.env.DATABASE_URL ?? "";
  if (!/@(localhost|127\.0\.0\.1)[:/]/.test(url)) {
    throw new Error("dev-seed-pre-order chỉ chạy trên database local (DATABASE_URL phải trỏ localhost).");
  }
}

async function wipe(): Promise<void> {
  const old = await prisma.user.findUnique({ where: { email: OWNER_EMAIL }, select: { id: true } });
  if (!old) return;
  await prisma.order.deleteMany({ where: { channel: { userId: old.id } } });
  await prisma.channel.deleteMany({ where: { userId: old.id } });
  await prisma.user.delete({ where: { id: old.id } });
  // Sổ cái đơn không gắn khóa ngoại tới "Order": xóa đơn thử xong tự quét dòng mồ côi theo tiền tố mã đơn
  // (bẫy "seed thử xóa đơn để lại sổ cái mồ côi").
  const like = `${TAG}%`;
  await prisma.$executeRaw`
    DELETE FROM "order_line_ledger" l WHERE l."orderId" IN (
      SELECT o."orderId" FROM "order_ledger" o
      WHERE o."orderCode" LIKE ${like} AND NOT EXISTS (SELECT 1 FROM "Order" x WHERE x."id" = o."orderId"))`;
  await prisma.$executeRaw`
    DELETE FROM "order_ledger" o
    WHERE o."orderCode" LIKE ${like} AND NOT EXISTS (SELECT 1 FROM "Order" x WHERE x."id" = o."orderId")`;
}

interface Line {
  name: string;
  variant?: string;
  sku: string;
  qty: number;
  price: number;
  pre?: boolean;
}

interface Seed {
  ch: "sp" | "tt";
  status: ShippingStatus;
  /** Tuổi đơn (giờ). */
  ageH: number;
  pre?: boolean;
  /** Hạn gửi tính từ bây giờ (mili giây); bỏ trống = chưa có hạn. */
  shipByMs?: number;
  prepDays?: number;
  carrier?: string;
  unpaid?: boolean;
  cancelAsk?: boolean;
  printed?: boolean;
  tracking?: string;
  buyerNote?: string;
  lines: Line[];
}

const AO: Line = {
  name: "Áo khoác gió nam nữ hai lớp chống nước có mũ trùm đầu form rộng unisex phong cách Hàn Quốc thu đông",
  variant: "Xanh rêu đậm phối xám, XXL (70–85 kg)",
  sku: "AOKHOAC-GIO-2LOP-XANHREU-PHOIXAM-XXL-2026",
  qty: 1,
  price: 389_000,
};
const GIAY: Line = { name: "Giày thể thao đế cao su non siêu nhẹ", variant: "Trắng kem, 42", sku: "GIAY-TT-TRANGKEM-42", qty: 2, price: 259_000 };
const TUI: Line = { name: "Túi đeo chéo canvas", sku: "TUI-CANVAS-01", qty: 1, price: 129_000 };
const BINH: Line = { name: "Bình giữ nhiệt inox 304 dung tích 1 lít", variant: "Đen nhám", sku: "BINH-1L-DEN", qty: 3, price: 99_000 };
const pre = (l: Line): Line => ({ ...l, pre: true });

const SEEDS: Seed[] = [
  // ---------- Chờ xử lý ----------
  { ch: "sp", status: "PENDING", ageH: 30, pre: true, prepDays: 7, shipByMs: 6 * DAY + 5 * HOUR, carrier: "SPX Express", lines: [AO] },
  { ch: "sp", status: "PENDING", ageH: 50, pre: true, prepDays: 15, shipByMs: 13 * DAY, carrier: "SPX Express", buyerNote: "Shop gói kỹ giúp em, hàng về thì nhắn em trước một ngày nhé", lines: [AO, GIAY] },
  { ch: "sp", status: "PENDING", ageH: 110, pre: true, prepDays: 5, shipByMs: 5 * HOUR, carrier: "Giao Hàng Nhanh", lines: [GIAY] },
  { ch: "sp", status: "PENDING", ageH: 150, pre: true, prepDays: 5, shipByMs: -3 * HOUR, carrier: "SPX Express", lines: [BINH] },
  { ch: "tt", status: "PENDING", ageH: 20, pre: true, shipByMs: 9 * DAY, carrier: "Standard shipping · J&T Express", lines: [pre(AO), TUI, pre(BINH)] },
  { ch: "tt", status: "PENDING", ageH: 95, pre: true, shipByMs: 20 * 60_000, carrier: "Standard shipping · J&T Express", lines: [pre(GIAY)] },
  { ch: "sp", status: "PENDING", ageH: 3, pre: true, prepDays: 10, carrier: "SPX Express", lines: [TUI] }, // đơn cũ: có cờ, chưa có hạn
  { ch: "sp", status: "PENDING", ageH: 2, pre: true, prepDays: 7, shipByMs: 8 * DAY, carrier: "SPX Express", unpaid: true, lines: [AO] },
  { ch: "sp", status: "PENDING", ageH: 40, pre: true, prepDays: 7, shipByMs: 4 * DAY, carrier: "SPX Express", cancelAsk: true, lines: [GIAY, TUI] },
  { ch: "sp", status: "PENDING", ageH: 5, prepDays: 2, shipByMs: 1 * DAY + 6 * HOUR, carrier: "SPX Express", lines: [TUI] },
  { ch: "sp", status: "PENDING", ageH: 30, prepDays: 2, shipByMs: -2 * HOUR, carrier: "Giao Hàng Nhanh", lines: [BINH] }, // đơn thường quá hạn: KHÔNG hiện hạn
  { ch: "tt", status: "PENDING", ageH: 1, shipByMs: 6 * HOUR, carrier: "Hỏa tốc · Ahamove", lines: [TUI] },
  { ch: "tt", status: "PENDING", ageH: 4, shipByMs: 20 * HOUR, carrier: "Standard shipping · J&T Express", lines: [BINH, TUI] },
  // ---------- Đã xử lý ----------
  { ch: "tt", status: "PROCESSED", ageH: 200, pre: true, shipByMs: 2 * DAY, carrier: "Standard shipping · J&T Express", printed: true, tracking: "588000111222", lines: [pre(AO)] },
  { ch: "sp", status: "PROCESSED", ageH: 130, pre: true, prepDays: 5, shipByMs: 10 * HOUR, carrier: "SPX Express", tracking: "SPXVN061234567890", lines: [GIAY] },
  { ch: "sp", status: "PROCESSED", ageH: 20, prepDays: 2, shipByMs: 1 * DAY, carrier: "SPX Express", tracking: "SPXVN069876543210", lines: [TUI] },
  // ---------- Đã rời tay shop: chỉ còn nhãn, không còn hạn ----------
  { ch: "sp", status: "SHIPPING", ageH: 260, pre: true, prepDays: 7, shipByMs: -1 * DAY, carrier: "SPX Express", tracking: "SPXVN061111111111", lines: [AO] },
  { ch: "tt", status: "DELIVERED", ageH: 400, pre: true, shipByMs: -6 * DAY, carrier: "Standard shipping · J&T Express", tracking: "588000333444", lines: [pre(BINH)] },
  { ch: "sp", status: "CANCELLED", ageH: 300, pre: true, prepDays: 10, shipByMs: -2 * DAY, carrier: "SPX Express", lines: [TUI] },
  { ch: "sp", status: "SHIPPING", ageH: 60, prepDays: 2, shipByMs: -1 * DAY, carrier: "SPX Express", tracking: "SPXVN062222222222", lines: [BINH] },
  { ch: "tt", status: "DELIVERED", ageH: 120, shipByMs: -3 * DAY, carrier: "Standard shipping · J&T Express", tracking: "588000555666", lines: [GIAY] },
];

async function main() {
  assertLocal();
  await wipe();

  const owner = await prisma.user.create({
    data: { email: OWNER_EMAIL, passwordHash: "x", fullName: "Shop thử Hàng đặt trước", role: "ADMIN" },
  });
  const mkCh = (channelName: ChannelName, shopName: string) =>
    prisma.channel.create({ data: { userId: owner.id, channelName, shopName }, select: { id: true } });
  const sp = await mkCh(ChannelName.SHOPEE, "Thời trang Đặt Trước Official Store");
  const tt = await mkCh(ChannelName.TIKTOK, "datruoc.vn");

  const now = Date.now();
  let n = 0;
  for (const s of SEEDS) {
    n++;
    const total = s.lines.reduce((sum, l) => sum + l.price * l.qty, 0);
    const createdAt = new Date(now - s.ageH * HOUR);
    await prisma.order.create({
      data: {
        channelId: s.ch === "sp" ? sp.id : tt.id,
        orderCode: s.ch === "sp" ? `${TAG}2612${String(18_000 + n * 137)}SP` : `${TAG}58${String(7_650_000_000 + n * 9_173)}`,
        customerName: ["Nguyễn Thị Hồng Nhung", "Trần Minh Quân", "Lê Hoàng Bảo Ngọc", "Phạm Đức Anh"][n % 4],
        customerPhone: `09${String(10_000_000 + n * 791_337).slice(0, 8)}`,
        totalAmount: total,
        paymentStatus: s.unpaid ? "UNPAID" : "PAID",
        shippingStatus: s.status,
        shippingCarrierName: s.carrier ?? null,
        trackingCode: s.tracking ?? null,
        labelPrintedAt: s.printed ? new Date(now - 2 * HOUR) : null,
        buyerNote: s.buyerNote ?? null,
        deliveredAt: s.status === "DELIVERED" ? new Date(now - 10 * HOUR) : null,
        ...(s.cancelAsk
          ? { cancelRequestedAt: new Date(now - 30 * 60_000), cancelRequestReason: "Muốn đổi địa chỉ nhận hàng", cancelRequestDueAt: new Date(now + 20 * HOUR) }
          : {}),
        isPreOrder: Boolean(s.pre),
        prepDays: s.prepDays ?? null,
        shipByAt: s.shipByMs === undefined ? null : new Date(now + s.shipByMs),
        itemCount: s.lines.length,
        createdAt,
        items: {
          create: s.lines.map((l, i) => ({
            channelSku: l.sku,
            externalId: `${TAG}-${n}-${i}`,
            productName: l.variant ? `${l.name} - ${l.variant}` : l.name,
            variantName: l.variant ?? null,
            quantity: l.qty,
            price: l.price,
            isPreOrder: Boolean(l.pre),
          })),
        },
      },
      select: { id: true },
    });
  }

  const login = {
    token: signToken(owner.id),
    user: { id: owner.id, email: owner.email, fullName: owner.fullName, role: owner.role, permissions: owner.permissions },
  };
  console.log(JSON.stringify({ owner: login, orders: SEEDS.length }));
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
