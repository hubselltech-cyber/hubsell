// ============================================================
// HÓA ĐƠN ĐIỆN TỬ CHO HÓA ĐƠN BÁN TẠI QUẦY — đường xuất TAY (lát 4, 04/12/2026,
// docs/BAN-TAI-QUAY-CONG-NO-KHAO-SAT.md mục 38).
//
// Chạy trên database dev. Nhà cung cấp là adapter GIẢ ghi lại dữ liệu được gửi — KHÔNG chạm MISA, không ra
// hóa đơn thật. Mỗi ca trả lời một câu về hóa đơn quầy đi qua đường phát hành dùng chung với đơn sàn:
//   1. Hóa đơn có giảm giá: hóa đơn điện tử ghi đúng "Khách cần trả" (trước 04/12 ghi tổng TRƯỚC giảm).
//   2. Thuế suất + tên + đơn vị tính lấy từ sản phẩm kho; không khai thì theo mức mặc định của shop.
//   3. Người mua mặc định "Bán cho người tiêu dùng" — tên khách của quầy KHÔNG tự lên hóa đơn.
//   4. Bán nợ: hóa đơn ghi đủ giá trị hàng, không phải số tiền đã thu (NĐ 254 Đ.9 k.1).
//   5. Hóa đơn quầy đã hủy: từ chối, không gọi nhà cung cấp.
//   6. HIỆN TRẠNG chờ anh Trung chốt: hóa đơn đã trả hàng một phần vẫn lên hóa đơn điện tử ĐỦ số lượng gốc.
// Dữ liệu tự tạo với tiền tố TEST- và tự dọn. Không nối được DB / chưa có bảng quầy → cả file tự BỎ QUA.
// ============================================================
import "./load-env";
import { randomUUID } from "node:crypto";
import { InvoiceLogStatus } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const { providerHolder } = vi.hoisted(() => ({ providerHolder: { current: null as unknown } }));

vi.mock("../invoice/index", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../invoice/index")>();
  return { ...actual, getInvoiceProvider: async () => providerHolder.current };
});

import { prisma } from "../../lib/prisma";
import type { PosSaleInput } from "../../lib/pos-totals";
import type { PosReturnInput } from "../../lib/pos-return";
import { createCustomer } from "../../services/customer-debt";
import { createPosReturn } from "../../services/pos-return";
import { cancelPosSale, createPosSale, type PosActor, type PosSaleView } from "../../services/pos-sale";
import { invoiceOrderDiscount, issueInvoiceForOrder } from "../invoice/issue-order";
import { MISA_CAPABILITIES } from "../invoice/misa-provider";
import type { CreateInvoiceInput, InvoiceProvider } from "../invoice/types";

const dbReady: boolean = await (async () => {
  try {
    await prisma.$queryRaw`SELECT 1 FROM "pos_returns" LIMIT 1`;
    return true;
  } catch {
    return false;
  }
})();

const TAG = `TEST-POSINV-${Date.now()}`;

describe("invoiceOrderDiscount — chiết khấu cấp đơn lên hóa đơn", () => {
  it("đơn sàn: lấy sellerDiscountVoucher, bỏ qua sellerVoucher (gồm cả xu hoàn — khách vẫn trả đủ)", () => {
    expect(invoiceOrderDiscount({ sellerDiscountVoucher: "12000", sellerVoucher: "30000", channel: { isPos: false } })).toBe(12_000);
  });
  it("hóa đơn quầy: lấy sellerVoucher (khoản Giảm giá của hóa đơn)", () => {
    expect(invoiceOrderDiscount({ sellerDiscountVoucher: 0, sellerVoucher: "25000", channel: { isPos: true } })).toBe(25_000);
  });
  it("số âm / rỗng / không đọc được → 0", () => {
    expect(invoiceOrderDiscount({ sellerDiscountVoucher: -5, sellerVoucher: 0, channel: { isPos: false } })).toBe(0);
    expect(invoiceOrderDiscount({ sellerDiscountVoucher: null, sellerVoucher: null, channel: null })).toBe(0);
    expect(invoiceOrderDiscount({ sellerDiscountVoucher: "abc", sellerVoucher: 1, channel: { isPos: false } })).toBe(0);
  });
});

