// Dịch lỗi sàn khi đăng sản phẩm → câu tiếng Việt + nguyên văn (docs/SAO-CHEP-SAN-PHAM.md mục 14, 28).
import { describe, expect, it } from "vitest";
import { attachListingErrorContext, humanizeListingError, isShopeeDescImageWhitelistError, isShopeeSizeChartRequiredError, listingErrorContext } from "../error-text";

/** target.error = dòng 1 tiếng Việt + "\n" + nguyên văn sàn (FE tách ở shared.ts). */
function split(stored: string): { text: string; detail: string | null } {
  const idx = stored.indexOf("\n");
  return idx < 0 ? { text: stored, detail: null } : { text: stored.slice(0, idx), detail: stored.slice(idx + 1) };
}

describe("humanizeListingError", () => {
  it("lỗi thật 29/10: Shopee Dimension.PackageLength → câu kích thước kiện + giữ nguyên văn", () => {
    const raw =
      "Shopee add_item lỗi: product.error_param — invalid AddItemRequest.Dimension: embedded message failed validation | caused by: invalid Dimension.PackageLength: value must be greater than 0";
    const { text, detail } = split(humanizeListingError("SHOPEE", raw));
    expect(text).toMatch(/^Shopee từ chối: Kích thước kiện hàng/);
    expect(text).toContain("đủ cả 3 số");
    expect(detail).toBe(raw);
  });

  it("mất ủy quyền / quá tải / thuộc tính bắt buộc / SKU trùng / tên dài", () => {
    expect(humanizeListingError("TIKTOK", "TikTok API lỗi (code 105002): invalid_access_token")).toMatch(/mất ủy quyền/);
    expect(humanizeListingError("SHOPEE", "Shopee add_item lỗi: error_rate_limit — too many requests")).toMatch(/quá tải/);
    expect(humanizeListingError("TIKTOK", "TikTok API lỗi (code 12052901): product_attributes[0].values is required")).toMatch(/thuộc tính bắt buộc/);
    expect(humanizeListingError("SHOPEE", "Shopee add_item lỗi: error_item_sku_duplicate — item sku already exists")).toMatch(/SKU đã có/);
    expect(humanizeListingError("LAZADA", "Lazada product/create lỗi: E501: name length should be less than 255")).toMatch(/Tên sản phẩm/);
  });

  it("2 lỗi thật prod 29/10 tối: TikTok shop_cipher thừa → lỗi phía Hubsell; Shopee multi warehouse → mã kho", () => {
    const tt = humanizeListingError(
      "TIKTOK",
      "TikTok API lỗi (code 36009004): Unexpected identifier. The 'shop_cipher' query parameter is not required for this request. For more details: https://m.tiktok.shop/s/AIu6dbFhs2XW"
    );
    expect(split(tt).text).toMatch(/phía Hubsell/);
    expect(split(tt).text).not.toMatch(/thuộc tính/);
    const sp = humanizeListingError("SHOPEE", "Shopee add_item lỗi: product.error_busi — The merchant/shop has multi warehouse, please input location id");
    expect(split(sp).text).toMatch(/nhiều kho/);
  });

  it("câu Hubsell tự viết (tiếng Việt) giữ nguyên, không thêm dòng kỹ thuật", () => {
    const raw = "Không tải được ảnh nào lên Shopee";
    expect(humanizeListingError("SHOPEE", raw)).toBe(raw);
    const tier = "Shopee: 2 phân loại không khớp nhóm phân loại (Màu × Size) — sản phẩm đã tạo (item 1) nhưng chưa có phân loại, bổ sung trên sàn.";
    expect(humanizeListingError("SHOPEE", tier)).toBe(tier);
  });

  it("không khớp mẫu → câu chung + nguyên văn; rỗng → câu không rõ lý do", () => {
    const out = split(humanizeListingError("LAZADA", "Lazada product/create lỗi: E9999: Something odd"));
    expect(out.text).toMatch(/^Lazada từ chối bài đăng/);
    expect(out.detail).toContain("E9999");
    expect(humanizeListingError("SHOPEE", "")).toMatch(/không nói lý do/);
  });
});

