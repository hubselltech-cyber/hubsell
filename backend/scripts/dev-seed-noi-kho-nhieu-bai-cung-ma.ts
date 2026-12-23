/**
 * SHOP THỬ "MỘT MẶT HÀNG ĐĂNG THÀNH NHIỀU SẢN PHẨM CÙNG MÃ SKU" CHO MÁY LOCAL (23/12/2026)
 *
 * Dựng lại ca khách báo 23/12: khách chỉ có vài mặt hàng nhưng đăng mỗi mặt hàng thành nhiều sản phẩm trên cùng
 * một gian (chỉ khác tên bài đăng), mã SKU người bán giống hệt nhau. Mã trùng trong gian nên khóa `channelSku`
 * mang đuôi "(tên phân loại) #id" — dựng bằng CHÍNH resolveChannelSkuKeys để khóa giống hệt thứ đồng bộ danh mục
 * ghi xuống. Trước khi sửa: "Tự khớp mã trùng" báo 0 khớp, hộp Nối kho ghi "mã máy" và không tự ghép.
 *
 *   Gian Shopee  — 4 bài đăng bút × 9 phân loại (mã BM99-5H30…)                      → khớp chắc 36
 *   Gian TikTok 1 — 4 bài đăng bút × 9 phân loại                                      → khớp chắc 36
 *   Gian TikTok 2 — 2 bài đăng bút × 9 phân loại + 1 bài "áo" 3 size CHUNG một mã     → khớp chắc 18 + cần rà 3
 *                   + 1 bài chưa có trong Tổng kho (2 phân loại)                      → không khớp 2
 * Tổng kho: 9 SKU bút (mã = mã người bán, đã có tồn) + 1 SKU áo.
 *
 * CHỈ chạy trên database local (từ chối mọi DATABASE_URL không phải localhost). Chạy lại là xóa shop thử cũ rồi
 * dựng mới. Mật khẩu đăng nhập sinh ngẫu nhiên mỗi lần chạy, in ra một lần.
 *
 *   npx tsx scripts/dev-seed-noi-kho-nhieu-bai-cung-ma.ts
 */
