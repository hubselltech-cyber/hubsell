/**
 * SHOP THỬ "SỬA NHANH Ở KHO › TỒN KHO" CHO MÁY LOCAL (11/12/2026, docs/MOBILE-KHO-SUA-HANG-LOAT-KHAO-SAT.md mục 8–9)
 *
 * Dựng lại từ đầu một shop thử để soi hộp mẫu của app (Tồn kho · Giá bán · Giá vốn, Chọn nhiều) và màn Sửa sản phẩm:
 *   · "Túi thơm treo tủ" 21 phân loại = 3 quy cách × 7 màu (đúng mẫu trong ảnh khách gửi), có phân loại hết hàng;
 *     ba phân loại đã nối một gian Shopee thử, trong đó một SKU sàn đặt giá vốn RIÊNG lệch giá kho (để hộp hỏi lại
 *     "SKU sàn đang đặt giá vốn riêng" hiện ra khi đổi giá vốn);
 *   · "Áo thun cotton basic" 3 phân loại một tầng (danh sách phẳng, không chia mục);
 *   · "Thẻ cảm ơn" — sản phẩm đơn, chưa có giá vốn;
 *   · mẫu 100 phân loại (10 màu × 10 cỡ), tên sản phẩm và tên phân loại dài — ca rộng nhất để soi co màn;
 *   · "Áo khoác gió" 9 phân loại hai tầng tên RẤT dài, và "Khăn ướt" 4 phân loại đặt tên bằng mã viết HOA liền —
 *     để soi luật "tên phân loại / mã SKU luôn hiện đủ chữ" ở lưới ô chọn và danh sách.
 * Ba tài khoản: chủ shop (đủ ba tab + xóa phân loại), nhân viên kho (lá warehouse.products: sửa giá bán, không thấy
 * giá vốn), nhân viên đơn hàng (lá orders: chỉ nhập / xuất tồn như trước).
 *
 * CHỈ chạy trên database local (từ chối mọi DATABASE_URL không phải localhost). Chạy lại là xóa shop thử cũ rồi
 * dựng mới. In ra JWT của ba tài khoản để nạp vào localStorage của bản web của app (hubsell.token / hubsell.user).
 *
 *   npx tsx scripts/dev-seed-kho-sua-nhanh.ts
 */
import "dotenv/config";
import { prisma } from "../src/lib/prisma";
import { signToken } from "../src/middleware/auth";
import { productGroupKey } from "../src/lib/product-group";

const OWNER_EMAIL = "kho-demo@hubsell.test";

function assertLocal(): void {
  const url = process.env.DATABASE_URL ?? "";
  if (!/@(localhost|127\.0\.0\.1)[:/]/.test(url)) {
    throw new Error("dev-seed-kho-sua-nhanh chỉ chạy trên database local (DATABASE_URL phải trỏ localhost).");
  }
}

async function wipe(): Promise<void> {
  const old = await prisma.user.findUnique({ where: { email: OWNER_EMAIL }, select: { id: true } });
  if (!old) return;
  await prisma.stockVoucher.deleteMany({ where: { ownerId: old.id } });
  await prisma.channel.deleteMany({ where: { userId: old.id } });
  await prisma.product.deleteMany({ where: { userId: old.id } });
  await prisma.user.deleteMany({ where: { ownerId: old.id } });
  await prisma.user.delete({ where: { id: old.id } });
}

