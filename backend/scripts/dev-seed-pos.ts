/**
 * SHOP THỬ "BÁN TẠI QUẦY" CHO MÁY LOCAL (03/12/2026, docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md)
 *
 * Dựng lại từ đầu một shop thử chưa nối sàn nào, có 2 thu ngân, 8 sản phẩm và vài hóa đơn quầy đủ ca:
 * tiền mặt có tiền thừa, chuyển khoản, giảm giá, sửa giá tay, bán khi sổ hết ("Vẫn bán"), một hóa đơn đã hủy.
 * Lát 2: khách hàng + sổ nợ đủ ca (bán nợ một phần / nợ cả hóa đơn, thu nợ, hủy lần thu, nợ đầu kỳ, điều chỉnh,
 * 60 khách sỉ để danh sách phải tải trang 2), 3 nhà cung cấp có phiếu nhập còn nợ, và một kế toán chỉ có lá "Công nợ".
 * Lát 3: phiếu trả hàng đủ ca (trả một phần có chia giảm giá, trả hàng của hóa đơn bán nợ, trả hết) và ca bán hàng
 * (26 ca đã kết của hai thu ngân — khớp / thiếu / thừa, ghi chú dài, số 8 chữ số — để bảng ca phải lật trang; ca của
 * Hùng đang mở; Lan và chủ shop chưa mở ca).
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
import { computeReturn, splitReturnMoney } from "../src/lib/pos-return";
import type { PosSaleInput } from "../src/lib/pos-totals";
import { createPosReturn } from "../src/services/pos-return";
import { cancelPosSale, createPosSale, getPosSale, type PosActor } from "../src/services/pos-sale";
import { openShift } from "../src/services/pos-shift";
import { collectDebt, createCustomer, recordDebtDoc, voidDebtPayment, type DebtActor } from "../src/services/customer-debt";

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
  await prisma.customerDebtAllocation.deleteMany({ where: { ownerId: old.id } });
  await prisma.customerDebtEntry.deleteMany({ where: { ownerId: old.id } });
  await prisma.customer.deleteMany({ where: { ownerId: old.id } });
  await prisma.supplierPayment.deleteMany({ where: { ownerId: old.id } });
  await prisma.stockVoucher.deleteMany({ where: { ownerId: old.id } });
  await prisma.supplier.deleteMany({ where: { ownerId: old.id } });
  await prisma.posSetting.deleteMany({ where: { ownerId: old.id } });
  await prisma.posShift.deleteMany({ where: { ownerId: old.id } });
  await prisma.posReturn.deleteMany({ where: { ownerId: old.id } });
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
      customerId: null,
      expectedDebt: 0,
      ...over,
    };
  };

  // LÁT 3 — ca của Hùng mở TRƯỚC các hóa đơn bên dưới để thẻ ca có số sống; Lan và chủ shop chưa mở ca.
  await openShift(actor(hung.id), { openingCash: 500_000 });

  // 1. Tiền mặt có tiền thừa + giảm giá bớt tiền lẻ.
  const first = await createPosSale(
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
  const bags = await createPosSale(actor(lan.id), sale([{ productId: tui.id, quantity: 2, price: 40_000, priceEdited: true }]));
  // 4. Bán khi sổ không đủ — thu ngân bấm "Vẫn bán".
  await createPosSale(actor(hung.id), sale([{ productId: mu.id, quantity: 4, price: 99_000 }], { allowOversell: true, cash: 200_000, transfer: 196_000 }));
  // 5. Chủ shop bán món sổ đang 0.
  await createPosSale(actor(owner.id, true), sale([{ productId: aoTrangM.id, quantity: 1, price: 150_000 }], { allowOversell: true }));
  // 6. Một hóa đơn rồi hủy trong ngày.
  const gone = await createPosSale(actor(lan.id), sale([{ productId: tat.id, quantity: 10, price: 19_500 }]));
  await cancelPosSale(actor(lan.id), gone.sale.orderId, "Khách đổi ý, trả lại ngay");

  // Đầu phiếu + tài khoản nhận tiền (số tài khoản giả) để phiếu in và mã QR có đủ thứ cần soi.
  await prisma.posSetting.create({
    data: {
      ownerId: owner.id,
      bankBin: "970422",
      bankAccountNumber: "0123456789",
      bankAccountName: "NGUYEN VAN A",
      storeName: "Cửa hàng thời trang Hubsell Demo",
      storeAddress: "12 Nguyễn Trãi, Phường Bến Thành, Quận 1, TP. Hồ Chí Minh",
      storePhone: "028 3811 2233",
    },
  });

  // ---------- LÁT 2: KHÁCH HÀNG + SỔ NỢ ----------
  const debtActor = (userId: string, isOwner = false): DebtActor => ({ userId, ownerId: owner.id, isOwner });
  const boss = debtActor(owner.id, true);
  const chiLan = await createCustomer(boss, { name: "Chị Lan tạp hóa", phone: "0912345678", note: "Lấy sỉ, trả cuối tháng" });
  const anhTu = await createCustomer(boss, { name: "Anh Tư sửa xe", phone: "0987654321", note: null });
  const coBay = await createCustomer(boss, { name: "Cô Bảy", phone: null, note: null });
  const longCustomer = await createCustomer(boss, {
    name: "Công ty TNHH Thương mại Dịch vụ Xuất nhập khẩu Thời trang Phương Nam — chi nhánh Bình Thạnh (anh Quốc phòng mua hàng)",
    phone: "02838123456",
    note: "Xuất hóa đơn công ty; giao hàng giờ hành chính; liên hệ trước khi giao 30 phút",
  });
  await createCustomer(boss, { name: "Em Hoa (khách mới, chưa nợ)", phone: "0909000111", note: null });

  // 7. Chị Lan mua 5 áo, trả 300k, nợ phần còn lại.
  const lanDebtSale = await createPosSale(
    actor(lan.id),
    sale([{ productId: aoDenM.id, quantity: 5, price: 150_000 }], { cash: 300_000, customerId: chiLan.id, expectedDebt: 450_000, allowOversell: true })
  );
  // 8. Anh Tư nợ cả hóa đơn.
  await createPosSale(
    actor(hung.id),
    sale([{ productId: quan29.id, quantity: 1, price: 320_000 }], { cash: 0, customerId: anhTu.id, expectedDebt: 320_000 })
  );
  // 9. Chị Lan mua thêm, chuyển khoản một phần + nợ.
  await createPosSale(
    actor(lan.id),
    sale([{ productId: tui.id, quantity: 4, price: 45_000 }], { cash: 0, transfer: 100_000, customerId: chiLan.id, expectedDebt: 80_000 })
  );
  // 10. Khách công ty nợ hóa đơn lớn (số 8 chữ số để soi co màn).
  const tv = await prisma.product.findFirstOrThrow({ where: { userId: owner.id, skuCode: "TV-65" } });
  const tvSale = await createPosSale(
    actor(owner.id, true),
    sale([{ productId: tv.id, quantity: 2, price: 45_990_000 }], { cash: 0, transfer: 50_000_000, customerId: longCustomer.id, expectedDebt: 41_980_000, allowOversell: true })
  );
  // Hóa đơn của khách công ty ĐÃ XUẤT hóa đơn điện tử (ghi thẳng một dòng lịch sử — không gọi nhà cung cấp nào):
  // để soi dải nhắc "hủy / trả hàng ở quầy không tự điều chỉnh hóa đơn điện tử" (docs mục 28.2).
  await prisma.invoiceLog.create({
    data: {
      ownerId: owner.id,
      orderId: tvSale.sale.orderId,
      orderCode: tvSale.sale.code,
      provider: "MISA",
      status: "ISSUED",
      invoiceNo: "00000123",
      invoiceSeries: "1C26TAA",
      issuedAt: new Date(),
      totalAmount: 91_980_000,
      buyerName: longCustomer.name,
    },
  });
  // Thu nợ: Chị Lan trả 200k tiền mặt tại quầy (trừ vào hóa đơn cũ nhất).
  await collectDebt(debtActor(lan.id), chiLan.id, { amount: 200_000, method: "CASH", note: null, clientRef: randomUUID() });
  // Anh Tư trả 120k chuyển khoản — ghi nhầm khách nên chủ shop hủy lần thu.
  const wrong = await collectDebt(boss, anhTu.id, { amount: 120_000, method: "TRANSFER", note: "CK MB", clientRef: randomUUID() });
  await voidDebtPayment(boss, wrong.entry.id, "Ghi nhầm khách — tiền của anh Tư khác");
  // Cô Bảy: nợ đầu kỳ từ sổ giấy + một lần điều chỉnh giảm.
  await recordDebtDoc(boss, coBay.id, {
    kind: "OPENING",
    amount: 2_000_000,
    note: "Nợ từ sổ giấy tháng 11",
    occurredAt: new Date("2026-11-15T05:00:00.000Z"),
    clientRef: randomUUID(),
  });
  await recordDebtDoc(boss, coBay.id, { kind: "ADJUST", amount: -50_000, note: "Cộng nhầm một bịch tất", occurredAt: new Date(), clientRef: randomUUID() });
  // ---------- LÁT 3: TRẢ HÀNG ----------
  // Tự tính hai số "màn hình đang hiện" bằng đúng thư viện của quầy rồi gọi service thật (máy chủ đối chiếu lại).
  const giveBack = async (who: PosActor, orderId: string, pick: (lines: { orderItemId: string; skuCode: string }[]) => { orderItemId: string; quantity: number }[], reason: string, refundMethod: "CASH" | "TRANSFER" = "CASH") => {
    const view = (await getPosSale({ ...who, isOwner: true }, orderId))!;
    const lines = pick(view.lines);
    const computed = computeReturn(
      view.lines.map((l) => ({ orderItemId: l.orderItemId, quantity: l.quantity, returnedQuantity: l.returnedQuantity, price: l.price })),
      view.discount,
      lines
    );
    if (!computed.ok) throw new Error(computed.error);
    const money = splitReturnMoney(computed.goodsValue, view.debtRemaining ?? 0, view.paidNet ?? view.paidAmount);
    await createPosReturn(who, orderId, { clientRef: randomUUID(), lines, reason, refundMethod, expectedGoodsValue: computed.goodsValue, expectedRefund: money.refund });
  };
  const bySku = (sku: string, quantity: number) => (lines: { orderItemId: string; skuCode: string }[]) => [{ orderItemId: lines.find((l) => l.skuCode === sku)!.orderItemId, quantity }];
  // Trả một phần, hóa đơn có giảm giá: 1 áo + 1 đôi tất, trả lại tiền mặt (hai phiếu trả trên một hóa đơn).
  await giveBack(actor(lan.id), first.sale.orderId, bySku("AO-DEN-M", 1), "Sai cỡ / sai màu");
  await giveBack(actor(lan.id), first.sale.orderId, bySku("TAT-NGAN", 1), "Hàng lỗi — đường may bung ở gót, khách mang lại sau 2 tiếng, đã kiểm và nhận lại");
  // Trả hết: 2 túi (giá sửa tay).
  await giveBack(actor(lan.id), bags.sale.orderId, bySku("TUI-VAI", 2), "Khách đổi ý");
  // Trả hàng của hóa đơn bán nợ: Chị Lan trả 2 áo (300k) — trừ hết 250k nợ còn lại, dư 50k trả chuyển khoản.
  await giveBack(actor(owner.id, true), lanDebtSale.sale.orderId, bySku("AO-DEN-M", 2), "Bán nhầm hàng", "TRANSFER");

  // ---------- LÁT 3: CÁC CA ĐÃ KẾT (ghi thẳng — ca cũ không có hóa đơn thật đi kèm, chỉ để soi bảng) ----------
  const DAY = 86_400_000;
  const closedShifts: Parameters<typeof prisma.posShift.createMany>[0]["data"] = [];
  for (let d = 1; d <= 13; d++) {
    for (const [i, who] of [lan, hung].entries()) {
      const openedAt = new Date(Date.now() - d * DAY - (i === 0 ? 9 : 3) * 3_600_000);
      const openingCash = 500_000;
      const cashIn = d === 4 && i === 0 ? 86_450_000 : 1_200_000 + d * 137_000 + i * 55_000;
      const cashRefund = d % 4 === 0 ? 150_000 : 0;
      const cashOut = d % 3 === 0 ? 1_000_000 : 0;
      const expectedCash = openingCash + cashIn - cashRefund - cashOut;
      const difference = d % 5 === 0 ? -20_000 * (i + 1) : d % 7 === 0 ? 5_000 : 0;
      closedShifts.push({
        ownerId: owner.id,
        cashierId: who.id,
        cashierName: who.fullName,
        openedAt,
        openingCash,
        closedAt: new Date(openedAt.getTime() + 6 * 3_600_000),
        closedById: d === 2 && i === 1 ? owner.id : who.id,
        closedByName: d === 2 && i === 1 ? owner.fullName : who.fullName,
        cashIn,
        cashRefund,
        transferNet: d === 4 && i === 0 ? 45_990_000 : 800_000 + d * 90_000,
        saleCount: d === 4 && i === 0 ? 1_284 : 12 + d + i,
        cashOut,
        expectedCash,
        countedCash: expectedCash + difference,
        difference,
        note:
          difference < 0
            ? "Thiếu tiền lẻ — thối nhầm cho khách mua tất lúc đông khách buổi trưa, đã báo chủ shop và ghi sổ tay ở quầy"
            : cashOut > 0
              ? "Đã nộp 1 triệu cho chủ"
              : null,
      });
    }
  }
  await prisma.posShift.createMany({ data: closedShifts });

  // 60 khách sỉ: 40 người đang nợ → danh sách "Đang nợ" 44 dòng, "Tất cả" phải tải trang 2.
  for (let i = 1; i <= 60; i++) {
    const c = await createCustomer(boss, { name: `Khách sỉ số ${i}`, phone: `09700${String(i).padStart(5, "0")}`, note: null });
    if (i % 3 !== 0) {
      await recordDebtDoc(boss, c.id, { kind: "OPENING", amount: 50_000 * i, note: null, occurredAt: new Date(), clientRef: randomUUID() });
    }
  }

  // ---------- NHÀ CUNG CẤP CÒN NỢ (đọc lại ở tab Nhà cung cấp của màn Công nợ) ----------
  const mkSupplier = (name: string, phone: string | null) => prisma.supplier.create({ data: { ownerId: owner.id, name, phone } });
  const xuong = await mkSupplier("Xưởng may Tân Bình", "0283811222");
  const kho = await mkSupplier("Kho sỉ phụ kiện Chợ Lớn — chị Mai (giao hàng thứ 3, thứ 6 hằng tuần, nhận chuyển khoản)", null);
  await mkSupplier("Nhà cung cấp đã trả đủ", "0901000222");
  let voucherNo = 0;
  const mkVoucher = async (supplier: { id: string; name: string }, quantity: number, unitCost: number, paid: number, daysAgo: number) => {
    voucherNo += 1;
    const id = randomUUID();
    const total = quantity * unitCost;
    const createdAt = new Date(Date.now() - daysAgo * 86_400_000);
    await prisma.stockVoucher.create({
      data: {
        id,
        ownerId: owner.id,
        code: `PN-2612${String(voucherNo).padStart(2, "0")}-${id.slice(-4).toUpperCase()}`,
        type: "IMPORT",
        reason: "Nhập hàng từ nhà cung cấp",
        lineCount: 1,
        totalQuantity: quantity,
        totalCost: total,
        lines: [{ productId: aoDenM.id, skuCode: aoDenM.skuCode, productName: aoDenM.productName, variantName: aoDenM.variantName, quantity, unitCost, balanceAfter: quantity }],
        createdById: owner.id,
        createdAt,
        supplierId: supplier.id,
        supplierName: supplier.name,
        paidAmount: paid,
        debtAmount: total - paid,
      },
    });
    if (paid > 0) {
      await prisma.supplierPayment.create({
        data: { ownerId: owner.id, voucherId: id, supplierId: supplier.id, amount: paid, paidAt: createdAt, note: "Trả một phần khi nhập hàng", createdById: owner.id },
      });
    }
  };
  await mkVoucher(xuong, 100, 90_000, 4_000_000, 12);
  await mkVoucher(xuong, 60, 90_000, 0, 3);
  await mkVoucher(kho, 500, 21_000, 10_000_000, 20);

  // Kế toán: chỉ có lá "Công nợ" — vào được /finance/debts (cả tab Nhà cung cấp), không vào được màn bán.
  const ketoan = await prisma.user.create({
    data: {
      email: "pos-demo-ketoan@hubsell.test",
      passwordHash: "x",
      fullName: "Ngân (kế toán)",
      role: "SALES",
      ownerId: owner.id,
      staffUsername: "ketoan",
      permissions: ["finance.debts"],
    },
  });

  const login = (u: { id: string; email: string | null; fullName: string; role: string; permissions: string[] }) => ({
    token: signToken(u.id),
    user: { id: u.id, email: u.email, fullName: u.fullName, role: u.role, permissions: u.permissions },
  });
  console.log(JSON.stringify({ owner: login(owner), cashier: login(lan), accountant: login(ketoan) }));
  // Sau mỗi hóa đơn có một lượt kiểm "sắp hết hàng" chạy trễ ở nền — chờ nó xong rồi mới đóng kết nối.
  await new Promise((resolve) => setTimeout(resolve, 2_000));
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