describe("lỗi thật 02/11: Shopee đòi Bảng size cho danh mục Giày đế xuồng", () => {
  const raw = "Shopee add_item lỗi: product.error_busi — Size Chart is required for selected category. Please fill in it or change the category.";

  it("câu 'required for selected category' → luật Bảng size, KHÔNG rơi vào luật Danh mục hay Thuộc tính", () => {
    const { text, detail } = split(humanizeListingError("SHOPEE", raw));
    expect(text).toMatch(/Bảng size/);
    expect(text).toMatch(/Quản lý bảng size/);
    expect(text).not.toMatch(/Danh mục chưa hợp lệ/);
    expect(text).not.toMatch(/thuộc tính bắt buộc/);
    expect(detail).toBe(raw);
  });

  it("helper nhận diện để adapter thử lại bằng mẫu bảng size của gian; lỗi ảnh bảng size không chuẩn → câu riêng", () => {
    expect(isShopeeSizeChartRequiredError(raw)).toBe(true);
    expect(isShopeeSizeChartRequiredError("Size chart is mandatory for this category")).toBe(true);
    expect(isShopeeSizeChartRequiredError("Shopee add_item lỗi: product.error_param — Invalid category.")).toBe(false);
    const bad = humanizeListingError("SHOPEE", "Shopee add_item lỗi: product.error_busi — Upload failed, please upload a more standard size chart image.");
    expect(split(bad).text).toMatch(/không nhận ảnh Bảng size/);
    expect(split(bad).text).not.toMatch(/Sàn không nhận ảnh sản phẩm/);
    expect(isShopeeSizeChartRequiredError(bad)).toBe(false);
  });

  it("05/11 Tạp Hoá Dép 668: adapter gắn tên danh mục → câu đỏ nêu đích danh lá cần tạo mẫu và nói rõ mẫu gắn theo danh mục", () => {
    const err = attachListingErrorContext(new Error(raw), { categoryPath: "Giày Dép Nam > Xăng-đan & Dép" });
    const { text, detail } = split(humanizeListingError("SHOPEE", err.message, listingErrorContext(err)));
    expect(text).toMatch(/Danh mục «Giày Dép Nam > Xăng-đan & Dép» Shopee bắt buộc có Bảng size/);
    expect(text).toMatch(/tạo một mẫu cho đúng danh mục «Xăng-đan & Dép»/);
    expect(text).toMatch(/mẫu của danh mục khác, ví dụ giày nữ, không dùng được cho giày nam/);
    expect(detail).toBe(raw);
    // Lỗi không gắn ngữ cảnh (job cũ / lỗi khác) → câu chung, không vỡ.
    expect(listingErrorContext(new Error("x"))).toEqual({});
    expect(split(humanizeListingError("SHOPEE", raw)).text).toMatch(/^Shopee từ chối: Danh mục này Shopee bắt buộc có Bảng size/);
  });
});

describe("lỗi thật 30/10 Bunchar: Shopee không whitelist ảnh mô tả + URL chứa chữ image", () => {
  it("whitelist ảnh mô tả → câu riêng (không phải 'Sàn không nhận ảnh') + helper nhận diện", () => {
    const raw =
      "Shopee add_item lỗi: product.error_param — Parameter is not match the constraints, . : You are not in the whitelist to add images in description, can only upload plain text";
    expect(isShopeeDescImageWhitelistError(raw)).toBe(true);
    expect(isShopeeDescImageWhitelistError("Shopee add_item lỗi: product.error_param — image size invalid")).toBe(false);
    const { text, detail } = split(humanizeListingError("SHOPEE", raw));
    expect(text).toMatch(/chèn ảnh vào mô tả/);
    expect(text).not.toMatch(/Sàn không nhận ảnh/);
    expect(detail).toBe(raw);
  });

  it("câu Hubsell tiếng Việt kèm URL có chữ image/product-images → giữ nguyên, không gán nhầm lỗi ảnh", () => {
    const raw = "Tải ảnh thất bại (HTTP 403): https://jsys.supabase.co/storage/v1/object/public/product-images/u1/202610/a.jpg";
    expect(humanizeListingError("SHOPEE", raw)).toBe(raw);
    const tt = "Tải ảnh thất bại (HTTP 403): https://p16-oec-sg.tiktokcdn.com/tos-alisg/abc~tplv-origin-image.image";
    expect(humanizeListingError("SHOPEE", tt)).toBe(tt);
  });

  it("lỗi từng ảnh Shopee (image_info_list) vẫn ra câu ảnh", () => {
    const raw = "Shopee upload_image lỗi: error_param — image file too large (a.jpg)";
    expect(split(humanizeListingError("SHOPEE", raw)).text).toMatch(/Sàn không nhận ảnh/);
  });
});

