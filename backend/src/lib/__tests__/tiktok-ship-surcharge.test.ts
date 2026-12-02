// ============================================================
// PHỤ PHÍ VẬN CHUYỂN TIKTOK — gọi đúng tên từng khoản (02/12/2026, docs
// DOI-SOAT-PHI-SHIP-NGUYEN-NHAN-KHAO-SAT-31-10.md mục 9). Test phần thuần:
// dựng chi tiết để lưu, đọc lại thành danh sách có tên, luật chọn nhãn chip.
// ============================================================
import { describe, expect, it } from "vitest";

import {
  buildShipOtherDetail,
  SHIP_SURCHARGE_GENERIC_LABEL,
  shipSurchargeChip,
  shipSurchargeItems,
  shipSurchargeItemsMatching,
  TIKTOK_SHIP_SURCHARGE_KEYS,
  TIKTOK_SHIP_SURCHARGE_NAMES,
  type TiktokShipSurchargeKey,
} from "../tiktok-ship-surcharge";

/** Giá trị từng dòng giao dịch của mỗi khóa (như mapper bản kê đưa vào). */
const lines = (m: Partial<Record<TiktokShipSurchargeKey, number[]>>) => (k: TiktokShipSurchargeKey) => m[k] ?? [];
const entry = (charged: number, returned = 0) => ({ charged, returned });

describe("bảng tên phụ phí", () => {
  it("đủ 13 khóa, khóa nào cũng có tên + lời giải thích, không trùng khóa", () => {
    expect(TIKTOK_SHIP_SURCHARGE_KEYS).toHaveLength(13);
    expect(new Set(TIKTOK_SHIP_SURCHARGE_KEYS).size).toBe(13);
    expect(Object.keys(TIKTOK_SHIP_SURCHARGE_NAMES).sort()).toEqual([...TIKTOK_SHIP_SURCHARGE_KEYS].sort());
    for (const k of TIKTOK_SHIP_SURCHARGE_KEYS) {
      expect(TIKTOK_SHIP_SURCHARGE_NAMES[k].label.length, k).toBeGreaterThan(3);
      expect(TIKTOK_SHIP_SURCHARGE_NAMES[k].hint.length, k).toBeGreaterThan(10);
    }
  });

  it("tên đã thấy trên Seller Center: Phí dịch vụ kho vận; 12 khóa còn lại là tên tạm", () => {
    expect(TIKTOK_SHIP_SURCHARGE_NAMES.logistics_service_fee).toMatchObject({ label: "Phí dịch vụ kho vận", confirmed: true });
    const provisional = TIKTOK_SHIP_SURCHARGE_KEYS.filter((k) => !TIKTOK_SHIP_SURCHARGE_NAMES[k].confirmed);
    expect(provisional).toHaveLength(12);
  });

  it("không tên nào chứa chữ cấm của trang (bồi, đòi được)", () => {
    for (const k of TIKTOK_SHIP_SURCHARGE_KEYS) {
      const text = `${TIKTOK_SHIP_SURCHARGE_NAMES[k].label} ${TIKTOK_SHIP_SURCHARGE_NAMES[k].hint}`.toLowerCase();
      expect(text, k).not.toMatch(/bồi|đòi được/);
    }
  });
});

describe("buildShipOtherDetail — chi tiết để lưu", () => {
  it("chỉ giữ khóa có số ròng khác 0, giữ dấu của sàn, theo thứ tự bảng khóa", () => {
    const d = buildShipOtherDetail(lines({ non_standard_weight_fee: [-21000], logistics_service_fee: [-9000, 0] }));
    expect(d).toEqual({ logistics_service_fee: entry(-9000), non_standard_weight_fee: entry(-21000) });
    expect(Object.keys(d!)).toEqual(["logistics_service_fee", "non_standard_weight_fee"]);
  });

  it("đơn prod 02/12: bản kê đầu thu 12.000, bản kê sau trả lại 3.000 → giữ cả hai chiều", () => {
    expect(buildShipOtherDetail(lines({ logistics_service_fee: [-12000, 3000] }))).toEqual({
      logistics_service_fee: { charged: -12000, returned: 3000 },
    });
  });

  it("nhiều lần thu, nhiều lần trả lại của cùng một khóa được cộng theo chiều", () => {
    expect(buildShipOtherDetail(lines({ logistics_service_fee: [-12000, -3000, 3000, 1500] }))).toEqual({
      logistics_service_fee: { charged: -15000, returned: 4500 },
    });
  });

  it("không khóa nào khác 0 → null (đơn không có phụ phí)", () => {
    expect(buildShipOtherDetail(lines({}))).toBeNull();
    expect(buildShipOtherDetail(lines({ logistics_service_fee: [0, 0] }))).toBeNull();
  });

  it("thu rồi trả lại hết (ròng 0) → không lưu khóa đó", () => {
    expect(
      buildShipOtherDetail(lines({ logistics_service_fee: [-12000, 12000], shipping_insurance_fee_amount: [-1500] }))
    ).toEqual({ shipping_insurance_fee_amount: entry(-1500) });
  });

  it("sai số dấu phẩy động dưới một xu không thành khóa", () => {
    expect(buildShipOtherDetail(lines({ logistics_service_fee: [0.1 + 0.2 - 0.3] }))).toBeNull();
  });
});