import "dotenv/config";
import { randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import type { ChannelName } from "@prisma/client";
import { prisma } from "../src/lib/prisma";
import { productGroupKey } from "../src/lib/product-group";
import { resolveChannelSkuKeys } from "../src/marketplace/sku-key";
import type { NormalizedChannelProduct } from "../src/marketplace/types";

const OWNER_EMAIL = "noi-kho-cung-ma-demo@hubsell.test";

function assertLocal(): void {
  const url = process.env.DATABASE_URL ?? "";
  if (!/@(localhost|127\.0\.0\.1)[:/]/.test(url)) {
    throw new Error("dev-seed-noi-kho-nhieu-bai-cung-ma chỉ chạy trên database local (DATABASE_URL phải trỏ localhost).");
  }
}

async function wipe(): Promise<void> {
  const old = await prisma.user.findUnique({ where: { email: OWNER_EMAIL }, select: { id: true } });
  if (!old) return;
  await prisma.channel.deleteMany({ where: { userId: old.id } });
  await prisma.product.deleteMany({ where: { userId: old.id } });
  await prisma.user.delete({ where: { id: old.id } });
}

/** 9 phân loại của mặt hàng bút: [đuôi mã, mẫu, màu mực]. */
const PEN: [string, string, string][] = [
  ["", "Trai", "Xanh"],
  ["TD", "Trai", "Đen"],
  ["TT", "Trai", "Tím"],
  ["GX", "Gái", "Xanh"],
  ["GD", "Gái", "Đen"],
  ["GT", "Gái", "Tím"],
  ["MX", "Mix", "Xanh"],
  ["MD", "Mix", "Đen"],
  ["MT", "Mix", "Tím"],
];
const PEN_TITLES = [
  "[COMBO 5 BÚT + HỘP 30 ỐNG MỰC TẨY] Bút Máy Tẩy Được Cho Học Sinh Tiểu Học Luyện Chữ Đẹp",
  "Combo 5 Bút Máy Mực Tẩy Được + Hộp 30 Ống Mực – Ngòi Êm Trơn Cho Bé Luyện Viết",
  "Combo 5 Bút Mực + Hộp 30 Ống Mực Tẩy Được – Bút Luyện Chữ Đẹp Cho Học Sinh Lớp 1",
  "Combo 5 Bút Mực + Hộp 30 Ống Mực Tẩy Được – Bút Luyện Viết Chữ Đẹp Ngòi Lá Tre",
];

async function main() {
  assertLocal();
  await wipe();

  const password = randomBytes(9).toString("base64url");
  const owner = await prisma.user.create({
    data: { email: OWNER_EMAIL, passwordHash: await bcrypt.hash(password, 10), fullName: "Shop thử Nối kho cùng mã", role: "ADMIN" },
  });

  // ---------- Tổng kho: mã = mã người bán đặt trên sàn, đã có tồn thật ----------
  for (const [i, [tail, kind, ink]] of PEN.entries()) {
    const name = "Combo 5 bút mực + hộp 30 ống mực tẩy được";
    const variant = `${kind}, ${ink}`;
    await prisma.product.create({
      data: {
        userId: owner.id,
        skuCode: `BM99-5H30${tail}`,
        productName: name,
        variantName: variant,
        groupKey: productGroupKey(name, variant),
        sellingPrice: 158_000,
        costPrice: 61_000,
        quantityInStock: 990 + i,
      },
    });
  }
  await prisma.product.create({
    data: { userId: owner.id, skuCode: "AOMUA-TREEM", productName: "Áo mưa trẻ em", variantName: null, sellingPrice: 79_000, costPrice: 30_000, quantityInStock: 40 },
  });

  // ---------- Sản phẩm trên sàn: dựng danh sách như adapter trả, rồi gán khóa như product-sync ----------
  let leaf = 441_497_173_000;
  const pen = (channelName: ChannelName, item: string, title: string, price: number): NormalizedChannelProduct[] =>
    PEN.map(([tail, kind, ink]) => ({
      channelSku: `BM99-5H30${tail}`,
      productName: title,
      // Tên phân loại mỗi sàn viết một kiểu — không trùng tên phân loại kho.
      variantName: channelName === "SHOPEE" ? `Bút bé ${kind.toLowerCase()},Mực ${ink}` : `Mẫu ${kind}, ${ink}`,
      price,
      imageUrl: null,
      externalId: `${item}-${leaf++}`,
      itemSku: null,
      channelStock: 998,
      channelStockLocationId: null,
      status: "ACTIVE",
    }));
  const one = (item: string, title: string, sku: string, variant: string, price: number): NormalizedChannelProduct => ({
    channelSku: sku,
    productName: title,
    variantName: variant,
    price,
    imageUrl: null,
    externalId: `${item}-${leaf++}`,
    itemSku: null,
    channelStock: 50,
    channelStockLocationId: null,
    status: "ACTIVE",
  });

  const shops: { channelName: ChannelName; shopName: string; list: NormalizedChannelProduct[] }[] = [
    {
      channelName: "SHOPEE",
      shopName: "Văn Phòng Phẩm Thử.Shop360",
      list: ["45067710720", "49167704409", "50817679335", "58067681260"].flatMap((item, i) => pen("SHOPEE", item, PEN_TITLES[i], 99_200)),
    },
    {
      channelName: "TIKTOK",
      shopName: "VPP THỬ SỐ MỘT",
      list: ["1737452413765453003", "1737452568865113291", "1737452569215927499", "1737452571115619531"].flatMap((item, i) => pen("TIKTOK", item, PEN_TITLES[i], 158_000)),
    },
    {
      channelName: "TIKTOK",
      shopName: "BÚT BI XÓA THỬ SỐ HAI",
      list: [
        ...["1737116576639977417", "1737116715594909641"].flatMap((item, i) => pen("TIKTOK", item, PEN_TITLES[i], 158_000)),
        // Người bán bấm "áp dụng cho tất cả phân loại": 3 size chung một mã → Cần rà, không tự tick.
        ...["Size S", "Size M", "Size L"].map((z) => one("1737200000000000001", "Áo Mưa Trẻ Em Hình Thú Có Mũ Trùm Cặp", "AOMUA-TREEM", z, 79_000)),
        // Hàng chưa có trong Tổng kho → Không khớp.
        ...["Xanh", "Hồng"].map((z) => one("1737200000000000002", "Hộp Bút Vải Hai Ngăn Cho Học Sinh", `HOPBUT-${z === "Xanh" ? "X" : "H"}`, z, 45_000)),
      ],
    },
  ];

  for (const s of shops) {
    const shop = await prisma.channel.create({ data: { userId: owner.id, channelName: s.channelName, shopName: s.shopName, status: "ACTIVE" } });
    const { products, suffixed } = resolveChannelSkuKeys(s.list);
    await prisma.channelProduct.createMany({
      data: products.map((p) => ({
        channelId: shop.id,
        channelSku: p.channelSku,
        productName: p.productName,
        variantName: p.variantName,
        price: p.price,
        externalId: p.externalId,
        channelStock: p.channelStock,
        status: "ACTIVE" as const,
        lastSyncedAt: new Date(),
      })),
    });
    console.log(`${s.shopName}: ${products.length} phân loại, ${suffixed} khóa mang đuôi. Ví dụ: ${products[0].channelSku}`);
  }

  console.log(`Đã dựng shop thử. Đăng nhập: ${OWNER_EMAIL} — mật khẩu: ${password}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
