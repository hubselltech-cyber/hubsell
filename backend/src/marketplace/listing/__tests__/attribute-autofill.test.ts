// Tự điền thuộc tính gian đích từ sản phẩm nguồn (docs/SAO-CHEP-SAN-PHAM.md mục 37).
// Tên + giá trị trong các ca dưới là chữ THẬT đọc từ prod 02/12/2026 (listing_copy_jobs.source.attributes).
import { describe, expect, it } from "vitest";
import { attributeConceptKey, autofillAttributes, normalizeAttrText } from "../attribute-autofill";
import type { AttributeDef, ListingAttribute } from "../types";

/** Ba ô TikTok Shop bắt buộc — 216 / 272 bài Shopee → TikTok còn chờ đang thiếu (prod 35 ngày). */
const TIKTOK_REQUIRED: AttributeDef[] = [
  { id: "100149", name: "Quốc gia xuất xứ", required: true, type: "select", options: ["Trung Quốc", "Việt Nam", "Hàn Quốc"], optionIds: ["1", "2", "3"] },
  { id: "101489", name: "Tên tổ chức chịu trách nhiệm hàng hóa", required: true, type: "text" },
  { id: "101490", name: "Địa chỉ tổ chức chịu trách nhiệm hàng hóa", required: true, type: "text" },
];

const SHOPEE_SOURCE: ListingAttribute[] = [
  { id: "100037", name: "Region of Origin", value: "Vietnam", values: ["Vietnam"], valueIds: ["2001"] },
  { id: "101029", name: "Manufacturer/Trader Name", value: "Xưởng Áo Thun Ken T-shirt", values: ["Xưởng Áo Thun Ken T-shirt"], valueIds: [""] },
  { id: "101030", name: "Manufacturer/Trader Address", value: "2 đông ngạc, btl, hn", values: ["2 đông ngạc, btl, hn"], valueIds: [""] },
  { id: "100134", name: "Material", value: "Cotton", values: ["Cotton"], valueIds: ["3001"] },
  { id: "100022", name: "Gender", value: "Female", values: ["Female"], valueIds: ["4001"] },
];

describe("autofillAttributes — khác sàn", () => {
  it("Shopee → TikTok: điền đủ 3 ô bắt buộc từ tên tiếng Anh của Shopee", () => {
    const out = autofillAttributes(SHOPEE_SOURCE, TIKTOK_REQUIRED, { samePlatform: false });
    expect(out).toEqual({
      "100149": "Việt Nam",
      "101489": "Xưởng Áo Thun Ken T-shirt",
      "101490": "2 đông ngạc, btl, hn",
    });
  });

  it("TikTok → Shopee: tên tiếng Việt của TikTok khớp nhãn đã dịch của Shopee, giá trị về đúng chữ lựa chọn của đích", () => {
    const source: ListingAttribute[] = [
      { name: "Quốc gia xuất xứ", value: "Việt Nam" },
      { name: "Tên tổ chức chịu trách nhiệm hàng hóa", value: "Vũ thị hậu" },
      { name: "Chất liệu", value: "Bông" },
      { name: "Giới", value: "Nữ" },
      { name: "Chiều cao gót", value: "Không gót" },
    ];
    // Tên đích đã qua viAttributeName như adapter Shopee làm (Region of Origin → Xuất xứ…).
    const defs: AttributeDef[] = [
      { id: "1", name: "Xuất xứ", required: true, type: "select", options: ["China", "Vietnam"] },
      { id: "2", name: "Tên nhà sản xuất / đơn vị kinh doanh", required: false, type: "text" },
      { id: "3", name: "Chất liệu", required: false, type: "select", options: ["Cotton", "Wool"] },
      { id: "4", name: "Giới tính", required: false, type: "select", options: ["Male", "Female", "Unisex"] },
      { id: "5", name: "Độ cao gót", required: false, type: "select", options: ["No Heels", "4-5 cm"] },
    ];
    // "Không gót" không khớp lựa chọn nào của đích → ô 5 để trống cho khách chọn, không điền chữ lạ.
    expect(autofillAttributes(source, defs, { samePlatform: false })).toEqual({
      "1": "Vietnam",
      "2": "Vũ thị hậu",
      "3": "Cotton",
      "4": "Female",
    });
  });

  it("ô kiểu chọn: giá trị nguồn không có trong danh sách của đích → không điền", () => {
    const defs: AttributeDef[] = [{ id: "100149", name: "Quốc gia xuất xứ", required: true, type: "select", options: ["Trung Quốc", "Hàn Quốc"] }];
    expect(autofillAttributes(SHOPEE_SOURCE, defs, { samePlatform: false })).toEqual({});
  });

  it("thuộc tính nhiều giá trị: lấy giá trị ĐẦU TIÊN khớp được lựa chọn của đích", () => {
    const source: ListingAttribute[] = [{ name: "Đặc điểm", value: "Bền", values: ["Bền", "Thông thoáng"] }];
    const defs: AttributeDef[] = [{ id: "9", name: "Đặc điểm", required: false, type: "select", options: ["Thông thoáng", "Chống nước"] }];
    expect(autofillAttributes(source, defs, { samePlatform: false })).toEqual({ "9": "Thông thoáng" });
  });

  it("ô kiểu số chỉ nhận số", () => {
    const defs: AttributeDef[] = [{ id: "7", name: "Thời gian bảo hành", required: true, type: "number" }];
    expect(autofillAttributes([{ name: "Warranty Duration", value: "1 Month" }], defs, { samePlatform: false })).toEqual({});
    expect(autofillAttributes([{ name: "Warranty Duration", value: "12" }], defs, { samePlatform: false })).toEqual({ "7": "12" });
  });

  it("bản chụp cũ (chỉ name + value) vẫn ghép được; nguồn rỗng thì trả phần keep", () => {
    const old: ListingAttribute[] = [{ name: "region of origin", value: "Vietnam" }];
    expect(autofillAttributes(old, TIKTOK_REQUIRED, { samePlatform: false })).toEqual({ "100149": "Việt Nam" });
    expect(autofillAttributes([], TIKTOK_REQUIRED, { samePlatform: false, keep: { "101489": "A" } })).toEqual({ "101489": "A" });
  });

  it("không ghi đè ô khách đã điền; ô rỗng trong keep vẫn được điền", () => {
    const out = autofillAttributes(SHOPEE_SOURCE, TIKTOK_REQUIRED, { samePlatform: false, keep: { "100149": "Trung Quốc", "101489": "  " } });
    expect(out["100149"]).toBe("Trung Quốc");
    expect(out["101489"]).toBe("Xưởng Áo Thun Ken T-shirt");
  });
});

