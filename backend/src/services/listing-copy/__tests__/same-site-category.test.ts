// Cùng sàn dùng thẳng danh mục của sản phẩm nguồn (docs/SAO-CHEP-SAN-PHAM.md mục 37).
import { describe, expect, it } from "vitest";
import type { CategoryTreeNode } from "../../../marketplace/listing/types";
import { sameSiteCategory } from "../job-edit";

const TREE: CategoryTreeNode[] = [
  { id: "1", name: "Giày Dép Nam", parentId: null, leaf: false },
  { id: "11", name: "Xăng-đan & Dép", parentId: "1", leaf: true },
  { id: "12", name: "Giày thể thao", parentId: "1", leaf: false },
  { id: "121", name: "Giày chạy bộ", parentId: "12", leaf: true },
];

describe("sameSiteCategory", () => {
  it("mã danh mục nguồn là lá trong cây gian đích → dùng thẳng, kèm đường dẫn", () => {
    expect(sameSiteCategory(TREE, "121")).toEqual({ id: "121", path: ["Giày Dép Nam", "Giày thể thao", "Giày chạy bộ"] });
  });

  it("không phải lá, không có trong cây gian đích, hoặc nguồn không có danh mục → null (quay về gợi ý theo tên)", () => {
    expect(sameSiteCategory(TREE, "12")).toBeNull();
    expect(sameSiteCategory(TREE, "999")).toBeNull();
    expect(sameSiteCategory(TREE, null)).toBeNull();
  });
});
