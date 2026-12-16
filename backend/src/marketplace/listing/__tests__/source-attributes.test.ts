// Thuộc tính đọc từ sản phẩm NGUỒN phải giữ mã + đủ giá trị (docs/SAO-CHEP-SAN-PHAM.md mục 37).
import { describe, expect, it } from "vitest";
import { attrDef, shopeeAttributePayload, shopeeSourceAttributes } from "../shopee-listing-adapter";
import { autofillAttributes } from "../attribute-autofill";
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

// Lỗi thật 11–16/12/2026: "Your attribute info is invalid…" — docs/SAO-CHEP-SAN-PHAM.md mục 39.
describe("Shopee: ô đo lường phải có đơn vị, ô ngày phải là dấu thời gian", () => {
  const volume = { attribute_id: 101029, name: "Volume", mandatory: false, attribute_info: { input_type: 3, input_validation_type: 3, format_type: 2, attribute_unit_list: ["ML", "L"] } };
  const made = { attribute_id: 100061, name: "Manufacture Date", mandatory: false, attribute_info: { input_type: 3, input_validation_type: 4, format_type: 1, date_format_type: 0 } };
  const origin = { attribute_id: 100037, name: "Region of Origin", mandatory: true, attribute_info: { input_type: 1, format_type: 1 }, attribute_value_list: [{ value_id: 129, name: "Thailand" }] };
  const tree = [volume, made, origin];

  it("đọc nguồn giữ đơn vị → điền sẵn \"480 ML\" → gửi số + value_unit", () => {
    const source = shopeeSourceAttributes([{ attribute_id: 101029, original_attribute_name: "Volume", attribute_value_list: [{ value_id: 0, original_value_name: "480.0", value_unit: "ML" }] }]);
    const filled = autofillAttributes(source, tree.map(attrDef), { samePlatform: true });
    expect(filled).toEqual({ "101029": "480 ML" });
    expect(shopeeAttributePayload(tree, filled, source).list).toEqual([
      { attribute_id: 101029, attribute_value_list: [{ value_id: 0, original_value_name: "480", value_unit: "ML" }] },
    ]);
  });

  it("bài tạo trước bản sửa (số trơ, chữ ở ô ngày): bỏ hai ô không bắt buộc, ô chọn vẫn gửi mã", () => {
    const out = shopeeAttributePayload(tree, { "101029": "480.0", "100061": "24 tháng", "100037": "Thailand" });
    expect(out.list).toEqual([{ attribute_id: 100037, attribute_value_list: [{ value_id: 129 }] }]);
    expect(out.dropped).toHaveLength(2);
  });

  it("ô bắt buộc thiếu đơn vị → câu tiếng Việt nêu tên ô và đơn vị, không đoán", () => {
    expect(() => shopeeAttributePayload([{ ...volume, mandatory: true }], { "101029": "480.0" })).toThrow(/số kèm đơn vị \(ML, L\)/);
  });

  it("sàn chỉ nhận một đơn vị thì dùng luôn; ô ngày đúng dạng gửi nguyên; thuộc tính thường không đổi", () => {
    const one = { ...volume, attribute_info: { ...volume.attribute_info, attribute_unit_list: ["ML"] } };
    const text = { attribute_id: 100974, name: "Ingredient", attribute_info: { input_type: 3, input_validation_type: 2, format_type: 1 } };
    expect(shopeeAttributePayload([one, made, text], { "101029": "480", "100061": "1622480400", "100974": "Gừng" })).toEqual({
      list: [
        { attribute_id: 100061, attribute_value_list: [{ value_id: 0, original_value_name: "1622480400" }] },
        { attribute_id: 100974, attribute_value_list: [{ value_id: 0, original_value_name: "Gừng" }] },
        { attribute_id: 101029, attribute_value_list: [{ value_id: 0, original_value_name: "480", value_unit: "ML" }] },
      ],
      dropped: [],
    });
  });
});