describe("shipSurchargeItems — đọc cột đã lưu thành khoản có tên", () => {
  it("một khoản: tên Seller Center, tiền dương theo góc shop chịu", () => {
    expect(shipSurchargeItems({ logistics_service_fee: entry(-12000) })).toEqual([
      {
        key: "logistics_service_fee",
        label: "Phí dịch vụ kho vận",
        provisional: false,
        hint: TIKTOK_SHIP_SURCHARGE_NAMES.logistics_service_fee.hint,
        amount: 12000,
        charged: 12000,
        returned: 0,
      },
    ]);
  });

  it("sàn thu 12.000 rồi trả lại 3.000 → ròng 9.000, vẫn giữ số đã thu và số trả lại", () => {
    expect(shipSurchargeItems({ logistics_service_fee: entry(-12000, 3000) })[0]).toMatchObject({
      amount: 9000,
      charged: 12000,
      returned: 3000,
    });
  });

  it("nhiều khoản: khoản lớn trước; cùng tiền thì theo thứ tự bảng khóa", () => {
    const items = shipSurchargeItems({
      non_standard_dimension_fee: entry(-9000),
      logistics_service_fee: entry(-12000, 3000),
      non_standard_weight_fee: entry(-21000),
    });
    expect(items.map((i) => i.key)).toEqual(["non_standard_weight_fee", "logistics_service_fee", "non_standard_dimension_fee"]);
    expect(items[0]).toMatchObject({ label: "Phí kiện quá cân", provisional: true, amount: 21000 });
  });

  it("sàn trả lại nhiều hơn đã thu → tiền âm theo góc shop", () => {
    expect(shipSurchargeItems({ logistics_service_fee: entry(0, 3000) })[0]).toMatchObject({ amount: -3000, charged: 0, returned: 3000 });
  });

  it("khóa lạ (bản mã mới hơn ghi) → tên chung, đánh dấu tạm", () => {
    expect(shipSurchargeItems({ some_new_fee: entry(-5000) })[0]).toMatchObject({
      key: "some_new_fee",
      label: SHIP_SURCHARGE_GENERIC_LABEL,
      provisional: true,
      amount: 5000,
    });
  });

  it("cột null / mảng / chuỗi / mục sai dạng / ròng 0 → không có khoản nào", () => {
    expect(shipSurchargeItems(null)).toEqual([]);
    expect(shipSurchargeItems(undefined)).toEqual([]);
    expect(shipSurchargeItems([1, 2])).toEqual([]);
    expect(shipSurchargeItems("x")).toEqual([]);
    expect(
      shipSurchargeItems({
        logistics_service_fee: -9000, // số trần, không đúng dạng { charged, returned }
        hazmat_handling_fee: { charged: "abc", returned: 0 },
        non_standard_weight_fee: { charged: -5000 }, // thiếu returned
        shipping_insurance_fee_amount: entry(-1500, 1500), // ròng 0
        x: null,
      })
    ).toEqual([]);
  });
});

describe("shipSurchargeItemsMatching — chỉ gọi tên khi chi tiết khớp cột tổng", () => {
  it("khớp từng xu (tính trên số ròng) → trả danh sách", () => {
    expect(
      shipSurchargeItemsMatching({ logistics_service_fee: entry(-12000, 3000), non_standard_weight_fee: entry(-21000) }, -30000)
    ).toHaveLength(2);
  });

  it("lệch tổng (dòng bị sửa tay / ghi dở) → không gọi tên", () => {
    expect(shipSurchargeItemsMatching({ logistics_service_fee: entry(-9000) }, -12000)).toEqual([]);
  });

  it("bản kê cũ chưa có chi tiết → rỗng dù có phụ phí", () => {
    expect(shipSurchargeItemsMatching(null, -30000)).toEqual([]);
  });
});

describe("shipSurchargeChip — luật chọn nhãn chip", () => {
  it("một khoản → tên khoản đó + tiền RÒNG", () => {
    expect(shipSurchargeChip(shipSurchargeItems({ logistics_service_fee: entry(-12000, 3000) }))).toEqual({
      label: "Phí dịch vụ kho vận",
      amount: 9000,
    });
  });

  it("nhiều khoản → tên khoản lớn nhất + số khoản còn lại, tiền là TỔNG", () => {
    expect(
      shipSurchargeChip(
        shipSurchargeItems({
          logistics_service_fee: entry(-9000),
          non_standard_weight_fee: entry(-21000),
          shipping_insurance_fee_amount: entry(-1500),
        })
      )
    ).toEqual({ label: "Phí kiện quá cân +2 khoản", amount: 31500 });
  });

  it("không có khoản nào gọi được tên → null (nơi gọi giữ nhãn chung)", () => {
    expect(shipSurchargeChip([])).toBeNull();
  });
});
