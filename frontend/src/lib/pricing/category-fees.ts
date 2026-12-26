// ============================================================
// PHÍ THEO NGÀNH HÀNG — đọc tệp cây của từng sàn (data/*.json) cho ô chọn ngành của màn
// "Tính giá bán". Mỗi sàn có cây ngành RIÊNG (tên và số cấp khác nhau), nên chọn ngành theo từng sàn.
//
// Cây: ngành cấp 1 → … → ngành LÁ mang mức phí. Shopee 3 cấp, TikTok 3 cấp, Lazada tới 7 cấp.
// Tệp Shopee + TikTok đã xếp theo cây ngành khách thấy trên sàn (thứ tự, tên, "Khác" đứng cuối) bằng
// tools/bang-phi-san/xep-theo-cay-san.mjs — tệp PDF phí của sàn xếp và đặt tên khác ô chọn ngành lúc đăng sản phẩm.
// ============================================================

import { normalizeText } from "../text";
import type { CategoryFeeFile, CategoryNode, ShopType } from "./fee-schedule";

export interface CategoryLeaf {
  /** Khóa ổn định của ngành trong một bản bảng phí: đường dẫn nối bằng " > ". */
  key: string;
  /** Tên ngành lá (cấp cuối). */
  name: string;
  /** Các cấp cha, từ ngành cấp 1 xuống. */
  parents: string[];
  normal: number | null;
  mall: number | null;
  /** Mã ngành của sàn nếu tệp nguồn có. */
  id: string | null;
  /** Tên khác của ngành, chỉ để tìm (CategoryNode.a). */
  aliases: string[];
  /** Các TỪ đã bỏ dấu của cả đường dẫn + tên khác, mỗi từ có một dấu cách đứng trước (xem toWords). */
  haystack: string;
  /** Như trên nhưng chỉ của tên lá, để xếp kết quả khớp tên lên trước. */
  nameHaystack: string;
  /** Như trên, của từng tên khác (cùng thứ tự với `aliases`). */
  aliasHaystacks: string[];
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

/**
 * CHỮ NGƯỜI BÁN HAY GÕ mà cây ngành của sàn gọi bằng tên khác. Mỗi dòng: chữ gõ → chữ sàn dùng. Đo 26/12/2026
 * trên 120 chữ thử: các chữ này ra 0 kết quả ở ít nhất một sàn. Danh sách tự chọn, không phải của sàn;
 * chỉ thêm khi có khách gõ mà không ra, và chỉ dùng khi chữ gõ nguyên bản KHÔNG ra ngành nào.
 */
const SELLER_WORDS: [typed: string, platformWords: string[]][] = [
  ["bim", ["ta"]],
  ["balo", ["ba lo"]],
  ["laptop", ["may tinh xach tay"]],
  ["tablet", ["may tinh bang"]],
  ["op lung", ["op dien thoai", "op"]],
  ["makeup", ["trang diem"]],
  ["skincare", ["cham soc da"]],
  ["tpcn", ["thuc pham chuc nang", "thuc pham bo sung"]],
  ["cafe", ["ca phe"]],
  ["decor", ["trang tri"]],
  ["pijama", ["pyjama", "do ngu"]],
  ["sandal", ["xang dan"]],
  ["jeans", ["jean"]],
  ["non bao hiem", ["mu bao hiem"]],
  ["lego", ["xep hinh", "lap rap"]],
  ["nen thom", ["nen"]],
  ["nuoc giat", ["giat"]],
  ["collagen", ["thuc pham chuc nang", "thuc pham bo sung"]],
  ["banh keo", ["banh", "keo"]],
  ["guitar", ["ghi ta", "dan"]],
];

/** Trải cây thành danh sách ngành có mức phí, giữ thứ tự của cây. */
export function flattenCategories(file: CategoryFeeFile): CategoryLeaf[] {
  const leaves: CategoryLeaf[] = [];
  const walk = (nodes: CategoryNode[], parents: string[]) => {
    for (const node of nodes) {
      if (node.r !== undefined || node.m !== undefined) {
        const path = [...parents, node.n];
        const aliases = node.a ?? [];
        leaves.push({
          key: path.join(CATEGORY_PATH_SEPARATOR),
          name: node.n,
          parents,
          normal: node.r ?? null,
          mall: node.m ?? null,
          id: node.id ?? null,
          aliases,
          haystack: toWords([...path, ...aliases].join(" ")),
          nameHaystack: toWords(node.n),
          aliasHaystacks: aliases.map(toWords),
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
 * Ngành theo khóa đã lưu trên trình duyệt. Khóa lưu trước 26/12/2026 của TikTok còn tên NHÓM PHÍ ở đầu
 * ("Thời trang > Giày > …"); cây nay bỏ cấp đó nên nhận cả khóa cũ có khóa mới nằm ở đuôi.
 */
export function findCategory(leaves: readonly CategoryLeaf[], key: string | null): CategoryLeaf | null {
  if (!key) return null;
  return leaves.find((l) => l.key === key) ?? leaves.find((l) => key.endsWith(CATEGORY_PATH_SEPARATOR + l.key)) ?? null;
}

const queryWords = (query: string): string[] => toWords(query).split(" ").filter(Boolean).map((w) => ` ${w}`);

/** Tên khác (ngành con, tên trong tệp phí) khớp chữ khách gõ, để ô chọn ghi "gồm …" cho khách hiểu vì sao ra ngành này. */
export function matchedAlias(leaf: CategoryLeaf, query: string): string | null {
  const words = queryWords(query);
  if (!words.length || words.every((w) => leaf.nameHaystack.includes(w))) return null;
  const index = leaf.aliasHaystacks.findIndex((h) => words.every((w) => h.includes(w)));
  return index < 0 ? null : leaf.aliases[index];
}

function search(leaves: readonly CategoryLeaf[], query: string, shopType: ShopType): CategoryLeaf[] {
  const words = queryWords(query);
  const typed = query.trim().toLowerCase();
  const accented = typed !== normalizeText(typed);
  const tiers: CategoryLeaf[][] = [[], [], [], [], []];
  for (const leaf of leaves) {
    if (categoryRate(leaf, shopType) === null) continue;
    if (!words.every((w) => leaf.haystack.includes(w))) continue;
    const inName = words.length > 0 && words.every((w) => leaf.nameHaystack.includes(w));
    const inAlias = !inName && leaf.aliasHaystacks.some((h) => words.every((w) => h.includes(w)));
    const tier = inAlias ? 3 : !inName ? 4 : accented && leaf.name.toLowerCase().includes(typed) ? 0 : leaf.nameHaystack.startsWith(words[0]) ? 1 : 2;
    tiers[tier].push(leaf);
  }
  return tiers.flat();
}

/**
 * Tìm ngành theo chữ khách gõ: không cần dấu, không cần đúng thứ tự từ, mỗi từ gõ khớp ĐẦU một từ của
 * ngành. Chỉ trả ngành có mức phí cho loại shop đang chọn. Xếp theo độ sát, trong mỗi bậc giữ thứ tự của cây:
 *   0  khách gõ CÓ DẤU và tên ngành chứa đúng chữ đó ("áo" ra "Áo khoác" trước "Thực tế ảo");
 *   1  tên ngành BẮT ĐẦU bằng từ đầu khách gõ;
 *   2  mọi từ đều nằm trong tên ngành;
 *   3  mọi từ nằm trong một TÊN KHÁC của ngành (ngành con sâu hơn, tên trong tệp phí);
 *   4  chỉ khớp ở các cấp cha.
 * Không ra ngành nào thì thử lại bằng chữ sàn dùng cho cùng món (SELLER_WORDS).
 * `total` = số ngành khớp trước khi cắt `limit`, để ô chọn ghi "còn N ngành, gõ thêm để lọc".
 */
export function searchCategories(
  leaves: readonly CategoryLeaf[],
  query: string,
  shopType: ShopType,
  limit = 50
): { items: CategoryLeaf[]; total: number } {
  let all = search(leaves, query, shopType);
  if (all.length === 0) {
    const typed = toWords(query).trim();
    const found = new Set<CategoryLeaf>();
    for (const [word, platformWords] of SELLER_WORDS) {
      if (!` ${typed} `.includes(` ${word} `)) continue;
      for (const other of platformWords) for (const leaf of search(leaves, typed.replace(word, other), shopType)) found.add(leaf);
    }
    all = [...found];
  }
  return { items: all.slice(0, limit), total: all.length };
}

/** Một dòng khi khách bấm chọn theo từng cấp: ngành lá (chọn được) hoặc ngành cha (bấm để vào cấp dưới). */
export interface BrowseRow {
  name: string;
  /** Đường dẫn tới dòng này, từ ngành cấp 1. */
  path: string[];
  /** Ngành lá; null = ngành cha. */
  leaf: CategoryLeaf | null;
  /** Số ngành lá bên dưới (ngành cha). */
  count: number;
  /** Mức thấp nhất / cao nhất của các ngành bên dưới, theo loại shop đang chọn. */
  min: number;
  max: number;
}

/**
 * Các dòng của MỘT cấp trong cây, theo thứ tự của cây: `parentPath` rỗng = ngành cấp 1. Chỉ tính ngành có mức
 * cho loại shop đang chọn. Ngành vừa có mức riêng vừa có ngành con (vài chỗ trong tệp của sàn) hiện là ngành
 * cha; mức riêng của nó là dòng đầu khi vào bên trong.
 */
export function browseCategories(leaves: readonly CategoryLeaf[], parentPath: readonly string[], shopType: ShopType): BrowseRow[] {
  const depth = parentPath.length;
  const rows = new Map<string, BrowseRow>();
  const own: BrowseRow[] = [];
  for (const leaf of leaves) {
    const rate = categoryRate(leaf, shopType);
    if (rate === null) continue;
    const path = [...leaf.parents, leaf.name];
    if (path.length < depth || parentPath.some((name, i) => path[i] !== name)) continue;
    if (path.length === depth) {
      own.push({ name: leaf.name, path, leaf, count: 0, min: rate, max: rate });
      continue;
    }
    const name = path[depth];
    const row = rows.get(name) ?? { name, path: path.slice(0, depth + 1), leaf: null, count: 0, min: rate, max: rate };
    if (path.length === depth + 1) row.leaf = leaf;
    else row.count += 1;
    row.min = Math.min(row.min, rate);
    row.max = Math.max(row.max, rate);
    rows.set(name, row);
  }
  // Có ngành con thì là ngành cha, kể cả khi nó có mức riêng.
  return [...own, ...[...rows.values()].map((row) => (row.count > 0 ? { ...row, leaf: null } : row))];
}