describe("autofillAttributes — cùng sàn", () => {
  it("ghép theo MÃ thuộc tính + MÃ giá trị dù tên hiển thị khác ngôn ngữ", () => {
    // Shopee: API đọc sản phẩm trả tên gốc tiếng Anh, API luật danh mục trả tên hiển thị tiếng Việt.
    const defs: AttributeDef[] = [
      { id: "100037", name: "Xuất xứ", required: true, type: "select", options: ["Trung Quốc", "Việt Nam"], optionIds: ["2000", "2001"] },
      { id: "100022", name: "Giới tính", required: true, type: "select", options: ["Nam", "Nữ"], optionIds: ["4000", "4001"] },
      { id: "999999", name: "Kiểu tay áo", required: false, type: "select", options: ["Tay ngắn"], optionIds: ["1"] },
    ];
    expect(autofillAttributes(SHOPEE_SOURCE, defs, { samePlatform: true })).toEqual({ "100037": "Việt Nam", "100022": "Nữ" });
  });

  it("cùng mã nhưng KHÁC sàn thì không ghép theo mã (mã hai sàn không liên quan nhau)", () => {
    const defs: AttributeDef[] = [{ id: "100134", name: "Kiểu tay áo", required: false, type: "text" }];
    expect(autofillAttributes(SHOPEE_SOURCE, defs, { samePlatform: false })).toEqual({});
  });

  it("cùng sàn nhưng danh mục đích khác bộ thuộc tính → vẫn rơi về ghép theo khái niệm", () => {
    const defs: AttributeDef[] = [{ id: "555", name: "Country of Origin", required: true, type: "select", options: ["Vietnam", "China"] }];
    expect(autofillAttributes(SHOPEE_SOURCE, defs, { samePlatform: true })).toEqual({ "555": "Vietnam" });
  });
});

describe("attributeConceptKey / normalizeAttrText", () => {
  it("các cách gọi của Shopee và TikTok về cùng một khóa", () => {
    expect(attributeConceptKey("Region of Origin")).toBe(attributeConceptKey("Quốc gia xuất xứ"));
    expect(attributeConceptKey("Manufacturer/Trader Name")).toBe(attributeConceptKey("Tên tổ chức chịu trách nhiệm hàng hóa"));
    expect(attributeConceptKey("Manufacturer / Trader Address")).toBe(attributeConceptKey("Địa chỉ tổ chức chịu trách nhiệm hàng hóa"));
    expect(attributeConceptKey("Material")).toBe(attributeConceptKey("chất liệu"));
    expect(attributeConceptKey("Gender")).toBe(attributeConceptKey("Giới"));
    expect(attributeConceptKey("heels height")).toBe(attributeConceptKey("Chiều cao gót"));
  });

  it("tên và địa chỉ tổ chức KHÔNG lẫn vào nhau; tên lạ giữ nguyên dạng chuẩn hóa", () => {
    expect(attributeConceptKey("Manufacturer/Trader Name")).not.toBe(attributeConceptKey("Manufacturer/Trader Address"));
    expect(attributeConceptKey("Hình dáng ngón chân")).toBe("hinh dang ngon chan");
    expect(normalizeAttrText("  Đặc-điểm  (Chính) ")).toBe("dac diem chinh");
  });
});