describe.skipIf(!dbReady)("Hóa đơn điện tử cho hóa đơn bán tại quầy — đường xuất tay", () => {
  let ownerId = "";
  let owner: PosActor;
  let calls: CreateInvoiceInput[] = [];
  let seq = 0;

  const fakeProvider: InvoiceProvider = {
    name: "MISA",
    capabilities: MISA_CAPABILITIES,
    async createInvoice(input) {
      calls.push(input);
      seq += 1;
      return { status: InvoiceLogStatus.ISSUED, invoiceNo: `Q${String(seq).padStart(7, "0")}`, transactionId: `${TAG}-TX-${seq}` };
    },
    async cancelInvoice() {
      return { status: InvoiceLogStatus.FAILED };
    },
    async checkStatus() {
      return { status: InvoiceLogStatus.FAILED };
    },
  };

  let pseq = 0;
  const mkProduct = async (opts: { price?: number; vatRate?: number; taxName?: string; unitName?: string } = {}) => {
    pseq += 1;
    return prisma.product.create({
      data: {
        userId: ownerId,
        skuCode: `${TAG}-${pseq}`,
        productName: `TEST Hàng quầy ${pseq}`,
        sellingPrice: opts.price ?? 100_000,
        costPrice: 60_000,
        quantityInStock: 50,
        ...(opts.vatRate != null ? { vatRate: opts.vatRate } : {}),
        ...(opts.taxName ? { taxName: opts.taxName } : {}),
        ...(opts.unitName ? { unitName: opts.unitName } : {}),
      },
    });
  };

  const cart = (lines: { productId: string; quantity: number; price?: number; priceEdited?: boolean }[], over: Partial<PosSaleInput> = {}): PosSaleInput => {
    const full = lines.map((l) => ({ productId: l.productId, quantity: l.quantity, price: l.price ?? 100_000, priceEdited: l.priceEdited ?? false }));
    const discount = over.discount ?? 0;
    const total = full.reduce((s, l) => s + l.quantity * l.price, 0) - discount;
    return {
      clientSaleId: randomUUID(),
      lines: full,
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

  const orderCodeOf = async (sale: PosSaleView) =>
    (await prisma.order.findUniqueOrThrow({ where: { id: sale.orderId }, select: { orderCode: true } })).orderCode;
  const issue = async (sale: PosSaleView) => issueInvoiceForOrder(ownerId, { userId: ownerId }, await orderCodeOf(sale));
  const sentTotal = (c: CreateInvoiceInput) => c.lines.reduce((s, l) => s + l.amountWithoutVat + l.vatAmount, 0);
  const setDefaultVat = (rate: number) =>
    prisma.invoiceConfig.updateMany({ where: { ownerId, channelId: null }, data: { defaultVatRate: rate } });

  beforeAll(async () => {
    ownerId = (
      await prisma.user.create({
        data: { email: `${TAG}-chu@hubsell.test`.toLowerCase(), passwordHash: "x", fullName: "TEST chủ quầy hóa đơn", role: "ADMIN" },
        select: { id: true },
      })
    ).id;
    owner = { userId: ownerId, ownerId, isOwner: true };
    await prisma.invoiceConfig.create({
      data: { ownerId, provider: "MISA", invoicePattern: "1", invoiceSeries: "1C26TAA", defaultVatRate: 8 },
    });
    providerHolder.current = fakeProvider;
  });

  beforeEach(async () => {
    calls = [];
    await setDefaultVat(8);
  });

  afterAll(async () => {
    if (!ownerId) return;
    await prisma.invoiceLog.deleteMany({ where: { ownerId } });
    await prisma.invoiceConfig.deleteMany({ where: { ownerId } });
    await prisma.customerDebtAllocation.deleteMany({ where: { ownerId } });
    await prisma.customerDebtEntry.deleteMany({ where: { ownerId } });
    await prisma.customer.deleteMany({ where: { ownerId } });
    await prisma.posReturn.deleteMany({ where: { ownerId } });
    await prisma.posPayment.deleteMany({ where: { ownerId } });
    await prisma.posSale.deleteMany({ where: { ownerId } });
    await prisma.order.deleteMany({ where: { channel: { userId: ownerId } } });
    await prisma.channel.deleteMany({ where: { userId: ownerId } });
    await prisma.product.deleteMany({ where: { userId: ownerId } });
    await prisma.user.deleteMany({ where: { id: ownerId } });
  });

  it("hóa đơn có giảm giá: tổng hóa đơn điện tử = Khách cần trả, giảm giá chia vào từng dòng, cộng lại không lệch đồng nào", async () => {
    const a = await mkProduct();
    const b = await mkProduct({ price: 50_000 });
    // Tiền hàng 250.000, giảm 25.000 → khách cần trả 225.000.
    const { sale } = await createPosSale(owner, cart([{ productId: a.id, quantity: 2 }, { productId: b.id, quantity: 1, price: 50_000 }], { discount: 25_000 }));
    expect(sale.total).toBe(225_000);

    const r = await issue(sale);
    expect(r.ok).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0].totalAmount).toBe(225_000);
    expect(sentTotal(calls[0])).toBe(225_000);
    // Dòng a gánh 20.000, dòng b gánh 5.000 (theo tỉ trọng tiền dòng); thuế 8 % bóc ngược từ giá đã giảm.
    expect(calls[0].lines.map((l) => [l.quantity, l.vatRate, l.amountWithoutVat + l.vatAmount])).toEqual([
      [2, 8, 180_000],
      [1, 8, 45_000],
    ]);
    const log = await prisma.invoiceLog.findFirstOrThrow({ where: { ownerId, orderId: sale.orderId } });
    expect(Number(log.totalAmount)).toBe(225_000);
    expect(log.status).toBe(InvoiceLogStatus.ISSUED);
  });

  it("không giảm giá: tổng = tiền hàng; giá sửa tay tại quầy là giá lên hóa đơn", async () => {
    const a = await mkProduct();
    const { sale } = await createPosSale(owner, cart([{ productId: a.id, quantity: 3, price: 90_000, priceEdited: true }]));
    const r = await issue(sale);
    expect(r.ok).toBe(true);
    expect(calls[0].totalAmount).toBe(270_000);
  });

  it("thuế suất, tên hàng, đơn vị tính khai ở sản phẩm kho thắng mức mặc định; không khai thì theo mặc định của shop", async () => {
    const own = await mkProduct({ vatRate: 10, taxName: "Túi da bò khai thuế", unitName: "Chiếc" });
    const plain = await mkProduct();
    const { sale } = await createPosSale(owner, cart([{ productId: own.id, quantity: 1 }, { productId: plain.id, quantity: 1 }]));
    await issue(sale);
    const [l1, l2] = calls[0].lines;
    expect(l1).toMatchObject({ name: "Túi da bò khai thuế", unitName: "Chiếc", vatRate: 10, amountWithoutVat: 90_909, vatAmount: 9_091 });
    expect(l2).toMatchObject({ name: plain.productName, vatRate: 8, amountWithoutVat: 92_593, vatAmount: 7_407 });
  });

  it("người mua mặc định là 'Bán cho người tiêu dùng' — kể cả khi hóa đơn quầy có khách; không gửi mã số thuế", async () => {
    const a = await mkProduct();
    const customer = await createCustomer(owner, { name: "TEST Công ty Hoa Sen", phone: null, note: null });
    const { sale } = await createPosSale(owner, cart([{ productId: a.id, quantity: 1 }], { customerId: customer.id }));
    await issue(sale);
    expect(calls[0].buyerName).toBe("Bán cho người tiêu dùng");
    expect(calls[0].buyerTaxCode).toBeUndefined();
  });

  it("bán nợ: hóa đơn điện tử ghi ĐỦ giá trị hàng, không phải số tiền đã thu", async () => {
    const a = await mkProduct();
    const customer = await createCustomer(owner, { name: "TEST Khách mua chịu", phone: null, note: null });
    const { sale } = await createPosSale(owner, cart([{ productId: a.id, quantity: 4 }], { customerId: customer.id, cash: 100_000, expectedDebt: 300_000 }));
    expect(sale.debtAmount).toBe(300_000);
    await issue(sale);
    expect(calls[0].totalAmount).toBe(400_000);
  });

  it("hóa đơn quầy đã hủy: từ chối, không gọi nhà cung cấp, không ghi sổ hóa đơn", async () => {
    const a = await mkProduct();
    const { sale } = await createPosSale(owner, cart([{ productId: a.id, quantity: 1 }]));
    await cancelPosSale(owner, sale.orderId, "lập nhầm");
    const r = await issue(sale);
    expect(r.ok).toBe(false);
    expect(r.httpStatus).toBe(400);
    expect(calls).toHaveLength(0);
    expect(await prisma.invoiceLog.count({ where: { ownerId, orderId: sale.orderId } })).toBe(0);
  });

  it("HIỆN TRẠNG (chờ anh Trung chốt, docs mục 38.4): hóa đơn đã trả hàng một phần vẫn lên hóa đơn điện tử ĐỦ số lượng gốc", async () => {
    const a = await mkProduct();
    const { sale } = await createPosSale(owner, cart([{ productId: a.id, quantity: 3 }]));
    const input: PosReturnInput = {
      clientRef: randomUUID(),
      lines: [{ orderItemId: sale.lines[0].orderItemId, quantity: 1 }],
      reason: "khách đổi ý",
      refundMethod: "CASH",
      expectedGoodsValue: 100_000,
      expectedRefund: 100_000,
    };
    await createPosReturn(owner, sale.orderId, input);
    await issue(sale);
    // Giá trị hóa đơn sau trả hàng là 200.000 nhưng hóa đơn điện tử ghi 300.000 (3 cái). Khi anh chốt cách xử lý
    // (ghi phần còn lại / chặn / lập kèm hóa đơn điều chỉnh) thì sửa mã VÀ sửa ca này cho khớp quyết định.
    expect(calls[0].lines[0].quantity).toBe(3);
    expect(calls[0].totalAmount).toBe(300_000);
  });
});
