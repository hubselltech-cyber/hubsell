// BÁN TẠI QUẦY — khối "việc được làm" trả cho màn hình (03/12/2026, docs mục 32).
// Mỗi dòng ghim MỘT luật đang chạy ở service; đổi luật ở service mà quên đổi ở đây thì test này phải đỏ trước.
import { describe, expect, it } from "vitest";
import { posCanOf } from "../pos-access";
import { cancelDeniedReason, cashierScope, type PosActor } from "../../services/pos-sale";
import { returnDeniedReason } from "../../services/pos-return";

const owner: PosActor = { userId: "u-owner", ownerId: "u-owner", isOwner: true };
const cashier: PosActor = { userId: "u-cashier", ownerId: "u-owner", isOwner: false };

describe("posCanOf", () => {
  it("chủ shop làm được mọi việc", () => {
    for (const [key, value] of Object.entries(posCanOf(owner))) expect(value, key).toBe(true);
  });

  it("người bán: bán, sửa giá, hủy / trả hàng hóa đơn của mình trong ngày, ca, thu nợ — không có việc của chủ shop", () => {
    expect(posCanOf(cashier)).toEqual({
      sell: true,
      editPrice: true,
      cancelOwnToday: true,
      cancelAny: false,
      refundOwnToday: true,
      refundAny: false,
      viewAllSales: false,
      viewSummary: true,
      shift: true,
      collectDebt: true,
      settings: false,
    });
  });

  it("khớp luật phạm vi xem: viewAllSales ⇔ không bị lọc theo người bán", () => {
    expect(posCanOf(owner).viewAllSales).toBe(Object.keys(cashierScope(owner)).length === 0);
    expect(posCanOf(cashier).viewAllSales).toBe(Object.keys(cashierScope(cashier)).length === 0);
  });

  it("khớp luật hủy và luật trả hàng ở service", () => {
    const now = new Date("2026-12-03T05:00:00Z"); // 12:00 giờ Việt Nam
    const mineToday = { cashierId: cashier.userId, createdAt: new Date("2026-12-03T02:00:00Z") };
    const mineYesterday = { cashierId: cashier.userId, createdAt: new Date("2026-12-02T02:00:00Z") };
    const othersToday = { cashierId: "u-khac", createdAt: new Date("2026-12-03T02:00:00Z") };

    for (const denied of [cancelDeniedReason, returnDeniedReason]) {
      // cancelOwnToday / refundOwnToday: hóa đơn của mình trong ngày thì được.
      expect(denied(cashier, mineToday, now)).toBeNull();
      // Không có cancelAny / refundAny: ngày trước hoặc của người khác thì bị từ chối.
      expect(denied(cashier, mineYesterday, now)).not.toBeNull();
      expect(denied(cashier, othersToday, now)).not.toBeNull();
      // Chủ shop có cancelAny / refundAny.
      expect(denied(owner, mineYesterday, now)).toBeNull();
      expect(denied(owner, othersToday, now)).toBeNull();
    }
    expect([posCanOf(cashier).cancelAny, posCanOf(cashier).refundAny]).toEqual([false, false]);
    expect([posCanOf(owner).cancelAny, posCanOf(owner).refundAny]).toEqual([true, true]);
  });
});
