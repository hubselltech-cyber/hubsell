// Thuộc tính đọc từ sản phẩm NGUỒN phải giữ mã + đủ giá trị (docs/SAO-CHEP-SAN-PHAM.md mục 37).
import { describe, expect, it } from "vitest";
import { shopeeSourceAttributes } from "../shopee-listing-adapter";
import { tiktokSourceAttributes } from "../tiktok-listing-adapter";

describe("shopeeSourceAttributes", () => {
  it("giữ mã thuộc tính, mọi giá trị và mã giá trị; value_id 0 (gõ tay) → mã rỗng", () => {
    const out = shopeeSourceAttributes([
      {
        attribute_id: 100037,
        original_attribute_name: "Region of Origin",
        attribute_value_list: [{ value_id: 2001, original_value_name: "Vietnam" }],
      },
      {
        attribute_id: 100999,
        original_attribute_name: "Pattern",
        attribute_value_list: [
          { value_id: 11, original_value_name: "Print" },
          { value_id: 0, original_value_name: " Batik " },
        ],
      },
    ]);
    expect(out).toEqual([
      { name: "Region of Origin", value: "Vietnam", id: "100037", values: ["Vietnam"], valueIds: ["2001"] },
      { name: "Pattern", value: "Print", id: "100999", values: ["Print", "Batik"], valueIds: ["11", ""] },
    ]);
  });

  it("bỏ thuộc tính không tên / không giá trị; sàn không trả mã vẫn giữ tên + giá trị", () => {
    expect(
      shopeeSourceAttributes([
        { original_attribute_name: "Material", attribute_value_list: [{ original_value_name: "Cotton" }] },
        { attribute_id: 1, original_attribute_name: "Gender", attribute_value_list: [] },
        { attribute_id: 2, attribute_value_list: [{ value_id: 5, original_value_name: "X" }] },
      ])
    ).toEqual([{ name: "Material", value: "Cotton", values: ["Cotton"], valueIds: [""] }]);
    expect(shopeeSourceAttributes(undefined)).toEqual([]);
  });
});

describe("tiktokSourceAttributes", () => {
  it("giữ mã thuộc tính, mọi giá trị và mã giá trị", () => {
    const out = tiktokSourceAttributes([
      { id: "100149", name: "Quốc gia xuất xứ", values: [{ id: "1000058", name: "Việt Nam" }] },
      { id: "100398", name: "Đặc điểm", values: [{ id: "7", name: "Bền" }, { name: "Thông thoáng" }] },
      { id: "1", name: "Rỗng", values: [] },
    ]);
    expect(out).toEqual([
      { name: "Quốc gia xuất xứ", value: "Việt Nam", id: "100149", values: ["Việt Nam"], valueIds: ["1000058"] },
      { name: "Đặc điểm", value: "Bền", id: "100398", values: ["Bền", "Thông thoáng"], valueIds: ["7", ""] },
    ]);
    expect(tiktokSourceAttributes(undefined)).toEqual([]);
  });
});
