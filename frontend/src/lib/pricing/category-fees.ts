// ============================================================
// PHÍ THEO NGÀNH HÀNG — đọc tệp cây của từng sàn (data/*.json) cho ô chọn ngành của màn
// "Tính giá bán". Mỗi sàn có cây ngành RIÊNG (tên và số cấp khác nhau), nên chọn ngành theo từng sàn.
//
// Cây: Nhóm ngành → cấp 1 → … → ngành LÁ mang mức phí. Shopee 3 cấp, TikTok 4 cấp, Lazada tới 7 cấp.
// ============================================================

import { normalizeText } from "../text";
import type { CategoryFeeFile, CategoryNode, ShopType } from "./fee-schedule";

export interface CategoryLeaf {
  /** Khóa ổn định của ngành trong một bản bảng phí: đường dẫn nối bằng " > ". */
  key: string;
  /** Tên ngành lá (cấp cuối). */
  name: string;
  /** Các cấp cha, từ nhóm ngành xuống. */
  parents: string[];
  normal: number | null;
  mall: number | null;
  /** Mã ngành của sàn nếu tệp nguồn có. */
  id: string | null;
  /** Các TỪ đã bỏ dấu của cả đường dẫn, mỗi từ có một dấu cách đứng trước (xem toWords). */
  haystack: string;
  /** Như trên nhưng chỉ của tên lá, để xếp kết quả khớp tên lên trước. */
  nameHaystack: string;
}

const CATEGORY_PATH_SEPARATOR = " > ";

/**
 * Tách chuỗi thành các từ đã bỏ dấu, mỗi từ có dấu cách đứng trước: "Ốp lưng & Bao da" → " op lung bao da".
 * Tìm theo ĐẦU TỪ (haystack chứa " " + chữ gõ), không tìm theo chuỗi con: gõ "ao" phải ra "Áo",
 * không ra "Bao da", "Bảo vệ", "Giao hàng" (đo 25/12/2026: tìm chuỗi con cho 214 ngành Shopee khớp "ao").
 */
const toWords = (text: string): string =>
  normalizeText(text)
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map((w) => ` ${w}`)
    .join("");

/** Trải cây thành danh sách ngành có mức phí, giữ thứ tự của tệp nguồn. */
export function flattenCategories(file: CategoryFeeFile): CategoryLeaf[] {
  const leaves: CategoryLeaf[] = [];
  const walk = (nodes: CategoryNode[], parents: string[]) => {
    for (const node of nodes) {
      if (node.r !== undefined || node.m !== undefined) {
        const path = [...parents, node.n];
        leaves.push({
          key: path.join(CATEGORY_PATH_SEPARATOR),
          name: node.n,
          parents,
          normal: node.r ?? null,
          mall: node.m ?? null,
          id: node.id ?? null,
          haystack: toWords(path.join(" ")),
          nameHaystack: toWords(node.n),
        });
      }
      if (node.c) walk(node.c, [...parents, node.n]);
    }
  };
  walk(file.tree, []);
  return leaves;
}

/** Mức phí của ngành cho loại shop; null = bảng phí của sàn không có ngành này cho loại shop đó. */
export function categoryRate(leaf: CategoryLeaf, shopType: ShopType): number | null {
  return shopType === "mall" ? leaf.mall : leaf.normal;
}

/**
 * Tìm ngành theo chữ khách gõ: không cần dấu, không cần đúng thứ tự từ, mỗi từ gõ khớp ĐẦU một từ của
 * ngành. Chỉ trả ngành có mức phí cho loại shop đang chọn. Xếp theo độ sát, trong mỗi bậc giữ thứ tự tệp nguồn:
 *   0  khách gõ CÓ DẤU và tên ngành chứa đúng chữ đó ("áo" ra "Áo khoác" trước "Thực tế ảo");
 *   1  tên ngành BẮT ĐẦU bằng từ đầu khách gõ;
 *   2  mọi từ đều nằm trong tên ngành;
 *   3  chỉ khớp ở các cấp cha.
 * `total` = số ngành khớp trước khi cắt `limit`, để ô chọn ghi "còn N ngành, gõ thêm để lọc".
 */
export function searchCategories(
  leaves: readonly CategoryLeaf[],
  query: string,
  shopType: ShopType,
  limit = 50
): { items: CategoryLeaf[]; total: number } {
  const words = toWords(query).split(" ").filter(Boolean).map((w) => ` ${w}`);
  const typed = query.trim().toLowerCase();
  const accented = typed !== normalizeText(typed);
  const tiers: CategoryLeaf[][] = [[], [], [], []];
  for (const leaf of leaves) {
    if (categoryRate(leaf, shopType) === null) continue;
    if (!words.every((w) => leaf.haystack.includes(w))) continue;
    const inName = words.length > 0 && words.every((w) => leaf.nameHaystack.includes(w));
    const tier = !inName ? 3 : accented && leaf.name.toLowerCase().includes(typed) ? 0 : leaf.nameHaystack.startsWith(words[0]) ? 1 : 2;
    tiers[tier].push(leaf);
  }
  const all = tiers.flat();
  return { items: all.slice(0, limit), total: all.length };
}
