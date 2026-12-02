/**
 * SHOP THỬ "BÁN TẠI QUẦY" CHO MÁY LOCAL (03/12/2026, docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md)
 *
 * Dựng lại từ đầu một shop thử chưa nối sàn nào, có 2 thu ngân, 8 sản phẩm và vài hóa đơn quầy đủ ca:
 * tiền mặt có tiền thừa, chuyển khoản, giảm giá, sửa giá tay, bán khi sổ hết ("Vẫn bán"), một hóa đơn đã hủy.
 * Hóa đơn lập bằng CHÍNH service của quầy (services/pos-sale.ts) nên đơn, nhật ký kho, sổ tiền giống hệt thật.
 *
 * CHỈ chạy trên database local (từ chối mọi DATABASE_URL không phải localhost). Chạy lại là xóa shop thử cũ rồi
 * dựng mới. In ra JWT của chủ shop và của một thu ngân để nạp vào localStorage (hubsell_token / hubsell_user),
 * cùng cách với scripts/dev-mint-jwt.ts — không cần mật khẩu.
 *
 *   npx tsx scripts/dev-seed-pos.ts
 */
import "dotenv/config";
import { randomUUID } from "node:crypto";
import { prisma } from "../src/lib/prisma";
import { signToken } from "../src/middleware/auth";
import { productGroupKey } from "../src/lib/product-group";
import type { PosSaleInput } from "../src/lib/pos-totals";
import { cancelPosSale, createPosSale, type PosActor } from "../src/services/pos-sale";

const OWNER_EMAIL = "pos-demo@hubsell.test";

function assertLocal(): void {
  const url = process.env.DATABASE_URL ?? "";
  if (!/@(localhost|127\.0\.0\.1)[:/]/.test(url)) {
    throw new Error("dev-seed-pos chỉ chạy trên database local (DATABASE_URL phải trỏ localhost).");
  }
}

async function wipe(): Promise<void> {
  const old = await prisma.user.findUnique({ where: { email: OWNER_EMAIL }, select: { id: true } });
  if (!old) return;
  await prisma.posPayment.deleteMany({ where: { ownerId: old.id } });
  await prisma.posSale.deleteMany({ where: { ownerId: old.id } });
  await prisma.order.deleteMany({ where: { channel: { userId: old.id } } });
  await prisma.channel.deleteMany({ where: { userId: old.id } });
  await prisma.product.deleteMany({ where: { userId: old.id } });
  await prisma.user.deleteMany({ where: { ownerId: old.id } });
  await prisma.user.delete({ where: { id: old.id } });
}

