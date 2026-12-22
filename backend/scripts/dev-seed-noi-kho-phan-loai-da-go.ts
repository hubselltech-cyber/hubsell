/**
 * SHOP THỬ "NỐI KHO KHI SẢN PHẨM SÀN SỬA PHÂN LOẠI NHIỀU LẦN" CHO MÁY LOCAL (22/12/2026)
 *
 * Dựng lại ca khách báo 22/12: gian Shopee mới dùng kho, một sản phẩm sửa phân loại 3 lần nên danh mục có
 * 5 phân loại ĐANG BÁN + 10 phân loại sàn ĐÃ GỠ. Để soi trang Sản phẩm trên sàn + hộp Nối kho:
 *   A. "Set 3 Món Bé Gái Diện Noel Tết…" — 5 đang bán (chưa nối) + 10 đã gỡ           → Cần nối, phải ghi 5 phân loại
 *   B. "Bộ Quần Áo Bé Gái 4 Món…"        — 4 đang bán (nối đủ, tắt đồng bộ) + 6 đã gỡ (2 còn nối)
 *                                                                                      → Đã nối + Chưa bật đồng bộ
 *   C. "Váy Yếm Bé Gái Cổ Bèo…"          — 3 đang bán (nối 1) + 3 đã gỡ               → Cần nối, chip "Nối 1/3"
 *   D. "Áo Khoác Bé Trai Lót Lông…"      — sàn gỡ cả sản phẩm, 3 phân loại (1 còn nối) → chỉ ở Sàn đã gỡ
 *   E. "Nơ Kẹp Tóc Bé Gái…"              — sản phẩm đơn, đang bán, chưa nối
 *   F. "Túi Quà Tặng Kèm…"               — khách đã Bỏ qua
 * Tổng kho có sẵn sản phẩm tương ứng (trùng mã với phân loại đang bán của A để hộp Nối kho tự ghép); tồn kho là số
 * THẬT nhỏ, tồn sàn là số ẢO 100 / 99 / 92… như gian của khách.
 *
 * CHỈ chạy trên database local (từ chối mọi DATABASE_URL không phải localhost). Chạy lại là xóa shop thử cũ rồi
 * dựng mới. Mật khẩu đăng nhập sinh ngẫu nhiên mỗi lần chạy, in ra một lần.
 *
 *   npx tsx scripts/dev-seed-noi-kho-phan-loai-da-go.ts
 */