// 26/11/2026 (docs mục 36) — anh chuyển ảnh: câu đỏ nói "ảnh sản phẩm ≤ 2 MB, 500×500" trong khi sàn chê ẢNH MÔ TẢ hẹp dưới 700 px.
describe("lỗi thật 26/11: Shopee chê ảnh trong mô tả hẹp hơn 700 px", () => {
  const raw = "Shopee add_item lỗi: product.error_desc_image_no_pass — The width of product description image must be between 700 and 100000 pixels. Please adjust it.";

  it("error_desc_image_no_pass → câu ảnh TRONG MÔ TẢ, không phải 'Sàn không nhận ảnh sản phẩm'", () => {
    const { text, detail } = split(humanizeListingError("SHOPEE", raw));
    expect(text).toMatch(/^Shopee từ chối: Ảnh trong mô tả chưa đạt chuẩn sàn/);
    expect(text).toMatch(/không phải ảnh sản phẩm/);
    expect(text).toMatch(/700 px/);
    expect(text).toMatch(/mục Ảnh trong mô tả/);
    expect(text).not.toMatch(/Sàn không nhận ảnh sản phẩm|2 MB/);
    expect(detail).toBe(raw);
  });

  it("adapter báo đích danh ảnh mô tả thứ mấy hỏng → câu đỏ bảo bỏ đúng ảnh đó", () => {
    const err = attachListingErrorContext(new Error("Ảnh mô tả số 3 không tải lên Shopee được: Shopee upload_image lỗi: error_param — image file too large (a.jpg)"), { descImageIndex: 3 });
    const { text, detail } = split(humanizeListingError("SHOPEE", err.message, listingErrorContext(err)));
    expect(text).toMatch(/^Shopee từ chối: Ảnh thứ 3 trong mô tả không tải lên sàn được/);
    expect(text).toMatch(/bỏ ảnh thứ 3 rồi bấm Đăng lại/);
    expect(detail).toBe(err.message);
  });

  it("không bắt nhầm: lỗi whitelist ảnh mô tả và lỗi ảnh sản phẩm vẫn ra câu cũ", () => {
    const whitelist = "Shopee add_item lỗi: product.error_param — You are not in the whitelist to add images in description, can only upload plain text";
    expect(split(humanizeListingError("SHOPEE", whitelist)).text).toMatch(/chưa được Shopee cho phép chèn ảnh vào mô tả/);
    expect(split(humanizeListingError("SHOPEE", "Shopee upload_image lỗi: error_param — image file too large (a.jpg)")).text).toMatch(/Sàn không nhận ảnh sản phẩm/);
  });
});

// 22/11/2026 (docs mục 35) — hai lỗi thật TikTok trước đây dịch sai, khách đọc không biết sửa gì.
describe("TikTok: nhóm phân loại + bảng size", () => {
  it("12052241 sales_attributes → lỗi phía Hubsell, KHÔNG bảo khách điền thuộc tính danh mục", () => {
    const raw =
      "TikTok API lỗi (code 12052241): Invalid Parameter. Parameter `skus[].sales_attributes[]` is invalid because each sales attribute must include either `name` for a custom attribute or `id` for a built-in attribute. Provide either `name` or `id` for every sales attribute and retry.";
    const out = humanizeListingError("TIKTOK", raw);
    expect(out).toMatch(/^TikTok Shop từ chối: Lỗi ở phía Hubsell khi gửi nhóm phân loại/);
    expect(out).not.toMatch(/thuộc tính bắt buộc/);
    expect(out.split("\n")[1]).toBe(raw);
  });
  it("12052673 size_chart_image → câu của TikTok, không nhắc Kênh Người Bán Shopee", () => {
    const out = humanizeListingError("TIKTOK", "TikTok API lỗi (code 12052673): Missing Parameter. `size_chart_image` is required. Please provide it and retry.");
    expect(out).toMatch(/^TikTok Shop từ chối: Danh mục này TikTok Shop bắt buộc có ảnh Bảng size/);
    expect(out.split("\n")[0]).not.toMatch(/Shopee/);
  });
  it("Shopee đòi bảng size → vẫn câu hướng dẫn tạo mẫu trên Shopee như cũ", () => {
    const out = humanizeListingError("SHOPEE", "Shopee add_item lỗi: product.error_busi — Size Chart is required for selected category. Please fill in it or change the category.");
    expect(out).toMatch(/Kênh Người Bán Shopee › Quản lý bảng size/);
  });
});

describe("lỗi thật 16/12: hai câu từng dịch nhầm", () => {
  it("Shopee 'attribute info is invalid … category related' → thuộc tính, không phải danh mục", () => {
    const raw = "Shopee add_item lỗi: product.error_busi — Your attribute info is invalid. Please fill in the category related attributes with correct attribute value";
    const { text, detail } = split(humanizeListingError("SHOPEE", raw));
    expect(text).toMatch(/thuộc tính/);
    expect(text).not.toMatch(/Danh mục chưa hợp lệ/);
    expect(detail).toBe(raw);
  });

  it("TikTok 'category is restricted' → xin giấy phép, không bảo kết nối lại gian", () => {
    const raw = "TikTok API lỗi (code 12052223): Operation Not Allowed. Cannot sell in this category: the category is restricted. Please apply through the Qualification Center";
    const { text } = split(humanizeListingError("TIKTOK", raw));
    expect(text).toMatch(/hạn chế bán/);
    expect(text).not.toMatch(/Kết nối lại/);
    expect(humanizeListingError("SHOPEE", "product.error_busi — Invalid category.")).toMatch(/Danh mục chưa hợp lệ/);
  });
});