async function main() {
  assertLocal();
  await wipe();

  const owner = await prisma.user.create({
    data: { email: OWNER_EMAIL, passwordHash: "x", fullName: "Shop thử Bán tại quầy", role: "ADMIN" },
  });
  const mkCashier = (tag: string, fullName: string) =>
    prisma.user.create({
      data: {
        email: `pos-demo-${tag}@hubsell.test`,
        passwordHash: "x",
        fullName,
        role: "SALES",
        ownerId: owner.id,
        staffUsername: tag,
        permissions: ["warehouse.pos"],
      },
    });
  const lan = await mkCashier("lan", "Lan (thu ngân)");
  const hung = await mkCashier("hung", "Hùng (thu ngân)");

  const mk = (sku: string, name: string, variant: string | null, price: number, cost: number, stock: number) =>
    prisma.product.create({
      data: {
        userId: owner.id,
        skuCode: sku,
        productName: name,
        variantName: variant,
        groupKey: productGroupKey(name, variant),
        sellingPrice: price,
        costPrice: cost,
        quantityInStock: stock,
      },
    });
  const aoDenM = await mk("AO-DEN-M", "Áo thun cotton cổ tròn", "Đen · M", 150_000, 90_000, 20);
  await mk("AO-DEN-L", "Áo thun cotton cổ tròn", "Đen · L", 150_000, 90_000, 15);
  const aoTrangM = await mk("AO-TRANG-M", "Áo thun cotton cổ tròn", "Trắng · M", 150_000, 90_000, 0);
  const quan29 = await mk("QJ-29", "Quần jean ống suông", "Size 29", 320_000, 190_000, 8);
  await mk("QJ-30", "Quần jean ống suông", "Size 30", 320_000, 190_000, 6);
  const tat = await mk("TAT-NGAN", "Tất cổ ngắn (đôi)", null, 19_500, 9_000, 200);
  const mu = await mk("MU-LT", "Mũ lưỡi trai thêu chữ", null, 99_000, 55_000, 3);
  const tui = await mk("TUI-VAI", "Túi vải canvas", null, 45_000, 20_000, 12);

  // DỮ LIỆU RỘNG NHẤT để soi co màn (anh Trung: "soi co màn bằng dữ liệu rộng nhất"): tên rất dài, giá 8 chữ số,
  // mẫu 36 phân loại có khoảng giá, tồn 6 chữ số / âm / 0, đủ nhiều mẫu để lưới phải cuộn và tải trang 2.
  const swatch = (hue: number, label: string) =>
    "data:image/svg+xml;utf8," +
    encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><rect width="200" height="200" fill="hsl(${hue} 55% 78%)"/><circle cx="100" cy="92" r="46" fill="hsl(${hue} 50% 52%)"/><text x="100" y="178" font-family="sans-serif" font-size="22" text-anchor="middle" fill="hsl(${hue} 45% 26%)">${label}</text></svg>`
    );
  const wide: Parameters<typeof prisma.product.createMany>[0]["data"] = [];
  const push = (sku: string, name: string, variant: string | null, price: number, stock: number, imageUrl: string | null) =>
    wide.push({
      userId: owner.id,
      skuCode: sku,
      productName: name,
      variantName: variant,
      groupKey: productGroupKey(name, variant),
      sellingPrice: price,
      costPrice: Math.round(price * 0.6),
      quantityInStock: stock,
      imageUrl,
    });
  const longName =
    "Bộ nồi chảo inox 5 đáy cao cấp nhập khẩu chính hãng dùng được mọi loại bếp từ hồng ngoại gas — bảo hành 10 năm, tặng kèm bộ dao 6 món và thớt gỗ teak nguyên khối";
  const colors = ["Đen", "Trắng", "Xanh navy", "Be", "Đỏ đô", "Xám khói"];
  const sizes = ["S", "M", "L", "XL", "2XL", "3XL"];
  colors.forEach((c, ci) =>
    sizes.forEach((z, zi) =>
      push(`HOODIE-${ci}${zi}`, "Áo hoodie nỉ bông form rộng unisex có mũ trùm đầu, khóa kéo YKK", `${c} · ${z}`, 289_000 + zi * 20_000, ci === 1 ? 0 : 4 + ci * 3 + zi, swatch(ci * 55, "Hoodie"))
    )
  );
  push("NOI-CHAO-5DAY-SIEU-DAI-MA-SKU-0001", longName, null, 12_590_000, 2, swatch(20, "Nồi"));
  push("TV-65", "Tivi OLED 65 inch 4K", "Bản 2026 · bảo hành 36 tháng tại nhà", 45_990_000, 1, swatch(210, "TV"));
  push("KEO-LE", "Kẹo mút lẻ (cái)", null, 500, 123_456, swatch(330, "Kẹo"));
  push("AM-KHO", "Bình giữ nhiệt 500 ml", "Xanh mint", 185_000, -7, null);
  for (let i = 1; i <= 44; i++) {
    const hue = (i * 37) % 360;
    push(`PK-${String(i).padStart(3, "0")}`, `Phụ kiện thời trang mẫu số ${i}${i % 5 === 0 ? " — bản giới hạn màu pastel phối viền kim loại mạ vàng" : ""}`, null, 15_000 + i * 7_500, i % 9 === 0 ? 0 : i * 3, i % 4 === 0 ? null : swatch(hue, `PK ${i}`));
  }
  await prisma.product.createMany({ data: wide });

  const actor = (userId: string, isOwner = false): PosActor => ({ userId, ownerId: owner.id, isOwner });
  const sale = (lines: { productId: string; quantity: number; price: number; priceEdited?: boolean }[], over: Partial<PosSaleInput> = {}): PosSaleInput => {
    const discount = over.discount ?? 0;
    const total = lines.reduce((s, l) => s + l.quantity * l.price, 0) - discount;
    return {
      clientSaleId: randomUUID(),
      lines: lines.map((l) => ({ ...l, priceEdited: l.priceEdited ?? false })),
      discount,
      cash: total,
      transfer: 0,
      expectedTotal: total,
      allowOversell: false,
      note: null,
      ...over,
    };
  };

  // 1. Tiền mặt có tiền thừa + giảm giá bớt tiền lẻ.
  await createPosSale(
    actor(lan.id),
    sale(
      [
        { productId: aoDenM.id, quantity: 2, price: 150_000 },
        { productId: tat.id, quantity: 3, price: 19_500 },
      ],
      { discount: 8_500, cash: 500_000, note: "Khách quen" }
    )
  );
  // 2. Chuyển khoản đủ.
  await createPosSale(actor(hung.id), sale([{ productId: quan29.id, quantity: 1, price: 320_000 }], { cash: 0, transfer: 320_000 }));
  // 3. Sửa giá tay (bớt cho khách).
  await createPosSale(actor(lan.id), sale([{ productId: tui.id, quantity: 2, price: 40_000, priceEdited: true }]));
  // 4. Bán khi sổ không đủ — thu ngân bấm "Vẫn bán".
  await createPosSale(actor(hung.id), sale([{ productId: mu.id, quantity: 4, price: 99_000 }], { allowOversell: true, cash: 200_000, transfer: 196_000 }));
  // 5. Chủ shop bán món sổ đang 0.
  await createPosSale(actor(owner.id, true), sale([{ productId: aoTrangM.id, quantity: 1, price: 150_000 }], { allowOversell: true }));
  // 6. Một hóa đơn rồi hủy trong ngày.
  const gone = await createPosSale(actor(lan.id), sale([{ productId: tat.id, quantity: 10, price: 19_500 }]));
  await cancelPosSale(actor(lan.id), gone.sale.orderId, "Khách đổi ý, trả lại ngay");

  const login = (u: { id: string; email: string | null; fullName: string; role: string; permissions: string[] }) => ({
    token: signToken(u.id),
    user: { id: u.id, email: u.email, fullName: u.fullName, role: u.role, permissions: u.permissions },
  });
  console.log(JSON.stringify({ owner: login(owner), cashier: login(lan) }));
  // Sau mỗi hóa đơn có một lượt kiểm "sắp hết hàng" chạy trễ ở nền — chờ nó xong rồi mới đóng kết nối.
  await new Promise((resolve) => setTimeout(resolve, 2_000));
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