import "dotenv/config";
import { randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { prisma } from "../src/lib/prisma";
import { productGroupKey } from "../src/lib/product-group";

const OWNER_EMAIL = "noi-kho-demo@hubsell.test";

function assertLocal(): void {
  const url = process.env.DATABASE_URL ?? "";
  if (!/@(localhost|127\.0\.0\.1)[:/]/.test(url)) {
    throw new Error("dev-seed-noi-kho-phan-loai-da-go chỉ chạy trên database local (DATABASE_URL phải trỏ localhost).");
  }
}

async function wipe(): Promise<void> {
  const old = await prisma.user.findUnique({ where: { email: OWNER_EMAIL }, select: { id: true } });
  if (!old) return;
  await prisma.channel.deleteMany({ where: { userId: old.id } });
  await prisma.product.deleteMany({ where: { userId: old.id } });
  await prisma.user.delete({ where: { id: old.id } });
}

async function main() {
  assertLocal();
  await wipe();

  const password = randomBytes(9).toString("base64url");
  const owner = await prisma.user.create({
    data: { email: OWNER_EMAIL, passwordHash: await bcrypt.hash(password, 10), fullName: "Shop thử Nối kho", role: "ADMIN" },
  });
  const shop = await prisma.channel.create({
    data: { userId: owner.id, channelName: "SHOPEE", shopName: "Tiệm Đồ Thử Cho Bé - Gian Thử Nối Kho", status: "ACTIVE" },
  });

  // ---------- Tổng kho ----------
  const kho = new Map<string, string>();
  const mkKho = async (sku: string, name: string, variant: string | null, stock: number) => {
    const p = await prisma.product.create({
      data: {
        userId: owner.id,
        skuCode: sku,
        productName: name,
        variantName: variant,
        groupKey: productGroupKey(name, variant),
        sellingPrice: 199_000,
        costPrice: 97_000,
        quantityInStock: stock,
      },
      select: { id: true },
    });
    kho.set(sku, p.id);
  };
  const SIZES = ["5-8kg", "8-11kg", "11-13kg", "13-15kg", "15-18kg"];
  const realStock = [12, 8, 0, 5, 0];
  for (const [i, z] of SIZES.entries()) await mkKho(`SET3NOEL-${z}`, "Set 3 món bé gái Noel đỏ đô", z, realStock[i]);
  for (const [i, z] of SIZES.slice(0, 4).entries()) await mkKho(`BO4MON-${z}`, "Bộ 4 món bé gái", z, 6 + i);
  for (const [i, z] of ["Hồng", "Kem", "Xanh"].entries()) await mkKho(`VAYYEM-${i + 1}`, "Váy yếm bé gái cổ bèo", z, 4 + i);
  await mkKho("AOKHOAC-LOTLONG", "Áo khoác bé trai lót lông", null, 3);

  // ---------- Sản phẩm trên sàn ----------
  let leaf = 30_100_200_000;
  const mk = (
    item: string,
    name: string,
    variant: string | null,
    sku: string,
    stock: number,
    extra: { delisted?: boolean; kho?: string; ignored?: boolean; price?: number } = {}
  ) =>
    prisma.channelProduct.create({
      data: {
        channelId: shop.id,
        channelSku: sku,
        productName: name,
        variantName: variant,
        price: extra.price ?? 199_000,
        externalId: variant === null ? item : `${item}-${leaf++}`,
        channelStock: stock,
        status: extra.delisted ? "DELISTED" : "ACTIVE",
        productId: extra.kho ? kho.get(extra.kho)! : null,
        ignoredAt: extra.ignored ? new Date() : null,
        lastSyncedAt: new Date(),
      },
    });

  // A — sửa phân loại 3 lần: 5 đang bán + 10 đã gỡ (hai đời phân loại cũ, mã máy / mã cũ).
  const A = "Set 3 Món Bé Gái Diện Noel Tết, Quần Yếm Đỏ Đô Hoa Nhí Phối Áo Ren Trắng Kèm Khăn Mỏ Quạ 5-18kg";
  const virtual = [100, 100, 100, 100, 0];
  for (const [i, z] of SIZES.entries()) await mk("44137243824", A, z, `SET3NOEL-${z}`, virtual[i]);
  const old1 = [99, 92, 89, 98, 100];
  for (const [i, z] of SIZES.entries()) await mk("44137243824", A, `1-size1 (${z})`, `431076${6730 + i}`, old1[i], { delisted: true });
  for (const [i, z] of SIZES.entries()) await mk("44137243824", A, `Đỏ,${z}`, `SPS-44137243824-${301022690 + i}`, 100, { delisted: true });

  // B — nối đủ 4 phân loại đang bán, đồng bộ tồn đang tắt; 6 phân loại đã gỡ, 2 cái còn nối.
  const B = "Bộ Quần Áo Bé Gái 4 Món Áo Thun Cổ Sen Phối Chân Váy Xếp Ly Kèm Nơ Và Tất";
  for (const z of SIZES.slice(0, 4)) await mk("38820011457", B, z, `BO4MON-${z}`, 100, { kho: `BO4MON-${z}`, price: 189_000 });
  for (const [i, z] of SIZES.slice(0, 4).entries())
    await mk("38820011457", B, `size ${i + 1} (${z})`, `BO4-CU-${i + 1}`, 97 - i, { delisted: true, kho: i < 2 ? `BO4MON-${z}` : undefined, price: 189_000 });
  for (const z of ["Combo 2 bộ", "Combo 3 bộ"]) await mk("38820011457", B, z, `BO4-${z.replace(/\s/g, "")}`, 50, { delisted: true, price: 359_000 });

  // C — nối dở 1/3; 3 phân loại đã gỡ.
  const C = "Váy Yếm Bé Gái Cổ Bèo Nơ Hồng Phối Lưới Công Chúa";
  await mk("40117766302", C, "Hồng", "VAYYEM-1", 100, { kho: "VAYYEM-1", price: 172_000 });
  await mk("40117766302", C, "Kem", "VAYYEM-2", 100, { price: 172_000 });
  await mk("40117766302", C, "Xanh", "VAYYEM-3", 88, { price: 172_000 });
  for (const z of ["Hồng nhạt", "Trắng", "Đỏ"]) await mk("40117766302", C, z, `VAYYEM-CU-${z}`, 100, { delisted: true, price: 172_000 });

  // D — sàn gỡ cả sản phẩm.
  const D = "Áo Khoác Bé Trai Lót Lông Cừu Có Mũ Tai Gấu Giữ Ấm Mùa Đông";
  await mk("29900345518", D, "Nâu", "AOKHOAC-NAU", 20, { delisted: true, kho: "AOKHOAC-LOTLONG", price: 245_000 });
  await mk("29900345518", D, "Be", "AOKHOAC-BE", 14, { delisted: true, price: 245_000 });
  await mk("29900345518", D, "Xám", "AOKHOAC-XAM", 0, { delisted: true, price: 245_000 });

  // E — sản phẩm đơn đang bán, chưa nối. F — khách bỏ qua.
  await mk("41200987001", "Nơ Kẹp Tóc Bé Gái Handmade Vải Lanh", null, "NOKEP-01", 300, { price: 25_000 });
  await mk("41200987002", "Túi Quà Tặng Kèm Đơn Hàng (không bán lẻ)", null, "QUATANG-01", 999, { ignored: true, price: 1_000 });

  console.log(`Đã dựng shop thử. Đăng nhập: ${OWNER_EMAIL} — mật khẩu: ${password}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
