/**
 * SHOP THỬ "TIỀN ĐANG GIAO CÓ PHẦN COD" CHO MÁY LOCAL (27/12/2026, docs/CASH-FLOW-DESIGN.md mục "Số Shopee
 * THIẾU đơn trả tiền khi nhận hàng đang trên đường", lát 2)
 *
 * Dựng lại từ đầu một shop thử để soi ô "Tiền đang giao" của bảng Phân bổ dòng tiền (web /finance, app):
 *   · gian Shopee tên DÀI, số hàng trăm triệu, có 1.217 đơn COD đang giao (ca rộng nhất);
 *   · gian Shopee nhỏ, được tính nhưng không có đơn COD nào đang đi (cộng 0);
 *   · gian Shopee chưa được tính lần nào (cột trên gian còn null → ô giữ số sàn);
 *   · gian Shopee sàn chưa báo số (ô "—");
 *   · gian TikTok + gian Lazada để thấy các sàn khác không đổi.
 * Chỉ ghi các cột đã tính sẵn trên gian — không tạo đơn. Gian không có refreshToken nên nút "Làm mới"
 * không gọi sàn. Muốn thấy phần COD được cộng: chạy máy chủ với SHOPEE_COD_TRANSIT=show (cấu hình
 * `backend-http-cod-show` trong .claude/launch.json).
 *
 * CHỈ chạy trên database local (từ chối mọi DATABASE_URL không phải localhost). Chạy lại là xóa shop thử cũ
 * rồi dựng mới. In ra JWT của chủ shop để nạp vào localStorage (hubsell_token / hubsell_user).
 *
 *   npx tsx scripts/dev-seed-cod-transit.ts
 */
import "dotenv/config";
import { ChannelName } from "@prisma/client";
import { prisma } from "../src/lib/prisma";
import { signToken } from "../src/middleware/auth";

const OWNER_EMAIL = "cod-transit-demo@hubsell.test";

function assertLocal(): void {
  const url = process.env.DATABASE_URL ?? "";
  if (!/@(localhost|127\.0\.0\.1)[:/]/.test(url)) {
    throw new Error("dev-seed-cod-transit chỉ chạy trên database local (DATABASE_URL phải trỏ localhost).");
  }
}

interface Seed {
  channelName: ChannelName;
  shopName: string;
  pendingIncome: number | null;
  codInTransit?: number | null;
  codInTransitCount?: number | null;
  walletBalance: number | null;
}

const SEEDS: Seed[] = [
  {
    channelName: ChannelName.SHOPEE,
    shopName: "Đồ Thờ Tâm Linh Phong Thủy Gia Tiên Chính Hãng Giá Xưởng — Chi Nhánh Hà Nội",
    pendingIncome: 310_948_360,
    codInTransit: 128_999_928,
    codInTransitCount: 1_217,
    walletBalance: 73_580_000,
  },
  { channelName: ChannelName.SHOPEE, shopName: "Đồ Thờ Vạn An", pendingIncome: 10_948_360, codInTransit: 8_999_928, codInTransitCount: 17, walletBalance: 4_120_500 },
  { channelName: ChannelName.SHOPEE, shopName: "Gian nhỏ không có đơn COD đang đi", pendingIncome: 2_450_000, codInTransit: 0, codInTransitCount: 0, walletBalance: 0 },
  { channelName: ChannelName.SHOPEE, shopName: "Gian chưa được tính lần nào", pendingIncome: 5_600_000, walletBalance: 1_250_000 },
  { channelName: ChannelName.SHOPEE, shopName: "Gian sàn chưa báo số", pendingIncome: null, codInTransit: 900_000, codInTransitCount: 3, walletBalance: null },
  { channelName: ChannelName.TIKTOK, shopName: "dotho.vanan", pendingIncome: 22_513_684, walletBalance: 9_100_000 },
  { channelName: ChannelName.LAZADA, shopName: "Đồ Thờ Vạn An Lazada", pendingIncome: null, walletBalance: null },
];

async function main() {
  assertLocal();
  const old = await prisma.user.findUnique({ where: { email: OWNER_EMAIL }, select: { id: true } });
  if (old) {
    await prisma.channel.deleteMany({ where: { userId: old.id } });
    await prisma.user.delete({ where: { id: old.id } });
  }

  const owner = await prisma.user.create({
    data: { email: OWNER_EMAIL, passwordHash: "x", fullName: "Shop thử Tiền đang giao", role: "ADMIN" },
  });
  const now = new Date();
  for (const s of SEEDS) {
    await prisma.channel.create({
      data: {
        userId: owner.id,
        channelName: s.channelName,
        shopName: s.shopName,
        pendingIncome: s.pendingIncome,
        pendingIncomeSyncedAt: s.pendingIncome == null ? null : now,
        codInTransit: s.codInTransit ?? null,
        codInTransitCount: s.codInTransitCount ?? null,
        walletBalance: s.walletBalance,
        walletBalanceSyncedAt: s.walletBalance == null ? null : now,
      },
      select: { id: true },
    });
  }

  const login = {
    token: signToken(owner.id),
    user: { id: owner.id, email: owner.email, fullName: owner.fullName, role: owner.role, permissions: owner.permissions },
  };
  console.log(JSON.stringify({ owner: login, channels: SEEDS.length }));
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