async function main() {
  assertLocal();
  await wipe();

  const owner = await prisma.user.create({
    data: { email: OWNER_EMAIL, passwordHash: "x", fullName: "Shop thử Kho", role: "ADMIN" },
  });
  const mkStaff = (tag: string, fullName: string, permissions: string[]) =>
    prisma.user.create({
      data: {
        email: `kho-demo-${tag}@hubsell.test`,
        passwordHash: "x",
        fullName,
        role: "SALES",
        ownerId: owner.id,
        staffUsername: `kho-${tag}`,
        permissions,
      },
    });
  const warehouse = await mkStaff("kho", "Tú (nhân viên kho)", ["warehouse.products"]);
  const orders = await mkStaff("don", "Mai (nhân viên đơn hàng)", ["orders"]);

  const shop = await prisma.channel.create({
    data: { userId: owner.id, channelName: "SHOPEE", shopName: "Gian thử Túi Thơm" },
  });

  const rows: Parameters<typeof prisma.product.createMany>[0]["data"] = [];
  const push = (sku: string, name: string, variant: string | null, price: number, cost: number, stock: number) =>
    rows.push({
      userId: owner.id,
      skuCode: sku,
      productName: name,
      variantName: variant,
      groupKey: productGroupKey(name, variant),
      sellingPrice: price,
      costPrice: cost,
      quantityInStock: stock,
    });

  // 1. Mẫu trong ảnh khách gửi: 3 quy cách × 7 màu, mỗi quy cách một giá.
  const TUI = "Túi thơm treo tủ quần áo hương nước hoa";
  const packs = [
    { tag: "1T", name: "1 túi", price: 30_000, cost: 18_000 },
    { tag: "3T", name: "3 túi", price: 85_000, cost: 52_000 },
    { tag: "5T", name: "5 túi", price: 135_000, cost: 84_000 },
  ];
  const colors = ["Cam", "Đen", "Hồng kiss", "Hồng trái cây", "Mix màu", "Trắng hồng", "Xanh"];
  const stocks = [27, 30, 12, 0, 45, 8, 30, 14, 22, 9, 31, 6, 0, 18, 10, 7, 25, 3, 16, 11, 20];
  packs.forEach((p, pi) =>
    colors.forEach((c, ci) => push(`TUITHOM-${p.tag}-${ci + 1}`, TUI, `${p.name}, ${c}`, p.price, p.cost, stocks[pi * 7 + ci]))
  );

  // 2. Một tầng phân loại, dưới 4 dòng → danh sách phẳng.
  ["Đen", "Trắng", "Xám tiêu"].forEach((c, i) => push(`AOTHUN-0${i + 1}`, "Áo thun cotton basic", c, 120_000, 70_000, 15 + i * 4));

  // 3. Sản phẩm đơn, chưa có giá vốn.
  push("THE-CAM-ON", "Thẻ cảm ơn", null, 2_000, 0, 500);

  // 4. Ca rộng nhất: 100 phân loại, tên dài.
  const BIM = "Bỉm quần siêu mỏng thấm hút 12 giờ chống hăm cho bé từ sơ sinh tới 3 tuổi — thùng lớn tiết kiệm";
  const tones = ["Xanh mint", "Hồng phấn", "Vàng kem", "Tím oải hương", "Trắng sữa", "Xám khói", "Cam đào", "Đỏ đô", "Be vani", "Xanh navy đậm"];
  const sizes = ["NB dưới 5kg", "S 4-8kg", "M 6-11kg", "L 9-14kg", "XL 12-17kg", "XXL 15-25kg", "XXXL trên 20kg", "Combo 2 bịch M", "Combo 2 bịch L", "Combo 3 bịch XL"];
  tones.forEach((t, ti) =>
    sizes.forEach((z, zi) => push(`BIM-${ti}${zi}`, BIM, `${t}, ${z}`, 189_000 + zi * 35_000, 121_000 + zi * 22_000, (ti * 7 + zi * 3) % 40))
  );

  // 5. Tên phân loại RẤT dài, hai tầng — ô chọn và dòng danh sách phải hiện đủ chữ, không cắt.
  const AO = "Áo khoác gió 2 lớp chống nước";
  const shades = ["Xanh rêu phối xám khói phản quang", "Đen tuyền viền cam neon dạ quang", "Be sữa"];
  const fits = ["Size M (50-60kg)", "Size XXXL (85-95kg) form rộng oversize", "L"];
  shades.forEach((c, ci) => fits.forEach((z, zi) => push(`AOKHOAC-${ci}${zi}`, AO, `${c}, ${z}`, 459_000, 265_000, ci * 5 + zi)));

  // 6. Một tầng, tên phân loại là mã viết HOA liền không dấu cách (shop đặt tên theo mã).
  ["COMBO-3-BICH-XL-TANG-KEM-KHAN-UOT-80-TO", "MAU-DEN-SIZE-XXL-BAN-GIOI-HAN-2026", "A1", "COMBOXLDENM"].forEach((v, i) =>
    push(`MA-DAI-${i + 1}-PHIEN-BAN-KHUYEN-MAI-THANG-12`, "Khăn ướt em bé không mùi", v, 99_000, 61_000, 10 + i)
  );

  await prisma.product.createMany({ data: rows });

  // Ba phân loại "1 túi" đã nối gian Shopee thử, đang bật đồng bộ tồn. SKU sàn thứ ba đặt giá vốn riêng 25.000
  // (kho 18.000) → đổi giá vốn kho sang số khác 25.000 là hộp hỏi lại hiện ra.
  const linked = await prisma.product.findMany({
    where: { userId: owner.id, skuCode: { in: ["TUITHOM-1T-1", "TUITHOM-1T-2", "TUITHOM-1T-3"] } },
    select: { id: true, skuCode: true, variantName: true },
    orderBy: { skuCode: "asc" },
  });
  await prisma.channelProduct.createMany({
    data: linked.map((p, i) => ({
      channelId: shop.id,
      channelSku: p.skuCode,
      productName: "Túi thơm treo tủ (Shopee)",
      variantName: p.variantName,
      price: 30_000,
      externalId: `demo-${p.skuCode}`,
      productId: p.id,
      stockSyncEnabled: true,
      costPrice: i === 2 ? 25_000 : null,
    })),
  });

  const login = (u: { id: string; email: string | null; fullName: string; role: string; permissions: string[] }) => ({
    token: signToken(u.id),
    user: { id: u.id, email: u.email, fullName: u.fullName, role: u.role, permissions: u.permissions },
  });
  console.log(JSON.stringify({ owner: login(owner), warehouse: login(warehouse), orders: login(orders) }));
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
